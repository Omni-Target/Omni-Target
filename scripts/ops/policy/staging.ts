/**
 * Phase 6.5, task 6.5-6: the one database target of the policy operator commands (the ruleset command and the staging
 * sample), and how they reach it. Operator tooling only: no application route, page, job or browser code imports this
 * (src/platform/boundaries.test.ts), and subagents may not run scripts/ops (.claude/hooks/subagent-guard.mjs).
 *
 * Before any connection:
 *   - the credentials come only from the env file the operator names (never the ambient process environment);
 *   - the operator names the expected project, and it must be staging;
 *   - every project reference the database URL and the Supabase URL carry must be that staging project, and the
 *     production project is refused by name.
 * The connection goes through the session pooler with TLS verified against the pinned Supabase roots and the pooler's
 * name (the Phase 6 Task 2 pattern), so a server that fails verification never receives the password. Once connected,
 * and before any work, the database must positively identify itself as staging: it holds exactly the two authorised
 * test shops and the policy migrations (0067, 0068, 0069). Nothing here prints the URL, the password or any key.
 *
 * The connection is the migration role (postgres), which owns the policy functions. A lifecycle call never runs as it:
 * withOperatorRole switches to policy_operator (migration 0069), the only role granted EXECUTE on the five ruleset
 * lifecycle functions, which only postgres can become and which no API role (service_role included) can.
 */
import { readFileSync } from "node:fs";
import pg from "pg";
import { ALLOWED, TEST_SHOP_DOMAINS } from "../../../evals/brief/config.mjs";
import { loadPinnedCas, verifiedTls } from "../../../evals/brief/stages/pooler-tls.mjs";

export const STAGING_REF = "eraycbxedmufsdvhtrvk";
/** Named only to be refused. */
export const PRODUCTION_REF = "bafwrcyruaxzojwofxym";
export const REQUIRED_MIGRATIONS = Object.freeze(["0067_policy_tables", "0068_policy_corrections", "0069_policy_operator_role"]);
/** The role a lifecycle call runs as (0069). */
export const OPERATOR_ROLE = "policy_operator";
const STATEMENT_TIMEOUT_MS = 120_000;

/** A refusal before or at connection. Its message never contains a credential. */
export class TargetRefused extends Error {
  constructor(readonly reason: string) {
    super(`target refused: ${reason}`);
  }
}

export interface StagingTarget {
  ref: string;
  user: string;
  password: string;
  database: string;
}

const ENV_KEYS = ["SUPABASE_DB_URL", "NEXT_PUBLIC_SUPABASE_URL"] as const;
export type TargetEnv = Partial<Record<(typeof ENV_KEYS)[number], string>>;

/** The two variables the target needs, from the named env file only. Other keys, and the process environment, are ignored. */
export function readEnvFile(path: string): TargetEnv {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new TargetRefused("the env file cannot be read");
  }
  const env: TargetEnv = {};
  for (const line of text.split("\n")) {
    const match = /^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!match || !(ENV_KEYS as readonly string[]).includes(match[1])) continue;
    env[match[1] as (typeof ENV_KEYS)[number]] = match[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return env;
}

const REF = "[a-z0-9]{20}";

/**
 * The staging target, or a refusal. `expectRef` is the project the operator names on the command line; it must be
 * staging, and so must every reference the two URLs carry (the direct host db.<ref>.supabase.co, the pooler user
 * postgres.<ref>, and the API host <ref>.supabase.co).
 */
export function stagingTarget(env: TargetEnv, expectRef: string | undefined): StagingTarget {
  if (expectRef !== STAGING_REF) throw new TargetRefused("--expect-ref must name the staging project");
  if (!env.SUPABASE_DB_URL || !env.NEXT_PUBLIC_SUPABASE_URL) throw new TargetRefused("SUPABASE_DB_URL and NEXT_PUBLIC_SUPABASE_URL are required in the env file");
  let db: URL;
  let api: URL;
  try {
    db = new URL(env.SUPABASE_DB_URL);
    api = new URL(env.NEXT_PUBLIC_SUPABASE_URL);
  } catch {
    throw new TargetRefused("a URL in the env file does not parse");
  }
  if (db.protocol !== "postgres:" && db.protocol !== "postgresql:") throw new TargetRefused("the database URL is not a Postgres URL");
  if (api.protocol !== "https:") throw new TargetRefused("the Supabase URL is not https");
  const user = decodeURIComponent(db.username);
  const refs: string[] = [];
  const hostRef = new RegExp(`^db\\.(${REF})\\.supabase\\.co$`).exec(db.hostname)?.[1];
  const userRef = new RegExp(`^postgres\\.(${REF})$`).exec(user)?.[1];
  const apiRef = new RegExp(`^(${REF})\\.supabase\\.co$`).exec(api.hostname)?.[1];
  if (hostRef) refs.push(hostRef);
  if (userRef) refs.push(userRef);
  const pooler = db.hostname === ALLOWED.prepare.host;
  if (!hostRef && !(pooler && userRef)) throw new TargetRefused("the database URL names no Supabase project");
  if (!apiRef) throw new TargetRefused("the Supabase URL names no Supabase project");
  refs.push(apiRef);
  if (refs.includes(PRODUCTION_REF)) throw new TargetRefused("the credentials are for the production project");
  if (!refs.every((ref) => ref === STAGING_REF)) throw new TargetRefused("the credentials are not for the staging project");
  if (hostRef && user !== "postgres") throw new TargetRefused("the direct database URL's user is not postgres");
  const password = decodeURIComponent(db.password);
  if (!password) throw new TargetRefused("the database URL has no password");
  const database = db.pathname.replace(/^\//, "") || "postgres";
  if (database !== "postgres") throw new TargetRefused("the database is not postgres");
  return { ref: STAGING_REF, user: `postgres.${STAGING_REF}`, password, database };
}

export type Query = <T = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface StagingIdentity {
  ref: string;
  shops: number;
  last_migration: string;
}

/** Connects to the target through the session pooler with verified TLS. */
export async function connectStaging(target: StagingTarget): Promise<pg.Client> {
  const host = ALLOWED.prepare.host;
  const client = new pg.Client({
    host, port: ALLOWED.prepare.port, user: target.user, password: target.password, database: target.database,
    connectionTimeoutMillis: 30_000, application_name: "omnitarget-policy-operator",
    ssl: verifiedTls({ servername: host, ca: loadPinnedCas() }),
  });
  try {
    await client.connect();
  } catch (error) {
    throw new TargetRefused(`the staging pooler connection failed (${error instanceof Error ? error.constructor.name : "error"})`);
  }
  return client;
}

/** The database's own identity: exactly the two authorised test shops, and the policy migrations applied. */
export async function verifyStagingIdentity(query: Query): Promise<StagingIdentity> {
  const shops = await query<{ myshopify_domain: string }>("select myshopify_domain from public.shops order by myshopify_domain");
  const domains = shops.map((row) => row.myshopify_domain);
  if (domains.length !== TEST_SHOP_DOMAINS.length || !TEST_SHOP_DOMAINS.every((domain: string) => domains.includes(domain))) {
    throw new TargetRefused("the database does not hold exactly the two authorised staging test shops");
  }
  const migrations = (await query<{ id: string }>("select id from public.schema_migrations order by id")).map((row) => row.id);
  if (!REQUIRED_MIGRATIONS.every((id) => migrations.includes(id))) throw new TargetRefused("the database does not have the policy migrations");
  return { ref: STAGING_REF, shops: domains.length, last_migration: migrations[migrations.length - 1] };
}

const queryOf = (client: pg.Client): Query => async (sql, params = []) => (await client.query(sql, params)).rows;

/**
 * Work inside one read-only transaction, after the identity check; always rolled back. The transaction must report
 * transaction_read_only = on, so no statement in `work` can write.
 */
export async function withReadOnly<T>(client: pg.Client, work: (query: Query, identity: StagingIdentity) => Promise<T>): Promise<T> {
  const query = queryOf(client);
  await client.query("begin transaction read only");
  try {
    await client.query(`set local statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const [{ transaction_read_only: readOnly }] = await query<{ transaction_read_only: string }>("show transaction_read_only");
    if (readOnly !== "on") throw new TargetRefused("the transaction is not read-only");
    const identity = await verifyStagingIdentity(query);
    return await work(query, identity);
  } finally {
    await client.query("rollback").catch(() => {});
  }
}

/**
 * One operator write: the identity check, then the call as policy_operator (the only role granted EXECUTE on the ruleset
 * lifecycle functions, migration 0069; service_role is refused them), committed only if `work` succeeds. The switch is
 * SET LOCAL, so it ends with the transaction, and it is confirmed before `work` runs.
 */
export async function withOperatorRole<T>(client: pg.Client, work: (query: Query, identity: StagingIdentity) => Promise<T>): Promise<T> {
  const query = queryOf(client);
  await client.query("begin");
  try {
    await client.query(`set local statement_timeout = ${STATEMENT_TIMEOUT_MS}`);
    const identity = await verifyStagingIdentity(query);
    await client.query("set local role policy_operator");
    const [{ role }] = await query<{ role: string }>("select current_user as role");
    if (role !== OPERATOR_ROLE) throw new TargetRefused(`the transaction runs as ${role}, not ${OPERATOR_ROLE}`);
    const result = await work(query, identity);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  }
}
