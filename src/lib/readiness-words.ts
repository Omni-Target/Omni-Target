import type { ShopCheck } from "./product-check";
import { countryName } from "./country-name";

/**
 * The shop checks as a merchant reads them (Phase 7; Claude Design, file 03). The engine's own sentences (modules/intelligence/readiness.ts)
 * stay as they are, because recorded assessments are compared with them word for word, so they are put into these words only on the way to
 * the screen. A few of them also get a different mark there, where the engine passes something it could not read. Client-safe.
 */
export type CheckLook = "pass" | "attention" | "fail" | "unknown";
/** Where a fix is made. The page turns it into a link, because only it knows the shop's address. */
export type FixPlace = "product" | "costs" | "meta" | "password" | "shipping" | "policies" | "refresh";
export interface CheckFix { title: string; text: string; action?: { label: string; to: FixPlace } }
export interface CheckWords { key: string; title: string; look: CheckLook; text: string; fix: CheckFix | null }

export interface CheckContext {
  /** Two-letter code of the country the ads would run in. */
  country?: string | null;
  /** What an average order leaves; null when it is not known, undefined when nobody worked it out. */
  kept?: number | null;
}

type Said = [look: CheckLook, text: string, fix?: CheckFix];
const inShopify = (label = "Open in Shopify") => ({ label, to: "product" as const });
const REFRESH = { label: "Refresh from Shopify", to: "refresh" as const };
const NOT_READ = "We haven’t read this from Shopify yet";

const COSTS: Said = ["unknown", "Some costs are missing", { title: "Some of its costs are missing", text: "Add them and we can tell you what a sale earns. You can still write a brief without them.", action: { label: "Add your costs", to: "costs" } }];
const SOLD_OUT: CheckFix = { title: "Add stock in Shopify first", text: "We’ll pick up the new number the next time we refresh.", action: inShopify() };

/** For each check, its name and what its result means. `evidence` is the engine's sentence, which tells apart results with the same mark. */
const CHECKS: Record<string, { title: string; say: (check: ShopCheck, context: CheckContext) => Said }> = {
  economics: { title: "Economics", say: ({ status, evidence }, { kept }) => {
    if (status === "pass") return ["pass", "A sale leaves you money"];
    if (/lose money/.test(evidence)) return ["attention", kept !== undefined && kept !== null && kept <= 0 ? "A sale leaves you nothing" : "A sale leaves you too little for ads", { title: "You’d likely lose money advertising this", text: "You can still write the brief. Raising the price or selling it in a bundle would help." }];
    if (status === "attention") return COSTS;
    if (/PRICE_UNKNOWN|ZERO_PRICE/.test(evidence)) return ["fail", "It has no price", { title: "Give it a price in Shopify first", text: "An ad needs a price to show.", action: inShopify() }];
    if (/SHOP_CURRENCY_UNKNOWN/.test(evidence)) return ["fail", "We don’t know your shop’s currency yet", { title: "We don’t know your shop’s currency yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    if (/GIFT_CARD/.test(evidence)) return ["fail", "Gift cards can’t be advertised as products"];
    if (/MERCHANT_EXCLUDED/.test(evidence)) return ["fail", "You’ve kept it out of your ads"];
    // Sold out, not active or not sold there: another check says so. What a sale leaves is a question of its own.
    return kept === null || kept === undefined ? COSTS : kept > 0 ? ["pass", "A sale leaves you money"] : ["attention", "A sale leaves you nothing"];
  } },
  product_page: { title: "Product page", say: ({ status, evidence }) => {
    if (status === "pass") return ["pass", "It opens for buyers"];
    if (/asks visitors for a password/.test(evidence)) return ["fail", "Your shop asks visitors for a password", { title: "Buyers can’t open your shop yet", text: "It asks visitors for a password. You can write the brief now and take the password off before the ad goes live.", action: { label: "Open Shopify", to: "password" } }];
    if (/not active/.test(evidence)) return ["fail", "It isn’t active in Shopify", { title: "Set it to active in Shopify first", text: "Until then buyers can’t open its page.", action: inShopify() }];
    if (/not published to the online store/.test(evidence)) return ["fail", "It isn’t in your online store", { title: "Add it to your online store first", text: "An ad needs a page to send people to.", action: inShopify() }];
    if (/was not read/.test(evidence)) return ["unknown", NOT_READ, { title: "We haven’t read its page yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    return ["unknown", "We couldn’t tell if it opens for buyers", { title: "We couldn’t tell if buyers can open its page", text: "Open the page in a private window before your ad goes live." }];
  } },
  market: { title: "Sells and ships to the target country", say: ({ status }, { country }) => {
    const place = country ? countryName(country) : null;
    if (status === "pass") return ["pass", place ?? "It can be delivered there"];
    if (status === "fail") return ["fail", place ? `Not to ${place} yet` : "Not there yet", { title: place ? `Your shop doesn’t sell or ship to ${place} yet` : "Your shop doesn’t sell or ship there yet", text: "Add the country to your markets and your delivery zones in Shopify.", action: { label: "Open Shopify", to: "shipping" } }];
    return ["unknown", place ? `We can’t tell for ${place}` : "We can’t tell yet", { title: "We can’t tell if you deliver there", text: "Check the delivery zones for this product in Shopify.", action: { label: "Open Shopify", to: "shipping" } }];
  } },
  stock: { title: "Stock", say: ({ status, evidence }) => {
    if (status === "fail") return ["fail", "It’s sold out", SOLD_OUT];
    if (/limits the test/.test(evidence)) return ["attention", "There isn’t enough for a full test", { title: "It could sell out during a test", text: "Add stock before you spend much, or start with a small test.", action: inShopify() }];
    if (/not read recently/.test(evidence)) return ["attention", "The number may be out of date", { title: "Its stock may be out of date", text: "Refresh from Shopify to see the latest number.", action: REFRESH }];
    if (/not tracked/.test(evidence)) return ["pass", "Shopify doesn’t count it, so it won’t run out"];
    if (/^0 units/.test(evidence)) return ["unknown", "We can’t tell how much there is", { title: "We can’t tell how much stock there is", text: "Check the number in Shopify before you spend on ads.", action: inShopify() }];
    return ["pass", "There’s enough for a test"];
  } },
  images: { title: "Images", say: ({ status, evidence }) => {
    if (status === "unknown") return ["unknown", NOT_READ, { title: "We haven’t read its pictures yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    if (status !== "pass" || evidence === "none") return ["attention", evidence === "no_featured" ? "It has no main picture" : "It has no picture", { title: "Give it a picture in Shopify", text: "An ad usually starts from one. You can also add one when you write the brief.", action: inShopify() }];
    return ["pass", "It has a picture to use"];
  } },
  description: { title: "Description", say: ({ status, evidence }) => {
    if (status === "unknown") return ["unknown", NOT_READ, { title: "We haven’t read its description yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    if (status !== "pass" || evidence === "none") return ["attention", "It has no description", { title: "Describe it in Shopify", text: "The ad takes its facts from there, so without one it has less to say.", action: inShopify() }];
    return ["pass", "We can write from it"];
  } },
  compare_at_price: { title: "Price shown", say: ({ status }) => {
    if (status === "pass") return ["pass", "Nothing looks off"];
    if (status === "unknown") return ["unknown", NOT_READ, { title: "We haven’t read its prices yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    return ["attention", "The old price isn’t higher than the new one", { title: "Its old price isn’t higher than its price", text: "Raise the compare-at price in Shopify, or take it out, so buyers don’t see an offer that isn’t one.", action: inShopify() }];
  } },
  returns: { title: "Refund policy", say: ({ status, evidence }) => {
    if (status === "pass") return ["pass", "We found one in your shop"];
    if (status === "unknown") return ["unknown", NOT_READ, { title: "We haven’t read your policies yet", text: "Refresh from Shopify and we’ll look again.", action: REFRESH }];
    if (/No refund or return policy/.test(evidence)) return ["attention", "We didn’t find one", { title: "Your shop has no refund policy", text: "Buyers look for one, and so does Meta when it reviews an ad.", action: { label: "Open Shopify", to: "policies" } }];
    return ["attention", "This product may have its own terms", { title: "Check if this product can be returned", text: "Your shop has a refund policy, but something on this product suggests other terms.", action: inShopify() }];
  } },
  tracking: { title: "Purchase tracking", say: ({ status, evidence }) => {
    if (status === "pass") return ["pass", /merchant confirms/.test(evidence) ? "You told us Meta counts your sales" : "Meta can see your sales"];
    if (/not confirmed/.test(evidence)) return ["attention", "We don’t know when Meta counts a sale", { title: "We don’t know when Meta counts a sale", text: "Tell us in Settings whether that’s when an order is placed or when it’s paid.", action: { label: "Open Settings", to: "costs" } }];
    // The old advice was to connect Meta in Omnitarget, and there is no such page. The merchant looks in Meta, and tells us in Settings.
    return [status === "unknown" ? "unknown" : "attention", "We can’t see them reaching Meta", { title: "We can’t see your sales reaching Meta", text: "An ad could still run, but Meta wouldn’t learn from your orders. If you already see them in Meta, tell us in Settings.", action: { label: "Open Meta Events Manager", to: "meta" } }];
  } },
};

export function checkWords(check: ShopCheck, context: CheckContext = {}): CheckWords | null {
  const known = CHECKS[check.key];
  if (!known) return null;
  const [look, text, fix] = known.say(check, context);
  return { key: check.key, title: known.title, look, text, fix: look === "pass" ? null : fix ?? null };
}

const WEIGHT: Record<CheckLook, number> = { fail: 0, attention: 1, unknown: 2, pass: 3 };
/** All of them in the engine's order, and what to look at first: what stops an ad, then what needs a look, then what we couldn't see. */
export function shopWords(checks: readonly ShopCheck[], context: CheckContext = {}): { checks: CheckWords[]; passed: number; first: CheckWords | null } {
  const words = checks.map((check) => checkWords(check, context)).filter((word): word is CheckWords => word !== null);
  const open = words.filter((word) => word.look !== "pass").sort((a, b) => WEIGHT[a.look] - WEIGHT[b.look]);
  return { checks: words, passed: words.length - open.length, first: open.find((word) => word.fix) ?? open[0] ?? null };
}
