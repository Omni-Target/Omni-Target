import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { apiError } from "@/lib/api/response";
import { canonicalProductId } from "@/lib/gateway-decision";
import { catalogueFor, liveProduct } from "@/modules/insights/catalogue";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const log = createLogger({ module: "store-products" });

/** GET /api/store/products/:id (Phase 7). One of the merchant's own products, in full: the snapshot's figures, and its words and picture as Shopify has them now. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const id = canonicalProductId((await params).id);
  try {
    const catalogue = id === null ? null : await catalogueFor(auth.userId);
    const held = catalogue?.data.products.find((one) => String(one.id) === id);
    if (!held) return apiError("We couldn’t find this product in your shop.", 404, "product_not_found");
    const product = await liveProduct(catalogue!.shopKey, held);
    return NextResponse.json({ product, snapshotAt: catalogue!.computedAt }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    log.error("The product could not be read", {}, error);
    return apiError("We couldn’t get this product just now.", 503, "products_unavailable");
  }
}
