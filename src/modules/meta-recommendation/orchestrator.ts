import { createHash } from "node:crypto";
import {
  canonicalProductId, describeGatewaySnapshotCoverage, GATEWAY_CANDIDATE_ORDER_VERSION, listGatewayTestCandidates,
  type GatewayCandidateHoldReason, type GatewayReadiness, type GatewayTestCandidate,
} from "@/lib/gateway-decision";
import { signRecommendationCursor, verifyRecommendationCursor } from "@/lib/shopify-oauth";
import type { StoreData, StoreProduct } from "@/lib/store-data";
import type { ChannelReadiness, PolicyServiceResult } from "@/modules/policy/service";
import { createLogger } from "@/platform/logger";

/**
 * The Meta recommendation (OT-ONEOFF-01, PR D; Revision 3 R3-3, R3-4, R3-7, with the owner's multi-recommendation
 * requirement of 2026-12-21). On the merchant's explicit request only: the next batch of the shared Gateway candidate
 * list (PR A), in its order, each candidate through Phase 4 (one recorded economics run for the batch, trigger
 * `portfolio`), then the full Phase 5 assessment for GO and PILOT, then the Meta policy assessment (PR B) for those Phase
 * 5 does not stop. Every planning candidate that passes everything is returned in `recommendations`, in Gateway order;
 * the batch never stops at the first. Nothing here is stored: each stage records through its own module.
 *
 * Channel readiness comes first: with the Meta ruleset chain missing, invalid, unavailable or stale, the request is
 * refused at channel level before any Phase 4, Phase 5, capture or policy work. Evidence capture comes second: Phase 4
 * and Phase 5 record their work, and a product without a usable stored package needs capture after them, so a database
 * that cannot capture (migration 0070) is refused here, before either runs. A policy-system failure later in the
 * batch refuses the whole request the same way: a channel problem is never shown as a product problem.
 *
 * Pure apart from its injected stages (deps.ts binds them to the session's workspace, user and shop) and the cursor's
 * signature (the cookies' mechanism, lib/shopify-oauth.ts).
 */
const log = createLogger({ module: "meta-recommendation" });

/** Candidates per request: the owner's provisional choice (2026-12-21). Change it here. */
export const META_RECOMMENDATION_BATCH_SIZE = 5;
/** Requests per user per hour, applied by the route: the owner's provisional choice (2026-12-21). Change it here. */
export const META_RECOMMENDATION_RATE_LIMIT = { limit: 10, windowSeconds: 3600 } as const;
export const META_RECOMMENDATION_CURSOR_VERSION = 1 as const;

export type MetaState =
  | "not_checked" | "recommendable" | "recommendable_with_limits" | "recommendable_after_review" | "limits_not_supported"
  | "needs_information" | "requirement_outstanding" | "not_covered" | "prohibited";

type AssessedPolicy = Extract<PolicyServiceResult, { kind: "assessed" }>;
export type PolicyConstraint = AssessedPolicy["result"]["assessment"]["constraints"][number];

/** The stages, bound to the session's workspace, user and shop by deps.ts. Nothing else does I/O. */
export interface MetaRecommendationDeps {
  /** PR B's precheck: the registry and the Meta ruleset chain only. Reads no product and writes nothing. */
  channelReadiness(): Promise<ChannelReadiness>;
  /** Whether evidence capture can work now (0070). Read-only. Anything but true refuses the request. */
  captureAvailable(): Promise<boolean>;
  /** Phase 4: one recorded economics run for the given products, trigger `portfolio`. */
  runEconomics(productIds: number[]): Promise<{ runId: string; recommendations: Array<{ product_id: number; output: { verdict: string; reasons: string[] } }> }>;
  /** Phase 5: the full recorded assessment for a product of that run, with interest research for GO and PILOT. */
  assessProduct(productId: number, economicsRunId: string): Promise<{
    id: string;
    assessment: {
      readiness: { status: "READY" | "NEEDS_ATTENTION" | "NOT_READY"; holds_budget: boolean; checks: Array<{ key: string; blocking: boolean }> };
      market: { target_country: string | null } | null;
    };
  }>;
  /** PR B: the Meta policy assessment of the product's latest stored package, or of the named one. */
  assessPolicy(productId: number, packageSha256?: string): Promise<PolicyServiceResult>;
  /** PR B: capture the product's package now (0070). Null when the product is not in the session's workspace and shop. */
  capture(productId: number): Promise<{ sha256: string } | null>;
}

export interface MetaRecommendationRequest {
  /** The session's shop: the cursor is bound to it. */
  shopKey: number;
  /** The shop's stored snapshot (shop_insights) and its row's computed_at. Candidates come from it alone. */
  snapshot: { data: Pick<StoreData, "products" | "store" | "generated_at" | "data_quality"> | null; computedAt: string | null };
  cursor?: string;
  batchSize?: number;
}

export interface MetaStatus {
  state: MetaState;
  /**
   * not_checked: `assessment_unavailable` (Phase 5 could not be completed) or `product_not_in_catalogue` (the product left
   * the shop's mirror before its policy check); absent when the economics verdict or readiness stopped it.
   * limits_not_supported: `constraint_unsupported`, `no_permitted_country`, `permitted_geography_unknown` (exclusions
   * only, and no known target market to show a country remains) or `target_market_excluded` (R3-5; see limitsSupport).
   */
  reason?: "assessment_unavailable" | "product_not_in_catalogue" | "constraint_unsupported" | "no_permitted_country" | "permitted_geography_unknown" | "target_market_excluded";
  /** The recorded policy assessment, exactly as the service returned it, and the stored package it assessed. */
  assessment_id?: string;
  evidence_package_sha256?: string | null;
  decision?: AssessedPolicy["result"]["decision"];
  primary_reason?: AssessedPolicy["result"]["primary_reason"];
  decision_reasons?: string[];
  constraints?: PolicyConstraint[];
}

export interface CheckedProduct {
  /** Decimal string, never a number. */
  product_id: string;
  rank: number;
  gateway_readiness: GatewayReadiness;
  /** Why a `review` candidate, or one of unknown readiness, needs review first; empty for a planning candidate. */
  review_reasons: string[];
  stopped_at: "economics" | "readiness" | "policy" | null;
  /** verdict null: no economics result for the product (reasons say why). */
  economics: { run_id: string | null; verdict: string | null; reasons: string[] };
  /** Only when Phase 5 ran (GO and PILOT); null when it could not be completed. */
  readiness?: { assessment_id: string; status: "READY" | "NEEDS_ATTENTION" | "NOT_READY"; holds_budget: boolean; blocking_checks: string[] } | null;
  meta: MetaStatus;
}

export interface MetaRecommendationResponse {
  order_version: typeof GATEWAY_CANDIDATE_ORDER_VERSION;
  coverage: {
    snapshot_generated_at: string | null;
    snapshot_products: number;
    catalogue_products: number | null;
    status: "complete" | "partial" | "unknown";
    sync_complete: boolean | null;
    candidates_total: number;
    held_total: number;
    /** The last rank this request checked; the previous request's when the batch is empty. */
    checked_through_rank: number;
  };
  channel: { channel: "meta"; ready: true };
  /** Every planning candidate of this batch that passed all checks, in Gateway order. Never a review candidate. */
  recommendations: Array<{ product_id: string; rank: number }>;
  /** Every candidate this request checked, in Gateway order. */
  products: CheckedProduct[];
  held: Array<{ product_id: string; reasons: GatewayCandidateHoldReason[] }>;
  /** Present while candidates remain after this batch; send it back for the next batch. */
  next_cursor: string | null;
}

export type MetaRecommendationRefusalCode = "invalid_request" | "cursor_incompatible" | "snapshot_changed" | "snapshot_ids_unsafe" | "policy_channel_unavailable"
  | "recommendation_unavailable";

export type MetaRecommendationResult =
  | { ok: true; response: MetaRecommendationResponse }
  | { ok: false; status: 400 | 409 | 503; code: MetaRecommendationRefusalCode; message: string };

const REFUSALS: Record<MetaRecommendationRefusalCode, { status: 400 | 409 | 503; message: string }> = {
  invalid_request: { status: 400, message: "Invalid request: cursor" },
  cursor_incompatible: { status: 409, message: "This cursor cannot be used here. Start again without a cursor." },
  snapshot_changed: { status: 409, message: "Your store snapshot changed since these checks began. Start again from the first candidate." },
  snapshot_ids_unsafe: { status: 409, message: "Gateway candidates cannot be checked: some product IDs in your store snapshot are not exact." },
  policy_channel_unavailable: { status: 503, message: "Meta policy checks are unavailable right now, so no recommendation can be made. Please retry later." },
  recommendation_unavailable: { status: 503, message: "Meta recommendations are unavailable right now, so no product was checked. Please retry later." },
};

const refuse = (code: MetaRecommendationRefusalCode): MetaRecommendationResult => ({ ok: false, code, ...REFUSALS[code] });

type Candidate = GatewayTestCandidate<StoreProduct>;
const idOf = (candidate: Candidate): string => canonicalProductId(candidate.product.id)!;

/** SHA-256 over the list's ordered [product_id, readiness] pairs (R3-7): binds a cursor to the exact candidate list. */
export function candidatesDigest(candidates: readonly Candidate[]): string {
  return createHash("sha256").update(JSON.stringify(candidates.map((candidate) => [idOf(candidate), candidate.readiness]))).digest("hex");
}

interface CursorPayload {
  v: typeof META_RECOMMENDATION_CURSOR_VERSION;
  order_version: number;
  shop_key: number;
  snapshot: { computed_at: string | null; candidates_sha256: string };
  next_rank: number;
}

function readCursor(token: string): CursorPayload | null {
  const raw = verifyRecommendationCursor(token) as Partial<CursorPayload> | null;
  const snapshot = raw?.snapshot as Partial<CursorPayload["snapshot"]> | undefined;
  const ok = raw && typeof raw.v === "number" && typeof raw.order_version === "number" && typeof raw.shop_key === "number"
    && Number.isSafeInteger(raw.next_rank) && snapshot && typeof snapshot === "object"
    && (snapshot.computed_at === null || typeof snapshot.computed_at === "string") && typeof snapshot.candidates_sha256 === "string";
  return ok ? (raw as CursorPayload) : null;
}

/** Every field checked before any work (R3-7); a refusal writes nothing. */
function checkCursor(token: string, current: { shopKey: number; computedAt: string | null; digest: string; total: number }): { ok: true; nextRank: number } | MetaRecommendationResult {
  const cursor = readCursor(token);
  if (!cursor) return refuse("invalid_request");
  if (cursor.v !== META_RECOMMENDATION_CURSOR_VERSION || cursor.order_version !== GATEWAY_CANDIDATE_ORDER_VERSION || cursor.shop_key !== current.shopKey) {
    return refuse("cursor_incompatible");
  }
  if (cursor.snapshot.computed_at !== current.computedAt || cursor.snapshot.candidates_sha256 !== current.digest) return refuse("snapshot_changed");
  if (cursor.next_rank < 1 || cursor.next_rank > current.total + 1) return refuse("invalid_request");
  return { ok: true, nextRank: cursor.next_rank };
}

const SUPPORTED_LIMITS = new Set(["min_age", "excluded_countries", "allowed_countries_only"]);
const countriesOf = (constraint: PolicyConstraint): string[] | null => {
  const countries = constraint.constraint.countries;
  return Array.isArray(countries) && countries.every((c) => typeof c === "string") ? (countries as string[]) : null;
};

/**
 * Whether an allow_with_constraints result can be honoured (R3-5): every constraint is a supported type, the permitted
 * set P (every country, minus every excluded one, within every allowed-only list) is established to be non-empty, and
 * a known Phase 5 target market is in P. An unknown target market is absent evidence, never an exclusion.
 *
 * P is established non-empty only from evidence (review finding D-1). With an allowed-only list, P is that list's
 * intersection with the others minus the exclusions: finite, so computed exactly. With exclusions only, P is "every
 * country" minus them, and no authoritative country domain exists to subtract from (the ruleset schema admits any two
 * capital letters, ruleset.ts; nothing bounds an exclusion list), so P is known to be non-empty only when a known
 * target market lies outside every exclusion. Otherwise it fails closed: `permitted_geography_unknown`.
 */
export function limitsSupport(constraints: readonly PolicyConstraint[], targetCountry: string | null): { ok: true } | { ok: false; reason: "constraint_unsupported" | "no_permitted_country" | "permitted_geography_unknown" | "target_market_excluded" } {
  const excluded = new Set<string>();
  const allowLists: Array<Set<string>> = [];
  for (const constraint of constraints) {
    if (!SUPPORTED_LIMITS.has(constraint.constraint.type)) return { ok: false, reason: "constraint_unsupported" };
    if (constraint.constraint.type === "min_age") continue;
    const countries = countriesOf(constraint);
    if (!countries) return { ok: false, reason: "constraint_unsupported" };
    if (constraint.constraint.type === "excluded_countries") countries.forEach((c) => excluded.add(c));
    else allowLists.push(new Set(countries));
  }
  const permitted = (country: string) => !excluded.has(country) && allowLists.every((list) => list.has(country));
  const target = targetCountry?.trim().toUpperCase() || null;
  if (allowLists.length > 0 && ![...allowLists[0]].some(permitted)) return { ok: false, reason: "no_permitted_country" };
  if (target && !permitted(target)) return { ok: false, reason: "target_market_excluded" };
  if (allowLists.length === 0 && excluded.size > 0 && !target) return { ok: false, reason: "permitted_geography_unknown" };
  return { ok: true };
}

const WITHHELD: Partial<Record<AssessedPolicy["result"]["primary_reason"], MetaState>> = {
  prohibited: "prohibited",
  not_covered: "not_covered",
  unresolved: "needs_information",
  requirement_outstanding: "requirement_outstanding",
};

/** The product's Meta state from its assessed result, before the review rule. Null: not a product result (refuse). */
export function metaStateOf(result: AssessedPolicy, targetCountry: string | null): MetaStatus | null {
  const { decision, primary_reason, decision_reasons, assessment } = result.result;
  const recorded: Omit<MetaStatus, "state"> = {
    assessment_id: result.assessment.id,
    evidence_package_sha256: result.assessment.provenance.evidence_package_sha256,
    decision, primary_reason, decision_reasons: [...decision_reasons], constraints: [...assessment.constraints],
  };
  if (decision === "allow") return { state: "recommendable", ...recorded };
  if (decision === "allow_with_constraints") {
    const support = limitsSupport(assessment.constraints, targetCountry);
    return support.ok ? { state: "recommendable_with_limits", ...recorded } : { state: "limits_not_supported", reason: support.reason, ...recorded };
  }
  const state = WITHHELD[primary_reason];
  return state ? { state, ...recorded } : null;
}

const needsCapture = (result: PolicyServiceResult) =>
  result.kind === "refused" && result.code === "policy_unavailable"
  && (result.problems[0] === "evidence_package_missing" || result.problems[0] === "evidence_inconsistent");

type PolicyOutcome = { kind: "assessed"; result: AssessedPolicy } | { kind: "product_not_found" } | { kind: "unavailable"; detail: string };

/**
 * The product's policy assessment: of its latest stored package; when that is missing or no longer matches the mirror,
 * of a package captured now and named (PR B). Once only: a second failure, any other refusal, a result that is not an
 * assessment, or a ruleset gone stale is a channel problem.
 */
async function assessPolicy(productId: number, deps: MetaRecommendationDeps): Promise<PolicyOutcome> {
  try {
    let result = await deps.assessPolicy(productId);
    if (needsCapture(result)) {
      const captured = await deps.capture(productId);
      if (!captured) return { kind: "product_not_found" };
      result = await deps.assessPolicy(productId, captured.sha256);
    }
    if (result.kind === "refused") {
      return result.code === "product_not_found" ? { kind: "product_not_found" } : { kind: "unavailable", detail: `${result.code}: ${result.problems.join("; ")}` };
    }
    if (result.kind !== "assessed") return { kind: "unavailable", detail: `policy result ${result.kind}` };
    if (result.ruleset_stale) return { kind: "unavailable", detail: "policy_ruleset_stale" };
    return { kind: "assessed", result };
  } catch (error) {
    log.error("Meta policy assessment failed", { productId }, error);
    return { kind: "unavailable", detail: "policy stage failed" };
  }
}

const UNKNOWN_READINESS = "Its readiness is unknown: this snapshot has no readiness assessment for it.";
const reviewReasons = (candidate: Candidate): string[] =>
  candidate.readiness === "planning_candidate" ? []
    : candidate.readiness === "review" ? [...(candidate.product.product_decision?.readiness_reasons ?? [])]
      : [UNKNOWN_READINESS];

type Economics = Awaited<ReturnType<MetaRecommendationDeps["runEconomics"]>>;

/** One candidate through Phase 4, Phase 5 and policy. `unavailable`: refuse the whole request at channel level. */
async function checkCandidate(candidate: Candidate, economics: Economics | null, deps: MetaRecommendationDeps): Promise<CheckedProduct | { unavailable: string }> {
  const id = idOf(candidate);
  const productId = Number(id);
  const base = { product_id: id, rank: candidate.rank, gateway_readiness: candidate.readiness, review_reasons: reviewReasons(candidate) };
  const recommendation = economics?.recommendations.find((r) => r.product_id === productId)?.output;
  if (!economics || !recommendation) {
    return { ...base, stopped_at: "economics", economics: { run_id: economics?.runId ?? null, verdict: null,
      reasons: [economics ? "product_not_in_economics_run" : "economics_unavailable"] }, meta: { state: "not_checked" } };
  }
  const economicsOut = { run_id: economics.runId, verdict: recommendation.verdict, reasons: [...recommendation.reasons] };
  if (recommendation.verdict !== "GO" && recommendation.verdict !== "PILOT") {
    return { ...base, stopped_at: "economics", economics: economicsOut, meta: { state: "not_checked" } };
  }

  let assessed: Awaited<ReturnType<MetaRecommendationDeps["assessProduct"]>>;
  try {
    assessed = await deps.assessProduct(productId, economics.runId);
  } catch (error) {
    log.error("Phase 5 assessment failed", { productId }, error);
    return { ...base, stopped_at: "readiness", economics: economicsOut, readiness: null, meta: { state: "not_checked", reason: "assessment_unavailable" } };
  }
  const { readiness: phase5, market } = assessed.assessment;
  const readiness = { assessment_id: assessed.id, status: phase5.status, holds_budget: phase5.holds_budget,
    blocking_checks: phase5.checks.filter((c) => c.blocking).map((c) => c.key) };
  if (phase5.status === "NOT_READY") return { ...base, stopped_at: "readiness", economics: economicsOut, readiness, meta: { state: "not_checked" } };

  const policy = await assessPolicy(productId, deps);
  if (policy.kind === "unavailable") return { unavailable: policy.detail };
  if (policy.kind === "product_not_found") {
    return { ...base, stopped_at: "policy", economics: economicsOut, readiness, meta: { state: "not_checked", reason: "product_not_in_catalogue" } };
  }
  const meta = metaStateOf(policy.result, market?.target_country ?? null);
  if (!meta) return { unavailable: `unexpected policy result ${policy.result.result.decision}/${policy.result.result.primary_reason}` };
  const positive = meta.state === "recommendable" || meta.state === "recommendable_with_limits";
  // R3-4: a review candidate, or one of unknown readiness, that passes everything is never a recommendation.
  if (positive && candidate.readiness !== "planning_candidate") {
    return { ...base, stopped_at: null, economics: economicsOut, readiness, meta: { ...meta, state: "recommendable_after_review" } };
  }
  return { ...base, stopped_at: positive ? null : "policy", economics: economicsOut, readiness, meta };
}

export async function recommendMetaCandidates(request: MetaRecommendationRequest, deps: MetaRecommendationDeps): Promise<MetaRecommendationResult> {
  const batchSize = request.batchSize ?? META_RECOMMENDATION_BATCH_SIZE;
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new Error("batchSize must be a positive integer");
  const data = request.snapshot.data;
  const list = listGatewayTestCandidates((data?.products ?? []) as StoreProduct[]);
  // R3-7: every stage below needs a product ID as a safe integer; a list that cannot be ranked exactly is refused.
  if (list.status !== "ranked" || list.candidates.some((candidate) => !Number.isSafeInteger(Number(idOf(candidate))))) return refuse("snapshot_ids_unsafe");
  const total = list.candidates.length;
  const digest = candidatesDigest(list.candidates);

  let nextRank = 1;
  if (request.cursor !== undefined) {
    const checked = checkCursor(request.cursor, { shopKey: request.shopKey, computedAt: request.snapshot.computedAt, digest, total });
    if (!("nextRank" in checked)) return checked;
    nextRank = checked.nextRank;
  }

  let readiness: ChannelReadiness;
  try {
    readiness = await deps.channelReadiness();
  } catch (error) {
    log.error("Meta channel readiness failed", {}, error);
    return refuse("policy_channel_unavailable");
  }
  if (readiness.kind !== "ready") {
    log.warn("Meta channel not ready", { kind: readiness.kind, code: readiness.kind === "refused" ? readiness.code : null });
    return refuse("policy_channel_unavailable");
  }
  // Before the first stage that records anything. Whether this batch would need a capture is only known after Phase 5.
  let captureAvailable = false;
  try {
    captureAvailable = await deps.captureAvailable();
  } catch (error) {
    log.error("Evidence capture check failed", {}, error);
  }
  if (captureAvailable !== true) {
    log.warn("Meta recommendation refused: evidence capture is not available");
    return refuse("recommendation_unavailable");
  }

  const batch = list.candidates.slice(nextRank - 1, nextRank - 1 + batchSize);
  let economics: Economics | null = null;
  if (batch.length > 0) {
    try {
      economics = await deps.runEconomics(batch.map((candidate) => Number(idOf(candidate))));
    } catch (error) {
      log.error("Economics run failed", { products: batch.length }, error);
    }
  }
  const products: CheckedProduct[] = [];
  for (const candidate of batch) {
    const checked = await checkCandidate(candidate, economics, deps);
    if ("unavailable" in checked) {
      log.warn("Meta policy unavailable during the batch", { rank: candidate.rank, detail: checked.unavailable });
      return refuse("policy_channel_unavailable");
    }
    products.push(checked);
  }

  const checkedThrough = batch.length > 0 ? batch[batch.length - 1].rank : nextRank - 1;
  const coverage = describeGatewaySnapshotCoverage(data ?? {});
  const nextCursor: CursorPayload | null = checkedThrough < total
    ? { v: META_RECOMMENDATION_CURSOR_VERSION, order_version: GATEWAY_CANDIDATE_ORDER_VERSION, shop_key: request.shopKey,
      snapshot: { computed_at: request.snapshot.computedAt, candidates_sha256: digest }, next_rank: checkedThrough + 1 }
    : null;
  return {
    ok: true,
    response: {
      order_version: GATEWAY_CANDIDATE_ORDER_VERSION,
      coverage: {
        snapshot_generated_at: coverage.generated_at, snapshot_products: coverage.snapshot_products, catalogue_products: coverage.catalogue_products,
        status: coverage.status, sync_complete: coverage.sync_complete, candidates_total: total, held_total: list.held.length, checked_through_rank: checkedThrough,
      },
      channel: { channel: "meta", ready: true },
      recommendations: products
        .filter((p) => p.gateway_readiness === "planning_candidate" && (p.meta.state === "recommendable" || p.meta.state === "recommendable_with_limits"))
        .map((p) => ({ product_id: p.product_id, rank: p.rank })),
      products,
      held: list.held.map((held) => ({ product_id: canonicalProductId(held.product.id)!, reasons: [...held.reasons] })),
      next_cursor: nextCursor ? signRecommendationCursor(nextCursor) : null,
    },
  };
}
