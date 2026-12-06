import type { StoreDiscountEvidence } from "@/lib/store-data";
import { DISCOUNT_APPLICABILITY_VERSION, type DiscountFactData, type Fact, type FactStatus } from "./types";

/**
 * The shop's active discounts as package facts (Phase 6, task 4), each with what the stored shop context records about
 * whether it applies to this product. Applicability comes only from Shopify's own scope for the discount, never from its
 * title or summary, and anything not recorded is `unknown`, which never counts as applying:
 *  - `all_products`: Shopify says it applies to all items;
 *  - `product` / `variants`: the product, or some of its variants, is in the discount's list;
 *  - `not_applicable`: the complete list does not include it;
 *  - `unknown`: a context read before version 2, a list cut short, collections (not mirrored), an app's own logic,
 *    buy-X-get-Y conditions, a shipping discount (which applies to shipping, not the product), or a list dropped to fit
 *    storage.
 * The status is the discount's at capture: active inside its window, expired after its end, suspended before its start
 * or when Shopify no longer reports it active.
 */
export function discountFacts(params: {
  discounts: unknown[];
  contextFieldsVersion: number | null;
  syncedAt: string | null;
  productId: number;
  variantIds: number[];
  capturedAt: string;
}): Fact[] {
  const variants = new Set(params.variantIds);
  return params.discounts
    .filter((d): d is StoreDiscountEvidence => !!d && typeof d === "object" && typeof (d as StoreDiscountEvidence).id === "string")
    .map((d) => {
      const startsAt = iso(d.starts_at);
      const endsAt = iso(d.ends_at);
      const data: DiscountFactData = {
        discount_type: d.type ?? null,
        method: d.type?.startsWith("DiscountCode") ? "code" : d.type?.startsWith("DiscountAutomatic") ? "automatic" : "unknown",
        shopify_status: d.status,
        value: d.value ?? { kind: "unknown" },
        buyers: d.buyers ?? "unknown",
        minimum: d.minimum ?? "unknown",
        applicability: { ...applicability(d, params.contextFieldsVersion, params.productId, variants), rule_version: DISCOUNT_APPLICABILITY_VERSION },
        summary: d.summary ?? "",
      };
      return {
        id: `discount:${d.id}`,
        kind: "discount" as const,
        provenance: "catalogue" as const,
        source: { type: "discount" as const, discount_id: d.id },
        text: d.title,
        // Offers are claimed only under Task 6's rules; the evidence rules of this version accept none.
        supports_claims: false,
        truncated: false,
        captured_at: params.capturedAt,
        shopify_updated_at: null,
        synced_at: params.syncedAt,
        valid_from: startsAt,
        valid_until: endsAt,
        status: statusAt(d.status, startsAt, endsAt, params.capturedAt),
        data: data as unknown as Record<string, unknown>,
      };
    })
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

function applicability(
  d: StoreDiscountEvidence,
  contextFieldsVersion: number | null,
  productId: number,
  variants: Set<number>,
): { applies: DiscountFactData["applicability"]["applies"]; variant_ids: number[]; reason: string } {
  const unknown = (reason: string) => ({ applies: "unknown" as const, variant_ids: [], reason });
  if ((contextFieldsVersion ?? 0) < 2 || d.type === undefined || !d.items) return unknown("recorded_without_applicability");
  switch (d.items.kind) {
    case "all":
      return { applies: "all_products", variant_ids: [], reason: "shopify_all_items" };
    case "products": {
      if (d.items.product_ids.includes(productId)) return { applies: "product", variant_ids: [], reason: "product_listed" };
      const listed = d.items.variant_ids.filter((id) => variants.has(id)).sort((a, b) => a - b);
      if (listed.length) return { applies: "variants", variant_ids: listed, reason: "variants_listed" };
      return d.items.complete ? { applies: "not_applicable", variant_ids: [], reason: "not_listed" } : unknown("list_incomplete");
    }
    case "collections":
      return unknown("collections_not_mirrored");
    case "none":
      return unknown("shipping_discount");
    default:
      return unknown(d.items.reason || "items_not_read");
  }
}

function statusAt(shopifyStatus: string, startsAt: string | null, endsAt: string | null, capturedAt: string): FactStatus {
  if (endsAt !== null && endsAt <= capturedAt) return "expired";
  if (shopifyStatus === "EXPIRED") return "expired";
  if (startsAt !== null && startsAt > capturedAt) return "suspended";
  return shopifyStatus === "ACTIVE" ? "active" : "suspended";
}

/** An ISO-8601 UTC timestamp, or null. */
export function iso(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}
