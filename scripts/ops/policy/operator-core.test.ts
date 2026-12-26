import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { evaluateCorpus, registryAt, type CorpusFile } from "@/modules/policy/corpus/harness";
import { loadRuleset } from "@/modules/policy/ruleset";
import { prepareLock } from "@/modules/policy/service";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { NAMESPACES, parseTrustRoot, sshKeygenVerifier, TRUST_ROOT_PATH, type Namespace } from "./authority";
import {
  API_ROLES, AUTHORITY_SCHEMA, authenticateOperator, CHALLENGE_WINDOW_MS, checkAuthority, COMMAND_FLAGS, CommandRefused, corpusGate, CORPUS_STATEMENT, FUNCTION_SQL, freshnessProblem, G2_GATES,
  g1Problems, GRANT_ROLES, grantProblems, lockContent, META_ONLY_BASIS, META_ONLY_DECISION, metaOnlyProblems, OPERATIONS, OPERATOR_FUNCTIONS, OPERATOR_ROLE, OPERATOR_STATEMENT_SCHEMA, operatorStatement, operatorStatementText, parseCommand,
  parseRecordRef, parseVersion, planOperation, PUBLIC_GRANTEE, samePerson, sampleReportFlagProblem, sha256Text, signaturePaths,
  type AclEntry, type AuthorityRecord, type CorpusGate, type GrantRow, type Grants, type MetaOnlyEvidence, type Operation, type PlanInput, type RecordRef, type ReviewedRuleset, type RulesetRow,
} from "./operator-core";
import { evidenceKey } from "./evidence-store";
import { sampleSummary, type SampleSummary } from "./sample-summary";
import { sampleReport, signerEntry, syntheticBody, testKeys, trustRootJson } from "./test-kit";

/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the operator command's rules, offline. The ruleset is the committed draft
 * meta v1; every record, row, report, person and key here is synthetic, and the keys are generated for this run and
 * removed after it. Signatures are real (ssh-keygen -Y sign and verify). Nothing connects to a database or runs git.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const content = JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy/rulesets/meta/v1.json"), "utf8")) as Json;
const canonical = canonicalJson(content);
const SHA = sha256Hex(canonical);
const RULESET_COMMIT = "a".repeat(40);
const RECORD_COMMIT = "b".repeat(40);
const AUTHOR: string = content.approval.author;
const OWNER: string = content.approval.approver;
const SECOND = "chief executive (synthetic P22 second reviewer)";
const REVIEWER = "source reviewer (synthetic)";
const NOW = new Date("2027-01-10T00:00:00.000Z");
const SIGNED_AT = "2027-01-09T12:00:00.000Z";
const EXPIRES_AT = "2027-02-08T12:00:00.000Z";
const LIMITATIONS = "Known limitations of Meta ruleset v1 (synthetic test text).";
const ruleset: ReviewedRuleset = { path: "meta/v1.json", commit: RULESET_COMMIT, content, canonical, sha256: SHA };
const ref = (name: string): RecordRef => ({ path: `architecture/policy-approvals/${name}.json`, commit: RECORD_COMMIT, text: `architecture/policy-approvals/${name}.json@${RECORD_COMMIT}` });
const PASSING: CorpusGate = {
  passed: true, failures: [],
  measured: { cases: 682, unsafe: 0, over_restriction: 0, excess_constraint: 0, over_restriction_cases: 0, excess_constraint_cases: 0, worst_area: { area: "alcohol", over_restriction: 0 } },
};

// ------------------------------------------------------------------------------------------- keys and the trust root

const kit = testKeys(["owner", "ceo", "reviewer", "intruder"] as const);
afterAll(() => kit.cleanup());
type KeyName = "owner" | "ceo" | "reviewer" | "intruder";
const made = new Map<string, string>();
/** A real signature with a test key; the same text signed twice gives the same (cached) signature. */
const sign = (name: KeyName, namespace: Namespace, message: string) => {
  const key = `${name}\u0000${namespace}\u0000${message}`;
  if (!made.has(key)) made.set(key, kit.sign(name, namespace, message));
  return made.get(key) as string;
};
/** The rule owner (the reviewed file's approver) holds the owner key; P22 and the source reviewer hold their own. */
const trustJson = (ruleOwner = OWNER, o: { p22?: boolean } = {}) => trustRootJson([
  signerEntry(ruleOwner, "rule-owner", ["rule_owner"], kit.keys.owner.publicKey),
  ...(o.p22 === false ? [] : [signerEntry(SECOND, "p22-reviewer", ["p22_second_reviewer"], kit.keys.ceo.publicKey)]),
  signerEntry(REVIEWER, "source-reviewer", ["source_reviewer"], kit.keys.reviewer.publicKey),
]);
const TRUST_JSON = trustJson();
const TRUST = (() => {
  const parsed = parseTrustRoot(TRUST_JSON);
  if (!parsed.ok) throw new Error(parsed.problems.join("; "));
  return parsed.root;
})();
const OWNER_KEY = TRUST.signers.find((s) => s.person === OWNER)?.fingerprint;

// ------------------------------------------------------------------------------------------------- the G2 evidence

const SAMPLE_REPORT = sampleReport(syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: SECOND } }));
/** The private report file's exact bytes: canonical JSON, as sample.ts report writes it and sample.ts fetch restores it. */
const reportText = (json: unknown) => canonicalJson(JSON.parse(JSON.stringify(json)));
const COVERAGE = { path: "architecture/phase-6.5-coverage-report.md", sha256: "c".repeat(64) };
/** What the record signs of a report: its plaintext's schema, SHA-256 and size, and where its envelope is archived. */
const archivedReport = (text: string) => ({
  schema: "omnitarget.policy.sample-report.v3", sha256: sha256Text(text), size: Buffer.byteLength(text, "utf8"),
  archive: { store: "r2", bucket: "omnitarget-policy-evidence", key: evidenceKey(sha256Text(text)), envelope_schema: "omnitarget.policy.evidence-envelope.v1", envelope_sha256: "d".repeat(64), envelope_size: 9000 },
});
const summaryOf = (json: unknown): SampleSummary | null => {
  const r = sampleSummary(json, { channel: "meta", version: 1, contentSha256: SHA, ruleOwner: OWNER, secondReviewer: SECOND });
  return r.ok ? r.summary : null;
};
const SUMMARY = summaryOf(SAMPLE_REPORT) as SampleSummary;
const REPORT_TEXT = reportText(SAMPLE_REPORT);
const EVIDENCE = { coverage_report: { sha256: COVERAGE.sha256 }, sample_report: { bytes: Buffer.from(REPORT_TEXT, "utf8") }, corpus: PASSING };

// ------------------------------------------------------------------------------------------------------ the records

function record(operation: Operation, extra: Json = {}): Json {
  const base = {
    schema: AUTHORITY_SCHEMA, operation, channel: "meta", version: 1, ruleset_path: "meta/v1.json", ruleset_commit: RULESET_COMMIT,
    content_sha256: SHA, author: AUTHOR, rule_owner: OWNER, signed_at: SIGNED_AT, expires_at: EXPIRES_AT,
  };
  const byOperation: Record<Operation, Json> = {
    register: {},
    approve: {},
    activate: {
      second_reviewer: SECOND, limitations_statement: LIMITATIONS, limitations_statement_sha256: sha256Text(LIMITATIONS),
      gates: Object.fromEntries(G2_GATES.map((gate) => [gate, true])),
      evidence: { coverage_report: COVERAGE, sample_report: archivedReport(REPORT_TEXT), sample_summary: SUMMARY },
    },
    retire: { reason: "superseded by v2 (synthetic)" },
    review: {
      reviewer: REVIEWER, outcome: "no_change",
      sources: content.sources.map((s: Json) => ({ source_id: s.id, version_label: "unchanged (synthetic)", retrieved_at: "2027-01-08T00:00:00.000Z" })),
    },
  };
  return { ...base, ...byOperation[operation], ...extra };
}
/** A record file's exact committed bytes: what the rule owner signs. */
const recordText = (json: Json) => `${JSON.stringify(json, null, 2)}\n`;

function row(status: RulesetRow["status"], extra: Partial<RulesetRow> = {}): RulesetRow {
  return {
    id: 1, channel: "meta", version: 1, status, content_sha256: SHA, commit_sha: RULESET_COMMIT, path: "meta/v1.json", author: AUTHOR,
    approver: status === "draft" ? null : OWNER, approval_reference: status === "draft" ? null : ref("approve").text,
    oldest_source_review_at: null, ...extra,
  };
}

type Inputs = Partial<PlanInput> & { recordExtra?: Json; recordJson?: Json; ownerKey?: KeyName | null; reviewerKey?: KeyName | null };

/** A complete plan input: a merged record, unchanged on the tip, signed by the owner key (and the reviewer key for a review). */
function input(operation: Operation, o: Inputs = {}): PlanInput {
  const { recordExtra, recordJson, ownerKey = "owner", reviewerKey = "reviewer", ...rest } = o;
  const text = recordText(recordJson ?? record(operation, recordExtra));
  const defaults: Record<Operation, RulesetRow | null> = { register: null, approve: row("draft"), activate: row("approved"), retire: row("active"), review: row("active") };
  return {
    operation, actor: OWNER, confirm: SHA, channel: "meta", version: 1, ref: ref(operation),
    recordText: text, recordTextAtTip: text, recordMerged: true,
    signatures: {
      owner: ownerKey === null ? undefined : sign(ownerKey, NAMESPACES.authority, text),
      reviewer: operation === "review" && reviewerKey !== null ? sign(reviewerKey, NAMESPACES.source_review, text) : undefined,
    },
    trustRoot: TRUST_JSON, verify: sshKeygenVerifier, now: NOW,
    ruleset, rulesetMerged: true, row: defaults[operation], hashTaken: false, corpus: PASSING, evidence: EVIDENCE,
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
    const execute = parseCommand(["approve", ...op, "--execute", "--signing-key", "/keys/rule-owner.pub"]);
    expect(execute.execute).toBe(true);
    expect(execute.flags.get("--signing-key")).toBe("/keys/rule-owner.pub");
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

  it("executes only with the rule owner's signing key named, and takes the key only to execute", () => {
    const refuse = (argv: string[], message: RegExp) => expect(() => parseCommand(argv)).toThrow(message);
    refuse(["approve", ...op, "--execute"], /--execute needs --signing-key/);
    refuse(["approve", ...op, "--signing-key", "/keys/rule-owner.pub"], /--signing-key is used only with --execute/);
    refuse(["approve", ...op, "--execute", "--signing-key", "a", "--signing-key", "b"], /--signing-key given twice/);
    refuse(["status", ...target, "--signing-key", "/keys/rule-owner.pub"], /unknown argument --signing-key/);
  });

  it("takes the private sample report's local copy for activation only", () => {
    const refuse = (argv: string[], message: RegExp) => expect(() => parseCommand(argv)).toThrow(message);
    const activate = ["activate", ...op];
    // Which activation needs it depends on the record, read after the command line (sampleReportFlagProblem).
    expect(parseCommand(activate).flags.has("--sample-report")).toBe(false);
    expect(parseCommand([...activate, "--sample-report", "evals/policy/.local/run/fetched-sample-report.json"]).flags.get("--sample-report")).toBe("evals/policy/.local/run/fetched-sample-report.json");
    refuse(["approve", ...op, "--sample-report", "x"], /unknown argument --sample-report/);
  });

  it("takes a version only as a positive integer, and a record only as <policy-approvals path>@<full commit>", () => {
    expect([parseVersion("1"), parseVersion("0"), parseVersion("-1"), parseVersion("1.5"), parseVersion("01"), parseVersion(undefined)])
      .toEqual([1, undefined, undefined, undefined, undefined, undefined]);
    expect(parseRecordRef(ref("approve").text)).toEqual(ref("approve"));
    for (const bad of [undefined, "", `architecture/policy-approvals/x.json@${"b".repeat(39)}`, `architecture/x.json@${RECORD_COMMIT}`,
      `architecture/policy-approvals/../x.json@${RECORD_COMMIT}`, "architecture/policy-approvals/x.json@HEAD", "architecture/policy-approvals/x.json",
      `architecture/policy-approvals/x.json.sig@${RECORD_COMMIT}`]) {
      expect(parseRecordRef(bad), String(bad)).toHaveProperty("problem");
    }
    expect(signaturePaths("architecture/policy-approvals/x.json")).toEqual({ owner: "architecture/policy-approvals/x.json.sig", reviewer: "architecture/policy-approvals/x.json.reviewer.sig" });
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
      expect(plan.call.summary).toMatchObject({ authorised_by: { person: OWNER, key: OWNER_KEY, hardware_backed: false }, valid_until: EXPIRES_AT });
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
    expect(review.call.params.slice(0, 6)).toEqual(["meta", 1, SHA, REVIEWER, OWNER, ref("review").text]);
    expect(JSON.parse(review.call.params[6] as string)).toHaveLength(content.sources.length);
  });
});

describe("authority: the rule owner's signature over the exact record, never a name, a merge or a credential", () => {
  it("refuses every operation under a trust root that lists no key, and under the committed one when another key signed", () => {
    const committed = JSON.parse(readFileSync(join(process.cwd(), TRUST_ROOT_PATH), "utf8"));
    for (const operation of OPERATIONS) {
      refusedWith(input(operation, { trustRoot: { ...committed, signers: [] } }), /the trust root names no key for rule_owner product owner; the owner must provision it/);
      refusedWith(input(operation, { trustRoot: committed }), /rule owner signature: the signature is not rule_owner product owner's/);
    }
    refusedWith(input("approve", { trustRoot: undefined }), /no trust root at architecture\/policy-approvals\/trusted-signers.json on origin\/staging/);
    refusedWith(input("approve", { trustRoot: { ...TRUST_JSON, signers: [...TRUST_JSON.signers, TRUST_JSON.signers[0]] } }), /trust root:/);
  });

  it("refuses a record that names the rule owner, or carries signed_by, without the rule owner's signature", () => {
    refusedWith(input("approve", { recordExtra: { signed_by: OWNER } }), /authority record: \(root\)/);
    refusedWith(input("approve", { ownerKey: null }), /the authority record's rule owner signature: no signature/);
    for (const forged of [OWNER, `signed: ${OWNER}`, "-----BEGIN SSH SIGNATURE-----\nnot-a-signature\n-----END SSH SIGNATURE-----\n"]) {
      refusedWith(input("approve", { signatures: { owner: forged, reviewer: undefined } }), /rule owner signature: the signature is not rule_owner product owner's/);
    }
    const v1 = record("approve", { schema: "omnitarget.policy.ruleset-authority.v1", signed_by: OWNER });
    delete v1.expires_at;
    refusedWith(input("approve", { recordJson: v1 }), /authority record: schema/);
  });

  it("refuses a signature from an untrusted key, and from a trusted key of another person or role", () => {
    refusedWith(input("approve", { ownerKey: "intruder" }), /rule owner signature: the signature is not rule_owner product owner's: it does not verify/);
    refusedWith(input("approve", { ownerKey: "ceo" }), /the signature is not rule_owner product owner's/);
    refusedWith(input("approve", { ownerKey: "reviewer" }), /the signature is not rule_owner product owner's/);
    // Someone else, signing a record that names them as rule owner with their own (trusted, P22) key: no rule_owner key is theirs.
    refusedWith(input("approve", { actor: SECOND, recordExtra: { rule_owner: SECOND }, ownerKey: "ceo" }), /names no key for rule_owner chief executive/);
    // The trust root's spelling is exact: a respelling of the rule owner has no key.
    refusedWith(input("approve", { actor: "Product Owner", recordExtra: { rule_owner: "Product Owner" } }), /names no key for rule_owner Product Owner/);
  });

  it("refuses the rule owner's valid signature over another record, another ruleset, or the same record in other bytes or another namespace", () => {
    const approveText = recordText(record("approve"));
    const ownerSignature = sign("owner", NAMESPACES.authority, approveText);
    const reuse = (json: Json, o: Inputs = {}) => {
      const text = recordText(json);
      return input(json.operation, { recordText: text, recordTextAtTip: text, signatures: { owner: ownerSignature, reviewer: undefined }, ...o });
    };
    const mismatch = /rule owner signature: the signature is not rule_owner product owner's/;
    refusedWith(reuse(record("approve", { ruleset_commit: "f".repeat(40) })), mismatch);
    refusedWith(reuse(record("approve", { content_sha256: "e".repeat(64) }), { confirm: "e".repeat(64) }), mismatch);
    refusedWith(reuse(record("approve", { version: 2, ruleset_path: "meta/v2.json" }), { version: 2 }), mismatch);
    refusedWith(reuse(record("approve", { expires_at: "2027-02-01T00:00:00.000Z" })), mismatch);
    refusedWith(reuse(record("retire")), mismatch);
    refusedWith(reuse(record("register")), mismatch);
    const compact = `${JSON.stringify(record("approve"))}\n`;
    refusedWith(input("approve", { recordText: compact, recordTextAtTip: compact, signatures: { owner: ownerSignature, reviewer: undefined } }), mismatch);
    for (const namespace of [NAMESPACES.operator, NAMESPACES.source_review]) {
      refusedWith(input("approve", { signatures: { owner: sign("owner", namespace, approveText), reviewer: undefined } }), mismatch);
    }
    // A correctly signed record authorises only its own operation and ruleset.
    refusedWith(input("activate", { recordJson: record("approve") }), /the authority record is for approve, not activate/);
    refusedWith(input("approve", { channel: "google" }), /not google v1/);
  });

  it("a merge or a GitHub approval is not authority: an unsigned merged record, a withdrawn, changed, expired or unmerged one is refused", () => {
    refusedWith(input("approve", { ownerKey: null, recordMerged: true }), /rule owner signature: no signature/);
    refusedWith(input("approve", { recordMerged: false }), /not on origin\/staging/);
    refusedWith(input("approve", { recordText: undefined }), /no authority record at architecture\/policy-approvals\/approve.json@b{40}/);
    refusedWith(input("approve", { recordTextAtTip: undefined }), /withdrawn or changed/);
    refusedWith(input("approve", { recordTextAtTip: recordText(record("approve", { expires_at: "2027-01-20T00:00:00.000Z" })) }), /withdrawn or changed/);
    refusedWith(input("approve", { now: new Date(EXPIRES_AT) }), /expired at 2027-02-08T12:00:00.000Z/);
    refusedWith(input("approve", { recordExtra: { expires_at: "2027-02-08T12:00:00.001Z" } }), /valid for more than 30 days/);
    refusedWith(input("approve", { recordExtra: { expires_at: SIGNED_AT } }), /expires before it is signed/);
    refusedWith(input("approve", { recordExtra: { signed_at: "2027-01-10T00:06:00.000Z", expires_at: "2027-01-20T00:00:00.000Z" } }), /signed in the future/);
    refusedWith(input("approve", { recordExtra: { expires_at: undefined } }), /authority record: expires_at/);
    expect(planOperation(input("approve", { now: new Date(Date.parse(EXPIRES_AT) - 1) })).ok).toBe(true);
  });

  it("a freshness review also needs the source reviewer's co-signature, which the rule owner can never give; no other operation takes one", () => {
    expect(planOperation(input("review")).ok).toBe(true);
    refusedWith(input("review", { reviewerKey: null }), /source reviewer signature: no signature/);
    refusedWith(input("review", { reviewerKey: "intruder" }), /source reviewer signature: the signature is not source_reviewer source reviewer/);
    refusedWith(input("review", { reviewerKey: "owner" }), /source reviewer signature: the signature is not/);
    refusedWith(input("review", { recordExtra: { reviewer: SECOND } }), /names no key for source_reviewer chief executive/);
    refusedWith(input("review", { recordExtra: { reviewer: OWNER } }), /names no key for source_reviewer product owner/);
    const text = recordText(record("approve"));
    refusedWith(input("approve", { signatures: { owner: sign("owner", NAMESPACES.authority, text), reviewer: sign("reviewer", NAMESPACES.source_review, text) } }), /co-signature belongs only to a freshness review/);
  });

  it("a service-role credential alone authorises nothing: with every database fact in order, no owner signature means no call", () => {
    for (const operation of OPERATIONS) refusedWith(input(operation, { ownerKey: null }), /rule owner signature: no signature/);
    const checked = checkAuthority(input("approve"));
    expect(checked.ok && checked.owner.fingerprint).toBe(OWNER_KEY);
  });
});

describe("the operator: authenticated at --execute by the rule owner's key, never by --actor", () => {
  const approved = () => {
    const i = input("approve");
    const plan = planOperation(i);
    if (!plan.ok) throw new Error(plan.problems.join("; "));
    return { i, plan };
  };
  const { i, plan } = approved();
  const challenge = (o: { stagingHead?: string; databaseRef?: string; issuedAt?: Date; nonce?: string } = {}) => operatorStatement({
    call: plan.call, record: plan.record, ref: i.ref, recordText: i.recordText as string,
    stagingHead: o.stagingHead ?? "d".repeat(40), databaseRef: o.databaseRef ?? "synthetic-database-ref", issuedAt: o.issuedAt ?? NOW, nonce: o.nonce ?? "0".repeat(32),
  });
  /** `signature`: omitted, the rule owner's over `statement`; null, none at all. */
  const authenticate = (statement = challenge(), signature: string | null = sign("owner", NAMESPACES.operator, operatorStatementText(statement)), now = NOW) =>
    authenticateOperator({ trust: plan.trust, record: plan.record, statement, signature: signature ?? undefined, verify: sshKeygenVerifier, now });
  const refused = (result: ReturnType<typeof authenticate>, pattern: RegExp) => {
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problems.some((p) => pattern.test(p)), JSON.stringify(result.problems)).toBe(true);
  };

  it("binds the call, the record and its bytes, the ruleset, the staging head, the database, the time and a nonce", () => {
    expect(challenge()).toEqual({
      schema: OPERATOR_STATEMENT_SCHEMA, operator: OWNER, operation: "approve", function: "policy_approve_ruleset", channel: "meta", version: 1,
      content_sha256: SHA, ruleset_commit: RULESET_COMMIT, record: ref("approve").text, record_sha256: sha256Text(i.recordText as string),
      staging_head: "d".repeat(40), database_ref: "synthetic-database-ref", issued_at: NOW.toISOString(), nonce: "0".repeat(32),
    });
    const ok = authenticate();
    expect(ok.ok && ok.signer.person).toBe(OWNER);
  });

  it("refuses an untrusted key, another person's or role's key, and the rule owner's key in another namespace", () => {
    const text = operatorStatementText(challenge());
    refused(authenticate(challenge(), sign("intruder", NAMESPACES.operator, text)), /operator's execution signature: the signature is not rule_owner product owner's/);
    refused(authenticate(challenge(), sign("ceo", NAMESPACES.operator, text)), /the signature is not rule_owner product owner's/);
    refused(authenticate(challenge(), sign("reviewer", NAMESPACES.operator, text)), /the signature is not rule_owner product owner's/);
    refused(authenticate(challenge(), sign("owner", NAMESPACES.authority, text)), /the signature is not rule_owner product owner's/);
    refused(authenticate(challenge(), null), /operator's execution signature: no signature/);
    refused(authenticate(challenge(), OWNER), /not an armored SSH signature/);
  });

  it("refuses a signature replayed from another execution: another nonce, staging head or database, and a stale challenge", () => {
    const signed = sign("owner", NAMESPACES.operator, operatorStatementText(challenge()));
    refused(authenticate(challenge({ nonce: "1".repeat(32) }), signed), /the signature is not/);
    refused(authenticate(challenge({ stagingHead: "e".repeat(40) }), signed), /the signature is not/);
    refused(authenticate(challenge({ databaseRef: "another-database" }), signed), /the signature is not/);
    refused(authenticate(challenge(), signed, new Date(NOW.getTime() + CHALLENGE_WINDOW_MS + 1)), /not current/);
    expect(authenticate(challenge(), signed, new Date(NOW.getTime() + CHALLENGE_WINDOW_MS)).ok).toBe(true);
    const elsewhere = { ...challenge(), operator: SECOND };
    refused(authenticate(elsewhere, sign("owner", NAMESPACES.operator, operatorStatementText(elsewhere))), /names another operator/);
  });

  it("--actor states intent only: anyone but the rule owner is refused, whoever holds the credential", () => {
    refusedWith(input("approve", { actor: undefined }), /--actor is required/);
    refusedWith(input("approve", { actor: AUTHOR }), /not the authority record's rule owner/);
    refusedWith(input("approve", { actor: "service_role" }), /not the authority record's rule owner/);
  });
});

describe("who the rule owner may be", () => {
  it("refuses self-approval, including a respelling of the author, and an approver the reviewed file does not name", () => {
    refusedWith(input("approve", { actor: AUTHOR, recordExtra: { rule_owner: AUTHOR }, trustRoot: trustJson(AUTHOR) }), /self-approval/);
    const respelt = AUTHOR.toUpperCase().replace(/ /g, "  ");
    expect(samePerson(` ${respelt} `, AUTHOR)).toBe(true);
    refusedWith(input("approve", { actor: respelt, recordExtra: { rule_owner: respelt }, trustRoot: trustJson(respelt) }), /self-approval/);
    refusedWith(input("approve", { actor: "someone else", recordExtra: { rule_owner: "someone else" }, trustRoot: trustJson("someone else") }), /not the reviewed file's approval.approver/);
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
    refusedWith(input("approve", { version: 2 }), /not meta v2/);
    refusedWith(input("approve", { rulesetMerged: false }), /ruleset commit is not on origin\/staging/);
    refusedWith(input("approve", { ruleset: null }), /no ruleset file/);
    refusedWith(input("approve", { recordExtra: { extra: true } }), /authority record/);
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
  /** An activation whose record names this sample report's bytes (and its summary, where it has one), and whose evidence carries them. */
  const withReport = (json: unknown, o: Inputs & { text?: string } = {}) => {
    const { text = reportText(json), ...rest } = o;
    return input("activate", {
      ...rest, recordExtra: { evidence: { coverage_report: COVERAGE, sample_report: archivedReport(text), sample_summary: summaryOf(json) ?? SUMMARY }, ...rest.recordExtra },
      evidence: { ...EVIDENCE, sample_report: { bytes: Buffer.from(text, "utf8") } },
    });
  };

  it("activates with every gate met: G1 and the coverage inventory, a P22 reviewer, a valid sample report, the corpus and fresh sources", () => {
    expect(g1Problems(content)).toEqual([]);
    expect(problems(input("activate"))).toEqual([]);
  });

  it("needs the corpus thresholds for approval and activation, and no corpus over-restriction or excess constraint it cannot see accepted", () => {
    const failing: CorpusGate = { ...PASSING, passed: false, failures: ["1 unsafe corpus case(s)"] };
    refusedWith(input("approve", { corpus: failing }), /corpus gate: 1 unsafe/);
    refusedWith(input("approve", { corpus: undefined }), /corpus gate was not evaluated/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, corpus: failing } }), /corpus gate/);
    const accepted = (o: Partial<CorpusGate["measured"]>): CorpusGate => ({ ...PASSING, measured: { ...PASSING.measured, ...o } });
    refusedWith(input("activate", { evidence: { ...EVIDENCE, corpus: accepted({ over_restriction_cases: 1 }) } }), /1 over-restriction\(s\) and 0 excess constraint\(s\) need the rule owner's explained acceptance/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, corpus: accepted({ excess_constraint_cases: 2 }) } }), /activation refused/);
  });

  it("needs every G2 gate stated true, the signed limitations statement, and G1 with no unreviewed coverage area", () => {
    const gates = record("activate").gates as Json;
    refusedWith(input("activate", { recordExtra: { gates: { ...gates, sample_thresholds_met: false } } }), /authority record: gates.sample_thresholds_met/);
    const missing = Object.fromEntries(Object.entries(gates).filter(([gate]) => gate !== "g1_approved_and_p22_completed"));
    refusedWith(input("activate", { recordExtra: { gates: missing } }), /authority record: gates/);
    refusedWith(input("activate", { recordExtra: { limitations_statement_sha256: "e".repeat(64) } }), /limitations statement does not hash/);
    refusedWith(input("activate", { recordExtra: { limitations_statement: "  " } }), /authority record: limitations_statement/);
    const edit = (approval: Json, inventory: Json = content.coverage_inventory) => input("activate", { ruleset: { ...ruleset, content: { ...content, approval, coverage_inventory: inventory } } });
    const { g1, ...noG1 } = content.approval;
    refusedWith(edit(noG1), /G1: the reviewed file records no G1 approval/);
    refusedWith(edit({ ...content.approval, g1: { ...g1, by: "someone else" } }), /G1 was not approved by the reviewed file's approver/);
    refusedWith(edit(content.approval, { ...content.coverage_inventory, not_reviewed: ["luggage_bags"] }), /coverage inventory still lists 1 unreviewed area/);
    refusedWith(edit(content.approval, { ...content.coverage_inventory, not_reviewed: undefined }), /no coverage_inventory.not_reviewed list/);
  });

  it("needs a P22 second reviewer other than the rule owner and the author, the one the report names, and no key of theirs", () => {
    expect(problems(input("activate", { trustRoot: trustJson(OWNER, { p22: false }) }))).toEqual([]);
    refusedWith(input("activate", { recordExtra: { second_reviewer: "someone else" } }), /second_reviewer review is .*, not someone else's/);
    refusedWith(input("activate", { recordExtra: { second_reviewer: OWNER } }), /second reviewer/);
    refusedWith(input("activate", { recordExtra: { second_reviewer: AUTHOR } }), /second reviewer/);
  });

  it("needs the committed coverage report, and a sample report that validates from its counts and both reviews", () => {
    refusedWith(input("activate", { evidence: undefined }), /G2 evidence was not read/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, coverage_report: null } }), /no coverage report/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, coverage_report: { sha256: "e".repeat(64) } } }), /coverage report does not hash/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, sample_report: null } }), /no sample report: give the verified local copy/);
    // The Task 6.5-6 v1 report, or any report that only says it passed.
    refusedWith(withReport({ schema: "omnitarget.policy.sample-report.v1", ruleset_sha256: SHA, stage: "measured", gate: { passed: true, failures: [] } }), /the sample report is not omnitarget.policy.sample-report.v3/);
    refusedWith(withReport({ ...SAMPLE_REPORT, body: { ...SAMPLE_REPORT.body, measurement: undefined } }), /sample report: body.measurement/);
    // A count that no longer accounts for every exception.
    const tampered = structuredClone(SAMPLE_REPORT);
    tampered.body.acceptance.explained -= 1;
    refusedWith(withReport(tampered), /sample report: /);
    // Another ruleset's report.
    const other = sampleReport(syntheticBody({ contentSha256: "e".repeat(64), people: { ruleOwner: OWNER, secondReviewer: SECOND } }));
    refusedWith(withReport(other), /measured another ruleset/);
  });

  it("takes the private report from its verified local copy: its bytes must be the signed record's, canonical, and summarised exactly as the record states", () => {
    // Other bytes than the record names: another report, or the same report with one byte more.
    const other = sampleReport(syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: SECOND }, runId: "p656-20270106T120000Z" }));
    refusedWith(input("activate", { evidence: { ...EVIDENCE, sample_report: { bytes: Buffer.from(reportText(other)) } } }), /not the one the sign-off names/);
    refusedWith(input("activate", { evidence: { ...EVIDENCE, sample_report: { bytes: Buffer.from(`${REPORT_TEXT}\n`) } } }), /not the one the sign-off names/);
    // The right content, signed as pretty-printed bytes: not the canonical file the archive holds.
    refusedWith(withReport(SAMPLE_REPORT, { text: JSON.stringify(SAMPLE_REPORT, null, 2) }), /not in canonical form/);
    refusedWith(withReport(SAMPLE_REPORT, { text: "{not json" }), /not JSON/);
    // A summary that differs in anything from the one computed from the report, even by 1e-13 in a rate.
    const nudged = structuredClone(SUMMARY) as Json;
    nudged.over_restriction.rate += 1e-13;
    const evidence = (summary: unknown) => ({ evidence: { coverage_report: COVERAGE, sample_report: archivedReport(REPORT_TEXT), sample_summary: summary } });
    refusedWith(input("activate", { recordExtra: evidence(nudged) }), /sample summary is not, exactly, the summary computed/);
    refusedWith(input("activate", { recordExtra: evidence({ ...SUMMARY, unsafe: { ...SUMMARY.unsafe, count: 1 } }) }), /sample summary is not, exactly/);
    refusedWith(input("activate", { recordExtra: evidence({ ...SUMMARY, seed: "x" }) }), /authority record: evidence.sample_summary/);
    expect(problems(input("activate", { recordExtra: evidence(Object.fromEntries(Object.entries(SUMMARY).reverse())) }))).toEqual([]);
  });

  it("needs the v3 evidence block: the plaintext digest, the archive coordinates bound to it, and the summary", () => {
    const signedAs = (sample: Json, extra: Json = {}) => input("activate", { recordExtra: { evidence: { coverage_report: COVERAGE, sample_report: sample, sample_summary: SUMMARY, ...extra } } });
    const archived = archivedReport(REPORT_TEXT) as Json;
    refusedWith(signedAs({ ...archived, archive: { ...archived.archive, key: evidenceKey("e".repeat(64)) } }), /archive key is not the evidence key/);
    refusedWith(signedAs({ ...archived, archive: { ...archived.archive, store: "local" } }), /authority record: evidence.sample_report.archive.store/);
    refusedWith(signedAs({ ...archived, archive: { ...archived.archive, bucket: "Not_A_Bucket" } }), /authority record: evidence.sample_report.archive.bucket/);
    refusedWith(signedAs({ ...archived, schema: "omnitarget.policy.sample-report.v1" }), /authority record: evidence.sample_report.schema/);
    refusedWith(signedAs({ path: "evals/policy/sample-report.json", sha256: archived.sha256 }), /authority record: evidence.sample_report/);
    refusedWith(signedAs({ ...archived, size: 0 }), /authority record: evidence.sample_report.size/);
    refusedWith(input("activate", { recordExtra: { evidence: { coverage_report: COVERAGE, sample_report: archived } } }), /authority record: evidence.sample_summary/);
    refusedWith(input("activate", { recordExtra: { schema: "omnitarget.policy.ruleset-authority.v2" } }), /authority record: schema/);
  });

  it("refuses a valid report whose derived gate fails", () => {
    const unsafe = syntheticBody({
      contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: SECOND },
      relabel: (products, labels) => {
        const cleared = products.find((p) => p.pool === "C") as { review_id: string };
        labels.set(cleared.review_id, { ...(labels.get(cleared.review_id) as Json), expected_decision: "withhold", expected_primary_reason: "prohibited" } as never);
      },
    });
    refusedWith(withReport(sampleReport(unsafe)), /sample gate: 1 unsafe result\(s\)/);
  });

  it("refuses stale sources: the oldest review plus the hard limit", () => {
    const later = { recordExtra: { signed_at: "2027-03-07T00:00:00.000Z", expires_at: "2027-03-20T00:00:00.000Z" }, now: new Date("2027-03-08T00:00:00.000Z") };
    refusedWith(input("activate", later), /stale/);
    const reviewed = row("approved", { oldest_source_review_at: "2027-03-01T00:00:00.000Z" });
    expect(problems(input("activate", { ...later, row: reviewed }))).toEqual([]);
    expect(freshnessProblem(content, null, new Date("2027-03-07T22:14:53.099Z"))).toBeNull();
    expect(freshnessProblem(content, null, new Date("2027-03-07T22:14:53.100Z"))).toMatch(/stale/);
    expect(freshnessProblem({ ...content, freshness: {} }, null, NOW)).toMatch(/hard_limit_days/);
  });
});

describe("activating a Meta-only ruleset (owner decision META-ONLY-2026-12-25): no reviewed sample, and it never reads as one", () => {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
  const doc = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  const v3 = read("rulesets/meta/v3.json") as Json;
  const v3Canonical = canonicalJson(v3);
  const V3_SHA = sha256Hex(v3Canonical);
  const REGISTER_PATH = "architecture/phase-6.5-meta-source-register.md";
  const DOCS = { source_register: doc(REGISTER_PATH), coverage_report: doc(COVERAGE.path) };
  const V3_EVIDENCE: MetaOnlyEvidence = { ...DOCS, corpus: PASSING };
  const v3Record = (extra: Json = {}, o: { content?: Json; docs?: { source_register: string; coverage_report: string } } = {}): Json => ({
    schema: AUTHORITY_SCHEMA, operation: "activate", channel: "meta", version: 3, ruleset_path: "meta/v3.json", ruleset_commit: RULESET_COMMIT,
    content_sha256: sha256Hex(canonicalJson(o.content ?? v3)), author: v3.approval.author, rule_owner: v3.approval.approver, signed_at: SIGNED_AT, expires_at: EXPIRES_AT,
    basis: META_ONLY_BASIS, decision: META_ONLY_DECISION, independent_policy_review: "none",
    limitations_statement: LIMITATIONS, limitations_statement_sha256: sha256Text(LIMITATIONS),
    evidence: {
      source_register: { path: REGISTER_PATH, sha256: sha256Text((o.docs ?? DOCS).source_register) },
      coverage_report: { path: COVERAGE.path, sha256: sha256Text((o.docs ?? DOCS).coverage_report) },
    },
    ...extra,
  });
  /** A v3 activation input; `content` edits the reviewed file (its hash follows everywhere), `docs` the two committed documents. */
  const v3Input = (o: Inputs & { content?: Json; docs?: { source_register: string; coverage_report: string } } = {}): PlanInput => {
    const { content: edited = v3, docs, recordExtra, ...rest } = o;
    const text = canonicalJson(edited);
    const sha = sha256Hex(text);
    return input("activate", {
      confirm: sha, version: 3, actor: v3.approval.approver, recordJson: v3Record(recordExtra, { content: edited, docs }),
      ruleset: { path: "meta/v3.json", commit: RULESET_COMMIT, content: edited, canonical: text, sha256: sha },
      row: row("approved", { version: 3, path: "meta/v3.json", content_sha256: sha, author: v3.approval.author, approver: v3.approval.approver }),
      evidence: undefined, metaOnlyEvidence: docs ? { ...docs, corpus: PASSING } : V3_EVIDENCE, ...rest,
    });
  };

  it("finds nothing missing in the committed v3 draft and its two documents but the owner's signed records: the same one database call", () => {
    expect(metaOnlyProblems(v3)).toEqual([]);
    expect(g1Problems(v3)).toEqual([]);
    expect(freshnessProblem(v3, null, NOW)).toBeNull();
    const plan = planOperation(v3Input());
    if (!plan.ok) throw new Error(plan.problems.join("; "));
    expect(plan.call.sql).toBe(FUNCTION_SQL.activate.sql);
    expect(plan.call.params).toEqual(["meta", 3, V3_SHA, RULESET_COMMIT, v3.approval.approver, LIMITATIONS]);
    expect(plan.call.summary).toMatchObject({ basis: META_ONLY_BASIS, decision: META_ONLY_DECISION, independent_policy_review: "none", corpus: CORPUS_STATEMENT });
    // Everything but the signing key's fingerprint: the key is new in every run, and its random text can contain "G2".
    expect(plan.call.summary).toMatchObject({ authorised_by: { key: OWNER_KEY } });
    expect(JSON.stringify(plan.call.summary).replaceAll(OWNER_KEY!, "")).not.toMatch(/second_reviewer|sample|g2/i);
  });

  it("passes its own corpus only on a registry that names it", () => {
    const state = loadRuleset({ kind: "loaded", path: "meta/v3.json", content: v3, recorded_sha256: V3_SHA, lifecycle: "draft", purpose: "corpus_evaluation" }, prepareTaxonomy(read("taxonomy/2026-08.json")));
    if (state.kind !== "ready") throw new Error(state.kind);
    const files = readdirSync(join(process.cwd(), "src/modules/policy/corpus/meta-v3")).map((name) => ({ name, content: read(`corpus/meta-v3/${name}`) as CorpusFile }));
    const channels = read("rulesets/channels.json");
    const gate = (registry: ReturnType<typeof registryAt>) => corpusGate(evaluateCorpus(state.ruleset, { registry, ruleset: state }, files));
    expect(gate(registryAt(channels, 3))).toMatchObject({ passed: true, failures: [], measured: { unsafe: 0, over_restriction_cases: 0, excess_constraint_cases: 0 } });
    // Without the copy that names v3, every case would be refused as another ruleset's.
    expect(gate(registryAt(channels, 1)).passed).toBe(false);
  });

  it("is closed to v1 and v2, which record no such decision: they still need a reviewed sample", () => {
    for (const version of [1, 2]) expect(metaOnlyProblems(read(`rulesets/meta/v${version}.json`)), `v${version}`).toEqual([expect.stringMatching(/does not record owner decision META-ONLY-2026-12-25: it needs a reviewed sample/)]);
    refusedWith(v3Input({ content: { ...v3, owner_decisions: [] } }), /it needs a reviewed sample/);
    const decidedByAnother = v3.owner_decisions.map((d: Json) => (d.id === META_ONLY_DECISION ? { ...d, decided_by: AUTHOR } : d));
    refusedWith(v3Input({ content: { ...v3, owner_decisions: decidedByAnother } }), /was not decided by the reviewed file's approver/);
  });

  it("refuses a file with any rule that is not Meta's own text", () => {
    const withRule = (id: string, change: Json) => v3Input({ content: { ...v3, rules: v3.rules.map((r: Json) => (r.id === id ? { ...r, ...change } : r)) } });
    const prohibited = v3.rules.find((r: Json) => r.outcome === "prohibited") as Json;
    const unresolved = v3.rules.find((r: Json) => r.outcome === "unresolved") as Json;
    refusedWith(withRule(prohibited.id, { decision: "P21-1" }), /rests on an Omnitarget decision/);
    refusedWith(withRule(prohibited.id, { basis: "assumption" }), /its basis is not Meta's verified text/);
    refusedWith(withRule(unresolved.id, { outcome: "prohibited" }), /its outcome is not the one its kind of Meta requirement allows/);
    refusedWith(withRule(prohibited.id, { sources: [] }), /quotes no Meta page/);
    refusedWith(withRule(prohibited.id, { sources: [{ ...prohibited.sources[0], url: "https://example.com/policy" }] }), /quote is not of a listed Meta page/);
    refusedWith(withRule(prohibited.id, { checked_on: null }), /no Meta section or check date/);
    refusedWith(v3Input({ content: { ...v3, coverage_inventory: { ...v3.coverage_inventory, not_reviewed: ["luggage_bags"] } } }), /still lists 1 unreviewed area/);
  });

  it("needs the source register and the coverage report that describe exactly this file, and a passing corpus", () => {
    refusedWith(v3Input({ metaOnlyEvidence: undefined }), /the Meta-only evidence was not read/);
    refusedWith(v3Input({ metaOnlyEvidence: { ...V3_EVIDENCE, source_register: null } }), /no source register at architecture\/phase-6.5-meta-source-register.md/);
    refusedWith(v3Input({ metaOnlyEvidence: { ...V3_EVIDENCE, coverage_report: `${DOCS.coverage_report} ` } }), /the coverage report does not hash/);
    refusedWith(v3Input({ docs: { ...DOCS, coverage_report: DOCS.coverage_report.replaceAll(V3_SHA, "e".repeat(64)) } }), /coverage report does not describe this ruleset/);
    const id = v3.rules[0].id as string;
    refusedWith(v3Input({ docs: { ...DOCS, source_register: DOCS.source_register.replaceAll(`\`${id}\``, "removed") } }), new RegExp(`does not list 1 rule\\(s\\) with their Meta pages: ${id}`));
    refusedWith(v3Input({ metaOnlyEvidence: { ...V3_EVIDENCE, corpus: { ...PASSING, passed: false, failures: ["1 unsafe corpus case(s)"] } } }), /corpus gate: 1 unsafe/);
    refusedWith(v3Input({ metaOnlyEvidence: { ...V3_EVIDENCE, corpus: { ...PASSING, measured: { ...PASSING.measured, over_restriction_cases: 1 } } } }), /activation refused/);
  });

  it("cannot be dressed as a passed G2: no second reviewer, gate, sample or claimed review fits the record, and neither kind of record passes for the other", () => {
    for (const extra of [{ second_reviewer: SECOND }, { gates: Object.fromEntries(G2_GATES.map((g) => [g, true])) }]) refusedWith(v3Input({ recordExtra: extra }), /authority record: \(root\)/);
    refusedWith(v3Input({ recordExtra: { evidence: { ...v3Record().evidence, sample_summary: SUMMARY } } }), /authority record: evidence/);
    refusedWith(v3Input({ recordExtra: { independent_policy_review: "passed" } }), /authority record: independent_policy_review/);
    refusedWith(v3Input({ recordExtra: { decision: "META-ONLY-2027-01-01" } }), /authority record: decision/);
    refusedWith(v3Input({ recordExtra: { limitations_statement_sha256: "e".repeat(64) } }), /limitations statement does not hash/);
    refusedWith(input("activate", { recordExtra: { basis: META_ONLY_BASIS } }), /authority record:/);
    refusedWith(input("approve", { recordExtra: { basis: META_ONLY_BASIS } }), /authority record:/);
  });

  it("keeps every other control: the trust root, the rule owner's signature, author and approver apart, the approved state, the commit and fresh sources", () => {
    refusedWith(v3Input({ trustRoot: trustRootJson([]) }), /names no key for rule_owner/);
    refusedWith(v3Input({ ownerKey: null }), /rule owner signature: no signature/);
    refusedWith(v3Input({ ownerKey: "intruder" }), /rule owner signature: the signature is not/);
    refusedWith(v3Input({ recordExtra: { author: v3.approval.approver } }), /self-approval/);
    refusedWith(v3Input({ rulesetMerged: false }), /not on origin\/staging/);
    refusedWith(v3Input({ row: row("draft", { version: 3 }) }), /invalid transition: draft -> active/);
    refusedWith(v3Input({ row: row("approved", { version: 3, approver: "another approver" }) }), /recorded approver/);
    refusedWith(v3Input({ recordExtra: { signed_at: "2027-03-07T00:00:00.000Z", expires_at: "2027-03-20T00:00:00.000Z" }, now: new Date("2027-03-08T00:00:00.000Z") }), /stale/);
  });

  it("takes --sample-report only where there is a reviewed sample", () => {
    const flag = (json: Json, given: boolean) => sampleReportFlagProblem(json as AuthorityRecord, given);
    expect(flag(v3Record(), false)).toBeNull();
    expect(flag(v3Record(), true)).toMatch(/not used here/);
    expect(flag(record("activate"), true)).toBeNull();
    expect(flag(record("activate"), false)).toMatch(/--sample-report is required/);
  });
});

describe("freshness reviews", () => {
  it("needs exactly the ruleset's sources, once each, retrieved in the past", () => {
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

  it("carries the over-restriction and excess-constraint case counts, which activation needs at zero", () => {
    expect(corpusGate(report({ classes: { over_restriction: 2, excess_constraint: 1 } })).measured).toMatchObject({ over_restriction_cases: 2, excess_constraint_cases: 1 });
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

  describe("the grants: exactly 0069's matrix (policy_operator only)", () => {
    /** 0069's state on Supabase: every role exists, only policy_operator executes, and the ACLs name only it besides the owner. */
    const exact = (o: { authenticator?: boolean } = {}): Grants => ({
      roles: OPERATOR_FUNCTIONS.flatMap((fn) => GRANT_ROLES.map((role) => ({
        fn, role, exists: role !== "authenticator" || o.authenticator !== false, execute: role === OPERATOR_ROLE, becomes_operator: false,
      }))),
      acl: OPERATOR_FUNCTIONS.map((fn) => ({ fn, grantee: OPERATOR_ROLE, privilege: "EXECUTE", grantable: false })),
    });
    const change = (grants: Grants, fn: string, role: string, edit: Partial<GrantRow>): Grants =>
      ({ ...grants, roles: grants.roles.map((r) => (r.fn === fn && r.role === role ? { ...r, ...edit } : r)) });

    it("accepts the exact matrix, with or without authenticator (CI's plain Postgres has none)", () => {
      expect(GRANT_ROLES).toEqual(["policy_operator", "service_role", "anon", "authenticated", "authenticator"]);
      expect(API_ROLES).toEqual(["service_role", "anon", "authenticated", "authenticator"]);
      expect(grantProblems(exact())).toEqual([]);
      expect(grantProblems(exact({ authenticator: false }))).toEqual([]);
    });

    it("refuses service_role, anon, authenticated or authenticator executing, and policy_operator not executing", () => {
      for (const role of API_ROLES) {
        expect(grantProblems(change(exact(), "policy_activate_ruleset", role, { execute: true })), role).toEqual([`policy_activate_ruleset: ${role} may execute`]);
      }
      expect(grantProblems(change(exact(), "policy_retire_ruleset", OPERATOR_ROLE, { execute: false }))).toEqual(["policy_retire_ruleset: policy_operator may not execute"]);
    });

    it("refuses the 0068 state that a rollback restores: service_role executes and policy_operator is gone", () => {
      const rolledBack: Grants = {
        roles: OPERATOR_FUNCTIONS.flatMap((fn) => GRANT_ROLES.map((role) => ({
          fn, role, exists: role !== OPERATOR_ROLE, execute: role === "service_role", becomes_operator: false,
        }))),
        acl: OPERATOR_FUNCTIONS.map((fn) => ({ fn, grantee: "service_role", privilege: "EXECUTE", grantable: false })),
      };
      const problems = grantProblems(rolledBack);
      for (const fn of OPERATOR_FUNCTIONS) {
        expect(problems).toEqual(expect.arrayContaining([
          `${fn}: the role policy_operator does not exist (0069 is not applied)`,
          `${fn}: service_role may execute`,
          `${fn}: no ACL entry for policy_operator`,
          `${fn}: service_role holds EXECUTE; only the owner and policy_operator may`,
        ]));
      }
      expect(problems).toHaveLength(OPERATOR_FUNCTIONS.length * 4);
    });

    it("refuses PUBLIC, any other grantee, a grant option or another privilege in a function's ACL", () => {
      const fn = "policy_register_ruleset";
      const withAcl = (...entries: AclEntry[]): Grants => ({ ...exact(), acl: [...exact().acl, ...entries] });
      expect(grantProblems(withAcl({ fn, grantee: PUBLIC_GRANTEE, privilege: "EXECUTE", grantable: false })))
        .toEqual([`${fn}: PUBLIC holds EXECUTE; only the owner and policy_operator may`]);
      expect(grantProblems(withAcl({ fn, grantee: "reporting_user", privilege: "EXECUTE", grantable: false })))
        .toEqual([`${fn}: reporting_user holds EXECUTE; only the owner and policy_operator may`]);
      const grantable: Grants = { ...exact(), acl: exact().acl.map((e) => (e.fn === fn ? { ...e, grantable: true } : e)) };
      expect(grantProblems(grantable)).toEqual([`${fn}: policy_operator holds EXECUTE with grant option; EXECUTE only`]);
      const noOperatorEntry: Grants = { ...exact(), acl: exact().acl.filter((e) => e.fn !== fn) };
      expect(grantProblems(noOperatorEntry)).toEqual([`${fn}: no ACL entry for policy_operator`]);
    });

    it("refuses an API role that can become policy_operator, even without executing the functions itself", () => {
      for (const role of API_ROLES) {
        const grants: Grants = { ...exact(), roles: exact().roles.map((r) => (r.role === role ? { ...r, becomes_operator: true } : r)) };
        expect(grantProblems(grants), role).toEqual([`${role} can become policy_operator`]);
      }
    });

    it("treats a missing row, or a required role the database lacks, as a problem, never as a pass", () => {
      expect(grantProblems({ ...exact(), roles: exact().roles.filter((r) => r.role !== "anon") })).toEqual(OPERATOR_FUNCTIONS.map((fn) => `${fn}: no grant row for anon`));
      expect(grantProblems(change(exact(), "policy_approve_ruleset", "service_role", { exists: false }))).toEqual(["policy_approve_ruleset: the role service_role does not exist"]);
      expect(grantProblems({ roles: [], acl: [] })).toHaveLength(OPERATOR_FUNCTIONS.length * (GRANT_ROLES.length + 1));
    });
  });
});
