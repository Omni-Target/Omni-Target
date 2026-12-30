import type { StoreInsights } from "@/components/campaigns/types";
import type { BriefPDFParams } from "@/lib/brief-pdf-types";

export interface GenerationContext {
  gatewayInsight: BriefPDFParams["gatewayInsight"] | null;
  storeDataForApi: { orderVolumeTier: string } | null;
  storePrices: number[];
}

/**
 * The Shopify ID of the store product with exactly this name (trimmed, case folded), when exactly one has it; null
 * otherwise. A new brief names its product by ID (Phase 6, task 4); a typed name is resolved only when unambiguous.
 */
export function productIdForName(storeInsights: StoreInsights | null, productName: string): string | null {
  const name = productName.trim().toLowerCase();
  if (!name) return null;
  const matches = (storeInsights?.products ?? []).filter((p) => (p.name ?? "").trim().toLowerCase() === name);
  return matches.length === 1 && /^[1-9][0-9]{0,15}$/.test(String(matches[0].id)) ? String(matches[0].id) : null;
}

/**
 * Derives the store-driven inputs for a campaign generation request: the
 * gateway/bestseller insight, the coarse order-volume tier, and the list of
 * positive store prices.
 *
 * Pure: the caller owns the `setGatewayInsight` side effect. `gatewayInsight`
 * and `storeDataForApi` are non-null exactly when the store has a `products`
 * array (mirroring the original inline `if (storeInsights?.products)` guard).
 */
export function buildGenerationContext(
  storeInsights: StoreInsights | null,
  productName: string,
  /** When given (a brief built from an evidence package, Phase 6 task 4), the product is found by Shopify ID, not name. */
  productId?: number | null,
): GenerationContext {
  let gatewayInsight: BriefPDFParams["gatewayInsight"] | null = null;
  let storeDataForApi: { orderVolumeTier: string } | null = null;

  if (storeInsights?.products) {
    const products = storeInsights.products;
    // A bestseller needs known sales: without the shop's orders there is none, not the first product in the list.
    const bestseller = products.filter((p) => typeof p.revenue === "number").sort(
      (a, b) => (b.revenue ?? 0) - (a.revenue ?? 0),
    )[0];
    const gatewayProducts = products.filter(
      (p) => p.gateway_classification === "Gateway",
    );
    const topGateway =
      gatewayProducts.length > 0
        ? [...gatewayProducts].sort(
            (a, b) =>
              (b.product_decision?.first_order_count ?? b.first_time_buyer_count ?? 0) -
              (a.product_decision?.first_order_count ?? a.first_time_buyer_count ?? 0),
          )[0]
        : null;

    const normalizeStr = (s: string) =>
      s.toLowerCase().replace(/[^a-z0-9]/g, "");
    const normalizedInput = normalizeStr(productName);
    const currentProduct = products.find((p) =>
      productId != null ? String(p.id) === String(productId) : normalizeStr(p.name ?? "") === normalizedInput,
    );

    gatewayInsight = {
      productDecision: currentProduct?.product_decision,
      currentProductClassification:
        currentProduct?.gateway_classification || "Unknown",
      currentProductName: currentProduct?.name,
      currentProductImage: currentProduct?.image_url,
      bestsellerName: bestseller?.name,
      topGatewayName: topGateway?.name,
      isBestsellerGateway: bestseller !== undefined && bestseller.id === topGateway?.id,
      currentProductVelocity: currentProduct?.order_velocity,
      currentProductRepeatRate: currentProduct?.repeat_purchase_rate,
      storeAov: storeInsights.orders?.average_order_value,
      storeBaseFtb:
        products.length > 0
          ? products.reduce((acc, p) => acc + (p.first_time_buyer_ratio || 0), 0) / products.length
          : 0,
      firstTimeBuyerRatio: currentProduct?.first_time_buyer_ratio,
      firstTimeBuyerCount: currentProduct?.first_time_buyer_count,
      uniqueCustomerCount: currentProduct?.unique_customer_count,
      orderCount: currentProduct?.order_count || currentProduct?.units_sold,
      unitsSold: currentProduct?.units_sold,
      revenue: currentProduct?.revenue,
    } as BriefPDFParams["gatewayInsight"];

    const recentOrders = storeInsights.orders?.orders_last_30_days;
    if (recentOrders !== null) storeDataForApi = {
      orderVolumeTier:
        (storeInsights.orders?.orders_last_30_days ?? 0) > 200
          ? "High"
          : (storeInsights.orders?.orders_last_30_days ?? 0) > 50
            ? "Medium"
            : "Low",
    };
  }

  const storePrices: number[] = (storeInsights?.products ?? [])
    .map((p) => Number(p.price))
    .filter((p) => p > 0);

  return { gatewayInsight, storeDataForApi, storePrices };
}
