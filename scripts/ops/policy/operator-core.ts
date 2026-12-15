/**
 * Phase 6.5, task 6.5-6: the rules of the ruleset operator command (ruleset.ts), pure: no database, git, file or
 * network access. ruleset.ts reads the inputs and calls these; the tests call them directly.
 *
 * Who may act. 0068 grants the five lifecycle functions (policy_register_ruleset, policy_approve_ruleset,
 * policy_activate_ruleset, policy_retire_ruleset, policy_record_ruleset_review) to service_role only. A service-role
 * credential proves only that the caller can reach the database as that role; it says nothing about who the operator
 * is or what the rule owner approved. The command therefore never treats the credential, or the operator's own word,
 * as authority. Every mutating operation needs an authority record:
 *   - a JSON file under architecture/policy-approvals/, committed and merged into origin/staging (so it went through a
 *     reviewed PR that only the owner's authorisation merges), named on the command line as <path>@<commit>;
 *   - naming the operation, channel, version, the registry path, the commit the ruleset file was reviewed at, and the
 *     content's canonical SHA-256;
 *   - naming the ruleset's author and rule owner exactly as the reviewed ruleset file's approval block does
 *     (author_is_approver false; they may not be the same person), and signed by the rule owner;
 *   - for activation, the G2 sign-off: the second reviewer, the signed limitations statement (and its SHA-256), the
 *     nine G2 gates, and the committed coverage report and sample report it rests on (path and SHA-256);
 *   - for a freshness review, the reviewer (never the approver), the outcome and every source, once.
 * The operator's --actor must be the rule owner, and --confirm must repeat the content SHA-256. The <path>@<commit>
 * reference is what the database records as the approval reference, so each approval or review can be traced to its
 * reviewed record. The database's own checks still run underneath (hash recomputation, self-approval, approver and
 * commit match, transitions, freshness, review sources) and nothing here relaxes them.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { CorpusReport } from "@/modules/policy/corpus/harness";

export const OPERATIONS = ["register", "approve", "activate", "retire", "review"] as const;
export type Operation = (typeof OPERATIONS)[number];
export const READ_COMMANDS = ["status", "lock", "verify"] as const;

export const AUTHORITY_SCHEMA = "omnitarget.policy.ruleset-authority.v1";
export const SAMPLE_REPORT_SCHEMA = "omnitarget.policy.sample-report.v1";
export const RECORD_PATH = /^architecture\/policy-approvals\/[a-z0-9][a-z0-9._-]{0,120}\.json$/;
const EVIDENCE_PATH = /^(?:architecture|evals\/policy)\/[A-Za-z0-9][A-Za-z0-9._/-]{0,200}\.(?:json|md)$/;
const SHA256 = /^[0-9a-f]{64}$/;
const COMMIT = /^[0-9a-f]{40}$/;
const CHANNEL = /^[a-z][a-z0-9_]{0,31}$/;
const REGISTRY_PATH = /^[a-z][a-z0-9_]{0,31}\/v[0-9]{1,6}\.json$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const DAY_MS = 86_400_000;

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

// --------------------------------------------------------------------------------------------- the authority record

const person = z.string().trim().min(1).max(200);
const instant = z.string().regex(INSTANT).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant");
const sha = z.string().regex(SHA256);
const evidenceFile = z.strictObject({ path: z.string().regex(EVIDENCE_PATH).refine((p) => !p.split("/").includes(".."), "no .. segments"), sha256: sha });
const base = {
  schema: z.literal(AUTHORITY_SCHEMA),
  channel: z.string().regex(CHANNEL),
  version: z.number().int().positive(),
  ruleset_path: z.string().regex(REGISTRY_PATH),
  ruleset_commit: z.string().regex(COMMIT),
  content_sha256: sha,
  author: person,
  rule_owner: person,
  signed_by: person,
  signed_at: instant,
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
    evidence: z.strictObject({ coverage_report: evidenceFile, sample_report: evidenceFile }),
  }),
  z.strictObject({ operation: z.literal("retire"), ...base, reason: z.string().trim().min(1).max(2000) }),
  z.strictObject({
    operation: z.literal("review"), ...base,
    reviewer: person,
    outcome: z.enum(["no_change", "changed"]),
    sources: z.array(reviewSource).min(1).max(1000),
  }),
]);
export type AuthorityRecord = z.infer<typeof authoritySchema>;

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

/** One person or two: trimmed, NFKC, whitespace collapsed and case-folded, so a respelling cannot pass as another person. */
export const samePerson = (a: string, b: string) => {
  const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
};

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

/** What ruleset.ts read for an activation: the evidence files at the record's commit, and the corpus at the ruleset commit. */
export interface ActivationEvidence {
  coverage_report: { sha256: string } | null;
  sample_report: { sha256: string; json: unknown } | null;
  corpus: CorpusGate;
}

export interface PlanInput {
  operation: Operation;
  actor: string | undefined;
  confirm: string | undefined;
  channel: string | undefined;
  version: number | undefined;
  ref: RecordRef;
  /** The record file at ref.commit, parsed; undefined when it is not there. */
  record: unknown;
  /** ref.commit is an ancestor of origin/staging. */
  recordMerged: boolean;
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
  now: Date;
}

export interface PlannedCall {
  operation: Operation;
  fn: string;
  sql: string;
  params: readonly unknown[];
  /** What the operator confirms: no content, no credential. */
  summary: Record<string, unknown>;
}

export type Plan = { ok: true; call: PlannedCall } | { ok: false; problems: string[] };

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
  measured: { cases: number; unsafe: number; over_restriction: number; excess_constraint: number; worst_area: { area: string; over_restriction: number } | null };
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
    measured: { cases: report.total, unsafe, over_restriction: report.rates.over_restriction, excess_constraint: report.rates.excess_constraint, worst_area: worst },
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

/** The sample report a G2 sign-off rests on: measured on this ruleset, every review complete and reconciled, its gate passed. */
export function sampleReportProblems(json: unknown, contentSha256: string): string[] {
  const r = json as { schema?: unknown; ruleset_sha256?: unknown; stage?: unknown; gate?: { passed?: unknown }; reconciliation?: { disagreements?: unknown; reconciled?: unknown } } | null;
  if (!r || typeof r !== "object") return ["the sample report is not a JSON object"];
  const problems: string[] = [];
  if (r.schema !== SAMPLE_REPORT_SCHEMA) problems.push(`the sample report is not ${SAMPLE_REPORT_SCHEMA}`);
  if (r.ruleset_sha256 !== contentSha256) problems.push("the sample report measured another ruleset");
  if (r.stage !== "measured") problems.push(`the sample report is not measured (stage: ${String(r.stage)})`);
  if (r.gate?.passed !== true) problems.push("the sample report's gate did not pass");
  if (!r.reconciliation || typeof r.reconciliation.disagreements !== "number" || r.reconciliation.reconciled !== r.reconciliation.disagreements) {
    problems.push("the sample report's disagreements are not all reconciled");
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------- the plan

const approvalBlock = (content: unknown) => (content as { approval?: { author?: unknown; approver?: unknown; author_is_approver?: unknown } } | null)?.approval;

/**
 * The single database call an operation may make, or every reason it may not. Checked: the arguments; the record
 * (schema, merged, its operation, channel, version, path, commit and hash); the reviewed file at the ruleset commit
 * (merged, the same hash, channel and version); who acts (the rule owner, signing, named by the reviewed file and not its
 * author); the database row's state for the transition; and each operation's own conditions.
 */
export function planOperation(input: PlanInput): Plan {
  const problems: string[] = [];
  const { operation, ref } = input;
  if (!input.channel || !CHANNEL.test(input.channel)) problems.push("--channel must be a channel id");
  if (!input.version || !Number.isInteger(input.version) || input.version <= 0) problems.push("--version must be a positive integer");
  if (!input.actor || !input.actor.trim()) problems.push("--actor is required: the rule owner's name as the authority record gives it");
  if (!input.confirm || !SHA256.test(input.confirm)) problems.push("--confirm must repeat the content SHA-256");
  if (!input.recordMerged) problems.push("the authority record's commit is not on origin/staging: only a reviewed, merged record authorises an operation");
  if (input.record === undefined) problems.push(`no authority record at ${ref.text}`);
  if (problems.length > 0) return { ok: false, problems };

  const parsed = authoritySchema.safeParse(input.record);
  if (!parsed.success) {
    return { ok: false, problems: parsed.error.issues.slice(0, 20).map((issue) => `authority record: ${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  }
  const record = parsed.data;
  const channel = input.channel as string;
  const version = input.version as number;
  const actor = (input.actor as string).trim();

  // The record is for this operation and this ruleset.
  if (record.operation !== operation) problems.push(`the authority record is for ${record.operation}, not ${operation}`);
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

  // Who acts: the rule owner, who signed the record, whom the reviewed file names as approver, and who is not the author.
  if (actor !== record.rule_owner) problems.push("--actor is not the authority record's rule owner: only the rule owner runs a ruleset operation");
  if (record.signed_by !== record.rule_owner) problems.push("the authority record is not signed by the rule owner");
  if (samePerson(record.author, record.rule_owner)) problems.push("self-approval: the author and the rule owner are the same person");
  const approval = ruleset ? approvalBlock(ruleset.content) : undefined;
  if (ruleset) {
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
  const corpusMust = () => {
    if (!input.corpus) problems.push("the corpus gate was not evaluated");
    else if (!input.corpus.passed) problems.push(...input.corpus.failures.map((f) => `corpus gate: ${f}`));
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
      corpusMust();
      params = [channel, version, record.content_sha256, record.rule_owner, ref.text];
      summary = { approver: record.rule_owner, approval_reference: ref.text };
      break;
    }
    case "activate": {
      needStatus(["approved"], "active");
      rowMatches();
      if (row && row.approver !== record.rule_owner) problems.push("the rule owner is not the ruleset's recorded approver");
      if (samePerson(record.second_reviewer, record.rule_owner) || samePerson(record.second_reviewer, record.author)) {
        problems.push("the second reviewer must be someone other than the rule owner and the author");
      }
      if (sha256Text(record.limitations_statement) !== record.limitations_statement_sha256) problems.push("the limitations statement does not hash to its recorded SHA-256");
      const evidence = input.evidence;
      if (!evidence) problems.push("the G2 evidence was not read");
      else {
        if (!evidence.coverage_report) problems.push(`no coverage report at ${record.evidence.coverage_report.path} in the record's commit`);
        else if (evidence.coverage_report.sha256 !== record.evidence.coverage_report.sha256) problems.push("the coverage report does not hash to the sign-off's SHA-256");
        if (!evidence.sample_report) problems.push(`no sample report at ${record.evidence.sample_report.path} in the record's commit`);
        else {
          if (evidence.sample_report.sha256 !== record.evidence.sample_report.sha256) problems.push("the sample report does not hash to the sign-off's SHA-256");
          problems.push(...sampleReportProblems(evidence.sample_report.json, record.content_sha256));
        }
        if (!evidence.corpus.passed) problems.push(...evidence.corpus.failures.map((f) => `corpus gate: ${f}`));
      }
      if (ruleset) {
        const stale = freshnessProblem(ruleset.content, row?.oldest_source_review_at ?? null, input.now);
        if (stale) problems.push(stale);
      }
      params = [channel, version, record.content_sha256, record.ruleset_commit, record.rule_owner, record.limitations_statement];
      summary = { approver: record.rule_owner, second_reviewer: record.second_reviewer, limitations_statement_sha256: record.limitations_statement_sha256, sign_off: ref.text };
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
      summary = { reviewer: record.reviewer, approver: record.rule_owner, approval_reference: ref.text, outcome: record.outcome, sources: record.sources.length };
      break;
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  const { fn, sql } = FUNCTION_SQL[operation];
  return { ok: true, call: { operation, fn, sql, params, summary: { operation, function: fn, channel, version, content_sha256: record.content_sha256, ruleset_commit: record.ruleset_commit, actor, ...summary } } };
}

// ------------------------------------------------------------------------------------------------- the command line

export type Command = Operation | (typeof READ_COMMANDS)[number];

/** A refusal at the command boundary: an unknown command or flag, a missing or repeated value. Never carries a credential. */
export class CommandRefused extends Error {}

const TARGET_FLAGS = ["--env-file", "--expect-ref"] as const;
const OPERATION_FLAGS = [...TARGET_FLAGS, "--channel", "--version", "--actor", "--record", "--confirm"] as const;

/** The allowlist: each command's flags. Only the five operations take --execute; without it they only plan. */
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
  const allowed = COMMAND_FLAGS[command];
  const isOperation = (OPERATIONS as readonly string[]).includes(command);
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
  for (const flag of allowed) if (!flags.has(flag)) throw new CommandRefused(`${flag} is required for ${command}`);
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
export const APPLICATION_ROLES = Object.freeze(["anon", "authenticated"]);

/** Who may execute the five functions: service_role only (0068); no application role, and not PUBLIC. */
export function grantProblems(rows: ReadonlyArray<{ fn: string; role: string; execute: boolean }>): string[] {
  const problems: string[] = [];
  for (const fn of OPERATOR_FUNCTIONS) {
    for (const role of [...APPLICATION_ROLES, "service_role"]) {
      const row = rows.find((r) => r.fn === fn && r.role === role);
      if (!row) problems.push(`${fn}: no grant row for ${role}`);
      else if (row.execute !== (role === "service_role")) problems.push(`${fn}: ${role} ${row.execute ? "may" : "may not"} execute`);
    }
  }
  return problems;
}
