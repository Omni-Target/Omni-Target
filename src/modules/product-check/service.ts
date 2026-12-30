import "server-only";
import type { ProductCheck } from "@/lib/product-check";
import { productMoney } from "@/modules/economics/check";
import { productEconomicsNow } from "@/modules/economics/service";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { recordedRecommendationFrom } from "@/modules/intelligence/assessment";
import { metaTracking, startReadinessReads } from "@/modules/intelligence/assessment-service";
import { assessReadiness } from "@/modules/intelligence/readiness";
import { currentWorkspaceFor } from "@/modules/workspaces/current";

/**
 * What a product's page shows of its money and its shop checks (Phase 7): the same two engines a brief runs, on the shop as it is now.
 * It records no run and no assessment, asks Meta nothing and calls no model, so a merchant may look as often as they like. The product's
 * own public page is opened, as a brief does, to see whether shoppers can. The shop is the user's own; no request names one.
 */
export type ProductCheckResult = { ok: true; check: ProductCheck } | { ok: false; reason: "shop_not_connected" | "product_not_found" };

export async function checkProduct({ userId, productId, now = new Date() }: { userId: string; productId: number; now?: Date }): Promise<ProductCheckResult> {
  const workspace = await currentWorkspaceFor(userId);
  const shopDomain = workspace?.status === "active" ? workspace.shop_domain : null;
  const shopKey = shopDomain ? await shopKeyFor(shopDomain) : null;
  if (!shopDomain || shopKey === null) return { ok: false, reason: "shop_not_connected" };

  const reading = startReadinessReads({ shopKey, shopDomain, productId });
  const [economics, page] = await Promise.all([
    productEconomicsNow({ shopKey, productId, asOf: now }).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "";
      if (/none of the products exist/.test(message)) return "no_product" as const;
      if (/currency is not known/.test(message)) return null;
      throw error;
    }),
    reading.page,
  ]);
  if (economics === "no_product" || !page) return { ok: false, reason: "product_not_found" };

  const base = { product_id: productId, checked_at: now.toISOString(), shopify_url: `https://${shopDomain}/admin/products/${productId}` };
  const recommendation = economics ? recordedRecommendationFrom("not-recorded", economics) : null;
  if (!economics || !recommendation) return { ok: true, check: { ...base, money: null, shop: null } };
  const [storefront, shop, quality, tracking] = await Promise.all([reading.storefront, reading.shop, reading.quality, metaTracking(reading.metaAccess)]);
  const readiness = assessReadiness({ product: page.product, storefront, quality, policies: shop.policies, tracking, recommendation, market: recommendation.market });
  return {
    ok: true,
    check: {
      ...base, money: productMoney(economics),
      shop: {
        status: readiness.status, launch: readiness.launch ?? null, country: recommendation.market?.target_country ?? null,
        checks: readiness.checks.map(({ key, status, blocking, evidence }) => ({ key, status, blocking, evidence })),
      },
    },
  };
}
