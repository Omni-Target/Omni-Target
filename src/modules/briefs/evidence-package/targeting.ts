import type { StoreCatalogClaim, StoreData, StoreDiscountEvidence, StoreProduct } from "@/lib/store-data";
import { lowestPrice } from "./build";
import type { DiscountFactData, EvidencePackage, Fact } from "./types";

/**
 * The targeting step's inputs for a package-backed brief (Phase 6, task 4). The product the step writes for is the
 * package's: its title, Shopify description, tags, type, lowest variant price and catalogue claims. The snapshot's
 * order and customer aggregates stay as they are (they are the store's, not the product's). The store's discounts are
 * narrowed to those the package confirms apply to this product and that were active when it was captured: a discount
 * whose applicability is unknown is never presented as available.
 */
export function targetingInputsFromPackage(pkg: EvidencePackage, snapshot: StoreData, imageUrl: string | null): { product: StoreProduct; snapshot: StoreData } {
  const id = String(pkg.product.shopify_id);
  const mirrored = (snapshot.products ?? []).find((p) => String(p.id) === id);
  const productType = pkg.context.product_type.value ?? "";
  const product: StoreProduct = {
    ...(mirrored ?? {}),
    id,
    name: pkg.product.title,
    description: pkg.facts.find((f) => f.kind === "description")?.text ?? "",
    price: Number(lowestPrice(pkg)) || mirrored?.price || Math.round(snapshot.orders?.average_order_value || 50),
    units_sold: mirrored?.units_sold || 0,
    revenue: mirrored?.revenue || 0,
    in_stock: mirrored?.in_stock ?? true,
    collection: mirrored?.collection || productType,
    image_url: imageUrl || mirrored?.image_url || "",
    should_advertise: true,
    tags: [...pkg.context.tags.value],
    product_type: productType,
    has_partial_stock: mirrored?.has_partial_stock ?? false,
    in_stock_variant_count: mirrored?.in_stock_variant_count || 1,
    total_variant_count: mirrored?.total_variant_count || 1,
    catalog_claims: pkg.facts.filter((f) => f.kind === "catalogue_claim").map(catalogClaim),
  };
  const products = mirrored
    ? (snapshot.products ?? []).map((p) => (p === mirrored ? product : p))
    : [...(snapshot.products ?? []), product];
  return {
    product,
    snapshot: {
      ...snapshot,
      products,
      prespend: snapshot.prespend ? { ...snapshot.prespend, active_discounts: applicableDiscounts(pkg) } : snapshot.prespend,
    },
  };
}

/** The package's discounts that were active at capture and that Shopify's own scope says apply to this product. */
export function applicableDiscounts(pkg: EvidencePackage): StoreDiscountEvidence[] {
  return pkg.facts.flatMap((f) => {
    if (f.kind !== "discount" || f.status !== "active" || f.source.type !== "discount") return [];
    const data = f.data as unknown as DiscountFactData;
    const applies = data.applicability.applies;
    if (applies !== "all_products" && applies !== "product" && applies !== "variants") return [];
    const scope = applies === "variants" ? "applies to some of this product's variants only" : "";
    return [{
      id: f.source.discount_id,
      title: f.text,
      summary: [data.summary, scope].filter(Boolean).join(" — "),
      status: data.shopify_status,
    }];
  });
}

function catalogClaim(f: Fact): StoreCatalogClaim {
  const source = f.source.type === "metaobject_field" ? "referenced_metaobject" : f.source.type === "variant_metafield" ? "variant_metafield" : "product_metafield";
  return { key: f.key ?? "", value: f.text, source };
}
