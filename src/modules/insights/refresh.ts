import "server-only";
import { randomUUID } from "node:crypto";
import { liveReconcileDeps, liveSyncDeps } from "@/modules/ingestion/sync-live";
import { processShopEvents, readProductAgain, reconcileShopUpdates } from "@/modules/ingestion/sync";
import { dispatchShopInsights, dispatchShopSync, insightsWindow } from "@/modules/jobs/trigger";
import { createLogger } from "@/platform/logger";
import { ensureShopContext } from "./context-sync";
import { computeShopInsights } from "./live";
import { lastCalculationMs, productSyncedAt } from "./repository";

/**
 * What a merchant changed in Shopify, seen here straight away (Phase 7). The pages read what is stored, and that changes through webhooks
 * and daily runs. A merchant who has just added a cost or a refund policy and comes back should not wait for either, so the page asks for
 * this: Shopify is read for the product and the shop's settings, the stored copies are replaced, and the shop's figures follow.
 */
const log = createLogger({ module: "shop-refresh" });

/** Read this recently, it is not read again: moving between two windows must not ask Shopify every time. */
const JUST_READ_MS = 15_000;
/** A calculation that took less than this is done in the request's own time. A longer one is a worker's. */
const QUICK_MS = 8_000;

export interface ProductRefresh {
  /** The product: read now, read a moment ago, no longer in Shopify, or Shopify could not be asked. */
  product: "read" | "fresh" | "gone" | "unreachable";
  /** The shop's policies, markets and delivery. */
  shop: "read" | "fresh" | "unreachable";
  /** Whether anything here may have changed, so that the figures have to be worked out again. */
  changed: boolean;
}

export async function refreshProduct({ shopDomain, shopKey, productId, now = Date.now() }: { shopDomain: string; shopKey: number; productId: number; now?: number }): Promise<ProductRefresh> {
  const readAt = await productSyncedAt(shopKey, productId).catch(() => null);
  const [product, shop] = await Promise.all([
    readAt && now - Date.parse(readAt) < JUST_READ_MS ? "fresh" as const : readProductAgain(shopDomain, productId, liveSyncDeps()).then((read) => (read === "read" || read === "gone" ? read : "unreachable" as const))
      .catch((error) => { log.warn("Product not read again", { shop: shopDomain, productId }, error); return "unreachable" as const; }),
    ensureShopContext(shopDomain, shopKey, JUST_READ_MS).then(({ outcome }) => (outcome === "saved" ? "read" as const : outcome === "fresh" ? "fresh" as const : "unreachable" as const)).catch(() => "unreachable" as const),
  ]);
  return { product, shop, changed: product === "read" || product === "gone" || shop === "read" };
}

/** The shop's figures from what is stored now: at once for a shop that is quickly worked out, and otherwise by the worker. */
export async function recalculate(shopDomain: string, shopKey: number): Promise<"done" | "dispatched" | "failed"> {
  const took = await lastCalculationMs(shopKey).catch(() => null);
  if (took !== null && took < QUICK_MS) {
    try {
      const { outcome } = await computeShopInsights(shopDomain);
      return outcome === "saved" ? "done" : "failed";
    } catch (error) {
      log.warn("Figures not worked out in the request; the worker is asked", { shop: shopDomain }, error);
    }
  }
  return (await dispatchShopInsights(shopDomain, insightsWindow("user", Date.now(), 60_000))) ? "dispatched" : "failed";
}

/**
 * Refresh, for the whole shop: everything that changed in Shopify since it was last looked at, the shop's settings, and then the figures.
 * A large shop's changes can be many, so there the workers do it.
 */
export async function refreshShop(shopDomain: string, shopKey: number): Promise<void> {
  const took = await lastCalculationMs(shopKey).catch(() => null);
  if (took === null || took >= QUICK_MS) {
    await Promise.all([dispatchShopSync(shopDomain, insightsWindow("user", Date.now(), 60_000)), dispatchShopInsights(shopDomain, insightsWindow("user", Date.now(), 60_000))]);
    return;
  }
  const changes = reconcileShopUpdates(shopDomain, liveReconcileDeps(), { maxPerDomain: 500 }).then(() => processShopEvents(shopDomain, `refresh-${randomUUID()}`, liveSyncDeps(), { budgetMs: 25_000 }));
  await Promise.all([changes.catch((error) => log.warn("Changes not read", { shop: shopDomain }, error)), ensureShopContext(shopDomain, shopKey, JUST_READ_MS)]);
  await recalculate(shopDomain, shopKey);
}
