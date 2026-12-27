import "server-only";
import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { createLogger, type Logger } from "@/platform/logger";
import { answerSnapshot } from "./answers";
import { recordStatus } from "./authorisations";
import { POLICY_ENGINE_VERSION, type AnswerUse, type AssessmentRequest, type AuthorisationStatus, type PolicyAnswerRecord, type PolicyAuthorisationRecord, type PolicyProductEvidence } from "./contract";
import { decide, freshnessAt, type Freshness, type PolicyResult, type RefusalCode } from "./decision";
import {
  buildPolicyEvidenceExtension, engineEvidence, extensionMatchesPackage, instant, namedEvidenceFields, readExtensionMirror, supabaseMirrorReads,
  type BuiltExtension, type MirrorReads, type NamedMetafield,
} from "./extension";
import { prepareRegistry, type RegistryLoad } from "./registry";
import { PolicyDatabaseError, supabasePolicyRepository, type ActiveRulesetRow, type AnswerRow, type AuthorisationRow, type PolicyRepository, type StoredPackage } from "./repository";
import { loadRuleset, type PreparedRuleset, type RulesetState } from "./ruleset";
import { prepareTaxonomy, type TaxonomyLoad } from "./taxonomy";

/**
 * The on-demand policy assessment service (Phase 6.5, task 6.5-4; spec "Service contract"). The single entry point:
 * one product, one channel, for the actor's own workspace. No background, bulk or scheduled reassessment. The Meta
 * recommendation (meta-recommendation/deps.ts) and the brief gate (meta-gate/gate.ts) call it; no page or job does.
 *
 * Order:
 *  0. ownership: the shop bound to the actor's own active workspace, and the product in that shop's mirror. A workspace
 *     or shop the actor does not own looks like an unknown product (product_not_found), as in Task 4;
 *  1. the channel registry: unknown is refused (policy_channel_unknown), nothing is recorded;
 *  2. not_advertising: no policy decision, nothing is recorded;
 *  3. unsupported_v1: not_assessed is recorded (the engine does not run);
 *  4. the ruleset chain for a required channel: the database's active ruleset must be the one the lock file names with
 *     the same hash, path and commit, the committed file must be its content, the taxonomy must be the pinned snapshot,
 *     and the freshness is measured from the database's oldest source review (60-day warning, 90-day hard limit);
 *  5. the product's latest stored Task 4 package, or the stored package the caller names (packageSha256; OT-ONEOFF-01,
 *     RA-3), and its policy evidence extension; they must describe the same product sync. There is no rebuild here: a
 *     mismatch is policy_unavailable. The one rebuild (E1) belongs to the callers, which capture a package with
 *     briefs/evidence-package/capture.ts and name it; see consistentEvidence;
 *  6. the answer and authorisation snapshots, the time state and the assessment key;
 *  7. the decision procedure (decision.ts, unchanged), then the extension and the assessment are recorded through
 *     the 0067/0068 functions, which keep one row per shop and key; the stored row (its first assessed_at) is returned,
 *     with the answer and authorisation row IDs this assessment read (not part of the key; nothing records them).
 * A refusal is never recorded as an assessment: it is logged (operational event log) and returned.
 */

const log = createLogger({ module: "policy" });

// ------------------------------------------------------------------------------------------------------ governance

/**
 * The lock of activated rulesets (spec "One chain from review to runtime": rulesets/activated.json records each activated
 * ruleset's channel, version, path, commit SHA and canonical content SHA-256). It is what the operator command's `lock`
 * printed after the rule owner activated Meta v3 (2026-12-26), committed unchanged. An active database ruleset the lock
 * does not name exactly is refused as policy_ruleset_invalid.
 */
const lockSchema = z.strictObject({
  schema_version: z.literal(1),
  note: z.string(),
  activated: z.array(z.looseObject({
    channel: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
    version: z.number().int().positive(),
    path: z.string().min(1),
    commit_sha: z.string().regex(/^[0-9a-f]{40}$/),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })),
});
export type LockEntry = z.infer<typeof lockSchema>["activated"][number];
export type LockLoad = { ok: true; entries: readonly LockEntry[] } | { ok: false; problems: string[] };

export function prepareLock(raw: unknown): LockLoad {
  const parsed = lockSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `lock: ${issue.path.join(".")}: ${issue.message}`) };
  const seen = new Set<string>();
  for (const entry of parsed.data.activated) {
    const key = `${entry.channel}\u0000${entry.version}`;
    if (seen.has(key)) return { ok: false, problems: [`lock: duplicate entry ${entry.channel} v${entry.version}`] };
    seen.add(key);
  }
  return { ok: true, entries: Object.freeze(parsed.data.activated.map((entry) => Object.freeze({ ...entry }))) };
}

/** The committed governed files: the channel registry, the pinned taxonomy, the lock and the reviewed ruleset files. */
export interface PolicyGovernance {
  registry: RegistryLoad;
  taxonomy: TaxonomyLoad;
  lock: LockLoad;
  /** The reviewed ruleset file committed at a registry path (`meta/v1.json`); undefined when there is none. */
  rulesetFile(path: string): unknown;
}

/** An empty lock: no ruleset is activated. The service loads rulesets/activated.json; the operator command uses this for a checkout without one. */
export const NO_ACTIVATED_RULESETS: LockLoad = Object.freeze({ ok: true, entries: Object.freeze([]) as readonly LockEntry[] });

let committed: Promise<PolicyGovernance> | null = null;

/** The governed files committed with this build, loaded once. */
export function committedGovernance(): Promise<PolicyGovernance> {
  committed ??= (async () => {
    const [channels, taxonomy, lock, metaV1, metaV3] = await Promise.all([
      import("./rulesets/channels.json"), import("./taxonomy/2026-08.json"), import("./rulesets/activated.json"),
      import("./rulesets/meta/v1.json"), import("./rulesets/meta/v3.json"),
    ]);
    // v1 stays readable as a reviewed file. The registry and the lock name v3 only, so v1 is never selected.
    const files: Readonly<Record<string, unknown>> = Object.freeze({ "meta/v1.json": metaV1.default, "meta/v3.json": metaV3.default });
    return {
      registry: prepareRegistry(channels.default),
      taxonomy: prepareTaxonomy(taxonomy.default),
      lock: prepareLock(lock.default),
      rulesetFile: (path: string) => (Object.prototype.hasOwnProperty.call(files, path) ? files[path] : undefined),
    };
  })().catch((error: unknown) => {
    committed = null;
    throw error;
  });
  return committed;
}

// ------------------------------------------------------------------------------------------------- the ruleset chain

export type ResolvedRuleset =
  | { state: Exclude<RulesetState, { kind: "ready" }> }
  | { state: Extract<RulesetState, { kind: "ready" }>; row: ActiveRulesetRow; oldestSourceReviewAt: string; named: readonly NamedMetafield[] };

const unavailable = (detail: string): ResolvedRuleset => ({ state: { kind: "unavailable", detail } });
const invalidRuleset = (problems: string[]): ResolvedRuleset => ({ state: { kind: "invalid", problems } });

/**
 * The channel's governed ruleset: file, lock entry and database row must agree. No active row: missing. A read that
 * fails: unavailable. Anything that disagrees (a row the lock does not name with the same hash, path and commit; a
 * committed file that is not the row's content; a content that does not hash to its SHA-256; another taxonomy; no
 * source review time; a ruleset that does not load for guidance): invalid.
 */
export async function resolveRuleset(channel: string, registryPath: string, repository: PolicyRepository, governance: PolicyGovernance): Promise<ResolvedRuleset> {
  let rows: ActiveRulesetRow[];
  try {
    rows = await repository.activeRulesets(channel);
  } catch {
    return unavailable("the active ruleset could not be read");
  }
  if (rows.length === 0) return { state: { kind: "missing" } };
  if (rows.length > 1) return invalidRuleset([`${rows.length} active rulesets for ${channel}`]);
  const row = rows[0];
  if (!governance.lock.ok) return invalidRuleset(governance.lock.problems);
  if (!governance.taxonomy.ok) return invalidRuleset(governance.taxonomy.problems);

  const problems: string[] = [];
  if (row.channel !== channel) problems.push(`the active ruleset is for ${row.channel}, not ${channel}`);
  if (row.path !== registryPath) problems.push(`the active ruleset ${row.path} is not the registry's ${registryPath}`);
  if (sha256Hex(row.content) !== row.content_sha256) problems.push("the stored content does not hash to its recorded SHA-256");
  const locked = governance.lock.entries.find((entry) => entry.channel === row.channel && entry.version === row.version);
  if (!locked) problems.push(`the lock names no activated ruleset ${row.channel} v${row.version}`);
  else {
    if (locked.sha256 !== row.content_sha256) problems.push("the lock's SHA-256 is not the active ruleset's");
    if (locked.path !== row.path) problems.push("the lock's path is not the active ruleset's");
    if (locked.commit_sha !== row.commit_sha) problems.push("the lock's commit is not the active ruleset's");
  }
  const file = governance.rulesetFile(row.path);
  if (file === undefined) problems.push(`no reviewed ruleset file is committed at ${row.path}`);
  else if (canonicalJson(file) !== row.content) problems.push("the committed ruleset file is not the active ruleset's content");
  if (row.taxonomy_sha256 !== governance.taxonomy.taxonomy.sha256) problems.push("the active ruleset's taxonomy is not the pinned snapshot");
  let content: unknown;
  try {
    content = JSON.parse(row.content);
  } catch {
    problems.push("the stored content is not JSON");
  }
  if (problems.length > 0) return invalidRuleset(problems);
  const named = namedEvidenceFields(content);
  if (!named.ok) return invalidRuleset(named.problems);

  let oldest: string | null;
  try {
    oldest = await repository.oldestSourceReview(row.id);
  } catch {
    return unavailable("the ruleset's source reviews could not be read");
  }
  if (oldest === null) return invalidRuleset(["the ruleset records no source review time"]);
  let oldestSourceReviewAt: string;
  try {
    oldestSourceReviewAt = instant(oldest) as string;
  } catch {
    return invalidRuleset(["the oldest source review is not a time"]);
  }
  const state = loadRuleset(
    { kind: "loaded", path: row.path, content, recorded_sha256: row.content_sha256, lifecycle: "active", purpose: "guidance", oldest_source_review_at: oldestSourceReviewAt },
    governance.taxonomy,
  );
  if (state.kind !== "ready") return { state };
  return { state, row, oldestSourceReviewAt, named: named.fields };
}

// ------------------------------------------------------------------------------------------------------ snapshots

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The rows no other row supersedes: the head of each chain. */
export function heads<T extends { id: string; supersedes: string | null }>(rows: readonly T[]): T[] {
  const superseded = new Set(rows.map((row) => row.supersedes).filter((id): id is string => id !== null));
  return rows.filter((row) => !superseded.has(row.id));
}

/**
 * The answer snapshot's records, from this product's answer chains. Each question's head decides: an answer head is
 * the current answer (active); a revocation head reports the answer it revoked as revoked. Superseded answers are not
 * in the snapshot. Whether a record counts (question version, options, expiry, answered after the assessment, fact
 * fingerprint) is the engine's answer snapshot (answers.ts), unchanged.
 */
export function answerRecords(rows: readonly AnswerRow[]): PolicyAnswerRecord[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const records: PolicyAnswerRecord[] = [];
  for (const head of heads(rows)) {
    const answer = head.action === "revocation" && head.supersedes !== null ? byId.get(head.supersedes) : head;
    if (!answer || answer.action !== "answer") continue;
    records.push({
      question_id: answer.question_id,
      question_version: Number(answer.question_version),
      answer: Array.isArray(answer.answer) ? answer.answer.map((value) => String(value)) : [],
      fact_fingerprint: answer.fact_fingerprint ?? "",
      answered_at: instant(answer.answered_at) as string,
      valid_until: instant(answer.valid_until) ?? "",
      status: head.action === "revocation" ? "revoked" : "active",
    });
  }
  return records.sort((a, b) => byText(a.question_id, b.question_id) || byText(a.answered_at, b.answered_at));
}

/**
 * The authorisation snapshot's records: the shop's current records (chain heads) that cover this product. A record
 * covers it when its product scope is empty (an entity-level record: the advertiser, a Meta business, ad account or
 * Page) or names the product or a node on its category's path. A revoked head stays in the snapshot as revoked.
 * Nothing is checked with an issuer or with Meta, and no record ever satisfies a requirement in V1 (authorisations.ts).
 */
export function authorisationRecords(rows: readonly AuthorisationRow[], productId: number, categoryPath: readonly string[]): PolicyAuthorisationRecord[] {
  const covering = new Set([String(productId), ...categoryPath]);
  const sortedText = (values: readonly string[] | null) => [...(values ?? [])].map(String).sort(byText);
  return heads(rows)
    .filter((row) => (row.product_scope ?? []).length === 0 || row.product_scope.some((scope) => covering.has(scope)))
    .map((row): PolicyAuthorisationRecord => ({
      template: row.requirement_type,
      holder_type: row.holder_type,
      holder_reference: row.holder_reference,
      issuer: row.issuer,
      state: row.state as PolicyAuthorisationRecord["state"],
      valid_from: instant(row.valid_from),
      valid_until: instant(row.valid_until),
      scope: { activity: sortedText(row.activity_scope), products: sortedText(row.product_scope), jurisdictions: sortedText(row.jurisdiction_scope), campaign: null },
    }))
    .sort((a, b) => byText(canonicalJson(a), canonicalJson(b)));
}

// ------------------------------------------------------------------------------------------- time state and the key

/** Raise when the key's composition changes. */
export const ASSESSMENT_KEY_VERSION = 1 as const;

export interface TimeState {
  ruleset: { status: "fresh" | "review_due" | "stale"; review_warning_at: string; hard_limit_at: string; oldest_source_review_at: string } | null;
  answers: AnswerUse[];
  authorisations: Array<{ template: string; holder_type: string; holder_reference: string | null; status: AuthorisationStatus }>;
}

/**
 * The time state at an assessment time: the ruleset's freshness (from its oldest source review), each answer's
 * validity and each authorisation's state. Two times with the same time state and inputs give the same result, so
 * they share one key and one recorded assessment.
 */
export function timeStateAt(ruleset: PreparedRuleset, oldestSourceReviewAt: string, request: AssessmentRequest): TimeState {
  const at = Date.parse(request.assessed_at);
  const { status, review_warning_at, hard_limit_at } = freshnessAt(ruleset, at);
  return {
    ruleset: { status, review_warning_at, hard_limit_at, oldest_source_review_at: oldestSourceReviewAt },
    answers: [...answerSnapshot(ruleset, request.evidence, request.answers, at).uses],
    authorisations: request.authorisations.map((record) => ({
      template: record.template, holder_type: record.holder_type, holder_reference: record.holder_reference, status: recordStatus(record, at),
    })),
  };
}

export interface AssessmentKeyParts {
  shop_key: number;
  product_id: number;
  channel: string;
  evidence_package_sha256: string | null;
  extension_sha256: string | null;
  ruleset_sha256: string | null;
  registry_sha256: string;
  taxonomy_sha256: string | null;
  answers_sha256: string | null;
  authorisations_sha256: string | null;
  engine_version: number | null;
  time_state: TimeState;
}

/** The assessment key: SHA-256 of the canonical JSON of every material input, the shop, product and channel. */
export function assessmentKey(parts: AssessmentKeyParts): string {
  return sha256Hex(canonicalJson({ key_version: ASSESSMENT_KEY_VERSION, ...parts }));
}

// ---------------------------------------------------------------------------------------------------- the service

export interface AssessProductPolicyInput {
  /** Server-derived: the session's workspace and user. Never a browser-supplied shop or workspace ID. */
  workspaceId: string;
  actorId: string;
  productId: number;
  channel: string;
  /**
   * The stored package to assess (OT-ONEOFF-01, RA-3; 6.5-4 interpretation 1): one the caller captured or stored, by
   * its SHA-256. It must be this product's, in this workspace and shop. Omitted: the product's latest stored package.
   */
  packageSha256?: string;
}

export interface PolicyServiceDeps {
  repository: PolicyRepository;
  mirror: MirrorReads;
  governance: () => Promise<PolicyGovernance>;
  logger?: Logger;
}

export function defaultPolicyServiceDeps(): PolicyServiceDeps {
  return { repository: supabasePolicyRepository(), mirror: supabaseMirrorReads(), governance: committedGovernance };
}

export type ServiceRefusalCode = RefusalCode | "product_not_found";

export interface AssessmentProvenance {
  evidence_package_sha256: string | null;
  extension_sha256: string | null;
  ruleset: { channel: string; version: number; path: string; sha256: string; commit_sha: string } | null;
  registry_sha256: string;
  taxonomy_sha256: string | null;
  answers_sha256: string | null;
  authorisations_sha256: string | null;
  engine_version: number | null;
  time_state: TimeState;
}

export interface StoredAssessment {
  id: string;
  assessment_key: string;
  /** The first recorded assessment time for this key; recomputation uses it. */
  assessed_at: string;
  /** False when the key was already recorded (a retry or a concurrent request): the stored row is returned. */
  created: boolean;
  provenance: AssessmentProvenance;
}

export type PolicyServiceResult =
  | { kind: "refused"; channel: string; code: ServiceRefusalCode; problems: string[] }
  | { kind: "no_policy_decision"; channel: string; mode: "not_advertising"; registry_sha256: string }
  | { kind: "not_assessed"; channel: string; decision: "not_assessed"; assessment: StoredAssessment }
  | {
    kind: "assessed";
    channel: string;
    /** The decision procedure's result, with the stored assessed_at. */
    result: Extract<PolicyResult, { kind: "assessed" }>;
    assessment: StoredAssessment;
    /** The ruleset is past its hard limit: the decision is never positive and Meta generation is refused (FR22). */
    ruleset_stale: boolean;
    stale_code: "policy_ruleset_stale" | null;
    /** The row IDs this assessment read, sorted: the product's answer rows and the shop's authorisation rows. Not part of the key. */
    inputs: AssessmentInputRows;
  };

export interface AssessmentInputRows {
  answer_ids: string[];
  authorisation_ids: string[];
}

/** The record functions' ownership refusals: to the caller they look like an unknown product, as in Task 4. */
const OWNERSHIP_CODES = new Set(["workspace_access_denied", "policy_product_not_found"]);

/** A refusal: never recorded as an assessment (the service) or as an answer or record (the owner endpoints). */
export class Refusal extends Error {
  constructor(readonly code: ServiceRefusalCode, readonly problems: string[]) {
    super(code);
  }
}

const dbRefusal = (error: unknown, what: string): Refusal =>
  error instanceof PolicyDatabaseError && OWNERSHIP_CODES.has(error.code)
    ? new Refusal("product_not_found", [])
    : new Refusal("policy_unavailable", [error instanceof PolicyDatabaseError ? `${what}: ${error.code}` : `${what} failed`]);

/** Assess one product for one channel, on demand, and return the recorded assessment or the refusal. */
export async function assessProductPolicy(input: AssessProductPolicyInput, deps: PolicyServiceDeps = defaultPolicyServiceDeps()): Promise<PolicyServiceResult> {
  const channel = typeof input.channel === "string" ? input.channel : "";
  const logger = deps.logger ?? log;
  const context = { workspaceId: input.workspaceId, productId: input.productId, channel: channel.slice(0, 64) };
  try {
    return await assess(input, channel, deps, logger);
  } catch (error) {
    const refusal = error instanceof Refusal ? error : new Refusal("policy_unavailable", ["unexpected failure"]);
    // Operational events only: a refusal is never recorded as an assessment.
    if (refusal.code === "policy_channel_unknown" || refusal.code === "product_not_found") logger.warn("policy assessment refused", { ...context, code: refusal.code });
    else logger.error("policy assessment refused", { ...context, code: refusal.code, problems: refusal.problems.slice(0, 20) }, error instanceof Refusal ? undefined : error);
    return { kind: "refused", channel, code: refusal.code, problems: refusal.problems };
  }
}

async function assess(input: AssessProductPolicyInput, channel: string, deps: PolicyServiceDeps, logger: Logger): Promise<PolicyServiceResult> {
  const { repository, mirror } = deps;
  const productId = input.productId;
  if (!Number.isSafeInteger(productId) || productId <= 0 || typeof input.workspaceId !== "string" || typeof input.actorId !== "string") {
    throw new Refusal("product_not_found", []);
  }

  let governance: PolicyGovernance;
  try {
    governance = await deps.governance();
  } catch {
    throw new Refusal("policy_unavailable", ["the governed policy files could not be loaded"]);
  }

  // 0. Ownership.
  let shopKey: number | null;
  try {
    shopKey = await repository.ownedShop(input.workspaceId, input.actorId);
  } catch {
    throw new Refusal("policy_unavailable", ["the workspace could not be read"]);
  }
  if (shopKey === null) throw new Refusal("product_not_found", []);
  try {
    if (!(await mirror.product(shopKey, productId))) throw new Refusal("product_not_found", []);
  } catch (error) {
    if (error instanceof Refusal) throw error;
    throw new Refusal("policy_unavailable", ["the product could not be read"]);
  }

  // 1 to 3. The registry.
  if (!governance.registry.ok) throw new Refusal("policy_unavailable", governance.registry.problems);
  const registry = governance.registry.registry;
  const entry = registry.lookup(channel);
  if (!entry) throw new Refusal("policy_channel_unknown", []);
  if (entry.mode === "not_advertising") return { kind: "no_policy_decision", channel, mode: "not_advertising", registry_sha256: registry.sha256 };
  if (entry.mode === "unsupported_v1") return recordNotAssessed(input, channel, shopKey, governance.registry, repository);

  // 4. The ruleset chain.
  const resolved = await resolveRuleset(channel, entry.ruleset, repository, governance);
  if (resolved.state.kind !== "ready" || !("row" in resolved)) {
    const state = resolved.state;
    if (state.kind === "missing") throw new Refusal("policy_ruleset_missing", []);
    if (state.kind === "unavailable") throw new Refusal("policy_unavailable", [state.detail]);
    throw new Refusal("policy_ruleset_invalid", state.kind === "invalid" ? state.problems : []);
  }
  const ruleset = resolved.state.ruleset;

  // 5. The stored package and an extension built now, describing the same product sync. No rebuild: see consistentEvidence.
  const { stored, built } = await consistentEvidence(input, shopKey, productId, resolved, ruleset, repository, mirror);
  const evidence = engineEvidence(stored.pkg, built.extension);

  // 6. Snapshots, time state, key.
  let answerRows: AnswerRow[];
  let authorisationRows: AuthorisationRow[];
  try {
    [answerRows, authorisationRows] = await Promise.all([repository.answers(shopKey, productId), repository.authorisations(shopKey)]);
  } catch {
    throw new Refusal("policy_unavailable", ["the answer or authorisation records could not be read"]);
  }
  const request = assessmentRequest(channel, repository.now(), ruleset, productId, evidence, answerRows, authorisationRows);
  const timeState = timeStateAt(ruleset, resolved.oldestSourceReviewAt, request);
  const parts: AssessmentKeyParts = {
    shop_key: shopKey,
    product_id: productId,
    channel,
    evidence_package_sha256: stored.sha256,
    extension_sha256: built.sha256,
    ruleset_sha256: ruleset.sha256,
    registry_sha256: registry.sha256,
    taxonomy_sha256: ruleset.taxonomy.sha256,
    answers_sha256: sha256Hex(canonicalJson(request.answers)),
    authorisations_sha256: sha256Hex(canonicalJson(request.authorisations)),
    engine_version: POLICY_ENGINE_VERSION,
    time_state: timeState,
  };
  const key = assessmentKey(parts);

  // 7. The decision procedure, unchanged.
  const result = decide(request, { registry: governance.registry, ruleset: resolved.state });
  if (result.kind === "refused") throw new Refusal(result.code, result.problems);
  if (result.kind !== "assessed") throw new Refusal("policy_unavailable", [`unexpected result ${result.kind}`]);
  if (timeState.ruleset === null || result.freshness.status !== timeState.ruleset.status) throw new Refusal("policy_unavailable", ["the time state disagrees with the decision's freshness"]);

  // Record the extension, then the assessment (one row per shop and key).
  try {
    await repository.recordExtension(input.workspaceId, input.actorId, productId, { sha256: built.sha256, canonical: built.canonical });
  } catch (error) {
    throw dbRefusal(error, "policy_record_evidence_extension");
  }
  let recorded;
  try {
    recorded = await repository.recordAssessment(input.workspaceId, input.actorId, productId, {
      channel,
      channel_mode: "required",
      assessment_key: key,
      evidence_package_sha256: parts.evidence_package_sha256,
      extension_sha256: parts.extension_sha256,
      ruleset_sha256: parts.ruleset_sha256,
      registry_sha256: parts.registry_sha256,
      taxonomy_sha256: parts.taxonomy_sha256,
      answers_sha256: parts.answers_sha256,
      authorisations_sha256: parts.authorisations_sha256,
      engine_version: parts.engine_version,
      ruleset_freshness: result.freshness.status,
      time_state: timeState,
      coverage: result.assessment.coverage,
      areas: result.assessment.areas,
      requirements: result.assessment.requirements,
      constraints: result.assessment.constraints,
      decision: result.decision,
      primary_reason: result.primary_reason,
      reasons: [...result.decision_reasons, ...result.assessment.reasons],
      inputs: request,
      output: result,
      assessed_at: request.assessed_at,
    });
  } catch (error) {
    throw dbRefusal(error, "policy_record_assessment");
  }
  const assessedAt = instant(recorded.assessed_at) as string;
  if (!recorded.created) logger.info("policy assessment reused", { workspaceId: input.workspaceId, productId, channel, assessmentId: recorded.id });
  const stale = result.freshness.status === "stale";
  return {
    kind: "assessed",
    channel,
    result: { ...result, assessed_at: assessedAt },
    assessment: {
      id: recorded.id,
      assessment_key: recorded.assessment_key,
      assessed_at: assessedAt,
      created: recorded.created,
      provenance: {
        evidence_package_sha256: parts.evidence_package_sha256,
        extension_sha256: parts.extension_sha256,
        ruleset: { channel: resolved.row.channel, version: resolved.row.version, path: resolved.row.path, sha256: resolved.row.content_sha256, commit_sha: resolved.row.commit_sha },
        registry_sha256: parts.registry_sha256,
        taxonomy_sha256: parts.taxonomy_sha256,
        answers_sha256: parts.answers_sha256,
        authorisations_sha256: parts.authorisations_sha256,
        engine_version: parts.engine_version,
        time_state: timeState,
      },
    },
    ruleset_stale: stale,
    stale_code: stale ? "policy_ruleset_stale" : null,
    inputs: { answer_ids: answerRows.map((row) => row.id).sort(byText), authorisation_ids: authorisationRows.map((row) => row.id).sort(byText) },
  };
}

/**
 * Step 6's request: the decision's inputs from the rows read. The service and the owner's questions (OT-ONEOFF-01, RA-6)
 * build it the same way, so the owner's current decision is the one an assessment now would record.
 */
export function assessmentRequest(
  channel: string, at: number, ruleset: PreparedRuleset, productId: number, evidence: PolicyProductEvidence,
  answerRows: readonly AnswerRow[], authorisationRows: readonly AuthorisationRow[],
): AssessmentRequest {
  const categoryPath = evidence.category_id === null ? [] : (ruleset.taxonomy.path(evidence.category_id) ?? [evidence.category_id]);
  return {
    channel,
    assessed_at: new Date(at).toISOString(),
    evidence,
    answers: answerRecords(answerRows),
    authorisations: authorisationRecords(authorisationRows, productId, categoryPath),
  };
}

export type ChannelReadiness =
  | { kind: "ready"; channel: string; ruleset: { version: number; sha256: string }; freshness: Freshness }
  | { kind: "no_policy_decision"; channel: string }
  | { kind: "not_assessed"; channel: string }
  | { kind: "refused"; channel: string; code: RefusalCode | "policy_ruleset_stale"; problems: string[] };

/**
 * The channel-readiness precheck (OT-ONEOFF-01, PR B; Revision 2 section 2.6 step 4): the registry and the ruleset chain
 * only, by the same steps as an assessment (1 to 4) and the ruleset's freshness now. It reads no product, workspace,
 * package, answer or record, and writes nothing. A caller captures a package or assesses only when it is ready.
 */
export async function policyChannelReadiness(channel: string, deps: Pick<PolicyServiceDeps, "repository" | "governance">): Promise<ChannelReadiness> {
  const name = typeof channel === "string" ? channel : "";
  const refused = (code: RefusalCode | "policy_ruleset_stale", problems: string[] = []): ChannelReadiness => ({ kind: "refused", channel: name, code, problems });
  let governance: PolicyGovernance;
  try {
    governance = await deps.governance();
  } catch {
    return refused("policy_unavailable", ["the governed policy files could not be loaded"]);
  }
  if (!governance.registry.ok) return refused("policy_unavailable", governance.registry.problems);
  const entry = governance.registry.registry.lookup(name);
  if (!entry) return refused("policy_channel_unknown");
  if (entry.mode === "not_advertising") return { kind: "no_policy_decision", channel: name };
  if (entry.mode === "unsupported_v1") return { kind: "not_assessed", channel: name };
  const resolved = await resolveRuleset(name, entry.ruleset, deps.repository, governance);
  if (resolved.state.kind !== "ready" || !("row" in resolved)) {
    const state = resolved.state;
    if (state.kind === "missing") return refused("policy_ruleset_missing");
    if (state.kind === "unavailable") return refused("policy_unavailable", [state.detail]);
    return refused("policy_ruleset_invalid", state.kind === "invalid" ? state.problems : []);
  }
  const ruleset = resolved.state.ruleset;
  const freshness = freshnessAt(ruleset, deps.repository.now());
  if (freshness.status === "stale") return refused("policy_ruleset_stale");
  return { kind: "ready", channel: name, ruleset: { version: resolved.row.version, sha256: ruleset.sha256 }, freshness };
}

/**
 * The product's latest stored Task 4 package, or the stored package the caller names (input.packageSha256), and an
 * extension built now from the mirror, which must describe the same product sync (`extensionMatchesPackage`). Each is
 * read once, and nothing is rebuilt. A named package that is not this product's in this workspace and shop, or is not
 * a SHA-256, is missing.
 *
 * The specification rebuilds both once on a mismatch ("If a sync landed in between, the route rebuilds both once";
 * test E1). That rebuild belongs to the callers (the brief gate and the Meta recommendation orchestrator, later PRs of
 * OT-ONEOFF-01): they capture a package with briefs/evidence-package/capture.ts (0070, store_evidence_package) and name
 * it here. The policy module never builds, seals or stores a package: building one needs inputs it may not read (the
 * other products' titles, the shop's snapshot, the prompt and routing versions), and the record functions accept only
 * a stored package (policy_check_package). So a mismatch refuses with policy_unavailable (`evidence_inconsistent`,
 * with what differs), and nothing is recorded.
 */
export async function consistentEvidence(
  input: AssessProductPolicyInput, shopKey: number, productId: number, resolved: Extract<ResolvedRuleset, { row: ActiveRulesetRow }>, ruleset: PreparedRuleset,
  repository: PolicyRepository, mirror: MirrorReads,
): Promise<{ stored: StoredPackage; built: BuiltExtension }> {
  const named = input.packageSha256;
  if (named !== undefined && (typeof named !== "string" || !/^[0-9a-f]{64}$/.test(named))) throw new Refusal("policy_unavailable", ["evidence_package_missing"]);
  let stored: StoredPackage | null;
  let rows;
  try {
    stored = await repository.latestPackage(input.workspaceId, shopKey, productId, named ?? null);
    rows = await readExtensionMirror(mirror, shopKey, productId, resolved.named);
  } catch {
    throw new Refusal("policy_unavailable", ["the evidence package or the product's mirror rows could not be read"]);
  }
  if (!stored) throw new Refusal("policy_unavailable", ["evidence_package_missing"]);
  if (!rows) throw new Refusal("product_not_found", []);
  let built: BuiltExtension;
  try {
    built = buildPolicyEvidenceExtension({
      packageSha256: stored.sha256, rulesetSha256: ruleset.sha256, taxonomy: { release: ruleset.taxonomy.release, sha256: ruleset.taxonomy.sha256 },
      shopKey, mirror: rows, named: resolved.named,
    });
  } catch {
    throw new Refusal("policy_unavailable", ["the policy evidence extension could not be built"]);
  }
  const problems = extensionMatchesPackage(stored.pkg, stored.sha256, built.extension);
  if (problems.length > 0) throw new Refusal("policy_unavailable", ["evidence_inconsistent", ...problems]);
  return { stored, built };
}

async function recordNotAssessed(input: AssessProductPolicyInput, channel: string, shopKey: number, registryLoad: RegistryLoad, repository: PolicyRepository): Promise<PolicyServiceResult> {
  const assessedAt = new Date(repository.now()).toISOString();
  const result = decide({ channel, assessed_at: assessedAt } as AssessmentRequest, { registry: registryLoad, ruleset: { kind: "missing" } });
  if (result.kind !== "not_assessed") throw new Refusal("policy_unavailable", [`unexpected result ${result.kind}`]);
  const timeState: TimeState = { ruleset: null, answers: [], authorisations: [] };
  const parts: AssessmentKeyParts = {
    shop_key: shopKey, product_id: input.productId, channel, evidence_package_sha256: null, extension_sha256: null, ruleset_sha256: null,
    registry_sha256: result.registry_sha256, taxonomy_sha256: null, answers_sha256: null, authorisations_sha256: null, engine_version: null, time_state: timeState,
  };
  const key = assessmentKey(parts);
  let recorded;
  try {
    recorded = await repository.recordAssessment(input.workspaceId, input.actorId, input.productId, {
      channel, channel_mode: "unsupported_v1", assessment_key: key,
      evidence_package_sha256: null, extension_sha256: null, ruleset_sha256: null, registry_sha256: result.registry_sha256,
      taxonomy_sha256: null, answers_sha256: null, authorisations_sha256: null, engine_version: null, ruleset_freshness: null,
      time_state: timeState, coverage: "not_assessed", areas: {}, requirements: [], constraints: [], decision: "not_assessed",
      primary_reason: null, reasons: [], inputs: { channel, channel_mode: "unsupported_v1", registry_sha256: result.registry_sha256, assessed_at: assessedAt },
      output: result, assessed_at: assessedAt,
    });
  } catch (error) {
    throw dbRefusal(error, "policy_record_assessment");
  }
  return {
    kind: "not_assessed",
    channel,
    decision: "not_assessed",
    assessment: {
      id: recorded.id,
      assessment_key: recorded.assessment_key,
      assessed_at: instant(recorded.assessed_at) as string,
      created: recorded.created,
      provenance: {
        evidence_package_sha256: null, extension_sha256: null, ruleset: null, registry_sha256: result.registry_sha256, taxonomy_sha256: null,
        answers_sha256: null, authorisations_sha256: null, engine_version: null, time_state: timeState,
      },
    },
  };
}

// --------------------------------------------------------------------------------------------------- recomputation

/**
 * Recompute a recorded assessment from what it stored: its inputs (with their original assessed_at), the ruleset
 * content it names and the oldest source review in its time state. The same engine version gives the same output.
 */
export function recomputeAssessment(
  stored: { inputs: AssessmentRequest; time_state: TimeState; ruleset: { path: string; content: unknown; sha256: string } },
  governance: Pick<PolicyGovernance, "registry" | "taxonomy">,
): PolicyResult {
  const ruleset = loadRuleset({
    kind: "loaded", path: stored.ruleset.path, content: stored.ruleset.content, recorded_sha256: stored.ruleset.sha256, lifecycle: "active", purpose: "guidance",
    oldest_source_review_at: stored.time_state.ruleset?.oldest_source_review_at,
  }, governance.taxonomy);
  return decide(stored.inputs, { registry: governance.registry, ruleset });
}
