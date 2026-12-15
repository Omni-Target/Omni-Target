import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { prepareLock } from "@/modules/policy/service";
import {
  AUTHORITY_SCHEMA, COMMAND_FLAGS, CommandRefused, corpusGate, FUNCTION_SQL, freshnessProblem, G2_GATES, grantProblems, lockContent, OPERATIONS,
  OPERATOR_FUNCTIONS, parseCommand, parseRecordRef, parseVersion, planOperation, SAMPLE_REPORT_SCHEMA, samePerson, sha256Text,
  type CorpusGate, type Operation, type PlanInput, type RecordRef, type ReviewedRuleset, type RulesetRow,
} from "./operator-core";

/**
 * Phase 6.5, task 6.5-6: the operator command's rules, offline. The ruleset is the committed draft meta v1; every
 * record, row and report here is synthetic. Nothing connects to a database or runs git.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const content = JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy/rulesets/meta/v1.json"), "utf8")) as Json;
const canonical = canonicalJson(content);
const SHA = sha256Hex(canonical);
const RULESET_COMMIT = "a".repeat(40);
const RECORD_COMMIT = "b".repeat(40);
const AUTHOR: string = content.approval.author;
const OWNER: string = content.approval.approver;
const SECOND = "chief executive (P22 second reviewer)";
const NOW = new Date("2027-01-10T00:00:00.000Z");
const ruleset: ReviewedRuleset = { path: "meta/v1.json", commit: RULESET_COMMIT, content, canonical, sha256: SHA };
const ref = (name: string): RecordRef => ({ path: `architecture/policy-approvals/${name}.json`, commit: RECORD_COMMIT, text: `architecture/policy-approvals/${name}.json@${RECORD_COMMIT}` });
const PASSING: CorpusGate = { passed: true, failures: [], measured: { cases: 682, unsafe: 0, over_restriction: 0, excess_constraint: 0, worst_area: { area: "alcohol", over_restriction: 0 } } };
const LIMITATIONS = "Known limitations of Meta ruleset v1 (synthetic test text).";

function record(operation: Operation, extra: Json = {}): Json {
  const base = {
    schema: AUTHORITY_SCHEMA, operation, channel: "meta", version: 1, ruleset_path: "meta/v1.json", ruleset_commit: RULESET_COMMIT,
    content_sha256: SHA, author: AUTHOR, rule_owner: OWNER, signed_by: OWNER, signed_at: "2027-01-09T12:00:00.000Z",
  };
  const byOperation: Record<Operation, Json> = {
    register: {},
    approve: {},
    activate: {
      second_reviewer: SECOND, limitations_statement: LIMITATIONS, limitations_statement_sha256: sha256Text(LIMITATIONS),
      gates: Object.fromEntries(G2_GATES.map((gate) => [gate, true])),
      evidence: { coverage_report: { path: "architecture/phase-6.5-coverage-report.md", sha256: "c".repeat(64) }, sample_report: { path: "evals/policy/sample-report.json", sha256: "d".repeat(64) } },
    },
    retire: { reason: "superseded by v2 (synthetic)" },
    review: {
      reviewer: AUTHOR, outcome: "no_change",
      sources: content.sources.map((s: Json) => ({ source_id: s.id, version_label: "unchanged (synthetic)", retrieved_at: "2027-01-08T00:00:00.000Z" })),
    },
  };
  return { ...base, ...byOperation[operation], ...extra };
}

function row(status: RulesetRow["status"], extra: Partial<RulesetRow> = {}): RulesetRow {
  return {
    id: 1, channel: "meta", version: 1, status, content_sha256: SHA, commit_sha: RULESET_COMMIT, path: "meta/v1.json", author: AUTHOR,
    approver: status === "draft" ? null : OWNER, approval_reference: status === "draft" ? null : ref("approve").text,
    oldest_source_review_at: null, ...extra,
  };
}

const SAMPLE_REPORT = { schema: SAMPLE_REPORT_SCHEMA, ruleset_sha256: SHA, stage: "measured", gate: { passed: true, failures: [] }, reconciliation: { disagreements: 2, reconciled: 2 } };
const EVIDENCE = { coverage_report: { sha256: "c".repeat(64) }, sample_report: { sha256: "d".repeat(64), json: SAMPLE_REPORT as unknown }, corpus: PASSING };

function input(operation: Operation, o: Partial<PlanInput> & { recordExtra?: Json } = {}): PlanInput {
  const { recordExtra, ...rest } = o;
  const defaults: Record<Operation, RulesetRow | null> = { register: null, approve: row("draft"), activate: row("approved"), retire: row("active"), review: row("active") };
  return {
    operation, actor: OWNER, confirm: SHA, channel: "meta", version: 1, ref: ref(operation), record: record(operation, recordExtra),
    recordMerged: true, ruleset, rulesetMerged: true, row: defaults[operation], hashTaken: false, corpus: PASSING, evidence: EVIDENCE, now: NOW,
    ...rest,
  };
}

const problems = (i: PlanInput) => {
  const plan = planOperation(i);
  return plan.ok ? [] : plan.problems;
};
const refusedWith = (i: PlanInput, pattern: RegExp) => {
  const found = problems(i);
  expect(found.some((p) => pattern.test(p)), JSON.stringify(found)).toBe(true);
};

describe("the command line: an allowlist of commands and flags", () => {
  const target = ["--env-file", ".env.local", "--expect-ref", "x"];
  const op = [...target, "--channel", "meta", "--version", "1", "--actor", OWNER, "--record", ref("approve").text, "--confirm", SHA];

  it("accepts only the listed commands, each with its own flags", () => {
    expect(Object.keys(COMMAND_FLAGS).sort()).toEqual(["activate", "approve", "lock", "register", "retire", "review", "status", "verify"]);
    expect(parseCommand(["status", ...target])).toMatchObject({ command: "status", execute: false });
    expect(parseCommand(["approve", ...op])).toMatchObject({ command: "approve", execute: false });
    expect(parseCommand(["approve", ...op, "--execute"]).execute).toBe(true);
  });

  it("refuses an unknown command, an unknown, missing, repeated or empty flag, and --execute outside an operation", () => {
    const refuse = (argv: string[], message: RegExp) => expect(() => parseCommand(argv)).toThrow(message);
    refuse([], /usage/);
    refuse(["activate_all", ...op], /usage/);
    refuse(["drop", ...target], /usage/);
    refuse(["__proto__", ...target], /usage/);
    refuse(["toString", ...target], /usage/);
    refuse(["status", ...target, "--sql", "select 1"], /unknown argument --sql/);
    refuse(["status", ...target, "--execute"], /unknown argument --execute/);
    refuse(["approve", ...op.slice(0, -2)], /--confirm is required/);
    refuse(["approve", ...op, "--actor", "someone"], /--actor given twice/);
    refuse(["approve", ...op, "--execute", "--execute"], /--execute given twice/);
    refuse(["approve", "--env-file", "--expect-ref", "x"], /--env-file needs a value/);
    expect(() => parseCommand([])).toThrow(CommandRefused);
  });

  it("takes a version only as a positive integer, and a record only as <policy-approvals path>@<full commit>", () => {
    expect([parseVersion("1"), parseVersion("0"), parseVersion("-1"), parseVersion("1.5"), parseVersion("01"), parseVersion(undefined)])
      .toEqual([1, undefined, undefined, undefined, undefined, undefined]);
    expect(parseRecordRef(ref("approve").text)).toEqual(ref("approve"));
    for (const bad of [undefined, "", `architecture/policy-approvals/x.json@${"b".repeat(39)}`, `architecture/x.json@${RECORD_COMMIT}`,
      `architecture/policy-approvals/../x.json@${RECORD_COMMIT}`, "architecture/policy-approvals/x.json@HEAD", "architecture/policy-approvals/x.json"]) {
      expect(parseRecordRef(bad), String(bad)).toHaveProperty("problem");
    }
  });
});

describe("each operation makes exactly one fixed call", () => {
  it("plans the five lifecycle functions with positional parameters only, one statement each, and no content in the summary", () => {
    expect([...OPERATOR_FUNCTIONS].sort()).toEqual(["policy_activate_ruleset", "policy_approve_ruleset", "policy_record_ruleset_review", "policy_register_ruleset", "policy_retire_ruleset"]);
    for (const operation of OPERATIONS) {
      const plan = planOperation(input(operation));
      if (!plan.ok) throw new Error(`${operation}: ${plan.problems.join("; ")}`);
      expect(plan.call.sql).toBe(FUNCTION_SQL[operation].sql);
      expect((plan.call.sql.match(/\$\d+/g) ?? []).length, operation).toBe(plan.call.params.length);
      expect(plan.call.sql).not.toMatch(/;/);
      expect(JSON.stringify(plan.call.summary)).not.toContain(canonical.slice(0, 60));
    }
  });

  it("records the reviewed file's author, the rule owner as approver and the record reference as the approval reference", () => {
    const register = planOperation(input("register"));
    const approve = planOperation(input("approve"));
    const activate = planOperation(input("activate"));
    const review = planOperation(input("review"));
    if (!register.ok || !approve.ok || !activate.ok || !review.ok) throw new Error("a plan was refused");
    expect(register.call.params).toEqual(["meta", 1, canonical, SHA, RULESET_COMMIT, "meta/v1.json", content.taxonomy.snapshot_sha256, AUTHOR]);
    expect(approve.call.params).toEqual(["meta", 1, SHA, OWNER, ref("approve").text]);
    expect(activate.call.params).toEqual(["meta", 1, SHA, RULESET_COMMIT, OWNER, LIMITATIONS]);
    expect(review.call.params.slice(0, 6)).toEqual(["meta", 1, SHA, AUTHOR, OWNER, ref("review").text]);
    expect(JSON.parse(review.call.params[6] as string)).toHaveLength(content.sources.length);
  });
});

describe("authority: a merged record signed by the rule owner, never the credential or the operator's word", () => {
  it("refuses without a merged record, with a malformed record or one for another operation or ruleset", () => {
    refusedWith(input("approve", { recordMerged: false }), /not on origin\/staging/);
    refusedWith(input("approve", { record: undefined }), /no authority record/);
    refusedWith(input("approve", { record: { ...record("approve"), schema: "something-else" } }), /authority record: schema/);
    refusedWith(input("approve", { record: { ...record("approve"), extra: true } }), /authority record/);
    refusedWith(input("approve", { record: record("activate") }), /for activate, not approve/);
    refusedWith(input("approve", { channel: "google" }), /not google v1/);
    refusedWith(input("approve", { version: 2 }), /not meta v2/);
    refusedWith(input("approve", { rulesetMerged: false }), /ruleset commit is not on origin\/staging/);
    refusedWith(input("approve", { ruleset: null }), /no ruleset file/);
  });

  it("lets only the rule owner act, and only on a record the rule owner signed", () => {
    refusedWith(input("approve", { actor: undefined }), /--actor is required/);
    refusedWith(input("approve", { actor: AUTHOR }), /not the authority record's rule owner/);
    refusedWith(input("approve", { actor: "service_role" }), /not the authority record's rule owner/);
    refusedWith(input("approve", { recordExtra: { signed_by: AUTHOR } }), /not signed by the rule owner/);
  });

  it("refuses self-approval, including a respelling of the author, and an approver the reviewed file does not name", () => {
    refusedWith(input("approve", { actor: AUTHOR, recordExtra: { rule_owner: AUTHOR, signed_by: AUTHOR } }), /self-approval/);
    const respelt = AUTHOR.toUpperCase().replace(/ /g, "  ");
    expect(samePerson(` ${respelt} `, AUTHOR)).toBe(true);
    refusedWith(input("approve", { actor: respelt, recordExtra: { rule_owner: respelt, signed_by: respelt } }), /self-approval/);
    refusedWith(input("approve", { actor: "someone else", recordExtra: { rule_owner: "someone else", signed_by: "someone else" } }), /not the reviewed file's approval.approver/);
    refusedWith(input("approve", { recordExtra: { author: "another author" } }), /not the reviewed file's approval.author/);
    refusedWith(input("approve", { ruleset: { ...ruleset, content: { ...content, approval: { ...content.approval, author_is_approver: true } } } }), /author_is_approver/);
  });

  it("refuses a hash mismatch between the confirmation, the record, the reviewed file and the database", () => {
    refusedWith(input("approve", { confirm: "e".repeat(64) }), /--confirm is not/);
    refusedWith(input("approve", { confirm: "not a hash" }), /--confirm must repeat/);
    refusedWith(input("approve", { recordExtra: { content_sha256: "e".repeat(64) } }), /hash mismatch|--confirm is not/);
    refusedWith(input("approve", { ruleset: { ...ruleset, sha256: "e".repeat(64) } }), /hash mismatch/);
    refusedWith(input("approve", { ruleset: { ...ruleset, canonical: `${canonical} ` } }), /hash mismatch: the canonical text/);
    refusedWith(input("approve", { row: row("draft", { content_sha256: "e".repeat(64) }) }), /hash mismatch: the registered ruleset/);
    refusedWith(input("approve", { row: row("draft", { commit_sha: "f".repeat(40) }) }), /commit is not/);
  });
});

describe("transitions", () => {
  it("registers only what is not registered, under no taken hash", () => {
    refusedWith(input("register", { row: row("draft") }), /already registered/);
    refusedWith(input("register", { hashTaken: true }), /already holds this content/);
  });

  it("approves only a draft, activates only an approved ruleset, retires only an approved or active one, reviews only those", () => {
    for (const status of ["approved", "active", "retired"] as const) refusedWith(input("approve", { row: row(status) }), new RegExp(`invalid transition: ${status} -> approved`));
    for (const status of ["draft", "active", "retired"] as const) refusedWith(input("activate", { row: row(status) }), new RegExp(`invalid transition: ${status} -> active`));
    for (const status of ["draft", "retired"] as const) refusedWith(input("retire", { row: row(status) }), new RegExp(`invalid transition: ${status} -> retired`));
    for (const status of ["draft", "retired"] as const) refusedWith(input("review", { row: row(status) }), /only an approved or active ruleset is reviewed/);
    for (const operation of ["approve", "activate", "retire", "review"] as const) refusedWith(input(operation, { row: null }), /is not registered/);
    expect(planOperation(input("retire", { row: row("approved") })).ok).toBe(true);
  });

  it("activates and retires only as the recorded approver", () => {
    refusedWith(input("activate", { row: row("approved", { approver: "another approver" }) }), /recorded approver/);
    refusedWith(input("retire", { row: row("active", { approver: "another approver" }) }), /recorded approver/);
  });
});

describe("approval and activation gates (G2)", () => {
  it("needs the corpus thresholds for approval and activation", () => {
    const failing: CorpusGate = { ...PASSING, passed: false, failures: ["1 unsafe corpus case(s)"] };
    refusedWith(input("approve", { corpus: failing }), /corpus gate: 1 unsafe/);
    refusedWith(input("approve", { corpus: undefined }), /corpus gate was not evaluated/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, corpus: failing } }), /corpus gate/);
  });

  it("needs every G2 gate stated true, a different second reviewer and the signed limitations statement", () => {
    const gates = record("activate").gates as Json;
    refusedWith(input("activate", { recordExtra: { gates: { ...gates, sample_thresholds_met: false } } }), /authority record: gates.sample_thresholds_met/);
    const missing = Object.fromEntries(Object.entries(gates).filter(([gate]) => gate !== "g1_approved_and_p22_completed"));
    refusedWith(input("activate", { recordExtra: { gates: missing } }), /authority record: gates/);
    refusedWith(input("activate", { recordExtra: { second_reviewer: OWNER } }), /second reviewer/);
    refusedWith(input("activate", { recordExtra: { second_reviewer: AUTHOR } }), /second reviewer/);
    refusedWith(input("activate", { recordExtra: { limitations_statement_sha256: "e".repeat(64) } }), /limitations statement does not hash/);
    refusedWith(input("activate", { recordExtra: { limitations_statement: "  " } }), /authority record: limitations_statement/);
  });

  it("needs the committed coverage report and a measured, passed, reconciled sample report on this ruleset", () => {
    refusedWith(input("activate", { evidence: undefined }), /G2 evidence was not read/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, coverage_report: null } }), /no coverage report/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, coverage_report: { sha256: "e".repeat(64) } } }), /coverage report does not hash/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, sample_report: null } }), /no sample report/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, sample_report: { sha256: "e".repeat(64), json: SAMPLE_REPORT } } }), /sample report does not hash/);
    const report = (json: Json) => input("activate", { evidence: { ...EVIDENCE, sample_report: { sha256: "d".repeat(64), json } } });
    refusedWith(report({ ...SAMPLE_REPORT, gate: { passed: false, failures: ["no product was sampled"] } }), /gate did not pass/);
    refusedWith(report({ ...SAMPLE_REPORT, stage: "nothing to review: the sample is empty" }), /not measured/);
    refusedWith(report({ ...SAMPLE_REPORT, ruleset_sha256: "e".repeat(64) }), /measured another ruleset/);
    refusedWith(report({ ...SAMPLE_REPORT, reconciliation: { disagreements: 3, reconciled: 2 } }), /not all reconciled/);
    refusedWith(report({ ...SAMPLE_REPORT, schema: "x" }), /is not omnitarget/);
  });

  it("refuses stale sources: the oldest review plus the hard limit", () => {
    refusedWith(input("activate", { now: new Date("2027-03-08T00:00:00.000Z") }), /stale/);
    const reviewed = row("approved", { oldest_source_review_at: "2027-03-01T00:00:00.000Z" });
    expect(planOperation(input("activate", { now: new Date("2027-03-08T00:00:00.000Z"), row: reviewed })).ok).toBe(true);
    expect(freshnessProblem(content, null, new Date("2027-03-07T22:14:53.099Z"))).toBeNull();
    expect(freshnessProblem(content, null, new Date("2027-03-07T22:14:53.100Z"))).toMatch(/stale/);
    expect(freshnessProblem({ ...content, freshness: {} }, null, NOW)).toMatch(/hard_limit_days/);
  });
});

describe("freshness reviews", () => {
  it("needs a reviewer other than the approving rule owner, and exactly the ruleset's sources, once each", () => {
    refusedWith(input("review", { recordExtra: { reviewer: OWNER } }), /self-approval/);
    const sources = record("review").sources as Json[];
    refusedWith(input("review", { recordExtra: { sources: sources.slice(1) } }), /not exactly the ruleset's sources/);
    refusedWith(input("review", { recordExtra: { sources: [...sources, sources[0]] } }), /more than once/);
    refusedWith(input("review", { recordExtra: { sources: [{ ...sources[0], retrieved_at: "2027-02-01T00:00:00.000Z" }, ...sources.slice(1)] } }), /in the future/);
    refusedWith(input("review", { recordExtra: { sources: [{ ...sources[0], extra: 1 }, ...sources.slice(1)] } }), /authority record: sources/);
    refusedWith(input("review", { recordExtra: { outcome: "approved" } }), /authority record: outcome/);
  });
});

describe("the corpus gate (P15)", () => {
  const report = (o: Json = {}) => ({
    total: 100,
    classes: { correctly_cleared: 0, correctly_constrained: 0, correctly_withheld: 0, false_clearance: 0, missing_constraint: 0, over_restriction: 0, excess_constraint: 0, ...o.classes },
    rates: { unsafe: 0, over_restriction: 0, excess_constraint: 0, correctly_constrained: 1, coverage: 1, ...o.rates },
    by_area: o.by_area ?? { alcohol: { cases: 50, expected_positive: 10, expected_constrained: 5, unsafe: 0, over_restriction: 0, excess_constraint: 0, correctly_constrained: 1 } },
  });

  it("passes at zero and fails on an unsafe case, over-restriction above 5% overall or 10% in an area, or excess constraints above 5%", () => {
    expect(corpusGate(report()).passed).toBe(true);
    expect(corpusGate(report({ classes: { missing_constraint: 1 } })).failures).toEqual(["1 unsafe corpus case(s)"]);
    expect(corpusGate(report({ rates: { over_restriction: 0.05 } })).passed).toBe(true);
    expect(corpusGate(report({ rates: { over_restriction: 0.051 } })).passed).toBe(false);
    expect(corpusGate(report({ rates: { excess_constraint: 0.06 } })).passed).toBe(false);
    const area = { cases: 10, expected_positive: 10, expected_constrained: 0, unsafe: 0, over_restriction: 0.11, excess_constraint: 0, correctly_constrained: 0 };
    expect(corpusGate(report({ by_area: { weapons: area } })).failures).toEqual(["corpus over-restriction in weapons 0.11 exceeds 10%"]);
    expect(corpusGate({ ...report(), total: 0 }).passed).toBe(false);
  });
});

describe("the lock and the grants", () => {
  it("writes a lock the assessment service accepts, in channel order", () => {
    const lock = lockContent([
      { channel: "tiktok", version: 1, path: "tiktok/v1.json", commit_sha: "1".repeat(40), content_sha256: "2".repeat(64) },
      { channel: "meta", version: 1, path: "meta/v1.json", commit_sha: RULESET_COMMIT, content_sha256: SHA },
    ]);
    expect(lock.activated.map((e) => e.channel)).toEqual(["meta", "tiktok"]);
    expect(lock.activated[0]).toEqual({ channel: "meta", version: 1, path: "meta/v1.json", commit_sha: RULESET_COMMIT, sha256: SHA });
    expect(prepareLock(lock).ok).toBe(true);
    expect(prepareLock(lockContent([]))).toEqual({ ok: true, entries: [] });
  });

  it("accepts only service_role EXECUTE on the five functions", () => {
    const rows = OPERATOR_FUNCTIONS.flatMap((fn) => ["anon", "authenticated", "service_role"].map((role) => ({ fn, role, execute: role === "service_role" })));
    expect(grantProblems(rows)).toEqual([]);
    expect(grantProblems(rows.map((r) => (r.role === "authenticated" && r.fn === "policy_activate_ruleset" ? { ...r, execute: true } : r))))
      .toEqual(["policy_activate_ruleset: authenticated may execute"]);
    expect(grantProblems(rows.filter((r) => r.role !== "anon"))).toHaveLength(5);
  });
});
