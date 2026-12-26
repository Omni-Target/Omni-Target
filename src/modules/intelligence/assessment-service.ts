import "server-only";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import { getMetaAccessForShop } from "@/modules/credentials/meta";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { readShopInsights } from "@/modules/insights/repository";
import type { ProductQuality } from "@/modules/quality/rules";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { createLogger } from "@/platform/logger";
import { ASSESSMENT_VERSION, assessProduct, guidanceAllowed, type AssessmentInputs, type ProductAssessment } from "./assessment";
import { researchProductInterests } from "./interest-research";
import * as repo from "./repository";
import { toBriefAssessment, unavailableAssessment } from "./snapshot";

/**
 * A brief product's assessment, made and recorded now (Phase 5, task 8), after the economics engine has run and recorded
 * the product's recommendation. Never throws: when the product cannot be assessed the snapshot says why and carries no
 * guidance. Meta's interest search is read only and runs only for GO and PILOT products.
 */
const log = createLogger({ module: "product-assessment" });

/** What Omnitarget can see of the shop's purchase tracking: its own Meta connection and pixel. Unknown when unreadable. */
async function metaTracking(shopDomain: string): Promise<AssessmentInputs["readiness"]["tracking"]> {
  try {
    const access = await getMetaAccessForShop(shopDomain);
    return { meta_connected: access !== null, pixel_set: Boolean(access?.pixelId) };
  } catch {
    return { meta_connected: null, pixel_set: null };
  }
}

/**
 * Gathers the product's evidence, assesses it, and records the assessment with its inputs (0064). `onReadiness` receives
 * the assessment as soon as the verdict and the readiness are settled, before the guidance, which asks Meta and can be
 * slow. The guidance changes neither.
 */
export async function assessAndRecordProduct(params: {
  shopKey: number; shopDomain: string; productId: number; economicsRunId: string; requestedBy: string; now?: Date;
  onReadiness?: (assessment: ProductAssessment) => void;
}): Promise<{ id: string; inputs: AssessmentInputs; assessment: ProductAssessment }> {
  const { shopKey, productId } = params;
  const now = params.now ?? new Date();
  const recommendation = await repo.recordedRecommendation(shopKey, params.economicsRunId, productId);
  if (!recommendation) throw new Error("no recorded recommendation for the product in that run");
  const [page, shop, insights, tracking] = await Promise.all([
    repo.productPageFacts(shopKey, productId),
    repo.shopAssessmentContext(shopKey),
    readShopInsights(shopKey).catch(() => null),
    metaTracking(params.shopDomain),
  ]);
  if (!page) throw new Error("the product is not in the synced store data");
  const quality = (insights?.data.products.find((p) => String(p.id) === String(productId))?.quality ?? null) as ProductQuality | null;
  const settled: AssessmentInputs = {
    version: ASSESSMENT_VERSION, product_id: productId, assessed_at: now.toISOString(), recommendation,
    readiness: { product: page.product, quality, policies: shop.policies, tracking }, geography: null, channels: null, interests: null,
  };
  params.onReadiness?.(assessProduct(settled));
  const guide = guidanceAllowed(recommendation.verdict);
  const [geography, channels, interests] = guide
    ? await Promise.all([
      repo.productGeographyEvidence(shopKey, [productId], now),
      repo.productChannelEvidence(shopKey, [productId], now),
      researchProductInterests(repo.interestResearchPorts(), shopKey, [productId], { requestedBy: params.requestedBy }).then((r) => r[0] ?? null),
    ])
    : [null, null, null];
  const inputs: AssessmentInputs = {
    ...settled,
    geography: geography ? { evidence: geography, context: shop.context, requires_shipping: page.requires_shipping } : null,
    channels,
    interests: interests ? { inputs: interests.inputs, research: interests.research, unavailable: interests.unavailable } : null,
  };
  const assessment = assessProduct(inputs);
  const id = await repo.recordProductAssessment(shopKey, {
    product_id: productId, economics_run_id: params.economicsRunId, interest_research_id: assessment.interest_research_id, version: ASSESSMENT_VERSION,
    rules: assessment.rules, assessed_at: assessment.assessed_at, verdict: assessment.verdict, readiness: assessment.readiness.status,
    holds_budget: assessment.readiness.holds_budget, guidance_given: assessment.guidance.given, inputs, output: assessment,
  }, params.requestedBy);
  log.info("Product assessment recorded", { shopKey, productId, verdict: assessment.verdict, readiness: assessment.readiness.status,
    guidance: assessment.guidance.given, interests: assessment.guidance.interests?.interests.length ?? 0 });
  return { id, inputs, assessment };
}

/**
 * The brief's assessment snapshot for its product, from the economics run the brief just recorded. `onReadiness` receives
 * it early, with the readiness and no guidance; it is not called when the product cannot be assessed.
 */
export async function assessmentForBrief(params: {
  userId: string; productId: unknown; economics: BriefEconomics | null | undefined; onReadiness?: (assessment: BriefAssessment) => void;
}): Promise<BriefAssessment> {
  const workspace = await currentWorkspaceFor(params.userId);
  if (!workspace || workspace.status !== "active" || !workspace.shop_domain) return unavailableAssessment("shop_not_connected");
  const productId = Number(params.productId);
  if (params.productId === null || params.productId === undefined || !Number.isSafeInteger(productId) || productId <= 0) {
    return unavailableAssessment("product_not_identified");
  }
  const runId = params.economics?.status === "computed" ? params.economics.run_id : undefined;
  if (!runId) return unavailableAssessment("economics_unavailable");
  try {
    const shopKey = await shopKeyFor(workspace.shop_domain);
    if (shopKey === null) return unavailableAssessment("shop_not_connected");
    const { id, assessment } = await assessAndRecordProduct({ shopKey, shopDomain: workspace.shop_domain, productId, economicsRunId: runId,
      requestedBy: params.userId, onReadiness: (early) => params.onReadiness?.(toBriefAssessment(early, "")) });
    return toBriefAssessment(assessment, id);
  } catch (error) {
    log.error("Product assessment failed", { productId }, error);
    return unavailableAssessment("assessment_error");
  }
}
