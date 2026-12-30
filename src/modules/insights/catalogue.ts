import "server-only";
import type { Snapshot } from "@/components/home/home-view";
import { leadingProducts, summarise } from "@/components/products/product-view";
import type { StoreData } from "@/lib/store-data";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { readShopInsights, shopInsightsComputedAt } from "./repository";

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
