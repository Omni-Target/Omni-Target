import "server-only";
import { ECONOMICS_CALC_VERSION } from "./contribution";
import { acquisitionFromCampaigns, commitmentsFromCampaigns, evaluateCampaign, normaliseCampaigns, type CampaignFeedback, type TrackedCampaign } from "./feedback";
import { budgetGuidance, performanceEvidence, runningCampaign, type GuidanceInputs } from "./guidance";
import { resolveMerchantInputs, resolveVariantInputs, type StoredMerchantInputs } from "./inputs";
import type { EconomicsPolicy } from "./policy";
import type { ProductRecommendation } from "./recommend";
import type { ReconciliationEvidence } from "./reconciliation";
import { adCampaignsWithResults, campaignReconciliationEvidence, economicsInputs, economicsPolicy, economicsRun, productEconomicsEvidence, recordAdCampaignEvaluations,
  recordEconomicsRun, refundMaturityDays,
  storeRefundLag } from "./repository";
import { recordedRows, runEconomics, runSummary, type EconomicsRunResult, type RecordedRecommendation } from "./run";
import { assessServiceability, type ShopMarketContext } from "@/modules/intelligence/serviceability";
import { shopMarketContext } from "@/modules/intelligence/repository";
import type { EconomicsEvidence, ProductEvidence } from "./evidence";

/** Whether a product is shipped: true if any variant is, false if none is, null when not known. */
const requiresShipping = (p: ProductEvidence): boolean | null =>
  p.variants.some((v) => v.requires_shipping === true) ? true : p.variants.length > 0 && p.variants.every((v) => v.requires_shipping === false) ? false : null;

/** Everything a run of the engine reads, as it was at `asOf`. */
export interface EconomicsReads {
  asOf: Date;
  policy: EconomicsPolicy;
  stored: StoredMerchantInputs;
  evidence: EconomicsEvidence;
  campaigns: unknown[];
  /** Null when it could not be read: whether the products can be delivered is then not known. */
  market: ShopMarketContext | null;
}

const productIdsOf = (ids: readonly number[]) => [...new Set(ids)].slice(0, 200);

/**
 * Reads it: the active policy, the merchant's inputs, the evidence, tracked campaigns and the shop's markets. Only the evidence
 * waits for another read, because the policy sets its windows. It writes nothing, so a brief may start it early.
 */
export async function readEconomics(params: { shopKey: number; productIds: readonly number[]; asOf: Date; market?: Promise<ShopMarketContext | null> }): Promise<EconomicsReads> {
  const { shopKey, asOf } = params;
  const ids = productIdsOf(params.productIds);
  const evidenceUnder = async (policy: EconomicsPolicy) => {
    // Policy version 2: refund maturity follows how long this store's refunds actually take.
    const lag = policy.settings.refund_lag_min_refunds !== undefined ? await storeRefundLag(shopKey, asOf, policy.settings.sales_window_days) : null;
    return { policy, evidence: await productEconomicsEvidence(shopKey, ids, asOf, policy, refundMaturityDays(policy.settings, lag)) };
  };
  const [{ policy, evidence }, stored, campaigns, market] = await Promise.all([
    economicsPolicy().then(evidenceUnder), economicsInputs(shopKey, ids), adCampaignsWithResults(shopKey), (params.market ?? shopMarketContext(shopKey)).catch(() => null)]);
  return { asOf, policy, stored, evidence, campaigns, market };
}

/** Runs the engine over what was read. It reads and writes nothing itself. */
function economicsOf({ asOf, policy, stored, evidence, campaigns: rawCampaigns, market }: EconomicsReads,
  question: { testDays?: number; targetMarketServiced?: boolean | null; targetCountry?: string | null } = {}): { result: EconomicsRunResult; campaigns: TrackedCampaign[] } {
  if (!evidence.products.length) throw new Error("runAndRecordEconomics: none of the products exist");
  if (!evidence.currency) throw new Error("runAndRecordEconomics: the shop's currency is not known");
  const campaigns = normaliseCampaigns(rawCampaigns);
  const marketContext = question.targetMarketServiced == null ? market : null;
  const resolve = (productId: number) => resolveMerchantInputs(stored, productId, { now: asOf, staleDays: policy.settings.merchant_inputs_stale_days });
  const result = runEconomics({
    evidence,
    products: evidence.products.map((product) => ({ product, inputs: resolve(product.product_id),
      variantInputs: resolveVariantInputs(stored, product.product_id, { now: asOf, staleDays: policy.settings.merchant_inputs_stale_days }),
      acquisition: acquisitionFromCampaigns(campaigns, product.product_id, evidence.currency as string, asOf.toISOString(), policy.settings),
      targetMarketServiced: question.targetMarketServiced ?? null,
      // Phase 5: can the product be sold and delivered to the target country? Not known when the context is missing.
      ...(marketContext ? { market: assessServiceability(marketContext, { requires_shipping: requiresShipping(product) }, question.targetCountry) } : {}) })),
    policy: policy.settings,
    commitments: commitmentsFromCampaigns(campaigns, evidence.currency, policy.settings),
    monthlyLimit: resolve(0).ad_monthly_limit.value,
    testDays: question.testDays,
  });
  return { result, campaigns };
}

/** What a brief about this product would be told about its money now, for a page to show (Phase 7). Nothing is recorded. */
export async function productEconomicsNow(params: { shopKey: number; productId: number; asOf: Date }): Promise<ProductRecommendation> {
  const { result } = economicsOf(await readEconomics({ shopKey: params.shopKey, productIds: [params.productId], asOf: params.asOf }));
  const found = result.recommendations.find((r) => r.product_id === params.productId);
  if (!found) throw new Error("productEconomicsNow: none of the products exist");
  return found.output;
}

/**
 * Runs the economics engine for a shop's products and records the run (Phase 4, tasks 6–7). Everything is read
 * from the database: the active policy, the merchant's inputs, the evidence, and tracked campaigns (their
 * results as acquisition evidence, their remaining spend as portfolio commitments).
 */
export async function runAndRecordEconomics(params: {
  shopKey: number;
  productIds: number[];
  trigger: "brief" | "portfolio" | "check";
  requestedBy: string | null;
  testDays?: number;
  asOf?: Date;
  targetMarketServiced?: boolean | null;
  /** Phase 5: the country the products are to be advertised in; the shop's own country when not given. */
  targetCountry?: string | null;
  /** The same shop's and products' reads, already started. `asOf` is then theirs. */
  reads?: Promise<EconomicsReads>;
}): Promise<{ runId: string; policyVersion: number; result: EconomicsRunResult; asOf: Date }> {
  const ids = productIdsOf(params.productIds);
  if (!ids.length) throw new Error("runAndRecordEconomics: no products");
  const reads = await (params.reads ?? readEconomics({ shopKey: params.shopKey, productIds: ids, asOf: params.asOf ?? new Date() }));
  const { asOf, policy } = reads, { result, campaigns } = economicsOf(reads, params);
  // A brief shows one product's budget: its type is decided here, and recorded with the run.
  if (params.trigger === "brief") {
    for (const recorded of result.recommendations) {
      const inputs = await guidanceInputs(params.shopKey, campaigns, recorded, result.portfolio, asOf);
      recorded.guidance = { inputs, output: budgetGuidance({ args: recorded.args, recommendation: recorded.output, ...inputs }) };
    }
  }
  const runId = await recordEconomicsRun(params.shopKey, {
    as_of: asOf.toISOString(), calc_version: ECONOMICS_CALC_VERSION, policy_version: policy.version, trigger: params.trigger,
    requested_by: params.requestedBy, portfolio: result.portfolio, summary: runSummary(result),
  }, recordedRows(result));
  return { runId, policyVersion: policy.version, result, asOf };
}

/** What a product's type of recommendation is decided from, besides its costs: its own ad results and the monthly limit left. */
async function guidanceInputs(shopKey: number, campaigns: TrackedCampaign[], { args, output }: RecordedRecommendation, portfolio: EconomicsRunResult["portfolio"], asOf: Date): Promise<GuidanceInputs> {
  const running = runningCampaign(campaigns, output.product_id);
  const reconciliation: ReconciliationEvidence | null | undefined = running && args.policy.scale_confidence !== undefined
    ? await campaignReconciliationEvidence(shopKey, running.id, asOf).catch(() => null) : undefined;
  return {
    performance: performanceEvidence({ campaigns, recommendation: output, policy: args.policy, asOf: args.asOf, dailyLimit: args.inputs.ad_daily_limit.value,
      ...(reconciliation !== undefined ? { reconciliation } : {}) }),
    monthly_available: portfolio?.available ?? null, commitments_unknown: portfolio?.unknown_commitments ?? false,
  };
}

/** Judges each active campaign against fresh economics and the recommendations that authorised it. */
export async function evaluateShopCampaigns(params: { shopKey: number; requestedBy: string | null; asOf?: Date }): Promise<CampaignFeedback[]> {
  const asOf = params.asOf ?? new Date();
  const campaigns = normaliseCampaigns(await adCampaignsWithResults(params.shopKey)).filter((c) => c.status === "active");
  if (!campaigns.length) return [];
  const productIds = [...new Set(campaigns.flatMap((c) => c.product_ids))];
  const { runId, result } = await runAndRecordEconomics({ shopKey: params.shopKey, productIds, trigger: "check", requestedBy: params.requestedBy, asOf });
  const current = new Map(result.recommendations.map((r) => [r.product_id, r.output]));
  const policy = await economicsPolicy();
  const stored = await economicsInputs(params.shopKey, []);
  const dailyLimit = resolveMerchantInputs(stored, 0, { now: asOf, staleDays: policy.settings.merchant_inputs_stale_days }).ad_daily_limit.value;
  const currency = result.recommendations[0]?.output.economics.currency;
  if (!currency) return [];
  const feedback: CampaignFeedback[] = [];
  const recorded: Parameters<typeof recordAdCampaignEvaluations>[1] = [];
  for (const campaign of campaigns) {
    let atLaunch: ProductRecommendation[] | undefined;
    if (campaign.recommendation_run_id) {
      const run = await economicsRun(params.shopKey, campaign.recommendation_run_id);
      atLaunch = run?.recommendations.filter((r) => campaign.product_ids.includes(r.product_id)).map((r) => r.outputs as ProductRecommendation);
    }
    // Policy version 3: what Shopify recorded over the campaign's period, to reconcile Meta's purchase count before any increase.
    const reconciliation = policy.settings.scale_confidence !== undefined
      ? await campaignReconciliationEvidence(params.shopKey, campaign.id, asOf).catch(() => null) : undefined;
    const args: Parameters<typeof evaluateCampaign>[0] = { campaign, shopCurrency: currency,
      current: campaign.product_ids.map((id) => current.get(id)).filter((r): r is ProductRecommendation => !!r),
      atLaunch, dailyLimit, policy: policy.settings, asOf: asOf.toISOString(), ...(reconciliation !== undefined ? { reconciliation } : {}) };
    const output = evaluateCampaign(args);
    feedback.push(output);
    // Every evaluation is recorded with its policy, calc version and full arguments, so it recomputes.
    recorded.push({ campaign_id: campaign.id, run_id: runId, as_of: args.asOf, policy_version: policy.version,
      calc_version: args.current[0]?.economics.calc_version ?? "econ-1.0.0", action: output.action, inputs: args, output });
  }
  if (recorded.length) await recordAdCampaignEvaluations(params.shopKey, recorded, params.requestedBy);
  return feedback;
}
