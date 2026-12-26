/**
 * Phase 6.5, task 6.5-6: the rules of the ruleset operator command (ruleset.ts). No database, git, file or network
 * access: ruleset.ts reads the inputs and passes them in, with the signature verifier (authority.ts), and the tests call
 * these directly.
 *
 * Who may act. 0069 grants the five lifecycle functions (policy_register_ruleset, policy_approve_ruleset,
 * policy_activate_ruleset, policy_retire_ruleset, policy_record_ruleset_review) to policy_operator only: a role that
 * cannot log in and that only the migration role (postgres) can become, by an explicit SET ROLE. No API role
 * (service_role, anon, authenticated, authenticator) can execute the functions or become that role. The command
 * connects with the migration role's credential and switches to policy_operator for the one call (staging.ts
 * withOperatorRole), refusing unless the grants are exactly that (grantProblems). The credential proves only that the
 * caller can reach the database; it says nothing about who the operator is or what the rule owner approved, and neither
 * does a name typed on the command line or written in a file. Every operation therefore needs (PR #104 remediation):
 *   - an authority record: a JSON file under architecture/policy-approvals/, merged into origin/staging and still there,
 *     byte for byte, on the current tip (withdrawing or changing it revokes it), named as <path>@<commit>; it binds the
 *     operation, channel, version, registry path, the commit the ruleset file was reviewed at and the content's
 *     canonical SHA-256, and holds a bounded validity (signed_at to expires_at, at most 30 days);
 *   - the rule owner's detached SSH signature over the record's exact committed bytes (<record>.sig, namespace
 *     omnitarget-policy-authority-v1), verified under a key the trust root (architecture/policy-approvals/
 *     trusted-signers.json, on the current origin/staging tip) assigns to that person as rule_owner; for a freshness
 *     review, also the source reviewer's (<record>.reviewer.sig), under a source_reviewer key;
 *   - at --execute, the operator's own signature, made then, over an execution challenge binding the record, the
 *     ruleset, the staging head and the database (operatorStatement), verified under the rule owner's key: the operator
 *     is authenticated by holding the rule owner's key, not by --actor, which only states intent;
 *   - for activation of a Meta-only ruleset (owner decision META-ONLY-2026-12-25; metaOnlyProblems): no second reviewer,
 *     sample report, reconciliation or acceptance gate. The reviewed file must record that decision and trace every rule
 *     to Meta's own text; the source register and the coverage report at the record's commit must describe exactly that
 *     file; the corpus, the coverage inventory and freshness are checked as below. The record states that there was no
 *     independent policy review. No other ruleset can use this path;
 *   - for any other activation (G2): the P22 second reviewer is neither the rule owner nor the author, and the private
 *     sample report (a local file the operator fetched from the archive, checked against the plaintext SHA-256 and size
 *     the record signs) is validated from its counts and its two review records (sample-report.ts), and its public
 *     summary equals the record's; the corpus is evaluated at the ruleset commit, G1 and the coverage inventory are read
 *     from the reviewed file, and the sources' freshness is computed. The nine gate booleans in the record are the rule
 *     owner's signed statement; every one that can be derived is derived, and a derived failure refuses whatever the
 *     record says.
 * The <path>@<commit> reference is what the database records as the approval reference. The database's own checks
 * still run underneath (hash recomputation, self-approval, approver and commit match, transitions, freshness, review
 * sources), and nothing here relaxes them. Since 0069 the application's service-role credential is refused the five
 * functions by permission (SQLSTATE 42501), so the deployed runtime cannot call them. Someone holding the migration
 * role's credential (postgres, which owns the functions) can still switch to policy_operator, or call them as the
 * owner, outside this command: only the database's checks apply then, which is why that credential stays with the
 * database administrators and is never configured in the application runtime (architecture/policy-approvals/README.md).
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import type { CorpusReport } from "@/modules/policy/corpus/harness";
import {
  NAMESPACES, parseTrustRoot, samePerson, trustSummary, verifySigned, type Signer, type TrustRoot, type Verifier,
} from "./authority";
import { ENVELOPE_SCHEMA, MAX_ENVELOPE_BYTES, MAX_PLAINTEXT_BYTES } from "./evidence-envelope";
import { BUCKET_NAME, evidenceKey } from "./evidence-store";
import { SAMPLE_REPORT_SCHEMA, validateSampleReport } from "./sample-report";
import { sampleSummary, sampleSummarySchema, summaryMatches } from "./sample-summary";

export { samePerson } from "./authority";

export const OPERATIONS = ["register", "approve", "activate", "retire", "review"] as const;
export type Operation = (typeof OPERATIONS)[number];
export const READ_COMMANDS = ["status", "lock", "verify"] as const;

export const AUTHORITY_SCHEMA = "omnitarget.policy.ruleset-authority.v3";
export const RECORD_PATH = /^architecture\/policy-approvals\/[a-z0-9][a-z0-9._-]{0,120}\.json$/;
/** The rule owner's signature beside a record, and a freshness review's source-reviewer co-signature. */
export const signaturePaths = (recordPath: string) => ({ owner: `${recordPath}.sig`, reviewer: `${recordPath}.reviewer.sig` });
const EVIDENCE_PATH = /^(?:architecture|evals\/policy)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.(?:json|md)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const CHANNEL = /^[a-z][a-z0-9_]{0,31}$/;
const REGISTRY_PATH = /^[a-z][a-z0-9_]{0,31}\/v[0-9]{1,6}\.json$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DAY_MS = 86_400_000;
/** An authority record is valid for at most this long after it is signed. */
export const MAX_VALIDITY_DAYS = 30;
/** Tolerated clock difference for a record's signed_at and the operator's challenge. */
const SKEW_MS = 5 * 60_000;
/** The operator signs the execution challenge within this window of the command building it. */
export const CHALLENGE_WINDOW_MS = 10 * 60_000;

/** P15 corpus thresholds. */
export const CORPUS_THRESHOLDS = Object.freeze({ unsafe: 0, over_restriction: 0.05, over_restriction_per_area: 0.1, excess_constraint: 0.05 });

/** The nine G2 activation gates; the sign-off must state each as true. */
export const G2_GATES = [
  "g1_approved_and_p22_completed",
  "corpus_thresholds_met",
  "sample_thresholds_met",
  "disagreements_reconciled",
  "over_restrictions_accepted",
  "coverage_and_limitations_report",
  "sources_fresh",
  "limitations_signed_and_g2_approved",
  "author_and_approver_differ",
] as const;

/** The owner decision that makes Meta's own text the whole policy basis, without a reviewed sample (product owner, 2026-12-25 and 2026-12-26). */
export const META_ONLY_DECISION = "META-ONLY-2026-12-25";
export const META_ONLY_BASIS = "meta_only_baseline";
/** What the corpus is, wherever a Meta-only activation reports it. */
export const CORPUS_STATEMENT = "written by the author of the ruleset: a technical regression check, not an independent policy review";

// --------------------------------------------------------------------------------------------- the authority record

const person = z.string().trim().min(1).max(200);
const instant = z.string().regex(INSTANT).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant");
const sha = z.string().regex(SHA256);
const evidenceFile = z.strictObject({
  path: z.string().regex(EVIDENCE_PATH).refine((p) => p.split("/").every((segment) => segment !== ".." && !segment.startsWith(".")), "no .. or hidden segments"),
  sha256: sha,
});
/**
 * The private sample report, as the rule owner signs it (PR 2, D2 to D4): its canonical plaintext's schema, SHA-256 and
 * size, which every copy is checked against after decryption, and where its encrypted envelope is archived. The report
 * itself is never committed; the record carries its exact public summary instead.
 */
const archivedReport = z.strictObject({
  schema: z.literal(SAMPLE_REPORT_SCHEMA),
  sha256: sha,
  size: z.number().int().min(1).max(MAX_PLAINTEXT_BYTES),
  archive: z.strictObject({
    store: z.literal("r2"),
    bucket: z.string().regex(BUCKET_NAME),
    key: z.string().max(200),
    envelope_schema: z.literal(ENVELOPE_SCHEMA),
    envelope_sha256: sha,
    envelope_size: z.number().int().min(1).max(MAX_ENVELOPE_BYTES),
  }),
}).refine((r) => r.archive.key === evidenceKey(r.sha256), { message: "the archive key is not the evidence key of the report's SHA-256", path: ["archive", "key"] });
const base = {
  schema: z.literal(AUTHORITY_SCHEMA),
  channel: z.string().regex(CHANNEL),
  version: z.number().int().positive(),
  ruleset_path: z.string().regex(REGISTRY_PATH),
  ruleset_commit: z.string().regex(COMMIT),
  content_sha256: sha,
  author: person,
  rule_owner: person,
  signed_at: instant,
  expires_at: instant,
};
const gates = z.strictObject({
  g1_approved_and_p22_completed: z.literal(true),
  corpus_thresholds_met: z.literal(true),
  sample_thresholds_met: z.literal(true),
  disagreements_reconciled: z.literal(true),
  over_restrictions_accepted: z.literal(true),
  coverage_and_limitations_report: z.literal(true),
  sources_fresh: z.literal(true),
  limitations_signed_and_g2_approved: z.literal(true),
  author_and_approver_differ: z.literal(true),
});
const reviewSource = z.strictObject({ source_id: z.string().min(1).max(200), version_label: z.string().trim().min(1).max(500), retrieved_at: instant });

export const authoritySchema = z.discriminatedUnion("operation", [
  z.strictObject({ operation: z.literal("register"), ...base }),
  z.strictObject({ operation: z.literal("approve"), ...base }),
  z.strictObject({
    operation: z.literal("activate"), ...base,
    second_reviewer: person,
    limitations_statement: z.string().trim().min(1).max(20000),
    limitations_statement_sha256: sha,
    gates,
    evidence: z.strictObject({ coverage_report: evidenceFile, sample_report: archivedReport, sample_summary: sampleSummarySchema }),
  }),
  z.strictObject({ operation: z.literal("retire"), ...base, reason: z.string().trim().min(1).max(2000) }),
  z.strictObject({
    operation: z.literal("review"), ...base,
    reviewer: person,
    outcome: z.enum(["no_change", "changed"]),
    sources: z.array(reviewSource).min(1).max(1000),
  }),
]);

/**
 * The activation of a Meta-only ruleset: what the rule owner signs in place of the reviewed sample. It names the owner
 * decision, the source register and the coverage report, and says that no independent policy review took place, so the
 * record can never be read as one.
 */
const metaOnlyActivationSchema = z.strictObject({
  operation: z.literal("activate"), ...base,
  basis: z.literal(META_ONLY_BASIS),
  decision: z.literal(META_ONLY_DECISION),
  independent_policy_review: z.literal("none"),
  limitations_statement: z.string().trim().min(1).max(20000),
  limitations_statement_sha256: sha,
  evidence: z.strictObject({ source_register: evidenceFile, coverage_report: evidenceFile }),
});
export type MetaOnlyActivation = z.infer<typeof metaOnlyActivationSchema>;
export type AuthorityRecord = z.infer<typeof authoritySchema> | MetaOnlyActivation;
export type SampleActivation = Extract<z.infer<typeof authoritySchema>, { operation: "activate" }>;

export const isMetaOnlyActivation = (record: AuthorityRecord): record is MetaOnlyActivation => record.operation === "activate" && "basis" in record;

/** The two activation records share an operation; `basis` alone tells them apart, and each schema refuses the other's fields. */
const recordSchemaFor = (raw: unknown) => (raw !== null && typeof raw === "object" && "basis" in raw ? metaOnlyActivationSchema : authoritySchema);

export interface RecordRef {
  path: string;
  commit: string;
  /** `<path>@<commit>`: recorded by the database as the approval reference. */
  text: string;
}

/** `<path>@<commit>`, with the path under architecture/policy-approvals/ and a full 40-character commit. */
export function parseRecordRef(value: string | undefined): RecordRef | { problem: string } {
  if (!value) return { problem: "--record <path>@<commit> is required" };
  const at = value.lastIndexOf("@");
  const path = value.slice(0, at);
  const commit = value.slice(at + 1);
  if (at <= 0 || !RECORD_PATH.test(path)) return { problem: "--record must name a JSON file under architecture/policy-approvals/" };
  if (!COMMIT.test(commit)) return { problem: "--record must name a full 40-character commit" };
  return { path, commit, text: `${path}@${commit}` };
}

export const sha256Text = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

// ------------------------------------------------------------------------------------------------------- the inputs

/** The ruleset file as committed at the record's ruleset commit. */
export interface ReviewedRuleset {
  /** Registry path, e.g. meta/v1.json. */
  path: string;
  commit: string;
  content: unknown;
  /** The canonical JSON text the database stores and hashes. */
  canonical: string;
  sha256: string;
}

/** The database row for the channel and version, read in a read-only transaction before any write. */
export interface RulesetRow {
  id: number;
  channel: string;
  version: number;
  status: "draft" | "approved" | "active" | "retired";
  content_sha256: string;
  commit_sha: string;
  path: string;
  author: string;
  approver: string | null;
  approval_reference: string | null;
  /** policy_ruleset_oldest_source_review: ISO instant, or null. */
  oldest_source_review_at: string | null;
}

/**
 * What ruleset.ts read for an activation: the coverage report at the record's commit, the private sample report's exact
 * bytes from the operator's local file (fetched from the archive, decrypted and verified by `sample.ts fetch`, and checked
 * again here against the signed record), and the corpus at the ruleset commit.
 */
export interface ActivationEvidence {
  coverage_report: { sha256: string } | null;
  sample_report: { bytes: Buffer } | null;
  corpus: CorpusGate;
}

/** What ruleset.ts read for a Meta-only activation: the two documents' exact text at the record's commit, and the corpus at the ruleset commit. */
export interface MetaOnlyEvidence {
  source_register: string | null;
  coverage_report: string | null;
  corpus: CorpusGate;
}

/** What the authority depends on: the record, its signatures and the trust root, as read from git. */
export interface AuthorityInput {
  operation: Operation;
  ref: RecordRef;
  /** The record file's exact bytes at ref.commit (valid UTF-8); undefined when it is not there. */
  recordText: string | undefined;
  /** The same path on the current origin/staging tip: the record must still be there, unchanged. */
  recordTextAtTip: string | undefined;
  /** ref.commit is an ancestor of origin/staging. */
  recordMerged: boolean;
  /** The detached signatures committed beside the record at ref.commit. */
  signatures: { owner: string | undefined; reviewer: string | undefined };
  /** The trust root on the current origin/staging tip, parsed JSON; undefined when it is not there. */
  trustRoot: unknown;
  verify: Verifier;
  now: Date;
}

export interface PlanInput extends AuthorityInput {
  actor: string | undefined;
  confirm: string | undefined;
  channel: string | undefined;
  version: number | undefined;
  /** The ruleset file at the record's ruleset_commit; null when it is not there. */
  ruleset: ReviewedRuleset | null;
  /** The ruleset commit is an ancestor of origin/staging. */
  rulesetMerged: boolean;
  row: RulesetRow | null;
  /** Some other row already stores this content hash (register only). */
  hashTaken: boolean;
  /** Approval and activation: the reference corpus at the ruleset commit. Activation also: the evidence files. */
  corpus?: CorpusGate;
  evidence?: ActivationEvidence;
  metaOnlyEvidence?: MetaOnlyEvidence;
}

export interface PlannedCall {
  operation: Operation;
  fn: string;
  sql: string;
  params: readonly unknown[];
  /** What the operator confirms: no content, no credential. */
  summary: Record<string, unknown>;
}

export type Plan = { ok: true; call: PlannedCall; record: AuthorityRecord; trust: TrustRoot } | { ok: false; problems: string[] };

/** The one statement per operation: fixed text, positional parameters only. */
export const FUNCTION_SQL: Readonly<Record<Operation, { fn: string; sql: string }>> = Object.freeze({
  register: { fn: "policy_register_ruleset", sql: "select public.policy_register_ruleset($1, $2, $3, $4, $5, $6, $7, $8) as result" },
  approve: { fn: "policy_approve_ruleset", sql: "select public.policy_approve_ruleset($1, $2, $3, $4, $5) as result" },
  activate: { fn: "policy_activate_ruleset", sql: "select public.policy_activate_ruleset($1, $2, $3, $4, $5, $6) as result" },
  retire: { fn: "policy_retire_ruleset", sql: "select public.policy_retire_ruleset($1, $2, $3, $4) as result" },
  review: { fn: "policy_record_ruleset_review", sql: "select public.policy_record_ruleset_review($1, $2, $3, $4, $5, $6, $7::jsonb, $8) as result" },
});

// --------------------------------------------------------------------------------------------------------- the gates

export interface CorpusGate {
  passed: boolean;
  failures: string[];
  measured: {
    cases: number; unsafe: number; over_restriction: number; excess_constraint: number;
    /** Counts: every one needs the rule owner's explained acceptance before activation (P15). */
    over_restriction_cases: number; excess_constraint_cases: number;
    worst_area: { area: string; over_restriction: number } | null;
  };
}

/** P15 on a corpus report: no unsafe case; over-restriction ≤5% overall and ≤10% per area; excess constraints ≤5%. */
export function corpusGate(report: Pick<CorpusReport, "total" | "classes" | "rates" | "by_area">): CorpusGate {
  const unsafe = report.classes.false_clearance + report.classes.missing_constraint;
  const failures: string[] = [];
  if (report.total === 0) failures.push("the corpus is empty");
  if (unsafe > CORPUS_THRESHOLDS.unsafe) failures.push(`${unsafe} unsafe corpus case(s)`);
  if (report.rates.over_restriction > CORPUS_THRESHOLDS.over_restriction) failures.push(`corpus over-restriction ${report.rates.over_restriction} exceeds 5%`);
  if (report.rates.excess_constraint > CORPUS_THRESHOLDS.excess_constraint) failures.push(`corpus excess constraints ${report.rates.excess_constraint} exceed 5%`);
  let worst: CorpusGate["measured"]["worst_area"] = null;
  for (const [area, rates] of Object.entries(report.by_area)) {
    if (rates.over_restriction > CORPUS_THRESHOLDS.over_restriction_per_area) failures.push(`corpus over-restriction in ${area} ${rates.over_restriction} exceeds 10%`);
    if (!worst || rates.over_restriction > worst.over_restriction) worst = { area, over_restriction: rates.over_restriction };
  }
  return {
    passed: failures.length === 0,
    failures,
    measured: {
      cases: report.total, unsafe, over_restriction: report.rates.over_restriction, excess_constraint: report.rates.excess_constraint,
      over_restriction_cases: report.classes.over_restriction, excess_constraint_cases: report.classes.excess_constraint, worst_area: worst,
    },
  };
}

/** The sources' freshness: the oldest source review (the database's, else the content's oldest retrieval) plus the hard limit. */
export function freshnessProblem(content: unknown, oldestReviewAt: string | null, now: Date): string | null {
  const c = content as { freshness?: { hard_limit_days?: unknown }; sources?: Array<{ retrieved_at?: unknown }> };
  const limit = c.freshness?.hard_limit_days;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit <= 0) return "the ruleset has no positive freshness.hard_limit_days";
  const times = oldestReviewAt ? [Date.parse(oldestReviewAt)] : (c.sources ?? []).map((s) => Date.parse(String(s.retrieved_at)));
  if (times.length === 0 || times.some(Number.isNaN)) return "the ruleset's source review times are missing or invalid";
  const oldest = Math.min(...times);
  if (now.getTime() >= oldest + limit * DAY_MS) return `the sources are stale: the oldest review is ${new Date(oldest).toISOString()} and the hard limit is ${limit} days`;
  return null;
}

/**
 * G1, read from the reviewed file (spec "Activation also requires: an approved coverage inventory with no unreviewed
 * areas"): the file records G1's approval by its approver, and its coverage inventory lists no unreviewed area.
 */
export function g1Problems(content: unknown): string[] {
  const c = content as { approval?: { approver?: unknown; g1?: { by?: unknown; ref?: unknown; date?: unknown; approved?: unknown } }; coverage_inventory?: { not_reviewed?: unknown } } | null;
  const problems: string[] = [];
  const g1 = c?.approval?.g1;
  if (!g1 || typeof g1.ref !== "string" || typeof g1.date !== "string" || !Array.isArray(g1.approved) || g1.approved.length === 0) problems.push("the reviewed file records no G1 approval");
  else if (g1.by !== c?.approval?.approver) problems.push("G1 was not approved by the reviewed file's approver");
  return [...problems, ...inventoryProblems(content)];
}

function inventoryProblems(content: unknown): string[] {
  const unreviewed = (content as { coverage_inventory?: { not_reviewed?: unknown } } | null)?.coverage_inventory?.not_reviewed;
  if (!Array.isArray(unreviewed)) return ["the reviewed file has no coverage_inventory.not_reviewed list"];
  return unreviewed.length > 0 ? [`the coverage inventory still lists ${unreviewed.length} unreviewed area(s)`] : [];
}

const META_PAGE = /^https:\/\/(transparency\.meta\.com|(www\.|developers\.)?facebook\.com)\//;
/** Meta's Commerce Policies govern its shops, not ads: they may explain a term, never carry a restriction alone. */
const COMMERCE_PAGE = /^https:\/\/(www\.)?facebook\.com\/policies_center\/commerce\//;
const KIND_OUTCOME: Readonly<Record<string, string>> = Object.freeze({
  prohibition: "prohibited", authorisation: "restricted", campaign_setting: "restricted", targeting_or_copy_condition: "restricted",
  not_restricted: "does_not_apply", unclear_in_meta_text: "unresolved",
});
const isText = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * Whether the reviewed file is a Meta-only ruleset, and every rule in it rests on Meta's own text: the file records the
 * owner's decision, made by its approver; no rule carries an Omnitarget decision; only a prohibition prohibits, and an
 * assumption can only leave a product unresolved; and each rule quotes at least one official Meta page the file lists as
 * a source, with its section and the day it was checked. A file without the decision (v1, v2) is refused here, so the
 * path cannot be used to skip its reviewed sample.
 */
export function metaOnlyProblems(content: unknown): string[] {
  type Quote = { source?: unknown; url?: unknown; quote?: unknown; retrieved_at?: unknown };
  type Rule = { id?: unknown; outcome?: unknown; basis?: unknown; decision?: unknown; requirement_kind?: unknown; meta_section?: unknown; checked_on?: unknown; sources?: Quote[] };
  const c = content as {
    approval?: { approver?: unknown }; owner_decisions?: Array<{ id?: unknown; kind?: unknown; decided_by?: unknown }>;
    sources?: Array<{ id?: unknown; url?: unknown; retrieved_at?: unknown }>; rules?: Rule[]; coverage_inventory?: { areas?: Array<{ id?: unknown; class?: unknown; basis?: unknown }> };
  } | null;
  const decision = (c?.owner_decisions ?? []).find((d) => d.id === META_ONLY_DECISION);
  if (!decision || decision.kind !== META_ONLY_BASIS) return [`the reviewed file does not record owner decision ${META_ONLY_DECISION}: it needs a reviewed sample (G2)`];
  const problems: string[] = [];
  if (decision.decided_by !== c?.approval?.approver) problems.push(`${META_ONLY_DECISION} was not decided by the reviewed file's approver`);
  const pages = new Map((c?.sources ?? []).map((s) => [s.id, s]));
  const rules = c?.rules ?? [];
  if (rules.length === 0) problems.push("the reviewed file has no rules");
  for (const rule of rules) {
    const quotes = rule.sources ?? [];
    const fail = (problem: string) => problems.push(`rule ${String(rule.id)}: ${problem}`);
    if (rule.decision !== null) fail("rests on an Omnitarget decision, not on Meta's text");
    if (!Object.prototype.hasOwnProperty.call(KIND_OUTCOME, String(rule.requirement_kind)) || KIND_OUTCOME[String(rule.requirement_kind)] !== rule.outcome) fail("its outcome is not the one its kind of Meta requirement allows");
    if (rule.basis !== "verified" && !(rule.basis === "assumption" && rule.outcome === "unresolved")) fail("its basis is not Meta's verified text");
    if (!isText(rule.meta_section) || !/^\d{4}-\d{2}-\d{2}$/.test(String(rule.checked_on))) fail("no Meta section or check date");
    if (quotes.length === 0) fail("quotes no Meta page");
    for (const q of quotes) {
      const page = pages.get(q.source);
      if (!isText(q.quote) || !META_PAGE.test(String(q.url)) || page?.url !== q.url || page?.retrieved_at !== q.retrieved_at) fail(`its ${String(q.source)} quote is not of a listed Meta page`);
    }
    if (rule.outcome !== "does_not_apply" && quotes.length > 0 && quotes.every((q) => COMMERCE_PAGE.test(String(q.url)))) fail("rests on Meta's Commerce Policies alone");
  }
  for (const area of c?.coverage_inventory?.areas ?? []) if (area.class === "v1_disallowed" || area.basis === "v1_restriction") problems.push(`area ${String(area.id)} is an Omnitarget restriction`);
  return problems;
}

/** The two committed documents describe exactly this file: the register names every rule and page; the coverage report names the file's SHA-256. */
export function metaOnlyDocumentProblems(record: MetaOnlyActivation, evidence: MetaOnlyEvidence, content: unknown): string[] {
  const problems: string[] = [];
  const read = (name: string, file: { path: string; sha256: string }, text: string | null) => {
    if (text === null) problems.push(`no ${name} at ${file.path} in the record's commit`);
    else if (sha256Text(text) !== file.sha256) problems.push(`the ${name} does not hash to the sign-off's SHA-256`);
    else return text;
    return null;
  };
  const register = read("source register", record.evidence.source_register, evidence.source_register);
  const coverage = read("coverage report", record.evidence.coverage_report, evidence.coverage_report);
  if (register !== null) {
    const rules = (content as { rules?: Array<{ id: string; sources?: Array<{ url: string }> }> } | null)?.rules ?? [];
    const missing = rules.filter((rule) => !register.includes(`\`${rule.id}\``) || (rule.sources ?? []).some((q) => !register.includes(q.url)));
    if (missing.length > 0) problems.push(`the source register does not list ${missing.length} rule(s) with their Meta pages: ${missing.slice(0, 5).map((r) => r.id).join(", ")}`);
  }
  if (coverage !== null && !coverage.includes(record.content_sha256)) problems.push("the coverage report does not describe this ruleset: it does not name its SHA-256");
  return problems;
}

// ------------------------------------------------------------------------------------------------------ the authority

export type AuthorityCheck =
  | { ok: true; record: AuthorityRecord; trust: TrustRoot; owner: Signer; reviewer: Signer | null }
  | { ok: false; problems: string[] };

/**
 * Whether the rule owner authorised this exact record, and it is still in force. Checked before any database
 * connection, and again inside planOperation:
 *   - the record exists at its commit, that commit is on origin/staging, and the current tip holds the same bytes;
 *   - it parses as a v3 record for this operation, inside its validity window (at most 30 days);
 *   - the rule owner's signature over its exact bytes verifies under the trust root's rule_owner key for the person the
 *     record names (no key provisioned: refused), and, for a freshness review, the source reviewer's co-signature
 *     under a source_reviewer key for the named reviewer.
 * A merged PR, a GitHub approval, a name in `rule_owner` or a service-role credential is not a substitute for any of these.
 */
export function checkAuthority(input: AuthorityInput): AuthorityCheck {
  const problems: string[] = [];
  const { ref } = input;
  if (input.recordText === undefined) return { ok: false, problems: [`no authority record at ${ref.text}`] };
  if (!input.recordMerged) problems.push("the authority record's commit is not on origin/staging: only a reviewed, merged record authorises an operation");
  if (input.recordTextAtTip !== input.recordText) problems.push("the authority record is no longer on origin/staging unchanged: it was withdrawn or changed, so it no longer authorises anything");
  let raw: unknown;
  try {
    raw = JSON.parse(input.recordText);
  } catch {
    return { ok: false, problems: [...problems, "the authority record is not JSON"] };
  }
  const parsed = recordSchemaFor(raw).safeParse(raw);
  if (!parsed.success) {
    return { ok: false, problems: [...problems, ...parsed.error.issues.slice(0, 20).map((issue) => `authority record: ${issue.path.join(".") || "(root)"}: ${issue.message}`)] };
  }
  const record = parsed.data;
  if (record.operation !== input.operation) problems.push(`the authority record is for ${record.operation}, not ${input.operation}`);
  const signed = Date.parse(record.signed_at);
  const expires = Date.parse(record.expires_at);
  const now = input.now.getTime();
  if (signed > now + SKEW_MS) problems.push("the authority record is signed in the future");
  if (expires <= signed) problems.push("the authority record expires before it is signed");
  else if (expires - signed > MAX_VALIDITY_DAYS * DAY_MS) problems.push(`the authority record is valid for more than ${MAX_VALIDITY_DAYS} days`);
  if (now >= expires) problems.push(`the authority record expired at ${record.expires_at}`);

  const trust = parseTrustRoot(input.trustRoot);
  if (!trust.ok) return { ok: false, problems: [...problems, ...trust.problems] };
  const owner = verifySigned({
    root: trust.root, role: "rule_owner", person: record.rule_owner, namespace: NAMESPACES.authority, message: input.recordText,
    signature: input.signatures.owner, verify: input.verify, what: "the authority record's rule owner signature",
  });
  if (!owner.ok) problems.push(owner.problem);
  let reviewer: Signer | null = null;
  if (record.operation === "review") {
    const co = verifySigned({
      root: trust.root, role: "source_reviewer", person: record.reviewer, namespace: NAMESPACES.source_review, message: input.recordText,
      signature: input.signatures.reviewer, verify: input.verify, what: "the freshness review's source reviewer signature",
    });
    if (!co.ok) problems.push(co.problem);
    else reviewer = co.signer;
  } else if (input.signatures.reviewer !== undefined) {
    problems.push("a reviewer co-signature belongs only to a freshness review");
  }
  if (problems.length > 0 || !owner.ok) return { ok: false, problems };
  return { ok: true, record, trust: trust.root, owner: owner.signer, reviewer };
}

// ------------------------------------------------------------------------------------------- the private sample report

/**
 * The sample report activation is given (a local file the operator fetched), checked against the signed record: its
 * exact bytes are the record's (SHA-256 and size), in canonical form, of the record's schema; the full report validation
 * (counts, cross-tab and both reviews) passes and its derived gate passes; and the public summary
 * computed from it equals the record's exactly, as canonical JSON. Nothing in the file is trusted for having decrypted.
 */
export function sampleReportProblems(bytes: Buffer, record: SampleActivation, ctx: Parameters<typeof validateSampleReport>[1]): string[] {
  const signed = record.evidence.sample_report;
  if (bytes.length !== signed.size || createHash("sha256").update(bytes).digest("hex") !== signed.sha256) {
    return ["the sample report file is not the one the sign-off names (its SHA-256 and size differ)"];
  }
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) return ["the sample report file is not UTF-8"];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return ["the sample report file is not JSON"];
  }
  if (canonicalJson(json) !== text) return ["the sample report file is not in canonical form"];
  if ((json as { schema?: unknown } | null)?.schema !== signed.schema) return [`the sample report is not ${signed.schema}`];
  const validation = validateSampleReport(json, ctx);
  if (validation.problems.length > 0) return validation.problems;
  if (!validation.gate.passed) return validation.gate.failures.map((f) => `sample gate: ${f}`);
  const summary = sampleSummary(json, ctx);
  if (!summary.ok) return summary.problems;
  if (!summaryMatches(record.evidence.sample_summary, summary.summary)) return ["the sign-off's sample summary is not, exactly, the summary computed from the sample report"];
  return [];
}

// ---------------------------------------------------------------------------------------------------------- the plan

const approvalBlock = (content: unknown) => (content as { approval?: { author?: unknown; approver?: unknown; author_is_approver?: unknown } } | null)?.approval;

/**
 * The single database call an operation may make, or every reason it may not. Checked: the arguments; the authority
 * (checkAuthority); the record's operation, channel, version, path, commit and hash; the reviewed file at the ruleset
 * commit (merged, the same hash, channel and version); who acts (the rule owner the reviewed file names as approver, not
 * its author); the database row's state for the transition; and each operation's own conditions.
 */
export function planOperation(input: PlanInput): Plan {
  const problems: string[] = [];
  const { operation, ref } = input;
  if (!input.channel || !CHANNEL.test(input.channel)) problems.push("--channel must be a channel id");
  if (!input.version || !Number.isInteger(input.version) || input.version <= 0) problems.push("--version must be a positive integer");
  if (!input.actor || !input.actor.trim()) problems.push("--actor is required: the rule owner's name as the authority record gives it");
  if (!input.confirm || !SHA256.test(input.confirm)) problems.push("--confirm must repeat the content SHA-256");
  if (problems.length > 0) return { ok: false, problems };

  const authority = checkAuthority(input);
  if (!authority.ok) return { ok: false, problems: authority.problems };
  const { record, trust } = authority;
  const channel = input.channel as string;
  const version = input.version as number;
  const actor = (input.actor as string).trim();

  // The record is for this ruleset.
  if (record.channel !== channel || record.version !== version) problems.push(`the authority record is for ${record.channel} v${record.version}, not ${channel} v${version}`);
  if (record.ruleset_path !== `${channel}/v${version}.json`) problems.push(`the authority record's ruleset path is not ${channel}/v${version}.json`);
  if (input.confirm !== record.content_sha256) problems.push("--confirm is not the authority record's content SHA-256");

  // The reviewed file it names.
  const ruleset = input.ruleset;
  if (!ruleset) problems.push(`no ruleset file at ${record.ruleset_path} in commit ${record.ruleset_commit}`);
  else {
    if (!input.rulesetMerged) problems.push("the ruleset commit is not on origin/staging");
    if (ruleset.sha256 !== record.content_sha256) problems.push("hash mismatch: the ruleset file at the ruleset commit does not hash to the authority record's SHA-256");
    if (sha256Text(ruleset.canonical) !== ruleset.sha256) problems.push("hash mismatch: the canonical text does not hash to its SHA-256");
    const c = ruleset.content as { channel?: unknown; version?: unknown } | null;
    if (c?.channel !== channel || c?.version !== version) problems.push("the ruleset file's channel and version are not the command's");
  }

  // Who acts: the rule owner (authenticated by signature above, and by the execution challenge at --execute), whom the
  // reviewed file names as approver, and who is not the author. --actor states intent; it authenticates nothing.
  if (actor !== record.rule_owner) problems.push("--actor is not the authority record's rule owner: only the rule owner runs a ruleset operation");
  if (samePerson(record.author, record.rule_owner)) problems.push("self-approval: the author and the rule owner are the same person");
  if (ruleset) {
    const approval = approvalBlock(ruleset.content);
    if (approval?.author !== record.author) problems.push("the authority record's author is not the reviewed file's approval.author");
    if (approval?.approver !== record.rule_owner) problems.push("the authority record's rule owner is not the reviewed file's approval.approver");
    if (approval?.author_is_approver !== false) problems.push("the reviewed file does not state author_is_approver: false");
  }
  if (ref.text.length > 500) problems.push("the record reference exceeds the 500 characters the database records");

  // The database row's state.
  const row = input.row;
  const rowMatches = () => {
    if (!row) return;
    if (row.content_sha256 !== record.content_sha256) problems.push("hash mismatch: the registered ruleset's SHA-256 is not the authority record's");
    if (row.commit_sha !== record.ruleset_commit) problems.push("the registered ruleset's commit is not the authority record's ruleset commit");
    if (row.path !== record.ruleset_path) problems.push("the registered ruleset's path is not the authority record's");
    if (row.author !== record.author) problems.push("the registered ruleset's author is not the authority record's");
  };
  const needStatus = (allowed: readonly RulesetRow["status"][], to: string) => {
    if (!row) problems.push(`${channel} v${version} is not registered`);
    else if (!allowed.includes(row.status)) problems.push(`invalid transition: ${row.status} -> ${to}`);
  };
  const corpusMust = (corpus: CorpusGate | undefined) => {
    if (!corpus) problems.push("the corpus gate was not evaluated");
    else if (!corpus.passed) problems.push(...corpus.failures.map((f) => `corpus gate: ${f}`));
  };

  let params: unknown[] = [];
  let summary: Record<string, unknown> = {};
  switch (record.operation) {
    case "register": {
      if (row) problems.push(`invalid transition: ${channel} v${version} is already registered (${row.status})`);
      if (input.hashTaken) problems.push("another registered ruleset already holds this content SHA-256");
      const taxonomySha = (ruleset?.content as { taxonomy?: { snapshot_sha256?: unknown } } | null)?.taxonomy?.snapshot_sha256;
      if (ruleset && (typeof taxonomySha !== "string" || !SHA256.test(taxonomySha))) problems.push("the ruleset names no taxonomy snapshot SHA-256");
      params = [channel, version, ruleset?.canonical, record.content_sha256, record.ruleset_commit, record.ruleset_path, taxonomySha, record.author];
      summary = { author: record.author };
      break;
    }
    case "approve": {
      needStatus(["draft"], "approved");
      rowMatches();
      corpusMust(input.corpus);
      params = [channel, version, record.content_sha256, record.rule_owner, ref.text];
      summary = { approver: record.rule_owner, approval_reference: ref.text };
      break;
    }
    case "activate": {
      needStatus(["approved"], "active");
      rowMatches();
      if (row && row.approver !== record.rule_owner) problems.push("the rule owner is not the ruleset's recorded approver");
      if (sha256Text(record.limitations_statement) !== record.limitations_statement_sha256) problems.push("the limitations statement does not hash to its recorded SHA-256");
      const corpusClean = (corpus: CorpusGate) => {
        corpusMust(corpus);
        const { over_restriction_cases: over, excess_constraint_cases: excess } = corpus.measured;
        if (over + excess > 0) problems.push(`corpus: ${over} over-restriction(s) and ${excess} excess constraint(s) need the rule owner's explained acceptance, which this command cannot verify: activation refused`);
      };
      if (isMetaOnlyActivation(record)) {
        if (ruleset) problems.push(...metaOnlyProblems(ruleset.content).map((p) => `Meta-only baseline: ${p}`), ...inventoryProblems(ruleset.content));
        const evidence = input.metaOnlyEvidence;
        if (!evidence) problems.push("the Meta-only evidence was not read");
        else {
          if (ruleset) problems.push(...metaOnlyDocumentProblems(record, evidence, ruleset.content));
          corpusClean(evidence.corpus);
        }
        summary = {
          approver: record.rule_owner, basis: record.basis, decision: record.decision, independent_policy_review: record.independent_policy_review,
          corpus: CORPUS_STATEMENT, limitations_statement_sha256: record.limitations_statement_sha256, sign_off: ref.text,
        };
      } else {
        // P22: the second reviewer the sample report names (sampleReportProblems), neither the rule owner nor the author.
        if (samePerson(record.second_reviewer, record.rule_owner) || samePerson(record.second_reviewer, record.author)) {
          problems.push("the second reviewer must be someone other than the rule owner and the author");
        }
        if (ruleset) problems.push(...g1Problems(ruleset.content).map((p) => `G1: ${p}`));
        const evidence = input.evidence;
        if (!evidence) problems.push("the G2 evidence was not read");
        else {
          if (!evidence.coverage_report) problems.push(`no coverage report at ${record.evidence.coverage_report.path} in the record's commit`);
          else if (evidence.coverage_report.sha256 !== record.evidence.coverage_report.sha256) problems.push("the coverage report does not hash to the sign-off's SHA-256");
          if (!evidence.sample_report) problems.push("no sample report: give the verified local copy with --sample-report (sample.ts fetch writes it)");
          else problems.push(...sampleReportProblems(evidence.sample_report.bytes, record, {
            channel, version, contentSha256: record.content_sha256, ruleOwner: record.rule_owner, secondReviewer: record.second_reviewer,
          }));
          corpusClean(evidence.corpus);
        }
        summary = { approver: record.rule_owner, second_reviewer: record.second_reviewer, limitations_statement_sha256: record.limitations_statement_sha256, sign_off: ref.text };
      }
      if (ruleset) {
        const stale = freshnessProblem(ruleset.content, row?.oldest_source_review_at ?? null, input.now);
        if (stale) problems.push(stale);
      }
      params = [channel, version, record.content_sha256, record.ruleset_commit, record.rule_owner, record.limitations_statement];
      break;
    }
    case "retire": {
      needStatus(["approved", "active"], "retired");
      rowMatches();
      if (row && row.approver !== record.rule_owner) problems.push("the rule owner is not the ruleset's recorded approver");
      params = [channel, version, record.content_sha256, record.rule_owner];
      summary = { approver: record.rule_owner, reason: record.reason, record: ref.text };
      break;
    }
    case "review": {
      if (!row) problems.push(`${channel} v${version} is not registered`);
      else if (row.status !== "approved" && row.status !== "active") problems.push(`the ruleset is ${row.status}: only an approved or active ruleset is reviewed`);
      rowMatches();
      if (samePerson(record.reviewer, record.rule_owner)) problems.push("self-approval: the reviewer and the approving rule owner are the same person");
      const ids = record.sources.map((s) => s.source_id);
      const expected = ((ruleset?.content as { sources?: Array<{ id?: unknown }> } | null)?.sources ?? []).map((s) => String(s.id));
      const sorted = (values: string[]) => [...values].sort();
      if (new Set(ids).size !== ids.length) problems.push("a review names a source more than once");
      if (ruleset && JSON.stringify(sorted(ids)) !== JSON.stringify(sorted(expected))) problems.push("the review's sources are not exactly the ruleset's sources");
      if (record.sources.some((s) => Date.parse(s.retrieved_at) > input.now.getTime())) problems.push("a review source's retrieval time is in the future");
      params = [channel, version, record.content_sha256, record.reviewer, record.rule_owner, ref.text, JSON.stringify(record.sources), record.outcome];
      summary = { reviewer: record.reviewer, reviewer_key: authority.reviewer?.fingerprint, approver: record.rule_owner, approval_reference: ref.text, outcome: record.outcome, sources: record.sources.length };
      break;
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  const { fn, sql } = FUNCTION_SQL[operation];
  return {
    ok: true, record, trust,
    call: {
      operation, fn, sql, params,
      summary: {
        operation, function: fn, channel, version, content_sha256: record.content_sha256, ruleset_commit: record.ruleset_commit, actor,
        authorised_by: { person: authority.owner.person, key: authority.owner.fingerprint, hardware_backed: authority.owner.hardware_backed },
        valid_until: record.expires_at, ...summary,
      },
    },
  };
}

/** What a dry run shows: the trust root's signers (fingerprints only). */
export const trustedSigners = (trust: TrustRoot) => trustSummary(trust);

// ------------------------------------------------------------------------------------------- the operator's challenge

export const OPERATOR_STATEMENT_SCHEMA = "omnitarget.policy.operator-execution.v1";

export interface OperatorStatement {
  schema: typeof OPERATOR_STATEMENT_SCHEMA;
  operator: string;
  operation: Operation;
  function: string;
  channel: string;
  version: number;
  content_sha256: string;
  ruleset_commit: string;
  record: string;
  record_sha256: string;
  staging_head: string;
  database_ref: string;
  issued_at: string;
  nonce: string;
}

/** What the operator signs at --execute: this call, under this record, from this staging head, on this database, now. */
export function operatorStatement(params: {
  call: PlannedCall; record: AuthorityRecord; ref: RecordRef; recordText: string; stagingHead: string; databaseRef: string; issuedAt: Date; nonce: string;
}): OperatorStatement {
  return {
    schema: OPERATOR_STATEMENT_SCHEMA, operator: params.record.rule_owner, operation: params.call.operation, function: params.call.fn,
    channel: params.record.channel, version: params.record.version, content_sha256: params.record.content_sha256, ruleset_commit: params.record.ruleset_commit,
    record: params.ref.text, record_sha256: sha256Text(params.recordText), staging_head: params.stagingHead, database_ref: params.databaseRef,
    issued_at: params.issuedAt.toISOString(), nonce: params.nonce,
  };
}

export const operatorStatementText = (statement: OperatorStatement) => canonicalJson(statement);

/**
 * The operator is the rule owner: their signature over this execution's statement, made now, verifies under the trust
 * root's rule_owner key for the person the record names. A signature from any other key (another role, an untrusted
 * key) or over any other statement is refused.
 */
export function authenticateOperator(params: {
  trust: TrustRoot; record: AuthorityRecord; statement: OperatorStatement; signature: string | undefined; verify: Verifier; now: Date;
}): { ok: true; signer: Signer } | { ok: false; problems: string[] } {
  const problems: string[] = [];
  const { statement, record } = params;
  if (statement.operator !== record.rule_owner) problems.push("the execution challenge names another operator");
  const issued = Date.parse(statement.issued_at);
  if (Number.isNaN(issued) || Math.abs(params.now.getTime() - issued) > CHALLENGE_WINDOW_MS) problems.push("the execution challenge is not current");
  const verified = verifySigned({
    root: params.trust, role: "rule_owner", person: record.rule_owner, namespace: NAMESPACES.operator, message: operatorStatementText(statement),
    signature: params.signature, verify: params.verify, what: "the operator's execution signature",
  });
  if (!verified.ok) problems.push(verified.problem);
  return problems.length > 0 || !verified.ok ? { ok: false, problems } : { ok: true, signer: verified.signer };
}

// ------------------------------------------------------------------------------------------------- the command line

export type Command = Operation | (typeof READ_COMMANDS)[number];

/** A refusal at the command boundary: an unknown command or flag, a missing or repeated value. Never carries a credential. */
export class CommandRefused extends Error {}

const TARGET_FLAGS = ["--env-file", "--expect-ref"] as const;
const OPERATION_FLAGS = [...TARGET_FLAGS, "--channel", "--version", "--actor", "--record", "--confirm"] as const;

/**
 * --sample-report (activation on a reviewed sample only; a Meta-only activation refuses it): the private sample report's
 * verified local copy, inside the gitignored evals/policy/.local/ (sample.ts fetch writes it from the archive). The
 * report is never committed. The record says which kind it is, so ruleset.ts requires or refuses the flag once it is read.
 */
export const SAMPLE_REPORT_FLAG = "--sample-report";
/** Why --sample-report may not be as given for this record: a reviewed-sample activation needs it, and nothing else takes it. */
export function sampleReportFlagProblem(record: AuthorityRecord, given: boolean): string | null {
  if (record.operation === "activate" && !isMetaOnlyActivation(record)) return given ? null : `${SAMPLE_REPORT_FLAG} is required: this record activates on a reviewed sample`;
  return given ? `${SAMPLE_REPORT_FLAG} is not used here: a ${META_ONLY_BASIS} activation has no sample report` : null;
}

/** The allowlist: each command's required flags (activate also takes SAMPLE_REPORT_FLAG). Only the five operations take --execute; without it they only plan. */
export const COMMAND_FLAGS: Readonly<Record<Command, readonly string[]>> = Object.freeze({
  status: TARGET_FLAGS,
  lock: TARGET_FLAGS,
  verify: [...TARGET_FLAGS, "--channel"],
  register: OPERATION_FLAGS,
  approve: OPERATION_FLAGS,
  activate: OPERATION_FLAGS,
  retire: OPERATION_FLAGS,
  review: OPERATION_FLAGS,
});

/** --signing-key: the rule owner's key (a private key file, or a public key whose private half is in ssh-agent or on a
 * security key), with which they sign the execution challenge. Required with --execute, and only with it. */
export const SIGNING_KEY_FLAG = "--signing-key";

export interface ParsedCommand {
  command: Command;
  flags: ReadonlyMap<string, string>;
  execute: boolean;
}

export function parseCommand(argv: readonly string[]): ParsedCommand {
  const [name, ...rest] = argv;
  if (!name || !Object.prototype.hasOwnProperty.call(COMMAND_FLAGS, name)) {
    throw new CommandRefused(`usage: ruleset.ts <${Object.keys(COMMAND_FLAGS).join("|")}> [flags]`);
  }
  const command = name as Command;
  const required = COMMAND_FLAGS[command];
  const isOperation = (OPERATIONS as readonly string[]).includes(command);
  const allowed = [...required, ...(command === "activate" ? [SAMPLE_REPORT_FLAG] : []), ...(isOperation ? [SIGNING_KEY_FLAG] : [])];
  const flags = new Map<string, string>();
  let execute = false;
  for (let i = 0; i < rest.length; i += 1) {
    const flag = rest[i];
    if (flag === "--execute" && isOperation) {
      if (execute) throw new CommandRefused("--execute given twice");
      execute = true;
      continue;
    }
    if (!allowed.includes(flag)) throw new CommandRefused(`unknown argument ${flag} for ${command}; allowed: ${[...allowed, ...(isOperation ? ["--execute"] : [])].join(" ")}`);
    const value = rest[i + 1];
    if (value === undefined || value.startsWith("--")) throw new CommandRefused(`${flag} needs a value`);
    if (flags.has(flag)) throw new CommandRefused(`${flag} given twice`);
    flags.set(flag, value);
    i += 1;
  }
  for (const flag of required) if (!flags.has(flag)) throw new CommandRefused(`${flag} is required for ${command}`);
  if (execute && !flags.has(SIGNING_KEY_FLAG)) throw new CommandRefused(`--execute needs ${SIGNING_KEY_FLAG}: the rule owner's key, to sign the execution challenge`);
  if (!execute && flags.has(SIGNING_KEY_FLAG)) throw new CommandRefused(`${SIGNING_KEY_FLAG} is used only with --execute`);
  return { command, flags, execute };
}

/** --version: a positive integer, digits only. */
export function parseVersion(value: string | undefined): number | undefined {
  return value && /^[1-9][0-9]{0,5}$/.test(value) ? Number(value) : undefined;
}

// ----------------------------------------------------------------------------------------------------- the lock file

export interface ActiveRow { channel: string; version: number; path: string; commit_sha: string; content_sha256: string }

/** rulesets/activated.json for the database's active rulesets, in channel order (spec "One chain from review to runtime"). */
export function lockContent(rows: readonly ActiveRow[]) {
  return {
    schema_version: 1 as const,
    note: "Activated policy rulesets: written by the rule owner's operator command at activation (Phase 6.5, G2) and committed. Each entry's file must hash to its sha256.",
    activated: [...rows].sort((a, b) => (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : a.version - b.version))
      .map((r) => ({ channel: r.channel, version: r.version, path: r.path, commit_sha: r.commit_sha, sha256: r.content_sha256 })),
  };
}

// ----------------------------------------------------------------------------------------------------- the grants

export const OPERATOR_FUNCTIONS = Object.freeze(Object.values(FUNCTION_SQL).map((entry) => entry.fn));
/** The one role that may execute the five functions (0069). */
export const OPERATOR_ROLE = "policy_operator";
/** The API roles: none may execute the five functions or become policy_operator. authenticator exists on Supabase only. */
export const API_ROLES = Object.freeze(["service_role", "anon", "authenticated", "authenticator"]);
const OPTIONAL_ROLES: readonly string[] = Object.freeze(["authenticator"]);
/** Every role whose EXECUTE the command checks, in the order readGrants reports them. */
export const GRANT_ROLES = Object.freeze([OPERATOR_ROLE, ...API_ROLES]);
/** How readGrants names grantee 0 in a function's ACL. */
export const PUBLIC_GRANTEE = "PUBLIC";

/**
 * The grants on the five functions, as readGrants (ruleset.ts) reads them:
 *   - roles: for each function and each of GRANT_ROLES, whether the role exists, may execute the function
 *     (has_function_privilege, so a PUBLIC grant or an inherited one counts), and can become policy_operator
 *     (pg_has_role MEMBER, so a SET-only membership counts);
 *   - acl: every entry of each function's ACL other than its owner's, with the default ACL when none is stored, and
 *     grantee 0 as PUBLIC.
 */
export interface GrantRow {
  fn: string;
  role: string;
  exists: boolean;
  execute: boolean;
  becomes_operator: boolean;
}
export interface AclEntry {
  fn: string;
  grantee: string;
  privilege: string;
  grantable: boolean;
}
export interface Grants {
  roles: readonly GrantRow[];
  acl: readonly AclEntry[];
}

/**
 * The exact 0069 matrix, or every way it differs: policy_operator executes each of the five functions; service_role,
 * anon, authenticated and (where it exists) authenticator execute none and cannot become policy_operator; and each
 * function's ACL names no one but its owner and policy_operator, with EXECUTE only and no grant option: not PUBLIC, not
 * any other role. A missing row is a problem, never a pass.
 */
export function grantProblems(grants: Grants): string[] {
  const problems: string[] = [];
  for (const fn of OPERATOR_FUNCTIONS) {
    for (const role of GRANT_ROLES) {
      const rows = grants.roles.filter((r) => r.fn === fn && r.role === role);
      if (rows.length === 0) problems.push(`${fn}: no grant row for ${role}`);
      for (const row of rows) {
        if (!row.exists) {
          if (!OPTIONAL_ROLES.includes(role)) problems.push(`${fn}: the role ${role} does not exist${role === OPERATOR_ROLE ? " (0069 is not applied)" : ""}`);
        } else if (row.execute !== (role === OPERATOR_ROLE)) {
          problems.push(`${fn}: ${role} ${row.execute ? "may" : "may not"} execute`);
        }
      }
    }
    const entries = grants.acl.filter((e) => e.fn === fn);
    if (!entries.some((e) => e.grantee === OPERATOR_ROLE)) problems.push(`${fn}: no ACL entry for ${OPERATOR_ROLE}`);
    for (const entry of entries) {
      const held = `${entry.privilege}${entry.grantable ? " with grant option" : ""}`;
      if (entry.grantee !== OPERATOR_ROLE) problems.push(`${fn}: ${entry.grantee} holds ${held}; only the owner and ${OPERATOR_ROLE} may`);
      else if (entry.privilege !== "EXECUTE" || entry.grantable) problems.push(`${fn}: ${OPERATOR_ROLE} holds ${held}; EXECUTE only`);
    }
  }
  for (const role of API_ROLES) {
    if (grants.roles.some((r) => r.role === role && r.exists && r.becomes_operator)) problems.push(`${role} can become ${OPERATOR_ROLE}`);
  }
  return problems;
}
