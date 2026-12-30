import { validateShopifyInput } from "@/lib/domain-validation";

const NOT_FOUND = "We couldn’t find a Shopify shop at this address. Check it, or use the one that ends in .myshopify.com.";

export type FoundShop = { shop: string } | { error: string; notFound?: true };

/**
 * The Shopify shop behind an address the merchant typed. Asked before anyone is sent to Shopify, because an address without a shop
 * ends on Shopify's own error page.
 */
export async function findShop(typed: string): Promise<FoundShop> {
  const checked = validateShopifyInput(typed);
  if (!checked.isValid) return { error: checked.error || "Please enter an address like yourstore.com or store.myshopify.com." };
  let response: Response;
  try {
    response = await fetch("/api/shopify/resolve-domain", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ domain: checked.normalized }) });
  } catch {
    return { error: "We couldn’t check this address. Look at your internet connection, then try again." };
  }
  if (response.status === 429) return { error: "That was a lot of tries in a short time. Please wait a few minutes, then try again." };
  const answer = (await response.json().catch(() => null)) as { isShopify?: boolean; myshopifyDomain?: string | null; error?: string } | null;
  if (!response.ok || !answer) return { error: "We couldn’t check this address right now. Please try again in a minute." };
  if (answer.isShopify && answer.myshopifyDomain) return { shop: answer.myshopifyDomain };
  // A shop whose own address hides its Shopify name, or one that did not answer, says so itself.
  return answer.isShopify || /reach/i.test(answer.error ?? "") ? { error: answer.error || NOT_FOUND } : { error: NOT_FOUND, notFound: true };
}
