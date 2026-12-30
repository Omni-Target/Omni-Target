import "server-only";
import { z } from "zod";
import { createLogger, type Logger } from "@/platform/logger";
import { addMonthsUtc, answerSnapshot, wellFormedAnswer } from "./answers";
import { recordStatus } from "./authorisations";
import type { AnswerUse, AuthorisationStatus, PolicyAuthorisationRecord, PolicyProductEvidence } from "./contract";
import { decide, type PolicyResult } from "./decision";
import { applicableQuestions, openQuestions, unresolvedAreaQuestions, type ApplicableQuestions } from "./engine";
import { engineEvidence, instant, supabaseMirrorReads, type MirrorReads } from "./extension";
import { factFingerprint, isKnownFactKey } from "./facts";
import {
  PolicyDatabaseError, supabasePolicyRepository, type AnswerRow, type AuthorisationRow, type AuthorisationToRecord, type PolicyOwnerRepository,
  type StoredAuthorisationRow,
} from "./repository";
import type { PreparedRuleset, QuestionDef } from "./ruleset";
import {
  answerRecords, assessmentRequest, committedGovernance, consistentEvidence, heads, Refusal, resolveRuleset, type PolicyGovernance, type ResolvedRuleset,
} from "./service";

/**
 * The workspace owner's policy questions, answers and authorisation records (Phase 6.5, task 6.5-5; decisions P11, P13
 * and P16). Backend only: the owner endpoints under /api/policy call these, and nothing else does. No UI, no
 * notification and no reassessment: an answer or record changes the inputs of the next on-demand assessment, so its key
 * changes (the assessment service, task 6.5-4); nothing is reassessed in the background, in bulk or across the catalogue.
 *
 * Identity. The route derives the workspace and actor from the authenticated session (the actor's own current
 * workspace); nothing here takes a shop or workspace from the browser. The shop is the one bound to that workspace when
 * the actor owns it (repository.ownedShop), and every write goes through a 0067 function that checks the workspace,
 * actor and shop again (policy_owner_shop). Another shop's product, answer or record looks unknown.
 *
 * Answers (spec "Review questions, answers and invalidation"). A question is asked only when the channel's governed
 * active ruleset (the chain the service resolves) asks it about this product: the requirements its category resolves to
 * (engine.applicableQuestions). Nothing is asked about a flagged bundle or a combined-listing parent. Since
 * OT-ONEOFF-01 PR C (approval RA-6; Revision 2 section 2.8) a question is also actionable only now: the product's
 * current decision (decide(), the service's own inputs, recorded nowhere) withholds for unresolved or restricted
 * reasons alone, and the question belongs to an area whose outcome is unresolved. Nothing is asked about a prohibited,
 * not-covered or requirement-outstanding product, or while the ruleset is stale, and an answer to any other question is
 * refused (policy_question_not_actionable). Revoking an answer is always allowed. An answer holds
 * option values only (no free text), for the question's current version, against the product's latest stored Task 4
 * package and the facts the owner was shown: the request repeats the package SHA-256 and the question's fact
 * fingerprint, and both must still be the current ones. The fingerprint is computed here from the question's own fact
 * keys, never taken from the request. valid_until is the question's validity (P16: 12 months) from the database's answer
 * time (see answerValidUntil). Answering again supersedes; revoking appends a revocation. Nothing is overwritten.
 *
 * Authorisation records (spec "External authorisation and merchant attestation"; P13). The owner records what they hold
 * (attested) or do not hold (missing), with the typed holder and scope, or revokes a record. An attestation never
 * satisfies a requirement, and nothing here verifies anything: the holder reference is the merchant's string, not checked
 * with Meta or any issuer, and no document is proof of authenticity. 'verified' is refused here, by the function and by
 * the table's V1 check; there is no path to it. Campaign scope is reserved and stays empty.
 */

const log = createLogger({ module: "policy-owner" });

// ------------------------------------------------------------------------------------------------------- results

export type OwnerRefusalCode =
  | "invalid_request"
  | "shop_not_connected"
  | "product_not_found"
  | "policy_channel_unknown"
  | "policy_channel_not_assessed"
  | "policy_ruleset_missing"
  | "policy_ruleset_invalid"
  | "policy_unavailable"
  | "policy_evidence_package_missing"
  | "policy_evidence_inconsistent"
  | "policy_evidence_changed"
  | "policy_question_not_found"
  | "policy_question_not_applicable"
  | "policy_question_not_actionable"
  | "policy_question_version_invalid"
  | "policy_answer_invalid"
  | "policy_answer_not_found"
  | "policy_answer_already_revoked"
  | "policy_authorisation_invalid"
  | "policy_authorisation_verified_not_accepted_v1"
  | "policy_authorisation_not_found"
  | "policy_authorisation_mismatch"
  | "policy_authorisation_already_superseded"
  | "policy_authorisation_already_revoked"
  | "policy_authorisation_scope_product_missing";

/** The HTTP status of each refusal. */
export const OWNER_REFUSAL_STATUS: Readonly<Record<OwnerRefusalCode, number>> = Object.freeze({
  invalid_request: 400,
  shop_not_connected: 409,
  product_not_found: 404,
  policy_channel_unknown: 400,
  policy_channel_not_assessed: 409,
  policy_ruleset_missing: 503,
  policy_ruleset_invalid: 503,
  policy_unavailable: 503,
  policy_evidence_package_missing: 409,
  policy_evidence_inconsistent: 409,
  policy_evidence_changed: 409,
  policy_question_not_found: 404,
  policy_question_not_applicable: 409,
  policy_question_not_actionable: 409,
  policy_question_version_invalid: 409,
  policy_answer_invalid: 400,
  policy_answer_not_found: 404,
  policy_answer_already_revoked: 409,
  policy_authorisation_invalid: 400,
  policy_authorisation_verified_not_accepted_v1: 422,
  policy_authorisation_not_found: 404,
  policy_authorisation_mismatch: 409,
  policy_authorisation_already_superseded: 409,
  policy_authorisation_already_revoked: 409,
  policy_authorisation_scope_product_missing: 409,
});

/** Client-safe messages. A validation refusal adds what was wrong with the request; nothing internal is exposed. */
const MESSAGES: Readonly<Record<OwnerRefusalCode, string>> = Object.freeze({
  invalid_request: "Invalid request",
  shop_not_connected: "Connect your Shopify store first",
  product_not_found: "Product not found",
  policy_channel_unknown: "Unknown channel",
  policy_channel_not_assessed: "This channel has no policy questions",
  policy_ruleset_missing: "Policy checks are not available yet for this channel",
  policy_ruleset_invalid: "Policy checks are unavailable for this channel",
  policy_unavailable: "Policy checks are temporarily unavailable. Please retry.",
  policy_evidence_package_missing: "Check this product against Meta's rules first",
  policy_evidence_inconsistent: "The product changed since it was last checked. Check it again",
  policy_evidence_changed: "The product or its evidence changed. Reload the questions and answer again",
  policy_question_not_found: "Unknown question",
  policy_question_not_applicable: "This question is not asked about this product",
  policy_question_not_actionable: "This question is not asked about this product now. Reload the questions",
  policy_question_version_invalid: "This question has another version now. Reload the questions and answer again",
  policy_answer_invalid: "Invalid answer",
  policy_answer_not_found: "No answer to revoke",
  policy_answer_already_revoked: "This answer is already revoked",
  policy_authorisation_invalid: "Invalid authorisation record",
  policy_authorisation_verified_not_accepted_v1: "Verified authorisations are not accepted: there is no approved verification process",
  policy_authorisation_not_found: "Authorisation record not found",
  policy_authorisation_mismatch: "A replacement must record the same requirement",
  policy_authorisation_already_superseded: "This record has already been replaced",
  policy_authorisation_already_revoked: "This record is already revoked",
  policy_authorisation_scope_product_missing: "A product this record names is no longer in your store",
});

export type OwnerResult<T> = { ok: true; value: T } | { ok: false; code: OwnerRefusalCode; message: string };

class OwnerRefusal extends Error {
  constructor(readonly code: OwnerRefusalCode, readonly detail: string | null = null, readonly problems: readonly string[] = []) {
    super(code);
  }
}

const refuse = (code: OwnerRefusalCode, detail: string | null = null, problems: readonly string[] = []) => new OwnerRefusal(code, detail, problems);
const unavailable = (problem: string) => refuse("policy_unavailable", null, [problem]);

// ---------------------------------------------------------------------------------------------------- dependencies

/** Server-derived: the session's own current workspace and user. Never a browser-supplied shop or workspace ID. */
export interface OwnerSession {
  workspaceId: string;
  actorId: string;
}

export interface PolicyOwnerDeps {
  repository: PolicyOwnerRepository;
  mirror: MirrorReads;
  governance: () => Promise<PolicyGovernance>;
  logger?: Logger;
}

export function defaultPolicyOwnerDeps(): PolicyOwnerDeps {
  return { repository: supabasePolicyRepository(), mirror: supabaseMirrorReads(), governance: committedGovernance };
}

async function run<T>(operation: string, context: Record<string, unknown>, deps: PolicyOwnerDeps, body: () => Promise<T>): Promise<OwnerResult<T>> {
  const logger = deps.logger ?? log;
  try {
    return { ok: true, value: await body() };
  } catch (error) {
    const refusal = error instanceof OwnerRefusal ? error : unavailable("unexpected failure");
    // Operational events only. Nothing the merchant typed (holder references, issuers, references) is logged.
    const event = { ...context, operation, code: refusal.code };
    if (OWNER_REFUSAL_STATUS[refusal.code] >= 500) logger.error("policy owner request refused", { ...event, problems: refusal.problems.slice(0, 20) }, error instanceof OwnerRefusal ? undefined : error);
    else logger.warn("policy owner request refused", event);
    return { ok: false, code: refusal.code, message: refusal.detail ? `${MESSAGES[refusal.code]}: ${refusal.detail}` : MESSAGES[refusal.code] };
  }
}

// --------------------------------------------------------------------------------------------------- validation

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const QUESTION_ID = /^[a-z][a-z0-9_]{0,63}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const CHANNEL = /^[a-z][a-z0-9_]{0,31}$/;
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

const validSession = (session: OwnerSession) =>
  typeof session.workspaceId === "string" && UUID.test(session.workspaceId) && typeof session.actorId === "string" && session.actorId.trim().length > 0;
const validProduct = (productId: unknown): productId is number => typeof productId === "number" && Number.isSafeInteger(productId) && productId > 0;

/**
 * The truncation rule (spec "Fingerprints over truncated text"): a question that depends on the description (an
 * excerpt) must also depend on its truncation flag and the product's Shopify updated_at, so any edit invalidates the
 * answer. Variant facts carry their own updated_at in their key, and V1 declares no metafield fact keys. A question
 * that breaks the rule is not answered.
 */
export const DESCRIPTION_FACT_KEY = "package:facts[product.description].text";
export const DESCRIPTION_COMPANION_KEYS: readonly string[] = Object.freeze(["package:facts[product.description].truncated", "package:product.shopify_updated_at"]);

export function truncationRuleHolds(factKeys: readonly string[]): boolean {
  return !factKeys.includes(DESCRIPTION_FACT_KEY) || DESCRIPTION_COMPANION_KEYS.every((key) => factKeys.includes(key) && isKnownFactKey(key));
}

/** Allowed difference between this server's clock and the database's, whose now() sets answered_at. */
export const ANSWER_CLOCK_SKEW_MS = 5 * 60_000;
const DAY_MS = 86_400_000;

/**
 * valid_until for an answer given now. answers.ts drops an answer whose valid_until is later than answered_at plus the
 * question's valid_for_months, and answered_at is the database's clock. So the validity is counted from the earliest
 * moment within the skew window: the window's start, or the UTC midnight inside it (calendar months are not monotonic
 * across a day boundary: 29 February 23:58 plus 12 months is 1 March 23:58, later than 1 March 00:01 plus 12 months).
 * The answer is valid for the question's months less at most the skew. A database clock outside the window fails
 * closed: the answer is then reported invalid (validity_exceeds_question or answered_after_assessment) and asked again.
 */
export function answerValidUntil(now: number, months: number): string {
  const from = now - ANSWER_CLOCK_SKEW_MS;
  let until = addMonthsUtc(from, months);
  const midnight = Math.ceil(from / DAY_MS) * DAY_MS;
  if (midnight <= now + ANSWER_CLOCK_SKEW_MS) until = Math.min(until, addMonthsUtc(midnight, months));
  return new Date(until).toISOString();
}

// ----------------------------------------------------------------------------------------------------- ownership

async function governanceOf(deps: PolicyOwnerDeps): Promise<PolicyGovernance> {
  try {
    return await deps.governance();
  } catch {
    throw unavailable("the governed policy files could not be loaded");
  }
}

/** The shop bound to the actor's own active workspace, or the refusal given. */
async function ownedShop(session: OwnerSession, deps: PolicyOwnerDeps, none: OwnerRefusalCode): Promise<number> {
  if (!validSession(session)) throw refuse(none);
  let shopKey: number | null;
  try {
    shopKey = await deps.repository.ownedShop(session.workspaceId, session.actorId);
  } catch {
    throw unavailable("the workspace could not be read");
  }
  if (shopKey === null) throw refuse(none);
  return shopKey;
}

type ReadyRuleset = Extract<ResolvedRuleset, { row: unknown }>;

/** The channel's governed active ruleset, by the service's chain (registry, lock, committed file, database row). */
async function channelRuleset(channel: string, governance: PolicyGovernance, deps: PolicyOwnerDeps): Promise<ReadyRuleset> {
  if (!governance.registry.ok) throw unavailable("the channel registry does not load");
  const entry = typeof channel === "string" && CHANNEL.test(channel) ? governance.registry.registry.lookup(channel) : undefined;
  if (!entry) throw refuse("policy_channel_unknown");
  if (entry.mode !== "required") throw refuse("policy_channel_not_assessed");
  const resolved = await resolveRuleset(channel, entry.ruleset, deps.repository, governance);
  if (resolved.state.kind === "ready" && "row" in resolved) return resolved;
  const state = resolved.state;
  if (state.kind === "missing") throw refuse("policy_ruleset_missing");
  if (state.kind === "unavailable") throw unavailable(state.detail);
  throw refuse("policy_ruleset_invalid", null, state.kind === "invalid" ? state.problems : []);
}

interface ProductContext {
  shopKey: number;
  resolved: ReadyRuleset;
  ruleset: PreparedRuleset;
  packageSha256: string;
  evidence: PolicyProductEvidence;
  applicable: ApplicableQuestions;
  /** The questions to ask now, a subset of applicable, or none with the reasons (actionableQuestions). */
  actionable: ApplicableQuestions;
  /** The product's answer rows, read once, and the clock reading the decision used. */
  answerRows: AnswerRow[];
  at: number;
  /** Under a restricted list (v4): the open requirements. Null before it. */
  requirements: readonly string[] | null;
}

/** The decision reasons that still let the owner's answers change the outcome (Revision 2 section 2.8). */
const ACTIONABLE_REASONS: ReadonlySet<string> = new Set(["unresolved", "restricted"]);

/**
 * The questions to ask now (OT-ONEOFF-01 PR C; RA-6; AC15). Only when the current decision withholds and every reason
 * is unresolved or restricted (none prohibited, not_covered, requirement_outstanding or policy_ruleset_stale), and then
 * only the questions of the unresolved areas. Otherwise none, with why in not_asked: not_withheld, or the reasons that
 * no answer can change, or unresolved_without_questions when no question would resolve the unresolved areas.
 */
function actionableQuestions(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, applicable: ApplicableQuestions, result: PolicyResult): ApplicableQuestions {
  if (result.kind === "refused") throw refuse(result.code, null, result.problems);
  if (result.kind !== "assessed") throw unavailable(`unexpected decision ${result.kind}`);
  if (applicable.not_asked.length > 0 || applicable.questions.length === 0) return applicable;
  const none = (notAsked: string[]): ApplicableQuestions => ({ category: applicable.category, not_asked: notAsked, questions: [] });
  if (result.decision !== "withhold") return none(["not_withheld"]);
  const blocking = result.decision_reasons.filter((reason) => !ACTIONABLE_REASONS.has(reason));
  if (blocking.length > 0) return none(blocking);
  const now = unresolvedAreaQuestions(ruleset, evidence, result.assessment);
  return now.questions.length > 0 ? now : none(["unresolved_without_questions"]);
}

/**
 * The same under a restricted list (ruleset v4): what is open now (engine.openQuestions), also while a permission is
 * outstanding, so that the merchant hears of it once and at the end. Only a prohibition or stale rules end the questions.
 */
function listedQuestions(category: ApplicableQuestions["category"], questions: readonly string[], result: PolicyResult): ApplicableQuestions {
  if (result.kind === "refused") throw refuse(result.code, null, result.problems);
  if (result.kind !== "assessed") throw unavailable(`unexpected decision ${result.kind}`);
  const none = (notAsked: string[]): ApplicableQuestions => ({ category, not_asked: notAsked, questions: [] });
  if (result.decision !== "withhold") return none(["not_withheld"]);
  const blocking = result.decision_reasons.filter((reason) => reason === "prohibited" || reason === "policy_ruleset_stale");
  if (blocking.length > 0) return none(blocking);
  return questions.length > 0 ? { category, not_asked: [], questions } : none([result.primary_reason]);
}

/**
 * One of the owner's products, for one required channel: the ruleset chain, then the latest stored Task 4 package and
 * the mirror's extension, which must describe the same product sync (the service's consistentEvidence: no rebuild),
 * then the product's current decision from the answers and authorisation records now, by the service's own request.
 */
async function productContext(session: OwnerSession, productId: number, channel: string, deps: PolicyOwnerDeps): Promise<ProductContext> {
  if (!validProduct(productId)) throw refuse("product_not_found");
  const governance = await governanceOf(deps);
  const shopKey = await ownedShop(session, deps, "product_not_found");
  try {
    if (!(await deps.mirror.product(shopKey, productId))) throw refuse("product_not_found");
  } catch (error) {
    if (error instanceof OwnerRefusal) throw error;
    throw unavailable("the product could not be read");
  }
  const resolved = await channelRuleset(channel, governance, deps);
  const ruleset = resolved.state.ruleset;
  let read: Awaited<ReturnType<typeof consistentEvidence>>;
  try {
    read = await consistentEvidence({ workspaceId: session.workspaceId, actorId: session.actorId, productId, channel }, shopKey, productId, resolved, ruleset, deps.repository, deps.mirror);
  } catch (error) {
    if (!(error instanceof Refusal)) throw unavailable("the product's evidence could not be read");
    if (error.code === "product_not_found") throw refuse("product_not_found");
    if (error.problems[0] === "evidence_package_missing") throw refuse("policy_evidence_package_missing");
    if (error.problems[0] === "evidence_inconsistent") throw refuse("policy_evidence_inconsistent", null, error.problems);
    throw refuse("policy_unavailable", null, error.problems);
  }
  const evidence = engineEvidence(read.stored.pkg, read.built.extension);
  let rows: [AnswerRow[], AuthorisationRow[]];
  try {
    rows = await Promise.all([deps.repository.answers(shopKey, productId), deps.repository.authorisations(shopKey)]);
  } catch {
    throw unavailable("the answer or authorisation records could not be read");
  }
  const at = deps.repository.now();
  const request = assessmentRequest(channel, at, ruleset, productId, evidence, rows[0], rows[1]);
  const result = decide(request, { registry: governance.registry, ruleset: resolved.state });
  const base = { shopKey, resolved, ruleset, packageSha256: read.stored.sha256, evidence, answerRows: rows[0], at };
  if (ruleset.restricted_list) {
    const assessedAt = Date.parse(request.assessed_at);
    const open = openQuestions(ruleset, { evidence, answers: answerSnapshot(ruleset, evidence, request.answers, assessedAt), authorisations: request.authorisations, assessedAt });
    const category = result.kind === "assessed" ? result.assessment.category : "uncategorised";
    const actionable = listedQuestions(category, open.questions, result);
    return { ...base, applicable: { category, not_asked: [], questions: open.questions }, actionable, requirements: open.requirements };
  }
  const applicable = applicableQuestions(ruleset, evidence, result.kind === "assessed" ? result.assessment.answers : []);
  return { ...base, applicable, actionable: actionableQuestions(ruleset, evidence, applicable, result), requirements: null };
}

/** Database refusals of the owner functions, as owner refusals. An ownership failure looks like an unknown product or shop. */
function databaseRefusal(error: unknown, ownership: OwnerRefusalCode, map: Readonly<Record<string, OwnerRefusalCode>>): OwnerRefusal {
  if (!(error instanceof PolicyDatabaseError)) return unavailable("a policy record function failed");
  if (error.code === "workspace_access_denied") return refuse(ownership);
  const code = map[error.code];
  return code ? refuse(code) : unavailable(`a policy record function refused: ${error.code}`);
}

// ------------------------------------------------------------------------------------------------------ questions

interface QuestionDisplay {
  text: string;
  options: Array<{ value: string; label: string }>;
}

/** The question wording and option labels, from the active ruleset's content. They are shown; they decide nothing. */
const displaySchema = z.looseObject({
  questions: z.array(z.looseObject({
    id: z.string(),
    text: z.string().min(1),
    answer: z.looseObject({ options: z.array(z.looseObject({ value: z.string(), label: z.string().min(1) })) }),
  })),
});

function questionDisplays(resolved: ReadyRuleset): Map<string, QuestionDisplay> {
  let parsed;
  try {
    parsed = displaySchema.safeParse(JSON.parse(resolved.row.content));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) throw refuse("policy_ruleset_invalid", null, ["a question has no wording or an option has no label"]);
  return new Map(parsed.data.questions.map((q) => [q.id, { text: q.text, options: q.answer.options.map((o) => ({ value: o.value, label: o.label })) }]));
}

export interface CurrentAnswer {
  /** The chain's head: the current answer, or the revocation of the last one. */
  id: string;
  status: "active" | "revoked";
  question_version: number;
  values: string[];
  answered_at: string;
  valid_until: string | null;
  /** Whether the answer counts now (answers.ts), and why not. A revoked answer never counts. */
  valid: boolean;
  reason: AnswerUse["reason"];
}

export interface OwnerQuestion {
  question_id: string;
  question_version: number;
  text: string;
  kind: QuestionDef["kind"];
  options: Array<{ value: string; label: string }>;
  fact_keys: string[];
  valid_for_months: number;
  /** The fingerprint of the question's facts now: an answer repeats it. */
  fact_fingerprint: string;
  answer: CurrentAnswer | null;
}

export interface OwnerQuestions {
  product_id: number;
  channel: string;
  ruleset: { version: number; sha256: string };
  /** The stored Task 4 package the answers are given against: an answer repeats it. */
  evidence_package_sha256: string;
  category: ApplicableQuestions["category"];
  /**
   * Why nothing (more) is asked: bundle_contents_unverifiable, combined_listing_composition_unverifiable, not_withheld,
   * prohibited, not_covered, requirement_outstanding, policy_ruleset_stale, unresolved_without_questions.
   */
  not_asked: string[];
  /** The requirements the questions belong to, under a restricted list (v4); null before it. */
  requirements: string[] | null;
  /** What the owner calls the product: offered while Shopify gives it no category (v4). It decides nothing. */
  category_name: OwnerQuestion | null;
  /** The questions to ask now: only those of the unresolved areas, and only while answers can change the decision. */
  questions: OwnerQuestion[];
  /** The current answers to questions not asked now, so the owner can still see and revoke them. */
  other_answers: Array<CurrentAnswer & { question_id: string }>;
}

/** The current answer to each question, from the product's chains (one per question), and whether it counts at `at`. */
function currentAnswers(rows: readonly AnswerRow[], ruleset: PreparedRuleset, evidence: PolicyProductEvidence, at: number): Map<string, CurrentAnswer> {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const uses = new Map(answerSnapshot(ruleset, evidence, answerRecords(rows), at).uses.map((use) => [use.question_id, use]));
  const current = new Map<string, CurrentAnswer>();
  for (const head of heads(rows)) {
    const answer = head.action === "revocation" && head.supersedes !== null ? byId.get(head.supersedes) : head;
    if (!answer || answer.action !== "answer") continue;
    const use = uses.get(head.question_id);
    current.set(head.question_id, {
      id: head.id,
      status: head.action === "revocation" ? "revoked" : "active",
      question_version: Number(answer.question_version),
      values: Array.isArray(answer.answer) ? answer.answer.map(String) : [],
      answered_at: instant(answer.answered_at) as string,
      valid_until: instant(answer.valid_until),
      valid: use?.valid ?? false,
      reason: use ? use.reason : "malformed_answer",
    });
  }
  return current;
}

/** The question for the product's name of its kind, while Shopify gives it no category. */
const categoryNameQuestion = ({ ruleset, evidence }: Pick<ProductContext, "ruleset" | "evidence">): string | null =>
  (evidence.category_id === null ? ruleset.restricted_list?.category_name_question ?? null : null);

/** The questions the channel's active ruleset asks about one of the owner's products, with the current answers. */
export function policyQuestions(session: OwnerSession, request: { productId: number; channel: string }, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  return run("questions", { workspaceId: session.workspaceId, productId: request.productId }, deps, async (): Promise<OwnerQuestions> => {
    const ctx = await productContext(session, request.productId, request.channel, deps);
    const displays = questionDisplays(ctx.resolved);
    const current = currentAnswers(ctx.answerRows, ctx.ruleset, ctx.evidence, ctx.at);
    const describe = (id: string): OwnerQuestion => {
      const question = ctx.ruleset.questions.get(id);
      const display = displays.get(id);
      if (!question || !display) throw refuse("policy_ruleset_invalid", null, [`question ${id} cannot be shown`]);
      return {
        question_id: id,
        question_version: question.version,
        text: display.text,
        kind: question.kind,
        options: display.options,
        fact_keys: [...question.fact_keys],
        valid_for_months: question.valid_for_months,
        fact_fingerprint: factFingerprint(ctx.evidence, question.fact_keys),
        answer: current.get(id) ?? null,
      };
    };
    const questions = ctx.actionable.questions.map(describe);
    const nameQuestion = categoryNameQuestion(ctx);
    return {
      product_id: request.productId,
      channel: request.channel,
      ruleset: { version: ctx.resolved.row.version, sha256: ctx.ruleset.sha256 },
      evidence_package_sha256: ctx.packageSha256,
      category: ctx.applicable.category,
      not_asked: [...ctx.actionable.not_asked],
      requirements: ctx.requirements && [...ctx.requirements],
      category_name: nameQuestion === null ? null : describe(nameQuestion),
      questions,
      other_answers: [...current].filter(([id, answer]) => answer.status === "active" && id !== nameQuestion && !ctx.actionable.questions.includes(id))
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([id, answer]) => ({ question_id: id, ...answer })),
    };
  });
}

// -------------------------------------------------------------------------------------------------------- answers

export interface AnswerSubmission {
  productId: number;
  channel: string;
  questionId: string;
  questionVersion: number;
  /** Option values only. */
  answer: string[];
  /** Repeated from the questions response: the package and the question's facts the owner answered against. */
  evidencePackageSha256: string;
  factFingerprint: string;
}

export interface RecordedAnswer {
  id: string;
  /** The answer or revocation this one supersedes; null for the first answer. */
  supersedes: string | null;
  product_id: number;
  question_id: string;
  question_version: number;
  values: string[];
  valid_until: string;
  /** As read back: the database's answer time and whether the answer counts now. Null when the read-back failed. */
  answered_at: string | null;
  valid: boolean | null;
  reason: AnswerUse["reason"] | null;
}

function checkAnswerShape(submission: AnswerSubmission): void {
  if (typeof submission.questionId !== "string" || !QUESTION_ID.test(submission.questionId)) throw refuse("invalid_request", "question_id");
  if (!Number.isSafeInteger(submission.questionVersion) || submission.questionVersion <= 0) throw refuse("invalid_request", "question_version");
  if (!Array.isArray(submission.answer) || submission.answer.length === 0 || submission.answer.length > 64
      || !submission.answer.every((value) => typeof value === "string" && value.length > 0 && value.length <= 64)) {
    throw refuse("policy_answer_invalid", "the answer is a list of option values");
  }
  if (typeof submission.evidencePackageSha256 !== "string" || !HEX64.test(submission.evidencePackageSha256)) throw refuse("invalid_request", "evidence_package_sha256");
  if (typeof submission.factFingerprint !== "string" || !HEX64.test(submission.factFingerprint)) throw refuse("invalid_request", "fact_fingerprint");
}

/**
 * Record the owner's answer to a question the channel's active ruleset asks about the product. It supersedes the
 * question's current answer or revocation, if any (policy_record_answer).
 */
export function recordPolicyAnswer(session: OwnerSession, submission: AnswerSubmission, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  const context = { workspaceId: session.workspaceId, productId: submission.productId, questionId: String(submission.questionId).slice(0, 64) };
  return run("record_answer", context, deps, async (): Promise<RecordedAnswer> => {
    checkAnswerShape(submission);
    const ctx = await productContext(session, submission.productId, submission.channel, deps);
    const question = ctx.ruleset.questions.get(submission.questionId);
    if (!question) throw refuse("policy_question_not_found");
    // Under a restricted list, a question the last answer has settled is one that no longer matters, not a wrong one.
    if (question.id !== categoryNameQuestion(ctx)) {
      if (!ctx.requirements && !ctx.applicable.questions.includes(question.id)) throw refuse("policy_question_not_applicable");
      if (!ctx.actionable.questions.includes(question.id)) throw refuse("policy_question_not_actionable");
    }
    if (submission.questionVersion !== question.version) throw refuse("policy_question_version_invalid");
    if (!wellFormedAnswer(question, submission.answer)) throw refuse("policy_answer_invalid", "use the question's option values: one for a single choice, and 'none' alone");
    if (!truncationRuleHolds(question.fact_keys)) throw refuse("policy_ruleset_invalid", null, [`question ${question.id} depends on the description without its truncation flag and updated_at`]);
    const fingerprint = factFingerprint(ctx.evidence, question.fact_keys);
    if (submission.evidencePackageSha256 !== ctx.packageSha256 || submission.factFingerprint !== fingerprint) throw refuse("policy_evidence_changed");

    const validUntil = answerValidUntil(deps.repository.now(), question.valid_for_months);
    let recorded;
    try {
      recorded = await deps.repository.recordAnswer(session.workspaceId, session.actorId, {
        productId: submission.productId, questionId: question.id, questionVersion: question.version, factKeys: question.fact_keys,
        factFingerprint: fingerprint, evidencePackageSha256: ctx.packageSha256, answer: [...submission.answer], validUntil,
      });
    } catch (error) {
      throw databaseRefusal(error, "product_not_found", { policy_product_not_found: "product_not_found", policy_package_not_found: "policy_evidence_package_missing" });
    }
    const result: RecordedAnswer = {
      id: recorded.id, supersedes: recorded.supersedes, product_id: submission.productId, question_id: question.id, question_version: question.version,
      values: [...submission.answer], valid_until: validUntil, answered_at: null, valid: null, reason: null,
    };
    // The answer is recorded. Reading it back only reports the database's answer time and whether it counts now.
    try {
      const current = currentAnswers(await deps.repository.answers(ctx.shopKey, submission.productId), ctx.ruleset, ctx.evidence, deps.repository.now()).get(question.id);
      if (current && current.id === recorded.id) Object.assign(result, { answered_at: current.answered_at, valid: current.valid, reason: current.reason });
    } catch (error) {
      (deps.logger ?? log).warn("policy answer recorded; read-back failed", context, error);
    }
    return result;
  });
}

export interface RevokedAnswer {
  id: string;
  supersedes: string;
  product_id: number;
  question_id: string;
}

/** Revoke the owner's current answer to a question (policy_revoke_answer). It needs no ruleset: a withdrawal always stands. */
export function revokePolicyAnswer(session: OwnerSession, request: { productId: number; questionId: string }, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  return run("revoke_answer", { workspaceId: session.workspaceId, productId: request.productId }, deps, async (): Promise<RevokedAnswer> => {
    if (!validProduct(request.productId)) throw refuse("product_not_found");
    if (typeof request.questionId !== "string" || !QUESTION_ID.test(request.questionId)) throw refuse("invalid_request", "question_id");
    await ownedShop(session, deps, "product_not_found");
    let revoked;
    try {
      revoked = await deps.repository.revokeAnswer(session.workspaceId, session.actorId, request.productId, request.questionId);
    } catch (error) {
      throw databaseRefusal(error, "product_not_found", { policy_answer_not_found: "policy_answer_not_found", policy_answer_already_revoked: "policy_answer_already_revoked" });
    }
    return { id: revoked.id, supersedes: revoked.supersedes, product_id: request.productId, question_id: request.questionId };
  });
}

// ------------------------------------------------------------------------------------------- authorisation records

/** Holder types (spec "Typed scope model"; the table's check). 'campaign' is reserved: no V1 requirement attaches to it. */
export const HOLDER_TYPES = ["advertiser_entity", "meta_business", "meta_ad_account", "facebook_page", "instagram_account", "product", "campaign"] as const;

const ACTIVITY = /^[a-z][a-z0-9_]{0,63}(:[a-z0-9_]{1,64})?$/;
const PRODUCT_ID = /^[1-9][0-9]{0,15}$/;
const TAXONOMY_NODE = /^[a-z]{2}(-[0-9]{1,6}){0,8}$/;
const JURISDICTION = /^[A-Z]{2}(-[A-Z0-9]{1,3})?$/;

export interface OwnerAuthorisation {
  id: string;
  supersedes: string | null;
  superseded_by: string | null;
  /** The chain's head: the record that stands. */
  current: boolean;
  requirement_type: string;
  holder_type: string;
  /** The merchant's own string. Not checked with Meta or any issuer. */
  holder_reference: string | null;
  issuer: string | null;
  reference: string | null;
  activity_scope: string[];
  product_scope: string[];
  jurisdiction_scope: string[];
  /** Reserved; always empty in V1. */
  campaign_scope: null;
  valid_from: string | null;
  valid_until: string | null;
  state: string;
  /** The state now (expiry is part of the time state). */
  status: AuthorisationStatus;
  recorded_at: string;
}

export interface OwnerAuthorisations {
  /** V1 has no approved verification process: no record, attested or otherwise, satisfies an advertising requirement. */
  satisfies_requirements: false;
  records: OwnerAuthorisation[];
}

type RecordFields = Pick<
  StoredAuthorisationRow,
  "requirement_type" | "holder_type" | "holder_reference" | "issuer" | "state" | "valid_from" | "valid_until" | "activity_scope" | "product_scope" | "jurisdiction_scope"
>;

function asRecord(row: RecordFields): PolicyAuthorisationRecord {
  return {
    template: row.requirement_type, holder_type: row.holder_type, holder_reference: row.holder_reference, issuer: row.issuer,
    state: row.state as PolicyAuthorisationRecord["state"], valid_from: instant(row.valid_from), valid_until: instant(row.valid_until),
    scope: { activity: [...(row.activity_scope ?? [])], products: [...(row.product_scope ?? [])], jurisdictions: [...(row.jurisdiction_scope ?? [])], campaign: null },
  };
}

async function authorisationHistory(deps: PolicyOwnerDeps, shopKey: number): Promise<StoredAuthorisationRow[]> {
  try {
    return await deps.repository.authorisationHistory(shopKey);
  } catch {
    throw unavailable("the authorisation records could not be read");
  }
}

/** The shop's authorisation records, every chain in full (append-only history), with the state of each now. */
export function policyAuthorisations(session: OwnerSession, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  return run("authorisations", { workspaceId: session.workspaceId }, deps, async (): Promise<OwnerAuthorisations> => {
    const shopKey = await ownedShop(session, deps, "shop_not_connected");
    const rows = await authorisationHistory(deps, shopKey);
    const now = deps.repository.now();
    const current = new Set(heads(rows).map((row) => row.id));
    const supersededBy = new Map(rows.filter((row) => row.supersedes !== null).map((row) => [row.supersedes as string, row.id]));
    return {
      satisfies_requirements: false,
      records: rows.map((row) => ({
        id: row.id, supersedes: row.supersedes, superseded_by: supersededBy.get(row.id) ?? null, current: current.has(row.id),
        requirement_type: row.requirement_type, holder_type: row.holder_type, holder_reference: row.holder_reference, issuer: row.issuer, reference: row.reference,
        activity_scope: [...(row.activity_scope ?? [])], product_scope: [...(row.product_scope ?? [])], jurisdiction_scope: [...(row.jurisdiction_scope ?? [])],
        campaign_scope: null, valid_from: instant(row.valid_from), valid_until: instant(row.valid_until), state: row.state,
        status: recordStatus(asRecord(row), now), recorded_at: instant(row.recorded_at) as string,
      })),
    };
  });
}

export interface AuthorisationSubmission {
  /** The channel whose active ruleset defines the requirement (its external_authorisation constraints). */
  channel: string;
  /** The record this one corrects or renews; null for a new record. */
  supersedes: string | null;
  record: unknown;
}

const text = (max: number) => z.string().trim().min(1).max(max);
const instantString = z.string().regex(ISO_INSTANT).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant").transform((s) => new Date(Date.parse(s)).toISOString());
const uniqueList = (item: z.ZodType<string>, max: number) => z.array(item).max(max).refine((values) => new Set(values).size === values.length, "repeated value");

/** The owner's record: attested or missing. 'verified' and 'revoked' are refused before this is read. */
const recordSchema = z.strictObject({
  requirement_type: z.string().regex(QUESTION_ID),
  holder_type: z.enum(HOLDER_TYPES),
  holder_reference: text(500).nullable().optional(),
  issuer: text(200).nullable().optional(),
  reference: text(500).nullable().optional(),
  activity_scope: uniqueList(z.string().regex(ACTIVITY), 100).optional(),
  product_scope: uniqueList(z.string().refine((s) => PRODUCT_ID.test(s) || TAXONOMY_NODE.test(s), "a product ID or a taxonomy node"), 500).optional(),
  jurisdiction_scope: uniqueList(z.string().regex(JURISDICTION), 300).optional(),
  // Reserved: Omnitarget has no campaign context in V1.
  campaign_scope: z.null().optional(),
  valid_from: instantString.nullable().optional(),
  valid_until: instantString.nullable().optional(),
  state: z.enum(["attested", "missing"]),
});

/** The requirement types (templates) the ruleset's external_authorisation constraints name, with their holder types. */
function rulesetTemplates(ruleset: PreparedRuleset): Map<string, Set<string>> {
  const templates = new Map<string, Set<string>>();
  for (const rule of ruleset.rules.values()) {
    for (const constraint of rule.constraints) {
      if (constraint.type !== "external_authorisation") continue;
      const holders = templates.get(String(constraint.template)) ?? new Set<string>();
      holders.add(String(constraint.holder_type));
      templates.set(String(constraint.template), holders);
    }
  }
  return templates;
}

function validRecord(raw: unknown, ruleset: PreparedRuleset, now: number): AuthorisationToRecord {
  const parsed = recordSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw refuse("policy_authorisation_invalid", `${issue.path.join(".") || "record"}: ${issue.message}`);
  }
  const r = parsed.data;
  const holders = rulesetTemplates(ruleset).get(r.requirement_type);
  if (!holders) throw refuse("policy_authorisation_invalid", "requirement_type: not a requirement of the channel's active ruleset");
  if (!holders.has(r.holder_type)) throw refuse("policy_authorisation_invalid", `holder_type: this requirement attaches to ${[...holders].sort().join(" or ")}`);
  const products = r.product_scope ?? [];
  const unknownNode = products.find((entry) => !PRODUCT_ID.test(entry) && !ruleset.taxonomy.lookup(entry));
  if (unknownNode !== undefined) throw refuse("policy_authorisation_invalid", `product_scope: ${unknownNode} is not a node of the pinned taxonomy`);
  if (r.holder_type === "product" && !(r.holder_reference && PRODUCT_ID.test(r.holder_reference))) throw refuse("policy_authorisation_invalid", "holder_reference: a product holder is a product ID");
  if (r.state === "attested") {
    for (const field of ["issuer", "holder_reference", "reference", "valid_until"] as const) {
      if (!r[field]) throw refuse("policy_authorisation_invalid", `${field}: an attestation states the issuer, holder, reference and expiry`);
    }
    if (Date.parse(r.valid_until as string) <= now) throw refuse("policy_authorisation_invalid", "valid_until: already passed");
  }
  if (r.valid_from && r.valid_until && Date.parse(r.valid_until) <= Date.parse(r.valid_from)) throw refuse("policy_authorisation_invalid", "valid_until: must be after valid_from");
  return {
    requirement_type: r.requirement_type, issuer: r.issuer ?? null, holder_type: r.holder_type, holder_reference: r.holder_reference ?? null,
    activity_scope: [...(r.activity_scope ?? [])], product_scope: [...products], jurisdiction_scope: [...(r.jurisdiction_scope ?? [])], campaign_scope: null,
    reference: r.reference ?? null, valid_from: r.valid_from ?? null, valid_until: r.valid_until ?? null, state: r.state,
  };
}

/** The record a replacement or revocation supersedes: this shop's, and standing (no record supersedes it yet). */
function standingRecord(rows: readonly StoredAuthorisationRow[], id: string): StoredAuthorisationRow {
  const target = rows.find((row) => row.id === id);
  if (!target) throw refuse("policy_authorisation_not_found");
  if (rows.some((row) => row.supersedes === id)) throw refuse("policy_authorisation_already_superseded");
  return target;
}

const AUTHORISATION_DB_CODES: Readonly<Record<string, OwnerRefusalCode>> = Object.freeze({
  policy_authorisation_invalid: "policy_authorisation_invalid",
  policy_authorisation_verified_not_accepted_v1: "policy_authorisation_verified_not_accepted_v1",
  policy_authorisation_not_found: "policy_authorisation_not_found",
  policy_authorisation_mismatch: "policy_authorisation_mismatch",
  policy_authorisation_already_superseded: "policy_authorisation_already_superseded",
});

export interface RecordedAuthorisation {
  id: string;
  supersedes: string | null;
  state: AuthorisationToRecord["state"];
  status: AuthorisationStatus;
  /** Always false in V1: an attestation never satisfies a requirement. */
  satisfies_requirement: false;
}

/**
 * Record an attestation (attested) or a statement that an authorisation is not held (missing), for a requirement the
 * channel's active ruleset defines, with its typed holder and scope; optionally replacing one of the shop's standing
 * records of the same requirement (policy_record_authorisation). 'verified' is refused first, whatever else is sent.
 */
export function recordPolicyAuthorisation(session: OwnerSession, submission: AuthorisationSubmission, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  return run("record_authorisation", { workspaceId: session.workspaceId }, deps, async (): Promise<RecordedAuthorisation> => {
    const state = submission.record !== null && typeof submission.record === "object" ? (submission.record as { state?: unknown }).state : undefined;
    if (state === "verified") throw refuse("policy_authorisation_verified_not_accepted_v1");
    if (state === "revoked") throw refuse("policy_authorisation_invalid", "state: revoke a record with the revoke endpoint");
    if (submission.supersedes !== null && (typeof submission.supersedes !== "string" || !UUID.test(submission.supersedes))) throw refuse("invalid_request", "supersedes");
    const governance = await governanceOf(deps);
    const shopKey = await ownedShop(session, deps, "shop_not_connected");
    const resolved = await channelRuleset(submission.channel, governance, deps);
    const now = deps.repository.now();
    const record = validRecord(submission.record, resolved.state.ruleset, now);
    if (submission.supersedes !== null) {
      const target = standingRecord(await authorisationHistory(deps, shopKey), submission.supersedes);
      if (target.requirement_type !== record.requirement_type) throw refuse("policy_authorisation_mismatch");
    }
    let recorded;
    try {
      recorded = await deps.repository.recordAuthorisation(session.workspaceId, session.actorId, record, submission.supersedes);
    } catch (error) {
      throw databaseRefusal(error, "shop_not_connected", { ...AUTHORISATION_DB_CODES, policy_product_not_found: "product_not_found" });
    }
    return { id: recorded.id, supersedes: recorded.supersedes, state: record.state, status: recordStatus(asRecord(record), now), satisfies_requirement: false };
  });
}

/**
 * Revoke one of the shop's standing records: a revocation row that supersedes it and keeps its requirement, holder,
 * issuer, reference, scope and dates (policy_record_authorisation with state 'revoked'). It needs no ruleset.
 */
export function revokePolicyAuthorisation(session: OwnerSession, request: { id: string }, deps: PolicyOwnerDeps = defaultPolicyOwnerDeps()) {
  return run("revoke_authorisation", { workspaceId: session.workspaceId }, deps, async (): Promise<RecordedAuthorisation> => {
    if (typeof request.id !== "string" || !UUID.test(request.id)) throw refuse("invalid_request", "id");
    const shopKey = await ownedShop(session, deps, "shop_not_connected");
    const target = standingRecord(await authorisationHistory(deps, shopKey), request.id);
    if (target.state === "revoked") throw refuse("policy_authorisation_already_revoked");
    const revocation: AuthorisationToRecord = {
      requirement_type: target.requirement_type, issuer: target.issuer, holder_type: target.holder_type, holder_reference: target.holder_reference,
      activity_scope: [...(target.activity_scope ?? [])], product_scope: [...(target.product_scope ?? [])], jurisdiction_scope: [...(target.jurisdiction_scope ?? [])],
      campaign_scope: null, reference: target.reference, valid_from: instant(target.valid_from), valid_until: instant(target.valid_until), state: "revoked",
    };
    let recorded;
    try {
      recorded = await deps.repository.recordAuthorisation(session.workspaceId, session.actorId, revocation, request.id);
    } catch (error) {
      // A product the record's scope names has left the store: the function refuses the revocation (documented limitation).
      throw databaseRefusal(error, "shop_not_connected", { ...AUTHORISATION_DB_CODES, policy_product_not_found: "policy_authorisation_scope_product_missing" });
    }
    return { id: recorded.id, supersedes: recorded.supersedes, state: "revoked", status: "revoked", satisfies_requirement: false };
  });
}
