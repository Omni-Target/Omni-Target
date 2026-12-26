import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { loadStoreInsights } from "@/modules/insights/read";
import { getBriefVersions, getCampaign, saveRecoveredCreativeHooks, tenantFor } from "@/modules/campaigns/repository";
import { CreativeHookGenerationError, generateCreativeHooksOnly } from "@/lib/insights-engine";
import type { StoreData, StoreProduct } from "@/lib/store-data";
import { claimEvidenceFromPackage, claimEvidenceFromSnapshot, claimRecord } from "@/modules/briefs/evidence-package/claim-evidence";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { checkClaims, hookClaimTexts, refusal } from "@/modules/creative/claims";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { randomUUID } from "node:crypto";
import {
  failureBody,
  failureStatus,
  MODEL_BUDGET_MS,
  ModelCallError,
  modelAccessConfigured,
  startGenerationRun,
  type FailureCode,
  type RefusedClaim,
} from "@/platform/ai/gateway";

/** Hooks recovery is credit-free; every failure is still coded, with `charged: false` and the request ID (task 3). */
function coded(code: FailureCode, requestId: string, message?: string, claims?: readonly RefusedClaim[]) {
  return NextResponse.json(failureBody(code, requestId, message, claims), { status: failureStatus(code) });
}
const HOOKS_RETRY_MESSAGE = "Creative hooks could not be generated. Your ad copy is safe; retry hooks only.";
const HOOKS_STYLE_MESSAGE = "The creative hooks did not meet the writing rules. Your ad copy is safe; retry hooks only.";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The product's description and price are never read from the browser (Phase 6, task 4): a brief made from an evidence
 * package recovers its hooks from that package; a legacy brief from what it saved.
 */
interface GenerateTargetingRequestBody {
  productName: string;
  angleUsed?: string | null;
  campaignId?: string | null;
  versionId?: string | null;
}

export async function POST(request: Request) {
  // The model budget is measured from the request's arrival (task 3, AI-04).
  const startedAt = Date.now();
  const requestId = randomUUID();
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  const limited = await enforceRateLimit({
    action: "campaigns:targeting",
    identifier: userId,
    limit: 30,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  try {
    const body: GenerateTargetingRequestBody = await request.json().catch(() => ({}));
    const {
      productName,
      angleUsed,
    } = body;

    if (!productName) {
      return NextResponse.json(
        { error: "productName is required" },
        { status: 400 }
      );
    }

    // SEC-08: this route makes LLM calls without charging a credit, so it only
    // serves hook recovery for a brief the user already owns (and paid for).
    if (!body.campaignId || !body.versionId) {
      return NextResponse.json({ error: "Campaign and version are required." }, { status: 400 });
    }
    let tenant: Awaited<ReturnType<typeof tenantFor>> = null;
    let savedProductDescription: string | null = null;
    let savedProductPrice: string | number | null = null;
    let evidencePackage: EvidencePackage | null = null;
    if (body.campaignId && body.versionId) {
      tenant = await tenantFor(userId);
      const campaign = tenant ? await getCampaign(tenant, body.campaignId) : null;
      const versions = tenant && campaign ? await getBriefVersions(tenant, body.campaignId) : [];
      const version = versions.find((v) => v.id === body.versionId);
      if (!tenant || !campaign || !version) {
        return NextResponse.json({ error: "Brief version not found." }, { status: 404 });
      }
      if (campaign.product_name?.trim().toLowerCase() !== productName.trim().toLowerCase()) {
        return NextResponse.json({ error: "Product does not match this brief." }, { status: 400 });
      }
      savedProductDescription = campaign.product_description;
      savedProductPrice = campaign.product_price;
      // A brief made from a package recovers from that package (task 4); one whose package was erased has no product.
      const marker = version.brief_data?.evidencePackage;
      const sha = typeof version.evidence_package_sha256 === "string" ? version.evidence_package_sha256
        : typeof marker?.sha256 === "string" ? marker.sha256 : null;
      if (sha) {
        evidencePackage = await loadStoredEvidencePackage(sha);
        if (!evidencePackage || evidencePackage.workspace.id !== tenant.workspaceId) return coded("product_not_found", requestId);
      }
    }

    // The store snapshot as the worker last built it from the mirror (Phase 2, task 11); for a package, only its shop's.
    const insights = await loadStoreInsights(userId!);
    const storeSnapshot = (evidencePackage && insights.shopKey !== evidencePackage.shop.shop_key ? undefined : insights.data ?? undefined) as StoreData | undefined;

    if (!storeSnapshot) {
      return NextResponse.json(
        { error: "No store data available. Sync your store first." },
        { status: 400 }
      );
    }

    const storeProducts = (storeSnapshot.products || []) as StoreProduct[];
    const matchedProduct = storeProducts.find(
      (p) =>
        p.name.trim().toLowerCase() === productName.trim().toLowerCase() ||
        (p.id && String(p.id) === String(productName))
    );

    const storeAov = storeSnapshot.orders?.average_order_value || 50;
    const parsedPrice =
      typeof savedProductPrice === "number"
        ? savedProductPrice
        : parseFloat(String(savedProductPrice ?? "0").replace(/[^0-9.]/g, "")) ||
          matchedProduct?.price ||
          Math.round(storeAov);

    const legacyProduct: StoreProduct = {
      ...(matchedProduct || {}),
      id: matchedProduct?.id || "selected-product",
      name: productName,
      description: savedProductDescription || matchedProduct?.description || "",
      price: parsedPrice,
      units_sold: matchedProduct?.units_sold || 0,
      revenue: matchedProduct?.revenue || 0,
      in_stock: matchedProduct?.in_stock ?? true,
      collection:
        matchedProduct?.collection || matchedProduct?.product_type || "",
      image_url: matchedProduct?.image_url || "",
      should_advertise: true,
      tags:
        matchedProduct?.tags && matchedProduct.tags.length > 0
          ? matchedProduct.tags
          : [],
      product_type:
        matchedProduct?.product_type ||
        matchedProduct?.collection ||
        "",
      has_partial_stock: matchedProduct?.has_partial_stock ?? false,
      in_stock_variant_count: matchedProduct?.in_stock_variant_count || 1,
      total_variant_count: matchedProduct?.total_variant_count || 1,
    };
    const packageInputs = evidencePackage ? targetingInputsFromPackage(evidencePackage, storeSnapshot, null) : null;

    const cleanAngleUsed =
      typeof angleUsed === "string" ? angleUsed.trim() || null : null;

    if (!modelAccessConfigured()) {
      console.error("[Model access] ANTHROPIC_API_KEY is not configured.");
      return coded("model_unavailable", requestId);
    }
    const run = startGenerationRun({
      requestId, workspaceId: tenant?.workspaceId ?? null, userId: userId ?? null, budgetMs: MODEL_BUDGET_MS.hooks, startedAt,
    });
    // Task 6: what the hooks may claim. Catalogue facts are the package's, or for a legacy brief the snapshot's; offers and
    // store policies are the mirror's as it is now, and none may be stated when it cannot be read.
    const pkg = evidencePackage;
    const current = pkg && tenant
      ? await loadEvidenceSource(tenant.workspaceId, userId!, pkg.product.shopify_id).catch((error) => {
        console.warn("[Current mirror] It could not be read; no offer or policy claim is allowed:", error);
        return null;
      })
      : null;
    const evidenceAt = (now: Date) => (pkg ? claimEvidenceFromPackage(pkg, current, now) : claimEvidenceFromSnapshot({
      title: productName,
      description: matchedProduct?.description,
      catalogClaims: matchedProduct?.catalog_claims,
      siblingTitles: storeProducts.filter((product) => product !== matchedProduct).map((product) => product.name),
    }));
    const creativeHooks = await generateCreativeHooksOnly(
      packageInputs?.snapshot ?? storeSnapshot, packageInputs?.product ?? legacyProduct, cleanAngleUsed, userId, run,
      evidencePackage?.code_only.sibling_titles, evidenceAt(new Date()),
    );
    const checkedAt = new Date();
    const evidence = evidenceAt(checkedAt);
    const claims = checkClaims(hookClaimTexts(creativeHooks), evidence);
    if (claims.unsupported.length) throw new CreativeHookGenerationError("claims_unsupported", claims.unsupported);
    if (tenant && body.campaignId && body.versionId) {
      await saveRecoveredCreativeHooks(tenant, body.campaignId, body.versionId, creativeHooks, claimRecord(claims, evidence, current, checkedAt));
    }

    return NextResponse.json({
      success: true,
      creative_hooks: creativeHooks,
    });
  } catch (error) {
    console.error("[/api/campaigns/generate/targeting] Error:", error);
    if (error instanceof ModelCallError) return coded(error.code, requestId);
    if (error instanceof CreativeHookGenerationError && error.code === "claims_unsupported") {
      const { message, claims } = refusal(error.claims, "Your ad copy is safe; retry hooks only.");
      return coded("claims_unsupported", requestId, message, claims);
    }
    if (error instanceof CreativeHookGenerationError && error.code === "style_rules_failed") {
      return coded("style_rules_failed", requestId, HOOKS_STYLE_MESSAGE);
    }
    return coded("hooks_unusable", requestId, HOOKS_RETRY_MESSAGE);
  }
}
