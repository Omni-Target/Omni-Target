import { CHANNEL_RULES, channelFit, type ChannelEvidence, type ChannelFit } from "./channels";
import { GEOGRAPHY_RULES, productGeography, type GeographyEvidence, type ProductGeography } from "./geography";
import { canonicalJson, INTEREST_RULES, presentInterests, type InterestInputs, type InterestOutput, type InterestPresentation } from "./interests";
import { assessReadiness, READINESS_RULES_VERSION, type ProductReadiness, type ReadinessInput, type ReadinessRecommendation } from "./readiness";
import type { MarketServiceability, ShopMarketContext } from "./serviceability";

/**
 * One product assessment (Phase 5, task 8; architecture/phase-5-intelligence.md, "Order of authority" and "Recording and
 * reproducibility"). It brings together, for a brief's product:
 *  1. the economics verdict and market serviceability, quoted from the recorded economics run (never restated);
 *  2. readiness (task 6), which can only hold an amount back, never release one;
 *  3. guidance for GO and PILOT products only: where buyers are (task 4), which channels sell the product (task 5) and
 *     the Meta interests Meta confirmed (task 7).
 * Pure: everything it decides from is in its inputs, recorded with it, and it recomputes exactly from them.
 */
export const ASSESSMENT_VERSION = 1;

/**
 * The recorded economics recommendation the assessment quotes: the run's product_recommendations output. Declared here
 * rather than imported, so the intelligence module stays outside the economics engine (src/platform/boundaries.test.ts).
 */
export interface RecordedRecommendation extends ReadinessRecommendation {
  run_id: string;
  /** Task 3's serviceability, as the engine recorded it with the recommendation; null for runs recorded before it. */
  market: MarketServiceability | null;
}

export interface AssessmentInputs {
  version: number;
  product_id: number;
  assessed_at: string;
  recommendation: RecordedRecommendation;
  readiness: Pick<ReadinessInput, "product" | "quality" | "policies" | "tracking">;
  /** Guidance evidence, read only for GO and PILOT products. */
  geography: { evidence: GeographyEvidence; context: ShopMarketContext | null; requires_shipping: boolean | null } | null;
  channels: ChannelEvidence | null;
  interests: {
    inputs: InterestInputs;
    research: { id: string; output: InterestOutput; researched_at: string; token_kind: "merchant" | "app" } | null;
    unavailable: string | null;
  } | null;
  /** Set when the guidance evidence could not be read. The verdict, the market and the readiness never depend on it. */
  guidance_failed?: true;
}

export interface ProductAssessment {
  version: number;
  product_id: number;
  assessed_at: string;
  economics_run_id: string;
  interest_research_id: string | null;
  rules: { assessment: number; serviceability: number | null; readiness: number; geography: number; channels: number; interests: number };
  verdict: ReadinessRecommendation["verdict"];
  market: MarketServiceability | null;
  readiness: ProductReadiness;
  guidance: {
    given: boolean;
    /** Why no guidance is given, when none is. */
    reason: string | null;
    geography: ProductGeography | null;
    channels: ChannelFit | null;
    interests: InterestPresentation | null;
  };
}

export const GUIDANCE_FAILED = "Locations, channels and interests could not be worked out just now, so none are suggested. The product's readiness is not affected.";

/** Order of authority (4): channel fit, geography and interests are guidance for products the economics allows to test. */
export const guidanceAllowed = (verdict: ReadinessRecommendation["verdict"]) => verdict === "GO" || verdict === "PILOT";

export function assessProduct(inputs: AssessmentInputs): ProductAssessment {
  const rec = inputs.recommendation;
  const id = inputs.product_id;
  const readiness = assessReadiness({ ...inputs.readiness, market: rec.market, recommendation: rec });
  const allowed = guidanceAllowed(rec.verdict);
  const given = allowed && !inputs.guidance_failed;
  const target = rec.market?.target_country ?? inputs.geography?.context?.shop_country ?? null;
  return {
    version: ASSESSMENT_VERSION,
    product_id: id,
    assessed_at: inputs.assessed_at,
    economics_run_id: rec.run_id,
    interest_research_id: given ? inputs.interests?.research?.id ?? null : null,
    rules: { assessment: ASSESSMENT_VERSION, serviceability: rec.market?.rules_version ?? null, readiness: READINESS_RULES_VERSION,
      geography: GEOGRAPHY_RULES.version, channels: CHANNEL_RULES.version, interests: INTEREST_RULES.version },
    verdict: rec.verdict,
    market: rec.market,
    readiness,
    guidance: given ? {
      given: true, reason: null,
      geography: inputs.geography
        ? productGeography(inputs.geography.evidence, id, target, inputs.geography.context, { requires_shipping: inputs.geography.requires_shipping })
        : null,
      channels: inputs.channels ? channelFit(inputs.channels, id) : null,
      interests: inputs.interests
        ? presentInterests(inputs.interests.inputs, inputs.interests.research, new Date(inputs.assessed_at), inputs.interests.unavailable ?? undefined)
        : null,
    } : {
      given: false,
      reason: allowed ? GUIDANCE_FAILED : `The economics engine says ${rec.verdict.replace(/_/g, " ")}, so no locations, channels or interests are suggested until it allows a test.`,
      geography: null, channels: null, interests: null,
    },
  };
}

const VERDICTS: ReadinessRecommendation["verdict"][] = ["GO", "PILOT", "DO_NOT_LAUNCH", "INSUFFICIENT_DATA", "BLOCKED"];
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
/**
 * The parts of a recorded recommendation (product_recommendations.outputs, 0054) the assessment quotes; null when the
 * output is not a recommendation. Copied, never recomputed.
 */
export function recordedRecommendationFrom(runId: string, outputs: unknown): RecordedRecommendation | null {
  const o = outputs && typeof outputs === "object" ? (outputs as Record<string, unknown>) : null;
  if (!o || !VERDICTS.includes(o.verdict as ReadinessRecommendation["verdict"])) return null;
  const economics = (o.economics ?? {}) as Record<string, unknown>;
  const inventory = ((o.budget ?? {}) as Record<string, unknown>).inventory as Record<string, unknown> | null | undefined;
  const basis = economics.purchase_event_basis;
  return {
    run_id: runId,
    verdict: o.verdict as ReadinessRecommendation["verdict"],
    reasons: strings(o.reasons),
    notes: strings(o.notes),
    economics: basis === "placed" || basis === "paid" || basis === "unconfirmed" ? { purchase_event_basis: basis } : {},
    budget: { inventory: inventory ? { units_for_ads: typeof inventory.units_for_ads === "number" ? inventory.units_for_ads : null } : null },
    market: o.market && typeof o.market === "object" ? (o.market as MarketServiceability) : null,
  };
}

/** Recomputes a stored assessment from its recorded inputs; true when identical. Never reads Meta or the database. */
export function assessmentRecomputes(stored: { inputs: AssessmentInputs; output: ProductAssessment }): boolean {
  return canonicalJson(assessProduct(stored.inputs)) === canonicalJson(stored.output);
}
