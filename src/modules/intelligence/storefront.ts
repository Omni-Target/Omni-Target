import "server-only";
import { safeFetch } from "@/lib/net/safe-fetch";
import type { StorefrontVisit } from "./readiness";

/**
 * Whether a shopper can open a product's page, found out as a shopper would: by opening it (readiness version 4). Shopify gives
 * no page address while a storefront asks for a password, but it gives none for other reasons too, so a missing address proves
 * nothing. A visit does: Shopify sends every visitor of a locked storefront to its password page.
 *
 * One request for the page's headers, to the store's own public address, with no credentials. It never throws: whatever
 * is not certain is "unknown".
 */
const TIMEOUT_MS = 5_000;
const PASSWORD_PAGE = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?\/password\/?$/i;
/** An old address may be sent on to a collection or the home page, which open but do not show the product. */
const PRODUCT_PAGE = /\/products\/[^/]+/i;

export interface ProductPageAddress { online_store_url: string | null; handle: string | null; shopDomain: string }

export async function visitProductPage({ online_store_url, handle, shopDomain }: ProductPageAddress): Promise<StorefrontVisit> {
  const address = online_store_url ?? (handle ? `https://${shopDomain}/products/${encodeURIComponent(handle)}` : null);
  if (!address) return "unknown";
  try {
    const { status, url } = await safeFetch(address, { method: "HEAD", headers: { Accept: "text/html" }, timeoutMs: TIMEOUT_MS, maxBytes: 1_024, maxRedirects: 4 });
    const { pathname } = new URL(url);
    if (PASSWORD_PAGE.test(pathname)) return "password";
    return status >= 200 && status < 300 && PRODUCT_PAGE.test(pathname) ? "open" : "unknown";
  } catch {
    return "unknown";
  }
}
