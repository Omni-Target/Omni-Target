/**
 * Which budget recommendation a product gets, and what it holds (owner decision 2026-12-28, "useful from day one";
 * architecture/phase-4-economics.md, "Three types of budget recommendation"). Three things, kept apart:
 *  1. data readiness: are the costs known, and are there enough ad results to judge (each on its own);
 *  2. the type, from those two answers and nothing else (selectRecommendationType);
 *  3. what the type shows: a plan of the merchant's own limit, the engine's budget, or what to do with a running campaign.
 *
 * Pure and deterministic: no model is asked. The calculations stay where they were: recommendProduct (costs, limits, stock)
 * and evaluateCampaign (campaign results). What is missing stays missing: it is never read as zero.
 */
import type { AdFigures, BriefRecommendation, RecommendationType, SpendAction, StarterPlan } from "@/lib/budget-recommendation";
import { attributionLagDays, dayNumber, evaluateCampaign, measureCampaign, type CampaignDay, type CampaignFeedback, type CampaignMeasure, type FeedbackAction, type TrackedCampaign } from "./feedback";
import { money } from "./money";
import type { EconomicsPolicySettings } from "./policy";
import { recommendProduct, type ProductRecommendation, type RecommendArgs } from "./recommend";
import type { ReasonCode } from "./reasons";
import type { ReconciliationEvidence } from "./reconciliation";

export interface JudgedResults { measure: CampaignMeasure; figures: AdFigures }
/** A product's own ad results, recorded with the run so the recommendation can be worked out again. */
export interface PerformanceEvidence {
  /** Its running campaign with the most sales, as the campaign rules judge it. Null when none is running. */
  running: (JudgedResults & {
    name: string; currency: string; daily_budget: number | null; max_loss: number | null;
    feedback: { action: FeedbackAction; reasons: ReasonCode[]; next_daily_budget: number | null };
    /** Why Meta's purchase count cannot be relied on yet, when it cannot. */
    attribution: ReasonCode | null;
  }) | null;
  /** All its test campaigns, running or not, within the policy's window. */
  recent: (JudgedResults & { window_days: number }) | null;
}

/** The recommendation, with the engine's own reason codes. A brief keeps it with their texts (snapshot.ts). */
export type BudgetGuidance = BriefRecommendation<ReasonCode>;

export interface GuidanceInputs {
  performance: PerformanceEvidence | null;
  /** What is left of the merchant's monthly limit after running campaigns; null when no monthly limit is set. */
  monthly_available: number | null;
  /** A running campaign's remaining spend could not be valued. */
  commitments_unknown: boolean;
}

// ── 1. Data readiness ─────────────────────────────────────────────────────────────────────────────────────────────────

/** Whether the costs settle something about profit: all of them are known, or those known already exceed the revenue. */
export const costsSettleProfit = (r: ProductRecommendation): boolean => r.economics.missing.length === 0 || r.verdict === "DO_NOT_LAUNCH";

/** The most a sale could leave for ads. With costs missing it is an upper bound: the real figure can only be lower. */
const mostASaleCanPay = (r: ProductRecommendation): number | null => r.economics.break_even_cpa ?? r.economics.contribution_upper_bound;
const certainLoss = (measure: CampaignMeasure, most: number | null): boolean =>
  most !== null && most > 0 && measure.cpa_lower !== null && measure.cpa_lower > most;

/** Enough results to judge: the policy's number of sales, or spend that has certainly passed what the sales can pay for. */
export const resultsAreEnough = (measure: CampaignMeasure, most: number | null, policy: EconomicsPolicySettings): boolean =>
  measure.matured_conversions >= policy.min_scale_conversions || certainLoss(measure, most);

// ── 2. The type ───────────────────────────────────────────────────────────────────────────────────────────────────────

export function selectRecommendationType(ready: { costs: boolean; performance: boolean }): RecommendationType {
  if (ready.performance) return "performance_scaling";
  return ready.costs ? "profitability_aware" : "starter";
}

// ── The evidence ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The product's own test campaigns with results: one that sells several products says nothing certain about any of them. */
const ownTests = (campaigns: TrackedCampaign[], productId: number) =>
  campaigns.filter((c) => c.product_ids.length === 1 && c.product_ids[0] === productId && c.purpose !== "diagnostic" && c.results.length > 0);

/** The running campaign to judge: the one with the most sales, then the most spend. */
export function runningCampaign(campaigns: TrackedCampaign[], productId: number): TrackedCampaign | null {
  const total = (c: TrackedCampaign, of: (d: CampaignDay) => number) => c.results.reduce((t, d) => t + of(d), 0);
  const sales = (c: TrackedCampaign) => total(c, (d) => d.conversions);
  const spend = (c: TrackedCampaign) => total(c, (d) => d.spend * d.fx_to_shop);
  return ownTests(campaigns, productId).filter((c) => c.status === "active")
    .sort((a, b) => sales(b) - sales(a) || spend(b) - spend(a) || a.id.localeCompare(b.id))[0] ?? null;
}

function adFigures(days: CampaignDay[], measure: CampaignMeasure, asOf: string, sinceDays?: number): AdFigures {
  const m = money(measure.currency);
  const today = dayNumber(asOf);
  const judged = days.filter((d) => dayNumber(d.day) <= today - measure.attribution_lag_days && (sinceDays === undefined || dayNumber(d.day) > today - sinceDays));
  const sum = (of: (d: CampaignDay) => number | null): number | null =>
    judged.reduce<number | null>((t, d) => { const v = of(d); return t === null || v === null ? null : t + v; }, 0);
  const revenueMinor = sum((d) => (d.conversion_value === null ? null : m.down(d.conversion_value * d.fx_to_shop)));
  const revenue = revenueMinor === null ? null : m.major(revenueMinor);
  const impressions = sum((d) => d.impressions);
  const clicks = sum((d) => d.clicks);
  const spend = measure.matured_spend;
  const purchases = measure.matured_conversions;
  return {
    days: measure.matured_days, waiting_days: measure.immature_days, spend, purchases, revenue, impressions, clicks,
    click_rate: impressions && clicks !== null ? clicks / impressions : null,
    cost_per_click: clicks ? m.major(m.up(spend / clicks)) : null,
    cost_per_purchase: measure.cpa,
    return_on_ad_spend: revenue !== null && spend > 0 ? Math.floor((revenue / spend) * 100 + 1e-9) / 100 : null,
    revenue_per_purchase: revenue !== null && purchases > 0 ? m.major(m.down(revenue / purchases)) : null,
  };
}

/** What the product's own campaigns show. Uses the campaign rules as they are (feedback.ts), against today's costs. */
export function performanceEvidence(args: {
  campaigns: TrackedCampaign[]; recommendation: ProductRecommendation; policy: EconomicsPolicySettings; asOf: string;
  dailyLimit: number | null; reconciliation?: ReconciliationEvidence | null;
}): PerformanceEvidence | null {
  const { campaigns, recommendation, policy, asOf } = args;
  const currency = recommendation.economics.currency;
  const own = ownTests(campaigns, recommendation.product_id);
  if (!own.length || currency === null) return null;
  const campaign = runningCampaign(campaigns, recommendation.product_id);
  let running: PerformanceEvidence["running"] = null;
  if (campaign) {
    const feedback: CampaignFeedback = evaluateCampaign({ campaign, shopCurrency: currency, current: [recommendation], dailyLimit: args.dailyLimit, policy, asOf,
      ...(args.reconciliation !== undefined ? { reconciliation: args.reconciliation } : {}) });
    running = {
      name: campaign.name, currency: campaign.currency, daily_budget: campaign.daily_budget, max_loss: campaign.max_loss,
      measure: feedback.measure, figures: adFigures(campaign.results, feedback.measure, asOf),
      feedback: { action: feedback.action, reasons: feedback.reasons, next_daily_budget: feedback.next_daily_budget },
      attribution: feedback.reconciliation && !feedback.reconciliation.scaling_allowed ? feedback.reconciliation.reason : null,
    };
  }
  const days = own.flatMap((c) => c.results);
  const lag = Math.max(...own.map((c) => attributionLagDays(c.attribution_setting, policy.attribution_lag_days)));
  const measure = measureCampaign(days, currency, asOf, policy, policy.acquisition_window_days, lag);
  const recent = measure.days ? { measure, figures: adFigures(days, measure, asOf, policy.acquisition_window_days), window_days: policy.acquisition_window_days } : null;
  return running || recent ? { running, recent } : null;
}

// ── 3. The contents ───────────────────────────────────────────────────────────────────────────────────────────────────

/** Stock that is known, and all needed for the sales already expected. Stock that was never read stops nothing. */
const noStockForAds = ({ budget, notes }: ProductRecommendation): boolean =>
  budget.inventory?.units_for_ads === 0 && !notes.includes("INVENTORY_UNKNOWN") && !notes.includes("INVENTORY_OVERSELL_ALLOWED");

/** The merchant's own limit, spread evenly and rounded down. No limit: no amount, and only that limit is asked for. */
export function starterPlan(args: RecommendArgs, recommendation: ProductRecommendation, limits: Pick<GuidanceInputs, "monthly_available" | "commitments_unknown">): StarterPlan {
  const days = [7, 14, 30].includes(args.testDays ?? 0) ? (args.testDays as number) : args.policy.default_test_days;
  const none = (reason: ReasonCode): StarterPlan => ({ status: "none", reason, total: null, daily: null, days, limited_by: null, below_one_order: false });
  const { economics } = recommendation;
  if (args.alreadyFunded) return none("ALREADY_IN_ACTIVE_CAMPAIGN");
  if (noStockForAds(recommendation)) return none("INVENTORY_LIMITED");
  const testLimit = args.inputs.ad_test_limit.value;
  if (testLimit === null) return { ...none("TEST_LIMIT_MISSING"), status: "needs_test_limit" };

  const m = money(economics.currency ?? "USD");
  // A test that sells nothing loses all it spends, so the limit on losses is a limit on the test too (as in recommendProduct).
  const caps: Array<[NonNullable<StarterPlan["limited_by"]>, number]> = [["test_limit", testLimit]];
  if (args.inputs.ad_max_loss.value !== null) caps.push(["max_loss", args.inputs.ad_max_loss.value]);
  if (limits.monthly_available !== null) caps.push(["monthly_limit", limits.monthly_available]);
  const [least, cap] = caps.reduce((a, b) => (b[1] < a[1] ? b : a));
  if (least === "monthly_limit" && cap <= 0) return none(limits.commitments_unknown ? "COMMITMENTS_UNKNOWN" : "PORTFOLIO_LIMIT_REACHED");
  let limitedBy = least;
  let totalMinor = m.down(cap);
  let dailyMinor = Math.floor(totalMinor / days);
  const dailyLimit = args.inputs.ad_daily_limit.value;
  if (dailyLimit !== null && dailyMinor > m.down(dailyLimit)) {
    dailyMinor = m.down(dailyLimit);
    totalMinor = dailyMinor * days;
    limitedBy = "daily_limit";
  }
  if (dailyMinor < 1) return none("BUDGET_BELOW_MINIMUM_TEST");
  const total = m.major(totalMinor);
  return { status: "planned", reason: null, total, daily: m.major(dailyMinor), days, limited_by: limitedBy,
    below_one_order: economics.price_per_unit !== null && total < economics.price_per_unit * economics.units_per_order };
}

const ACTIONS: Record<FeedbackAction, SpendAction> = {
  SCALE: "increase", CONTINUE: "maintain", HOLD_OPTIMISE: "maintain", WAIT: "maintain", RECALCULATE: "maintain", NOT_RUNNING: "maintain",
  REDUCE_FOR_INVENTORY: "reduce", PAUSE_FOR_INVENTORY: "pause", PAUSE_REVISE: "pause", STOP: "pause",
};

/**
 * A running campaign judged without all the costs. It can show a loss that no missing cost could undo, never a profit: so it
 * may advise less spend or the same, and never more, however good the return on ad spend looks.
 */
function judgeWithoutCosts({ measure, max_loss }: NonNullable<PerformanceEvidence["running"]>, recommendation: ProductRecommendation, policy: EconomicsPolicySettings): { action: SpendAction; reasons: ReasonCode[] } {
  const most = mostASaleCanPay(recommendation);
  if (most !== null && max_loss !== null && measure.spend - measure.conversions * most >= max_loss) return { action: "pause", reasons: ["LOSS_LIMIT_REACHED", ...(certainLoss(measure, most) ? ["CPA_ABOVE_ORDER_VALUE" as const] : [])] };
  if (certainLoss(measure, most)) return { action: "pause", reasons: ["CPA_ABOVE_ORDER_VALUE"] };
  if (noStockForAds(recommendation)) return { action: "pause", reasons: ["INVENTORY_LIMITED"] };
  if (measure.matured_conversions < policy.min_scale_conversions) return { action: "maintain", reasons: ["INSUFFICIENT_CONVERSION_EVIDENCE"] };
  return most !== null && measure.cpa !== null && measure.cpa > most ? { action: "reduce", reasons: ["CPA_ABOVE_ORDER_VALUE"] } : { action: "maintain", reasons: [] };
}

/** The recommendation. Null for a product that cannot be advertised as it is: there is nothing to recommend spending on. */
export function budgetGuidance(args: { args: RecommendArgs; recommendation: ProductRecommendation } & GuidanceInputs): BudgetGuidance | null {
  const { recommendation, performance } = args;
  const { economics } = recommendation;
  if (recommendation.verdict === "BLOCKED" || economics.currency === null || economics.price_per_unit === null) return null;
  const { policy } = args.args;
  const settled = costsSettleProfit(recommendation);
  const most = mostASaleCanPay(recommendation);
  const running = performance?.running ?? null;
  const recent = performance?.recent ?? null;
  const judged = [running, recent].find((r) => r !== null && resultsAreEnough(r.measure, most, policy)) ?? null;
  const type = selectRecommendationType({ costs: settled, performance: judged !== null });
  const base = { type, costs_complete: economics.missing.length === 0, missing_costs: economics.missing, price: economics.price_per_unit,
    target_country: recommendation.market?.status === "serviced" ? recommendation.market.target_country : null };

  if (judged === null) {
    const purchases = Math.max(running?.measure.matured_conversions ?? 0, recent?.measure.matured_conversions ?? 0);
    return { ...base, plan: type === "starter" ? starterPlan(args.args, recommendation, args) : null, performance: null,
      progress: performance ? { purchases, needed: policy.min_scale_conversions } : null };
  }

  const m = money(economics.currency);
  const lossShown = certainLoss(judged.measure, most);
  const decided: { action: SpendAction | null; reasons: ReasonCode[]; next: number | null } =
    !running ? { action: null, reasons: lossShown ? [settled ? "CPA_ABOVE_BREAK_EVEN" : "CPA_ABOVE_ORDER_VALUE"] : [], next: null }
    : settled ? { action: ACTIONS[running.feedback.action], reasons: running.feedback.reasons, next: running.feedback.next_daily_budget }
    : { ...judgeWithoutCosts(running, recommendation, policy), next: null };
  const perPurchase = judged.figures.revenue_per_purchase;
  const room = settled || perPurchase === null || judged.measure.cpa_upper === null ? null : m.major(m.down(perPurchase - judged.measure.cpa_upper));
  return {
    ...base, progress: null,
    // Without a running campaign the engine's own budget applies; without the costs for one, the merchant's limit does.
    plan: !running && !settled && !lossShown ? starterPlan(args.args, recommendation, args) : null,
    performance: {
      running: running !== null, campaign_name: running?.name ?? null, window_days: judged === running ? null : recent?.window_days ?? null,
      action: decided.action, reasons: decided.reasons, attribution: running?.attribution ?? null,
      currency: running?.currency ?? null, daily_budget: running?.daily_budget ?? null, next_daily_budget: decided.action === "pause" ? 0 : decided.next,
      figures: judged.figures, other_costs_must_stay_under: room !== null && room > 0 ? room : null,
    },
  };
}

/** Works a recorded recommendation out again from its recorded arguments (product_recommendations.inputs). */
export function recomputeGuidance(stored: RecommendArgs & { guidance: GuidanceInputs }): BudgetGuidance | null {
  const { guidance, ...args } = stored;
  return budgetGuidance({ args, recommendation: recommendProduct(args), ...guidance });
}
