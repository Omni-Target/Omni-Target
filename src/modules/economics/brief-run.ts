import "server-only";
import type { BriefEconomics } from "@/lib/brief-economics";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { saveEconomicsInputs, zeroCostVariantIds } from "./repository";
import { runAndRecordEconomics, type EconomicsReads } from "./service";
import { toBriefEconomics, unavailableEconomics } from "./snapshot";

/**
 * The economics of a brief's product, run and recorded now (Phase 4, task 8). The merchant's maximum for this
 * test, when given, is saved first as the product's own test limit (null clears it). Never throws: when the
 * economics cannot be calculated the snapshot says why and carries no amounts.
 */
export async function economicsForBrief(params: {
  userId: string;
  productId: string | number | null | undefined;
  testDays?: number;
  /** undefined: leave the product's limit as it is; null: clear it; a number: set it. */
  testLimit?: number | null;
  /** The merchant confirms that the product's variants with a zero Shopify unit cost really cost nothing. Recorded per
   *  variant, with who and when; a variant whose cost is later entered, or a new zero-cost variant, is not covered. */
  confirmZeroCost?: boolean;
  /** The user's own shop, already resolved, and this product's reads, already started. The reads are made again when
   *  `testLimit` or `confirmZeroCost` saves something first. */
  started?: { shopKey: number; economics: Promise<EconomicsReads> };
}): Promise<BriefEconomics> {
  const shopKey = params.started ? params.started.shopKey : await connectedShopKey(params.userId);
  if (shopKey === null) return unavailableEconomics("shop_not_connected");
  const productId = Number(params.productId);
  if (!Number.isSafeInteger(productId) || productId <= 0) return unavailableEconomics("product_not_identified");
  try {
    if (params.confirmZeroCost) {
      const variants = await zeroCostVariantIds(shopKey, productId);
      if (variants.length > 0) {
        await saveEconomicsInputs(shopKey, variants.map((variantId) => ({ product_id: productId, variant_id: variantId, key: "unit_cost_zero_confirmed" as const,
          value: 1, state: "merchant_entered" as const })), params.userId);
      }
    }
    if (params.testLimit !== undefined) {
      await saveEconomicsInputs(shopKey, [params.testLimit === null
        ? { product_id: productId, key: "ad_test_limit", state: "cleared" }
        : { product_id: productId, key: "ad_test_limit", value: params.testLimit, state: "merchant_entered" }], params.userId);
    }
    const { runId, policyVersion, result, asOf } = await runAndRecordEconomics({ shopKey, productIds: [productId], trigger: "brief",
      requestedBy: params.userId, testDays: params.testDays, reads: params.testLimit === undefined && !params.confirmZeroCost ? params.started?.economics : undefined });
    const recorded = result.recommendations.find((r) => r.product_id === productId);
    if (!recorded) return unavailableEconomics("product_not_in_store_data");
    return toBriefEconomics(recorded.output, { runId, policyVersion, computedAt: asOf.toISOString() }, recorded.guidance?.output);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (/none of the products exist/.test(message)) return unavailableEconomics("product_not_in_store_data");
    if (/currency is not known/.test(message)) return unavailableEconomics("currency_unknown");
    console.error("Brief economics failed", message);
    return unavailableEconomics("engine_error");
  }
}

/** The shop of the user's current workspace, or null when it has none it may use. */
async function connectedShopKey(userId: string): Promise<number | null> {
  const workspace = await currentWorkspaceFor(userId);
  return workspace && workspace.status === "active" && workspace.shop_domain ? shopKeyFor(workspace.shop_domain) : null;
}
