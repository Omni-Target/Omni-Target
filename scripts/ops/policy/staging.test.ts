import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { TEST_SHOP_DOMAINS } from "../../../evals/brief/config.mjs";
import { OPERATOR_ROLE as CORE_OPERATOR_ROLE } from "./operator-core";
import { OPERATOR_ROLE, PRODUCTION_REF, readEnvFile, REQUIRED_MIGRATIONS, STAGING_REF, stagingTarget, TargetRefused, verifyStagingIdentity, withOperatorRole, withReadOnly, type Query } from "./staging";

/**
 * Phase 6.5, task 6.5-6: the operator commands reach only staging, positively identified, or refuse. Offline: the
 * credentials are synthetic, the database is a fake that records statements, and nothing connects.
 */
const PASSWORD = "synthetic-test-password-7f3c";
const API = `https://${STAGING_REF}.supabase.co`;
const DIRECT = `postgresql://postgres:${PASSWORD}@db.${STAGING_REF}.supabase.co:5432/postgres`;
const POOLER = `postgresql://postgres.${STAGING_REF}:${PASSWORD}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`;
const OTHER = "abcdefghijklmnopqrst";

const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(TargetRefused);
    expect((error as Error).message).not.toContain(PASSWORD);
    return (error as Error).message;
  }
  throw new Error("not refused");
};

describe("the target: staging, named by the operator and by every reference in the credentials", () => {
  it("accepts the staging direct and pooler URLs and always connects as postgres.<staging ref>", () => {
    for (const url of [DIRECT, POOLER]) {
      expect(stagingTarget({ SUPABASE_DB_URL: url, NEXT_PUBLIC_SUPABASE_URL: API }, STAGING_REF))
        .toEqual({ ref: STAGING_REF, user: `postgres.${STAGING_REF}`, password: PASSWORD, database: "postgres" });
    }
  });

  it("refuses unless the operator names staging", () => {
    const env = { SUPABASE_DB_URL: DIRECT, NEXT_PUBLIC_SUPABASE_URL: API };
    for (const expect_ of [undefined, "", PRODUCTION_REF, OTHER]) expect(refusal(() => stagingTarget(env, expect_))).toMatch(/must name the staging project/);
  });

  it("refuses production credentials wherever the production reference appears, and any other project", () => {
    const prod = (url: string) => url.replaceAll(STAGING_REF, PRODUCTION_REF);
    expect(refusal(() => stagingTarget({ SUPABASE_DB_URL: prod(DIRECT), NEXT_PUBLIC_SUPABASE_URL: API }, STAGING_REF))).toMatch(/production/);
    expect(refusal(() => stagingTarget({ SUPABASE_DB_URL: prod(POOLER), NEXT_PUBLIC_SUPABASE_URL: API }, STAGING_REF))).toMatch(/production/);
    expect(refusal(() => stagingTarget({ SUPABASE_DB_URL: DIRECT, NEXT_PUBLIC_SUPABASE_URL: prod(API) }, STAGING_REF))).toMatch(/production/);
    expect(refusal(() => stagingTarget({ SUPABASE_DB_URL: DIRECT.replaceAll(STAGING_REF, OTHER), NEXT_PUBLIC_SUPABASE_URL: API }, STAGING_REF))).toMatch(/not for the staging project/);
  });

  it("refuses incomplete or foreign credentials", () => {
    const t = (db: string | undefined, api: string | undefined = API) => refusal(() => stagingTarget({ SUPABASE_DB_URL: db, NEXT_PUBLIC_SUPABASE_URL: api }, STAGING_REF));
    expect(t(undefined)).toMatch(/are required/);
    expect(t(DIRECT, "")).toMatch(/are required/);
    expect(t("not a url")).toMatch(/does not parse/);
    expect(t(DIRECT.replace("postgresql:", "mysql:"))).toMatch(/not a Postgres URL/);
    expect(t(DIRECT, API.replace("https:", "http:"))).toMatch(/not https/);
    expect(t(`postgresql://postgres:${PASSWORD}@127.0.0.1:5432/postgres`)).toMatch(/names no Supabase project/);
    expect(t(`postgresql://postgres:${PASSWORD}@aws-0-eu-west-1.pooler.supabase.com:5432/postgres`)).toMatch(/names no Supabase project/);
    expect(t(DIRECT, "https://example.com")).toMatch(/names no Supabase project/);
    expect(t(DIRECT.replace("postgres:", "authenticator:"))).toMatch(/user is not postgres/);
    expect(t(`postgresql://postgres@db.${STAGING_REF}.supabase.co:5432/postgres`)).toMatch(/no password/);
    expect(t(DIRECT.replace(/\/postgres$/, "/other"))).toMatch(/not postgres/);
  });
});

describe("the env file: only the two target variables, never the process environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "omni-staging-test-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("reads SUPABASE_DB_URL and NEXT_PUBLIC_SUPABASE_URL and ignores every other key", () => {
    const path = join(dir, "env");
    writeFileSync(path, `# comment\nSUPABASE_SERVICE_ROLE_KEY=ignored\nSUPABASE_DB_URL="${DIRECT}"\n  NEXT_PUBLIC_SUPABASE_URL = '${API}'  \nOTHER=1\n`);
    expect(readEnvFile(path)).toEqual({ SUPABASE_DB_URL: DIRECT, NEXT_PUBLIC_SUPABASE_URL: API });
  });

  it("refuses an unreadable file without naming its contents", () => {
    expect(refusal(() => readEnvFile(join(dir, "missing")))).toMatch(/cannot be read/);
  });
});

/** A database that answers the identity queries and records every statement. */
function fakeDatabase(o: { shops?: string[]; migrations?: string[]; readOnly?: string; failOn?: RegExp; currentUser?: string } = {}) {
  const statements: string[] = [];
  // The connection's role: the migration role until a SET LOCAL ROLE switches it (`currentUser` simulates a switch that did not take).
  let role = "postgres";
  const rows = (sql: string): Record<string, unknown>[] => {
    if (/from public\.shops/.test(sql)) return (o.shops ?? [...TEST_SHOP_DOMAINS]).map((myshopify_domain) => ({ myshopify_domain }));
    if (/from public\.schema_migrations/.test(sql)) return (o.migrations ?? ["0066_x", "0067_policy_tables", "0068_policy_corrections", "0069_policy_operator_role"]).map((id) => ({ id }));
    if (/show transaction_read_only/.test(sql)) return [{ transaction_read_only: o.readOnly ?? "on" }];
    if (/select current_user/.test(sql)) return [{ role: o.currentUser ?? role }];
    return [{ result: "ok" }];
  };
  const client = {
    query: async (sql: string) => {
      statements.push(sql);
      if (o.failOn?.test(sql)) throw new Error("synthetic failure");
      const switched = /^set local role (\w+)$/.exec(sql);
      if (switched) role = switched[1];
      return { rows: rows(sql) };
    },
  } as unknown as pg.Client;
  const query: Query = async <T,>(sql: string) => rows(sql) as T[];
  return { client, query, statements };
}

describe("the database must identify itself as staging before any work", () => {
  it("needs exactly the two authorised test shops and the policy migrations", async () => {
    await expect(verifyStagingIdentity(fakeDatabase().query)).resolves.toEqual({ ref: STAGING_REF, shops: 2, last_migration: "0069_policy_operator_role" });
    expect(REQUIRED_MIGRATIONS).toEqual(["0067_policy_tables", "0068_policy_corrections", "0069_policy_operator_role"]);
    // Without 0069 the lifecycle functions are still service_role's: refused before any work.
    await expect(verifyStagingIdentity(fakeDatabase({ migrations: ["0066_x", "0067_policy_tables", "0068_policy_corrections"] }).query)).rejects.toThrow(/policy migrations/);
    await expect(verifyStagingIdentity(fakeDatabase({ shops: [TEST_SHOP_DOMAINS[0]] }).query)).rejects.toThrow(/exactly the two/);
    await expect(verifyStagingIdentity(fakeDatabase({ shops: [...TEST_SHOP_DOMAINS, "real-merchant.myshopify.com"] }).query)).rejects.toThrow(/exactly the two/);
    await expect(verifyStagingIdentity(fakeDatabase({ migrations: ["0066_x", "0067_policy_tables"] }).query)).rejects.toThrow(/policy migrations/);
  });

  it("reads inside a read-only transaction that is always rolled back, and refuses one that is not read-only", async () => {
    const db = fakeDatabase();
    await expect(withReadOnly(db.client, async (query) => query("select 1"))).resolves.toEqual([{ result: "ok" }]);
    expect(db.statements[0]).toBe("begin transaction read only");
    expect(db.statements.at(-1)).toBe("rollback");
    expect(db.statements.some((s) => /commit/.test(s))).toBe(false);

    const writable = fakeDatabase({ readOnly: "off" });
    await expect(withReadOnly(writable.client, async () => "never")).rejects.toThrow(/not read-only/);
    expect(writable.statements.at(-1)).toBe("rollback");

    const foreign = fakeDatabase({ shops: ["someone-else.myshopify.com"] });
    let ran = false;
    await expect(withReadOnly(foreign.client, async () => {
      ran = true;
    })).rejects.toThrow(/exactly the two/);
    expect(ran).toBe(false);
  });

  it("writes only as policy_operator after the identity check, never as service_role, committing only on success", async () => {
    // The role staging.ts switches to is the one operator-core.ts verifies the grants for.
    expect(OPERATOR_ROLE).toBe("policy_operator");
    expect(CORE_OPERATOR_ROLE).toBe(OPERATOR_ROLE);
    const db = fakeDatabase();
    await withOperatorRole(db.client, async (query) => query("select public.policy_approve_ruleset($1) as result"));
    const roleAt = db.statements.indexOf("set local role policy_operator");
    expect(db.statements[0]).toBe("begin");
    expect(roleAt).toBeGreaterThan(db.statements.findIndex((s) => /public\.schema_migrations/.test(s)));
    expect(db.statements.findIndex((s) => /select current_user/.test(s))).toBeGreaterThan(roleAt);
    expect(db.statements.findIndex((s) => /policy_approve_ruleset/.test(s))).toBeGreaterThan(roleAt);
    expect(db.statements.some((s) => /service_role/.test(s))).toBe(false);
    expect(db.statements.at(-1)).toBe("commit");

    const failing = fakeDatabase({ failOn: /policy_approve_ruleset/ });
    await expect(withOperatorRole(failing.client, async () => {
      await failing.client.query("select public.policy_approve_ruleset($1) as result");
    })).rejects.toThrow(/synthetic failure/);
    expect(failing.statements.at(-1)).toBe("rollback");
    expect(failing.statements).not.toContain("commit");
  });

  it("refuses before any work if the switch to policy_operator did not take, or the database lacks 0069", async () => {
    for (const db of [fakeDatabase({ currentUser: "postgres" }), fakeDatabase({ currentUser: "service_role" })]) {
      let ran = false;
      await expect(withOperatorRole(db.client, async () => {
        ran = true;
      })).rejects.toThrow(/not policy_operator/);
      expect(ran).toBe(false);
      expect(db.statements.at(-1)).toBe("rollback");
    }
    const old = fakeDatabase({ migrations: ["0067_policy_tables", "0068_policy_corrections"] });
    await expect(withOperatorRole(old.client, async () => "never")).rejects.toThrow(/policy migrations/);
    expect(old.statements).not.toContain("set local role policy_operator");
    expect(old.statements.at(-1)).toBe("rollback");
  });
});
