import "server-only";
import type { AssessmentStep, BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import type { StoreData } from "@/lib/store-data";
import { allStarted } from "@/platform/started";
import { getMetaAccessForShop } from "@/modules/credentials/meta";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { readShopInsights } from "@/modules/insights/repository";
import type { ProductQuality } from "@/modules/quality/rules";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { createLogger } from "@/platform/logger";
import { ASSESSMENT_VERSION, assessProduct, guidanceAllowed, type AssessmentInputs, type ProductAssessment } from "./assessment";
import { researchProductInterests, type InterestResearchPorts, type ProductInterestResearch } from "./interest-research";
import * as repo from "./repository";
import type { StorefrontVisit } from "./readiness";
import { toBriefAssessment, unavailableAssessment } from "./snapshot";
import { visitProductPage } from "./storefront";

/**
 * A brief product's assessment, made and recorded now (Phase 5, task 8), after the economics engine has run and recorded
 * the product's recommendation. Never throws: when the product cannot be assessed the snapshot says why and carries no
 * guidance. Meta's interest search is read only and runs only for products that may be advertised.
 *
 * The verdict and the readiness are settled first, from the recorded economics run and the store's own data. The guidance and
 * the recording come after and change neither, so a failure in either is reported as that failure, with the readiness intact.
 */
const log = createLogger({ module: "product-assessment" });

/** What Omnitarget can see of the shop's purchase tracking: its own Meta connection and pixel. Unknown when unreadable. */
export async function metaTracking(reading: Promise<repo.MetaShopAccess>): Promise<AssessmentInputs["readiness"]["tracking"]> {
  try {
    const access = await reading;
    return { meta_connected: access !== null, pixel_set: Boolean(access?.pixelId) };
  } catch {
    return { meta_connected: null, pixel_set: null };
  }
}

/** The shop and the product an assessment is of. */
export interface AssessedProduct { shopKey: number; shopDomain: string; productId: number }

/**
 * The reads an assessment needs, under way. They only read the database, and open the product's own public page, so a brief
 * may start them before the product's verdict is known. Meta is never asked from here: that waits for the verdict.
 */
export interface AssessmentReads {
  asOf: Date;
  readiness: {
    page: ReturnType<typeof repo.productPageFacts>;
    /** Whether shoppers can open that page. Never fails. */
    storefront: Promise<StorefrontVisit>;
    shop: ReturnType<typeof repo.shopAssessmentContext>;
    /** The product's quality as the store's snapshot has it. Null when it has none, or could not be read. */
    quality: Promise<ProductQuality | null>;
    metaAccess: Promise<repo.MetaShopAccess>;
  };
  guidance: {
    geography: ReturnType<typeof repo.productGeographyEvidence>;
    channels: ReturnType<typeof repo.productChannelEvidence>;
    interestEvidence: ReturnType<typeof repo.productInterestEvidence>;
    interestResearch: ReturnType<typeof repo.latestInterestResearch>;
  };
}

/** `snapshot`: the shop's own, when the caller is reading it already. */
export function startReadinessReads({ shopKey, shopDomain, productId }: AssessedProduct, snapshot?: Promise<{ data: StoreData | null } | null>): AssessmentReads["readiness"] {
  const page = repo.productPageFacts(shopKey, productId);
  return allStarted({
    page,
    storefront: page.then((facts): StorefrontVisit | Promise<StorefrontVisit> =>
      (facts ? visitProductPage({ online_store_url: facts.product.online_store_url, handle: facts.handle, shopDomain }) : "unknown"), () => "unknown" as const),
    shop: repo.shopAssessmentContext(shopKey),
    quality: (snapshot ?? readShopInsights(shopKey)).then(
      (insights) => (insights?.data?.products.find((p) => String(p.id) === String(productId))?.quality ?? null) as ProductQuality | null, () => null),
    metaAccess: getMetaAccessForShop(shopDomain),
  });
}

export function startGuidanceReads({ shopKey, productId }: AssessedProduct, asOf: Date): AssessmentReads["guidance"] {
  return allStarted({
    geography: repo.productGeographyEvidence(shopKey, [productId], asOf),
    channels: repo.productChannelEvidence(shopKey, [productId], asOf),
    interestEvidence: repo.productInterestEvidence(shopKey, [productId]),
    interestResearch: repo.latestInterestResearch(shopKey, [productId]),
  });
}

/** The guidance or the recording failed after the readiness was settled: what stands, and what is missing. */
export class AssessmentIncompleteError extends Error {
  constructor(readonly failed: readonly AssessmentStep[], readonly assessment: ProductAssessment, /** Null when it was not recorded. */ readonly id: string | null, cause: unknown) {
    super(`the assessment's ${failed.join(" and ")} failed after its readiness was settled`, { cause });
  }
}

/** How long the interest research took, and why it was made or reused (`fresh`: Meta was not asked). The reason is null when it failed. */
export interface InterestResearchTiming { ms: number; reason: ProductInterestResearch["reason"] | null }

/**
 * Gathers the product's evidence, assesses it, and records the assessment with its inputs (0064). `onReadiness` receives
 * the assessment as soon as the verdict and the readiness are settled, before the guidance, which asks Meta and can be
 * slow. When the guidance fails the readiness is recorded without it. Any failure still throws: before the readiness is
 * settled, as it is; after it, as an AssessmentIncompleteError, so no caller takes an incomplete assessment for a whole one.
 */
export async function assessAndRecordProduct(params: {
  shopKey: number; shopDomain: string; productId: number; economicsRunId: string; requestedBy: string; now?: Date;
  /** The same product's reads, already started. `now` is then theirs. */
  reads?: AssessmentReads;
  onReadiness?: (assessment: ProductAssessment) => void;
  onInterestResearch?: (timing: InterestResearchTiming) => void;
}): Promise<{ id: string; inputs: AssessmentInputs; assessment: ProductAssessment }> {
  const { shopKey, productId } = params;
  const now = params.reads?.asOf ?? params.now ?? new Date();
  const recommendation = await repo.recordedRecommendation(shopKey, params.economicsRunId, productId);
  if (!recommendation) throw new Error("no recorded recommendation for the product in that run");
  const reading = params.reads?.readiness ?? startReadinessReads(params);
  const [page, storefront, shop, quality, tracking] = await Promise.all([reading.page, reading.storefront, reading.shop, reading.quality, metaTracking(reading.metaAccess)]);
  if (!page) throw new Error("the product is not in the synced store data");
  const settled: AssessmentInputs = {
    version: ASSESSMENT_VERSION, product_id: productId, assessed_at: now.toISOString(), recommendation,
    readiness: { product: page.product, storefront, quality, policies: shop.policies, tracking }, geography: null, channels: null, interests: null,
  };
  let assessment = assessProduct(settled);
  params.onReadiness?.(assessment);
  let inputs = settled;
  let guidanceError: unknown = null;
  if (guidanceAllowed(recommendation)) {
    try {
      const researchFrom = Date.now();
      let researched: InterestResearchTiming["reason"] = null;
      const guidance = params.reads?.guidance ?? startGuidanceReads(params, now);
      const ports: InterestResearchPorts = {
        ...repo.interestResearchPorts(),
        evidence: () => guidance.interestEvidence, latest: () => guidance.interestResearch,
        tokens: () => repo.interestSearchTokens(shopKey, reading.metaAccess),
      };
      const [geography, channels, interests] = await Promise.all([
        guidance.geography,
        guidance.channels,
        researchProductInterests(ports, shopKey, [productId], { requestedBy: params.requestedBy })
          .then((r) => { researched = r[0]?.reason ?? null; return r[0] ?? null; })
          .finally(() => params.onInterestResearch?.({ ms: Date.now() - researchFrom, reason: researched })),
      ]);
      const complete: AssessmentInputs = {
        ...settled,
        geography: { evidence: geography, context: shop.context, requires_shipping: page.requires_shipping },
        channels,
        interests: interests ? { inputs: interests.inputs, research: interests.research, unavailable: interests.unavailable } : null,
      };
      assessment = assessProduct(complete);
      inputs = complete;
    } catch (error) {
      guidanceError = error ?? new Error("the guidance failed");
      inputs = { ...settled, guidance_failed: true };
      assessment = assessProduct(inputs);
    }
  }
  const failed: AssessmentStep[] = guidanceError ? ["guidance"] : [];
  const id = await repo.recordProductAssessment(shopKey, {
    product_id: productId, economics_run_id: params.economicsRunId, interest_research_id: assessment.interest_research_id, version: ASSESSMENT_VERSION,
    rules: assessment.rules, assessed_at: assessment.assessed_at, verdict: assessment.verdict, readiness: assessment.readiness.status,
    holds_budget: assessment.readiness.holds_budget, guidance_given: assessment.guidance.given, inputs, output: assessment,
  }, params.requestedBy).catch((error: unknown) => {
    if (guidanceError) log.error("Product guidance failed", { shopKey, productId }, guidanceError);
    throw new AssessmentIncompleteError([...failed, "recording"], assessment, null, error);
  });
  log.info("Product assessment recorded", { shopKey, productId, verdict: assessment.verdict, readiness: assessment.readiness.status,
    guidance: assessment.guidance.given, interests: assessment.guidance.interests?.interests.length ?? 0 });
  if (guidanceError) throw new AssessmentIncompleteError(failed, assessment, id, guidanceError);
  return { id, inputs, assessment };
}

/**
 * The brief's assessment snapshot for its product, from the economics run the brief just recorded. `onReadiness` receives
 * it early, with the readiness and no guidance; it is not called when the product cannot be assessed. A failure after the
 * readiness was settled returns the assessment with that readiness, and names what failed (`failed_steps`).
 */
export async function assessmentForBrief(params: {
  userId: string; productId: unknown; economics: BriefEconomics | null | undefined; onReadiness?: (assessment: BriefAssessment) => void;
  onInterestResearch?: (timing: InterestResearchTiming) => void;
  /** The user's own shop, already resolved, and this product's reads, already started. */
  started?: { shopKey: number; shopDomain: string; assessment: AssessmentReads };
}): Promise<BriefAssessment> {
  const shopDomain = params.started ? params.started.shopDomain : await connectedShopDomain(params.userId);
  if (shopDomain === null) return unavailableAssessment("shop_not_connected");
  const productId = Number(params.productId);
  if (params.productId === null || params.productId === undefined || !Number.isSafeInteger(productId) || productId <= 0) {
    return unavailableAssessment("product_not_identified");
  }
  const runId = params.economics?.status === "computed" ? params.economics.run_id : undefined;
  if (!runId) return unavailableAssessment("economics_unavailable");
  try {
    const shopKey = params.started ? params.started.shopKey : await shopKeyFor(shopDomain);
    if (shopKey === null) return unavailableAssessment("shop_not_connected");
    const { id, assessment } = await assessAndRecordProduct({ shopKey, shopDomain, productId, economicsRunId: runId,
      requestedBy: params.userId, reads: params.started?.assessment, onReadiness: (early) => params.onReadiness?.(toBriefAssessment(early, null)), onInterestResearch: params.onInterestResearch });
    return toBriefAssessment(assessment, id);
  } catch (error) {
    if (error instanceof AssessmentIncompleteError) {
      log.error("Product assessment incomplete; its readiness stands", { productId, failed: error.failed, readiness: error.assessment.readiness.status, assessmentId: error.id }, error.cause);
      return toBriefAssessment(error.assessment, error.id, error.failed);
    }
    log.error("Product assessment failed", { productId }, error);
    return unavailableAssessment("assessment_error");
  }
}

/** The shop of the user's current workspace, or null when it has none it may use. */
async function connectedShopDomain(userId: string): Promise<string | null> {
  const workspace = await currentWorkspaceFor(userId);
  return (workspace?.status === "active" && workspace.shop_domain) || null;
}
