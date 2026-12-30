import { after, NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { apiError } from "@/lib/api/response";
import { canonicalProductId } from "@/lib/gateway-decision";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { recalculate, refreshProduct } from "@/modules/insights/refresh";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const log = createLogger({ module: "product-refresh" });

/**
 * POST /api/store/products/:id/refresh (Phase 7). Reads one of the merchant's own products, and the shop's policies and settings, from
 * Shopify again. The answer comes when they are stored, so a check made after it sees them; the shop's figures follow. It only reads
 * Shopify, records nothing about the merchant and uses no credit.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const productId = Number(canonicalProductId((await params).id));
  if (!Number.isSafeInteger(productId) || productId <= 0) return apiError("We couldn’t find this product in your shop.", 404, "product_not_found");
  const limited = await enforceRateLimit({ action: "products:refresh", identifier: auth.userId, limit: 60, windowSeconds: 600 });
  if (!limited.ok) return limited.response;
  try {
    const workspace = await currentWorkspaceFor(auth.userId), shopDomain = workspace?.status === "active" ? workspace.shop_domain : null, key = shopDomain ? await shopKeyFor(shopDomain) : null;
    if (!shopDomain || key === null) return apiError("Connect your Shopify store first", 409, "shop_not_connected");
    const shopKey = Number(key), read = await refreshProduct({ shopDomain, shopKey, productId });
    if (read.changed) after(() => recalculate(shopDomain, shopKey).then((outcome) => log.info("Figures after a product was read again", { productId, outcome })));
    return NextResponse.json(read, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    log.error("Product refresh failed", { productId }, error);
    return apiError("We couldn’t ask Shopify just now.", 503, "refresh_unavailable");
  }
}
