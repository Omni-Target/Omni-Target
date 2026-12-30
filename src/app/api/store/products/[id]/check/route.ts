import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { apiError } from "@/lib/api/response";
import { canonicalProductId } from "@/lib/gateway-decision";
import { checkProduct } from "@/modules/product-check/service";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

const log = createLogger({ module: "product-check" });

/**
 * GET /api/store/products/:id/check (Phase 7). What a sale of the merchant's own product leaves them, and whether the shop is ready for an
 * ad about it. It only reads: nothing is recorded and no credit is used.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const productId = Number(canonicalProductId((await params).id));
  if (!Number.isSafeInteger(productId) || productId <= 0) return apiError("We couldn’t find this product in your shop.", 404, "product_not_found");
  // It opens the product's public page, so it is counted.
  const limited = await enforceRateLimit({ action: "products:check", identifier: auth.userId, limit: 90, windowSeconds: 600 });
  if (!limited.ok) return limited.response;
  try {
    const result = await checkProduct({ userId: auth.userId, productId });
    if (result.ok) return NextResponse.json(result.check, { headers: { "Cache-Control": "private, no-store" } });
    return result.reason === "shop_not_connected" ? apiError("Connect your Shopify store first", 409, "shop_not_connected")
      : apiError("We couldn’t find this product in your shop.", 404, "product_not_found");
  } catch (error) {
    log.error("Product check failed", { productId }, error);
    return apiError("We couldn’t check this product just now.", 503, "check_unavailable");
  }
}
