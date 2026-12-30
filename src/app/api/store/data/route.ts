import { after } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { getValidShopifyToken } from "@/lib/shopify-token";
import { getMissingShopifyScopes } from "@/lib/shopify-config";
import { canCalculate } from "@/modules/insights/import-status";
import { forBrowser } from "@/modules/insights/catalogue";
import { loadStoreInsights } from "@/modules/insights/read";
import { refreshShop } from "@/modules/insights/refresh";
import { createLogger } from "@/platform/logger";
import { STORE_SNAPSHOT_SCHEMA_VERSION } from "@/lib/store-data";

export const dynamic = "force-dynamic";
// The answer itself only reads. A refresh the merchant asked for goes on after it (modules/insights/refresh.ts).
export const maxDuration = 60;

const log = createLogger({ module: "store-data" });

/**
 * Cache headers (fix 8.2). A forced refresh is never stored by the browser, so
 * a refresh the merchant explicitly asked for is never answered from an
 * earlier copy. An ordinary read may be stored but must be revalidated on
 * every use. Neither is cached by the CDN (the data is per user).
 */
const FORCED_SYNC_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
} as const;
const SNAPSHOT_HEADERS = {
  "Cache-Control": "private, no-cache",
  "CDN-Cache-Control": "no-store",
  "Vercel-CDN-Cache-Control": "no-store",
} as const;

const respond = (body: unknown, force: boolean, status = 200) =>
  Response.json(body, { status, headers: force ? FORCED_SYNC_HEADERS : SNAPSHOT_HEADERS });

// A snapshot older than this is rebuilt (by the worker) when read.
const SNAPSHOT_MAX_AGE_MS = 60 * 60 * 1000;
// Any other stored shape is rebuilt before it is answered (schema 10 adds product coverage, OT-ONEOFF-01 PR A).
const SCHEMA_VERSION = STORE_SNAPSHOT_SCHEMA_VERSION;

/**
 * The current workspace's store snapshot. The answer never waits for Shopify: when
 * the snapshot is missing or stale, or the merchant asks for a refresh, the shop is
 * read again after the answer (modules/insights/refresh.ts), and the answer is what
 * there is, marked `refreshing`. It sends the products the pages lead with and the numbers of
 * all of them; the others are read a page at a time (GET /api/store/products).
 */
export async function GET(request: Request) {
  const force = new URL(request.url).searchParams.get("force") === "true";
  const { userId } = await auth();
  if (!userId) return respond({ error: "Unauthorized" }, force, 401);

  const read = await loadStoreInsights(userId);
  if (!read.connected || !read.shopDomain) return respond({ connected: false, message: "Shopify store not connected" }, force);

  // Granted scopes come from the shop's access check; until one has run they are unknown, not missing.
  const missingShopifyScopes = read.grantedScopes.length ? getMissingShopifyScopes(read.grantedScopes) : [];
  const reauthMetadata = {
    needsReauthForOrders: missingShopifyScopes.includes("read_all_orders"),
    needsShopifyReauthorization: missingShopifyScopes.length > 0,
    missingShopifyScopes,
  };
  const data = read.data?.data_quality?.schema_version === SCHEMA_VERSION ? read.data : null;
  const age = read.computedAt ? Date.now() - Date.parse(read.computedAt) : Infinity;
  // Nothing stored, and nothing in yet to work it out from: the first import brings that (GET /api/store/import follows it).
  const waiting = !read.data && (read.shopKey === null || !(await canCalculate(read.shopKey)));
  const refreshing = !waiting && (force || !data || age > SNAPSHOT_MAX_AGE_MS);

  if (refreshing || waiting) {
    // The worker reads Shopify with the shop's session: a dead one needs the merchant to reconnect.
    const token = await getValidShopifyToken(userId);
    if (token.status === "not_connected") return respond({ connected: false, message: "Shopify store not connected" }, force);
    if (token.status === "reauth_required") {
      return respond({ connected: false, reauthRequired: true, message: "Shopify session expired — please reconnect your store" }, force);
    }
  }
  if (refreshing) {
    const shopDomain = read.shopDomain;
    const { shopKey } = read;
    // The pages ask again while they wait, so only the first of them within two minutes sets it going.
    const first = shopKey !== null && (await enforceRateLimit({ action: "shop:refresh", identifier: String(shopKey), limit: 1, windowSeconds: force ? 20 : 120 })).ok;
    if (first) after(() => refreshShop(shopDomain, shopKey).then(() => log.info("Shop read again", { force })));
  }

  return respond({ connected: true, data: data && forBrowser(data), ...reauthMetadata, snapshotAt: read.computedAt ?? undefined, refreshing }, force);
}
