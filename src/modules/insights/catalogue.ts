import "server-only";
import type { Snapshot } from "@/components/home/home-view";
import { leadingProducts, summarise } from "@/components/products/product-view";
import { MAX_PRODUCT_DESCRIPTION_CHARS } from "@/lib/connectors/shopify";
import type { StoreData, StoreProduct } from "@/lib/store-data";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import type { CanonicalProduct } from "./canonical";
import { insightProducts, readShopInsights, shopInsightsComputedAt } from "./repository";

/**
 * The shop's products, for the pages (Phase 7). The snapshot holds every product that was compared, up to several megabytes, so it stays
 * on the server: a page is sent the products it shows, and what is true of all of them as numbers.
 */
export const forBrowser = (data: StoreData): Snapshot => ({ ...data, products: leadingProducts(data), catalogue: summarise(data) });

export interface ShopCatalogue { shopKey: number; computedAt: string; data: StoreData }

/** The last few shops this server read. A copy is used only while it is still the stored snapshot, so it is never out of date. */
const kept = new Map<number, ShopCatalogue>();
const KEPT = 6;

export async function readCatalogue(shopKey: number): Promise<ShopCatalogue | null> {
  const computedAt = await shopInsightsComputedAt(shopKey);
  if (computedAt === null) { kept.delete(shopKey); return null; }
  const known = kept.get(shopKey);
  if (known?.computedAt === computedAt) return known;
  const stored = await readShopInsights(shopKey);
  if (!stored) return null;
  const read = { shopKey, computedAt: stored.computedAt, data: stored.data };
  kept.delete(shopKey);
  kept.set(shopKey, read);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  return read;
}

/** The products of the shop in the user's own current workspace. Null: no shop, or nothing worked out yet. */
export async function catalogueFor(userId: string): Promise<ShopCatalogue | null> {
  const workspace = await currentWorkspaceFor(userId);
  if (!workspace || workspace.status !== "active" || !workspace.shop_domain) return null;
  const shopKey = await shopKeyFor(workspace.shop_domain);
  return shopKey === null ? null : readCatalogue(Number(shopKey));
}

/**
 * A product's own words and picture as Shopify has them now, from the stored copy of the product. The snapshot is the whole shop worked
 * out, and a large shop's is worked out by a worker some time after an edit, so what a merchant has just changed in Shopify would not show
 * for a long time. The figures stay the snapshot's: only what the merchant wrote or chose is put over them.
 */
export function withLiveWords(product: StoreProduct, now: CanonicalProduct | undefined): StoreProduct {
  if (!now || String(now.id) !== product.id) return product;
  const type = now.product_type ?? "";
  return {
    ...product, name: now.title || product.name, handle: now.handle ?? product.handle, collection: type, product_type: type, tags: now.tags,
    description: now.description === null ? product.description : now.description.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_PRODUCT_DESCRIPTION_CHARS),
    image_url: now.image_url || product.image_url,
  };
}

/** One product of the shop, in the snapshot's figures and Shopify's present words. If the stored copy cannot be read, the snapshot's own. */
export async function liveProduct(shopKey: number, product: StoreProduct): Promise<StoreProduct> {
  const id = Number(product.id);
  if (!Number.isSafeInteger(id)) return product;
  try {
    const [now] = await insightProducts(shopKey, [id]);
    return withLiveWords(product, now);
  } catch {
    return product;
  }
}
