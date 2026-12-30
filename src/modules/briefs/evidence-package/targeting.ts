import type { StoreCatalogClaim, StoreData, StoreDiscountEvidence, StoreProduct, TargetProduct } from "@/lib/store-data";
import { lowestPrice } from "./build";
import { priceLessUnitCost } from "./performance-metrics";
import type { DiscountFactData, EvidencePackage, Fact } from "./types";

/**
 * The targeting step's inputs for a package-backed brief (Phase 6, task 4). The product the step writes for is the
 * package's: its title, Shopify description, tags, type, lowest saleable variant price (null when the package records
 * none, never the live snapshot's price, the store's average order value or a default) and catalogue claims. Its
 * margin is that captured price less the snapshot's latest unit cost, not the snapshot's own price less unit cost
 * (which the connector takes from the first variant). The snapshot's order and customer aggregates, and the product's
 * performance figures (role, first-time-buyer share, repeat rate, unit cost), stay the current snapshot's: catalogue
 * facts as captured, performance as it is now (the 2026-12-06 decision). The store's discounts are narrowed to those the
 * package confirms apply to this product and that were active when it was captured: a discount whose applicability is
 * unknown is never presented as available.
 */
export function targetingInputsFromPackage(pkg: EvidencePackage, snapshot: StoreData, imageUrl: string | null): { product: TargetProduct; snapshot: StoreData } {
  const id = String(pkg.product.shopify_id);
  const mirrored = (snapshot.products ?? []).find((p) => String(p.id) === id);
  const productType = pkg.context.product_type.value ?? "";
  const known = lowestPrice(pkg);
  const price = known === null ? null : Number(known);
  const product: TargetProduct = {
    ...(mirrored ?? {}),
    price_less_unit_cost: priceLessUnitCost(pkg, mirrored).value,
    id,
    name: pkg.product.title,
    description: pkg.facts.find((f) => f.kind === "description")?.text ?? "",
    price,
    // Null: not known (the shop's orders or stock are not confirmed, or the mirror lacks the product). Never a substitute.
    units_sold: mirrored?.units_sold ?? null,
    revenue: mirrored?.revenue ?? null,
    in_stock: mirrored?.in_stock ?? null,
    collection: mirrored?.collection || productType,
    image_url: imageUrl || mirrored?.image_url || "",
    should_advertise: true,
    tags: [...pkg.context.tags.value],
    product_type: productType,
    has_partial_stock: mirrored?.has_partial_stock ?? null,
    in_stock_variant_count: mirrored?.in_stock_variant_count ?? null,
    total_variant_count: mirrored?.total_variant_count || 1,
    catalog_claims: pkg.facts.filter((f) => f.kind === "catalogue_claim").map(catalogClaim),
  };
  // The snapshot's list stays StoreProduct[] (store-wide only; the targeting step reads the target's price from `product`).
  // The target's entry carries the package's own price: the number when known, null when no variant is saleable. The
  // snapshot's price is never substituted, because this list is also what the brief's bounded evidence saves. A product
  // the mirror lacks, with no package price, is not appended.
  const catalogue = snapshot.products ?? [];
  // StoreProduct.price is typed number; a null price is the honest record here, so the entry is cast rather than the type widened.
  const listed = price !== null || mirrored ? ({ ...product } as StoreProduct) : null;
  const products = !listed ? catalogue : mirrored ? catalogue.map((p) => (p === mirrored ? listed : p)) : [...catalogue, listed];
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
