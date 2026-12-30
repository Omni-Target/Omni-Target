import { NextResponse } from "next/server";
import { isShow, isSort, pageOf, summarise } from "@/components/products/product-view";
import { requireUser } from "@/lib/api/require-user";
import { apiError } from "@/lib/api/response";
import { canonicalProductId } from "@/lib/gateway-decision";
import { catalogueFor } from "@/modules/insights/catalogue";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const log = createLogger({ module: "store-products" });
const HEADERS = { "Cache-Control": "private, no-store" };
const MOST = 48, MOST_IDS = 50, LONGEST_SEARCH = 120;
const whole = (value: string | null, otherwise: number) => { const n = Number(value ?? otherwise); return Number.isSafeInteger(n) && n > 0 ? n : otherwise; };

/**
 * GET /api/store/products (Phase 7). One page of the merchant's own products: `q` searched for, `show` filtered, `sort` ordered, `page` of
 * `size`. With `ids` instead, those products in full. It reads the stored snapshot; Shopify is not asked.
 */
export async function GET(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const params = new URL(request.url).searchParams, show = params.get("show") ?? "all", sort = params.get("sort") ?? "best", ids = params.get("ids");
  if (!isShow(show) || !isSort(sort)) return apiError("We don’t know this filter or order.", 400, "invalid_request");
  try {
    const catalogue = await catalogueFor(auth.userId);
    if (!catalogue) return apiError("Your products aren’t here yet.", 409, "products_not_ready");
    const { products } = catalogue.data;
    if (ids !== null) {
      const wanted = new Set(ids.split(",").slice(0, MOST_IDS).map((id) => canonicalProductId(id.trim())));
      return NextResponse.json({ products: products.filter((product) => wanted.has(String(product.id))), snapshotAt: catalogue.computedAt }, { headers: HEADERS });
    }
    const page = pageOf(products, { search: (params.get("q") ?? "").slice(0, LONGEST_SEARCH), show, sort }, whole(params.get("page"), 1), Math.min(MOST, whole(params.get("size"), 12)));
    const { counts, total, stored, most, large } = summarise(catalogue.data);
    return NextResponse.json({ ...page, counts, total, stored, most, large, snapshotAt: catalogue.computedAt }, { headers: HEADERS });
  } catch (error) {
    log.error("The products could not be read", {}, error);
    return apiError("We couldn’t get your products just now.", 503, "products_unavailable");
  }
}
