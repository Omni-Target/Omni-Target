/**
 * Real Postgres tests for the ruleset operator command (Phase 6.5, task 6.5-6): the command's plans, executed as the
 * command executes them (one fixed call, as policy_operator since 0069), against 0067/0068's lifecycle functions; the
 * database's own refusals when the command's checks are bypassed; the grants, exactly 0069's, and the command's refusal
 * when they are not; the lock the command prints; and the assessment
 * service's ruleset chain over the result. Each test uses its own isolated test channel (t_<tag>) with content derived
 * from meta v1 or v3 in this throwaway database only. The real Meta ruleset is never registered (one test offers the v3 draft's
 * text to the database and undoes it in the same transaction), and nothing here reaches
 * staging: staging.ts's target checks are covered offline (staging.test.ts). Every authority record is signed with
 * throwaway keys generated for this run (PR #104 remediation); the trust root naming them exists only in memory.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { prepareRegistry } from "@/modules/policy/registry";
import { NO_ACTIVATED_RULESETS, prepareLock, resolveRuleset, type PolicyGovernance } from "@/modules/policy/service";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { NAMESPACES, sshKeygenVerifier } from "./authority";
import { evidenceKey } from "./evidence-store";
import {
  AUTHORITY_SCHEMA, FUNCTION_SQL, G2_GATES, grantProblems, lockContent, META_ONLY_BASIS, META_ONLY_DECISION, OPERATOR_FUNCTIONS, planOperation, sha256Text,
  type CorpusGate, type MetaOnlyEvidence, type Operation, type PlannedCall, type RulesetRow,
} from "./operator-core";
import { chainRepository, executePlan, hashTaken, readActive, readGrants, readRulesetRow } from "./ruleset";
import { sampleSummary } from "./sample-summary";
import type { Query } from "./staging";
import { sampleReport, signerEntry, syntheticBody, testKeys, trustRootJson } from "./test-kit";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 4 });
afterAll(() => pool.end());
const q: Query = async (sql, params = []) => (await pool.query(sql, params)).rows;

/** One transaction as a role, as withOperatorRole runs the command's call (after its identity check, which is staging-only). */
async function asRole<T>(role: "policy_operator" | "service_role" | "authenticated" | "anon", work: (query: Query) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const result = await work(async (sql, params = []) => (await client.query(sql, params)).rows);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const execute = (call: PlannedCall) => asRole("policy_operator", (query) => executePlan(query, call));
const FUNCTIONS = [...OPERATOR_FUNCTIONS];
const raw = (operation: Operation, params: unknown[]): PlannedCall => ({ operation, fn: FUNCTION_SQL[operation].fn, sql: FUNCTION_SQL[operation].sql, params, summary: {} });

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const V1 = read("rulesets/meta/v1.json") as Json;
const V3 = read("rulesets/meta/v3.json") as Json;
const CHANNELS = read("rulesets/channels.json") as Json;
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
const AUTHOR: string = V1.approval.author;
const OWNER: string = V1.approval.approver;
const RULESET_COMMIT = "c".repeat(40);
const RECORD_COMMIT = "d".repeat(40);
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();
const PASSING: CorpusGate = {
  passed: true, failures: [], measured: { cases: 682, unsafe: 0, over_restriction: 0, excess_constraint: 0, over_restriction_cases: 0, excess_constraint_cases: 0, worst_area: null },
};
const LIMITATIONS = "Synthetic limitations statement for a test channel.";
const SECOND = "synthetic P22 second reviewer";
const REVIEWER = "synthetic source reviewer";

const kit = testKeys(["owner", "ceo", "reviewer", "intruder"] as const);
afterAll(() => kit.cleanup());
const TRUST = trustRootJson([
  signerEntry(OWNER, "rule-owner", ["rule_owner"], kit.keys.owner.publicKey),
  signerEntry(SECOND, "p22-reviewer", ["p22_second_reviewer"], kit.keys.ceo.publicKey),
  signerEntry(REVIEWER, "source-reviewer", ["source_reviewer"], kit.keys.reviewer.publicKey),
]);

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** A committed ruleset (v1 unless given) for an isolated test channel, as its version 1: sources retrieved `sourcesAgeDays` ago, register dates current. */
function testRuleset(sourcesAgeDays = 5, from: Json = V1) {
  const channel = `t_${tag()}`.slice(0, 32);
  const content = structuredClone(from);
  content.channel = channel;
  content.version = 1;
  const now = Date.now();
  const day = (days: number) => iso(now + days * DAY).slice(0, 10);
  const retrieved = iso(now - sourcesAgeDays * DAY);
  for (const source of content.sources) source.retrieved_at = retrieved;
  for (const rule of content.rules) for (const quote of rule.sources ?? []) quote.retrieved_at = retrieved;
  content.freshness.register_next_review = day(55);
  content.freshness.register_hard_limit = day(85);
  for (const entry of content.interpretation_register) {
    if (entry.next_review) entry.next_review = day(55);
    if (entry.hard_limit) entry.hard_limit = day(85);
  }
  const canonical = canonicalJson(content);
  const sha256 = sha256Hex(canonical);
  /** A complete sample report on this ruleset, with both reviews: its canonical bytes and public summary. */
  const report = sampleReport(syntheticBody({ contentSha256: sha256, channel, people: { ruleOwner: OWNER, secondReviewer: SECOND } }));
  const reportText = canonicalJson(report);
  const summary = sampleSummary(report, { channel, version: 1, contentSha256: sha256, ruleOwner: OWNER, secondReviewer: SECOND });
  if (!summary.ok) throw new Error(summary.problems.join("; "));
  return { channel, path: `${channel}/v1.json`, content, canonical, sha256, reportText, reportSha256: sha256Text(reportText), summary: summary.summary };
}
type TestRuleset = ReturnType<typeof testRuleset>;

function record(t: TestRuleset, operation: Operation, extra: Json = {}): Json {
  const base = {
    schema: AUTHORITY_SCHEMA, operation, channel: t.channel, version: 1, ruleset_path: t.path, ruleset_commit: RULESET_COMMIT,
    content_sha256: t.sha256, author: AUTHOR, rule_owner: OWNER, signed_at: iso(Date.now() - DAY), expires_at: iso(Date.now() + 20 * DAY),
  };
  const byOperation: Record<Operation, Json> = {
    register: {},
    approve: {},
    activate: {
      second_reviewer: SECOND, limitations_statement: LIMITATIONS, limitations_statement_sha256: sha256Text(LIMITATIONS),
      gates: Object.fromEntries(G2_GATES.map((gate) => [gate, true])),
      evidence: {
        coverage_report: { path: "architecture/test-coverage.md", sha256: "a".repeat(64) },
        sample_report: {
          schema: "omnitarget.policy.sample-report.v3", sha256: t.reportSha256, size: Buffer.byteLength(t.reportText, "utf8"),
          archive: { store: "r2", bucket: "omnitarget-policy-evidence", key: evidenceKey(t.reportSha256), envelope_schema: "omnitarget.policy.evidence-envelope.v1", envelope_sha256: "e".repeat(64), envelope_size: 9000 },
        },
        sample_summary: t.summary,
      },
    },
    retire: { reason: "synthetic retirement" },
    review: {
      reviewer: REVIEWER, outcome: "no_change",
      sources: t.content.sources.map((s: Json) => ({ source_id: s.id, version_label: "unchanged (synthetic)", retrieved_at: iso(Date.now() - DAY) })),
    },
  };
  return { ...base, ...byOperation[operation], ...extra };
}

/**
 * The command's plan for this test ruleset: its record and reviewed file as merged, the record signed by the rule owner's
 * test key (and a review co-signed by the source reviewer's), and the row read from this database.
 */
async function plan(t: TestRuleset, operation: Operation, o: { recordExtra?: Json; actor?: string; ownerKey?: "owner" | "intruder" | null; metaOnlyEvidence?: MetaOnlyEvidence } = {}) {
  const ref = { path: `architecture/policy-approvals/${t.channel}-${operation}.json`, commit: RECORD_COMMIT, text: `architecture/policy-approvals/${t.channel}-${operation}.json@${RECORD_COMMIT}` };
  const text = `${JSON.stringify(record(t, operation, o.recordExtra), null, 2)}\n`;
  const ownerKey = o.ownerKey === undefined ? "owner" : o.ownerKey;
  return planOperation({
    operation, actor: o.actor ?? OWNER, confirm: t.sha256, channel: t.channel, version: 1, ref,
    recordText: text, recordTextAtTip: text, recordMerged: true,
    signatures: {
      owner: ownerKey === null ? undefined : kit.sign(ownerKey, NAMESPACES.authority, text),
      reviewer: operation === "review" ? kit.sign("reviewer", NAMESPACES.source_review, text) : undefined,
    },
    trustRoot: TRUST, verify: sshKeygenVerifier,
    ruleset: { path: t.path, commit: RULESET_COMMIT, content: t.content, canonical: t.canonical, sha256: t.sha256 }, rulesetMerged: true,
    row: await readRulesetRow(q, t.channel, 1), hashTaken: await hashTaken(q, t.sha256), corpus: PASSING,
    evidence: { coverage_report: { sha256: "a".repeat(64) }, sample_report: { bytes: Buffer.from(t.reportText, "utf8") }, corpus: PASSING },
    metaOnlyEvidence: o.metaOnlyEvidence, now: new Date(),
  });
}

async function run(t: TestRuleset, operation: Operation, o: { recordExtra?: Json; metaOnlyEvidence?: MetaOnlyEvidence } = {}) {
  const p = await plan(t, operation, o);
  if (!p.ok) throw new Error(`${operation} refused: ${p.problems.join("; ")}`);
  return execute(p.call);
}

function governance(t: TestRuleset, lock: PolicyGovernance["lock"]): PolicyGovernance {
  return {
    registry: prepareRegistry({ ...CHANNELS, channels: [...CHANNELS.channels, { channel: t.channel, mode: "required", ruleset: t.path, meaning: "Test channel." }] }),
    taxonomy, lock, rulesetFile: (path) => (path === t.path ? t.content : undefined),
  };
}
const chain = (t: TestRuleset, lock: PolicyGovernance["lock"]) => resolveRuleset(t.channel, t.path, chainRepository(q), governance(t, lock));
const status = async (t: TestRuleset) => (await readRulesetRow(q, t.channel, 1))?.status ?? null;
const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error("not refused");
};

describe("the operator command's lifecycle (0067/0068 functions, as policy_operator since 0069)", () => {
  it("registers, approves, activates, reviews and retires a ruleset, one planned call each, and the service's chain resolves it once the lock names it", async () => {
    const t = testRuleset();
    await run(t, "register");
    expect(await readRulesetRow(q, t.channel, 1)).toMatchObject({ status: "draft", author: AUTHOR, approver: null, content_sha256: t.sha256, commit_sha: RULESET_COMMIT, path: t.path });

    await run(t, "approve");
    const approved = await readRulesetRow(q, t.channel, 1) as RulesetRow;
    expect(approved).toMatchObject({ status: "approved", approver: OWNER, approval_reference: `architecture/policy-approvals/${t.channel}-approve.json@${RECORD_COMMIT}` });
    expect((await chain(t, NO_ACTIVATED_RULESETS)).state.kind).toBe("missing");

    expect(await run(t, "activate")).toMatchObject({ channel: t.channel, status: "active", sha256: t.sha256 });
    // Active in the database, but the committed lock does not name it yet: the service refuses it (fail closed).
    const unlocked = await chain(t, NO_ACTIVATED_RULESETS);
    expect(unlocked.state).toMatchObject({ kind: "invalid", problems: expect.arrayContaining([`the lock names no activated ruleset ${t.channel} v1`]) });
    const lock = lockContent((await readActive(q)).filter((r) => r.channel === t.channel));
    expect(lock.activated).toEqual([{ channel: t.channel, version: 1, path: t.path, commit_sha: RULESET_COMMIT, sha256: t.sha256 }]);
    expect((await chain(t, prepareLock(lock))).state.kind).toBe("ready");

    const before = (await readRulesetRow(q, t.channel, 1))?.oldest_source_review_at as string;
    expect(Number(await run(t, "review"))).toBeGreaterThan(0);
    const after = (await readRulesetRow(q, t.channel, 1))?.oldest_source_review_at as string;
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));

    expect(await run(t, "retire")).toMatchObject({ status: "retired" });
    expect((await readActive(q)).some((r) => r.channel === t.channel)).toBe(false);
    expect((await chain(t, prepareLock(lock))).state.kind).toBe("missing");
    expect(await plan(t, "approve")).toMatchObject({ ok: false, problems: expect.arrayContaining(["invalid transition: retired -> approved"]) });
  });

  it("takes the Meta-only v3 draft's exact text: the database recomputes the engine's hash. Undone at once: nothing is registered", async () => {
    const canonical = canonicalJson(V3);
    const sha256 = sha256Hex(canonical);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("set local role policy_operator");
      const { sql } = raw("register", []);
      const params = (hash: string) => ["meta", 3, canonical, hash, RULESET_COMMIT, "meta/v3.json", V3.taxonomy.snapshot_sha256, AUTHOR];
      expect(Number((await client.query(sql, params(sha256))).rows[0].result)).toBeGreaterThan(0);
      await expect(client.query(sql, params("e".repeat(64)))).rejects.toThrow(/policy_ruleset_hash_mismatch/);
    } finally {
      await client.query("rollback");
      client.release();
    }
    expect(await hashTaken(q, sha256)).toBe(false);
  });

  it("takes a Meta-only ruleset (v3's content on a test channel) through register, approve and activate with no reviewed sample, under the same functions and checks", async () => {
    const t = testRuleset(5, V3);
    const documents = {
      source_register: V3.rules.map((r: Json) => `\`${r.id}\` ${r.sources.map((s: Json) => s.url).join(" ")}`).join("\n"),
      coverage_report: `Synthetic coverage report for ${t.sha256}`,
    };
    const activation = {
      second_reviewer: undefined, gates: undefined, basis: META_ONLY_BASIS, decision: META_ONLY_DECISION, independent_policy_review: "none",
      evidence: {
        source_register: { path: "architecture/test-register.md", sha256: sha256Text(documents.source_register) },
        coverage_report: { path: "architecture/test-coverage.md", sha256: sha256Text(documents.coverage_report) },
      },
    };
    const metaOnly = { recordExtra: activation, metaOnlyEvidence: { ...documents, corpus: PASSING } };
    await run(t, "register");
    expect(await plan(t, "activate", metaOnly)).toMatchObject({ ok: false, problems: expect.arrayContaining(["invalid transition: draft -> active"]) });
    await run(t, "approve");
    expect(await plan(t, "activate", { ...metaOnly, ownerKey: null })).toMatchObject({ ok: false, problems: [expect.stringMatching(/rule owner signature: no signature/)] });
    expect(await status(t)).toBe("approved");
    expect(await run(t, "activate", metaOnly)).toMatchObject({ channel: t.channel, status: "active", sha256: t.sha256 });
    const [stored] = await q<{ limitations_statement: string }>("select limitations_statement from public.policy_rulesets where channel = $1", [t.channel]);
    expect(stored.limitations_statement).toBe(LIMITATIONS);
    // Active, but the service still refuses it until the committed lock names it.
    expect((await chain(t, NO_ACTIVATED_RULESETS)).state.kind).toBe("invalid");
    expect((await chain(t, prepareLock(lockContent((await readActive(q)).filter((r) => r.channel === t.channel))))).state.kind).toBe("ready");
    await run(t, "retire");
  });

  it("plans nothing for an invalid transition, another actor, a hash mismatch or a stale ruleset, and the database stays unchanged", async () => {
    const t = testRuleset();
    expect(await plan(t, "approve")).toMatchObject({ ok: false, problems: expect.arrayContaining([`${t.channel} v1 is not registered`]) });
    await run(t, "register");
    expect(await plan(t, "register")).toMatchObject({ ok: false, problems: expect.arrayContaining(["invalid transition: " + t.channel + " v1 is already registered (draft)"]) });
    expect(await plan(t, "activate")).toMatchObject({ ok: false, problems: expect.arrayContaining(["invalid transition: draft -> active"]) });
    expect(await plan(t, "approve", { actor: AUTHOR })).toMatchObject({ ok: false });
    expect(await plan(t, "approve", { recordExtra: { content_sha256: "e".repeat(64) } })).toMatchObject({ ok: false });
    expect(await plan(t, "approve", { ownerKey: null })).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringMatching(/rule owner signature: no signature/)]) });
    expect(await plan(t, "approve", { ownerKey: "intruder" })).toMatchObject({ ok: false, problems: expect.arrayContaining([expect.stringMatching(/the signature is not rule_owner/)]) });
    expect(await status(t)).toBe("draft");

    const stale = testRuleset(120);
    await run(stale, "register");
    await run(stale, "approve");
    const refused = await plan(stale, "activate");
    expect(refused.ok).toBe(false);
    expect(refused.ok ? [] : refused.problems.join("; ")).toMatch(/stale/);
  });
});

describe("the database refuses on its own when the command's checks are bypassed", () => {
  it("keeps self-approval, hash, transition, approver, commit, review and freshness checks", async () => {
    const t = testRuleset();
    const sha = t.sha256;
    expect(await refusal(execute(raw("register", [t.channel, 1, t.canonical, "e".repeat(64), RULESET_COMMIT, t.path, t.content.taxonomy.snapshot_sha256, AUTHOR]))))
      .toBe("refused by the database: policy_ruleset_hash_mismatch");
    await run(t, "register");
    expect(await refusal(execute(raw("activate", [t.channel, 1, sha, RULESET_COMMIT, OWNER, LIMITATIONS])))).toBe("refused by the database: policy_ruleset_invalid_transition");
    expect(await refusal(execute(raw("approve", [t.channel, 1, sha, AUTHOR, "x"])))).toBe("refused by the database: policy_ruleset_self_approval");
    expect(await refusal(execute(raw("approve", [t.channel, 1, sha, ` ${AUTHOR} `, "x"])))).toBe("refused by the database: policy_ruleset_self_approval");
    expect(await refusal(execute(raw("approve", [t.channel, 1, "e".repeat(64), OWNER, "x"])))).toBe("refused by the database: policy_ruleset_hash_mismatch");
    expect(await refusal(execute(raw("review", [t.channel, 1, sha, AUTHOR, OWNER, "x", "[]", "no_change"])))).toBe("refused by the database: policy_ruleset_not_reviewable");
    await run(t, "approve");
    expect(await refusal(execute(raw("activate", [t.channel, 1, sha, RULESET_COMMIT, "someone else", LIMITATIONS])))).toBe("refused by the database: policy_ruleset_approver_mismatch");
    expect(await refusal(execute(raw("activate", [t.channel, 1, sha, "f".repeat(40), OWNER, LIMITATIONS])))).toBe("refused by the database: policy_ruleset_commit_mismatch");
    const sources = record(t, "review").sources as Json[];
    expect(await refusal(execute(raw("review", [t.channel, 1, sha, OWNER, OWNER, "x", JSON.stringify(sources), "no_change"])))).toBe("refused by the database: policy_review_self_approval");
    expect(await refusal(execute(raw("review", [t.channel, 1, sha, AUTHOR, OWNER, "x", JSON.stringify(sources.slice(1)), "no_change"])))).toBe("refused by the database: policy_review_sources_mismatch");
    expect(await status(t)).toBe("approved");

    // The stored content and its hash are immutable, even to the database owner.
    expect(await refusal(q("update public.policy_rulesets set commit_sha = $2 where channel = $1", [t.channel, "f".repeat(40)]))).toMatch(/policy_ruleset_content_immutable/);
    expect(await refusal(q("delete from public.policy_rulesets where channel = $1", [t.channel]))).toMatch(/policy_ruleset_not_deletable/);

    const stale = testRuleset(120);
    await run(stale, "register");
    await run(stale, "approve");
    expect(await refusal(execute(raw("activate", [stale.channel, 1, stale.sha256, RULESET_COMMIT, OWNER, LIMITATIONS])))).toBe("refused by the database: policy_ruleset_stale");
  });

  it("grants the five functions to policy_operator only (0069): service_role and the application roles are refused by permission, never by policy", async () => {
    // The command's own verification, read as the command reads it: in the read-only transaction and as policy_operator.
    expect(grantProblems(await readGrants(q))).toEqual([]);
    expect(grantProblems(await asRole("policy_operator", readGrants))).toEqual([]);
    const grants = await readGrants(q);
    expect(grants.acl).toEqual(FUNCTIONS.map((fn) => ({ fn, grantee: "policy_operator", privilege: "EXECUTE", grantable: false })).sort((a, b) => a.fn.localeCompare(b.fn)));
    expect(grants.roles.filter((r) => r.execute).map((r) => r.role)).toEqual(FUNCTIONS.map(() => "policy_operator"));
    const t = testRuleset();
    for (const role of ["service_role", "authenticated", "anon"] as const) {
      const message = await refusal(asRole(role, (query) => executePlan(query, raw("register", [t.channel, 1, t.canonical, t.sha256, RULESET_COMMIT, t.path, t.content.taxonomy.snapshot_sha256, AUTHOR]))));
      expect(message, role).toBe("refused by the database: SQLSTATE 42501");
    }
    expect(await status(t)).toBeNull();
  });

  it("refuses before any call when the grants are not 0069's: the rollback's 0068 state, read in a transaction that is undone", async () => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(readFileSync(join(process.cwd(), "supabase/migrations/0069_policy_operator_role.down.sql"), "utf8"));
      const query: Query = async (sql, params = []) => (await client.query(sql, params)).rows;
      const problems = grantProblems(await readGrants(query));
      for (const fn of FUNCTIONS) {
        expect(problems).toEqual(expect.arrayContaining([
          `${fn}: the role policy_operator does not exist (0069 is not applied)`,
          `${fn}: service_role may execute`,
          `${fn}: service_role holds EXECUTE; only the owner and policy_operator may`,
        ]));
      }
      // And the command's role switch fails closed: the role is gone.
      await expect(client.query("set local role policy_operator")).rejects.toThrow(/role "policy_operator" does not exist/);
    } finally {
      await client.query("rollback").catch(() => {});
      client.release();
    }
    expect(grantProblems(await readGrants(q))).toEqual([]);
  });
});
