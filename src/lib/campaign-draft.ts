import type { StoreProduct } from "./store-data";

/** The product a page hands to Brief Studio, which reads it once (sessionStorage, this tab only). */
export const CAMPAIGN_DRAFT_KEY = "campaign_draft";

export type DraftProduct = Pick<StoreProduct, "id" | "name"> & Partial<Pick<StoreProduct, "description" | "image_url" | "price" | "gateway_classification" | "has_partial_stock" | "in_stock_variant_names" | "units_sold">>;

export function campaignDraft(product: DraftProduct, extra: { goal?: string; tone?: string } = {}) {
  return {
    product_name: product.name,
    // The product's Shopify ID: what the brief request names it by (Phase 6, task 4).
    product_id: product.id ?? null,
    product_description: product.description || product.name,
    product_image: product.image_url || "",
    product_variants: product.has_partial_stock && product.in_stock_variant_names ? product.in_stock_variant_names.join(", ") : "",
    product_price: product.price ? String(product.price) : "",
    // New only when its sales are known to be few. Sales that have not been read say nothing about it.
    is_new_launch: typeof product.units_sold === "number" && product.units_sold < 3,
    gateway_classification: product.gateway_classification || "",
    ...(extra.goal ? { campaign_goal: extra.goal } : {}),
    ...(extra.tone ? { tone_preference: extra.tone } : {}),
  };
}

export function handOver(product: DraftProduct, extra?: { goal?: string; tone?: string }): void {
  sessionStorage.setItem(CAMPAIGN_DRAFT_KEY, JSON.stringify(campaignDraft(product, extra)));
}
