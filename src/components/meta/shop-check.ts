import type { StoreProduct } from "@/lib/store-data";
import type { CheckedProduct, MetaRecommendationAnswer } from "@/lib/meta-recommendation";

/**
 * The whole-shop check as a merchant reads it (Phase 7; Claude Design, file 04 R21 to R26). Pure: one checked product goes in, its line
 * comes out: three marks, what they mean and what to do next. A product is called recommended only when the server's own list has it.
 */
export type Mark = "pass" | "look" | "ask" | "stop" | "none";
export type LaneGo = "brief" | "product" | "meta" | "costs";
export interface Lane {
  /** Money, the shop, Meta's rules. "none": it did not get that far. */
  marks: readonly [Mark, Mark, Mark];
  tone: "yes" | "look" | "stop";
  title: string;
  text: string;
  action: { label: string; go: LaneGo };
}

/** What one check of the shop found, over all its rounds so far. */
export interface ShopCheck {
  products: CheckedProduct[];
  recommended: string[];
  /** Every product that can be judged today. */
  total: number;
  /** The rest of the shop: sold out, or not known to bring in new people. */
  others: number;
  next: string | null;
}

export function addRound(before: ShopCheck | null, { products, recommendations, coverage, next_cursor }: MetaRecommendationAnswer): ShopCheck {
  return {
    products: [...(before?.products ?? []), ...products], recommended: [...(before?.recommended ?? []), ...recommendations.map((one) => one.product_id)],
    total: coverage.candidates_total, others: Math.max(0, Math.max(coverage.catalogue_products ?? 0, coverage.snapshot_products) - coverage.candidates_total), next: next_cursor,
  };
}

const LOOK_AT: Record<string, string> = {
  tracking: "your purchase tracking", product_page: "its product page", market: "whether you deliver there", stock: "its stock", images: "its pictures", description: "its description",
  compare_at_price: "its old price", returns: "your refund policy", economics: "its costs",
};
const STOPPED_BY: Record<string, string> = {
  product_page: "Buyers can’t open its page yet.", market: "Your shop doesn’t sell or ship to your own country yet.", stock: "It’s sold out.", economics: "Its price or costs need fixing first.",
};
const CANNOT_SELL: Record<string, string> = {
  OUT_OF_STOCK: "It’s sold out, so there’s nothing for an ad to sell.", PRODUCT_NOT_ACTIVE: "It isn’t active in Shopify, so buyers can’t open it.", GIFT_CARD: "Gift cards can’t be advertised as products.",
  ZERO_PRICE: "It has no price in Shopify.", TARGET_MARKET_NOT_SERVICED: "Your shop doesn’t sell or ship to your own country yet.", MERCHANT_EXCLUDED: "You’ve kept it out of your ads.",
};
const joined = (words: string[]) => (words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`);

/** Why a product that passes is still held for the merchant's own look: the shop's records say so in codes and long sentences. */
function lookFirst(product: Pick<StoreProduct, "has_partial_stock" | "unit_cost_coverage" | "product_decision"> | undefined, reasons: readonly string[]): string {
  const said = reasons.join(" ");
  if (/sync is incomplete/.test(said)) return "it was judged before all your orders were in";
  if (/stockout/.test(said)) return "its most popular options are sold out";
  if (/had processed returns/.test(said)) return "quite a few buyers sent it back";
  if (product?.unit_cost_coverage === "partial") return "some of its options have no cost in Shopify";
  if (product?.has_partial_stock || /^\d+ of \d+ variants in stock/m.test(said)) return "some of its options are sold out";
  return "we know too little about it to be sure";
}

export function laneOf(checked: CheckedProduct, { recommended, product }: { recommended: boolean; product?: StoreProduct }): Lane {
  const { stopped_at, economics, readiness, meta } = checked, see = (label: string, go: LaneGo) => ({ label, go });
  if (stopped_at === "economics") {
    const marks = (mark: Mark) => [mark, "none", "none"] as const, sells = economics.reasons.map((reason) => CANNOT_SELL[reason]).find(Boolean);
    if (economics.verdict === "DO_NOT_LAUNCH") return { marks: marks("stop"), tone: "stop", title: "Stopped at money", text: "You’d likely lose money advertising it, so we didn’t go on to Meta’s rules.", action: see("See why", "product") };
    if (economics.verdict === "BLOCKED") return { marks: marks("stop"), tone: "stop", title: "It can’t be advertised yet", text: sells ?? "Something in Shopify has to be put right first.", action: see("See why", "product") };
    if (economics.verdict === null) return { marks: marks("look"), tone: "look", title: "We couldn’t finish this one", text: "The problem is on our side. You can still write a brief.", action: see("See the product", "product") };
    const cost = economics.reasons.some((reason) => reason.startsWith("UNIT_COST"));
    return cost ? { marks: marks("look"), tone: "look", title: "Not enough to go on", text: "Shopify doesn’t have its full cost. You can still write a brief.", action: see("Add the cost", "product") }
      : { marks: marks("look"), tone: "look", title: "Not enough to go on", text: "Some of your costs are missing. You can still write a brief.", action: see("Add your costs", "costs") };
  }
  if (stopped_at === "readiness") {
    if (!readiness) return { marks: ["pass", "look", "none"], tone: "look", title: "We couldn’t finish this one", text: "Money looks fine, but we couldn’t check your shop just now. You can still write a brief.", action: see("See the product", "product") };
    return { marks: ["pass", "stop", "none"], tone: "stop", title: "Stopped at your shop", text: readiness.blocking_checks.map((key) => STOPPED_BY[key]).find(Boolean) ?? "Something in your shop has to be put right first.", action: see("See why", "product") };
  }
  const checks = (readiness?.blocking_checks ?? []).map((key) => LOOK_AT[key]).filter(Boolean), shop: Mark = checks.length || readiness?.status === "NEEDS_ATTENTION" ? "look" : "pass";
  if (stopped_at === "policy") {
    const at = (mark: Mark) => ["pass", shop, mark] as const;
    switch (meta.state) {
      case "prohibited": return { marks: at("stop"), tone: "stop", title: "Meta doesn’t allow it", text: "It falls under a Meta rule that bans it from ads.", action: see("See the rule", "meta") };
      case "requirement_outstanding": return { marks: at("stop"), tone: "stop", title: "Meta asks for more first", text: "Meta wants to see a permission or a certificate before this can be advertised.", action: see("See what", "meta") };
      case "limits_not_supported": return { marks: at("stop"), tone: "stop", title: "We can’t keep to Meta’s conditions", text: meta.reason === "target_market_excluded" ? "Meta’s rules leave out your store’s country." : meta.reason === "permitted_geography_unknown" ? "Meta leaves out some countries, and we don’t know which one your store is in." : "Meta only allows it with conditions we can’t apply yet.", action: see("See why", "meta") };
      case "not_covered": return { marks: at("ask"), tone: "look", title: "We can’t check it yet", text: "Its category is missing in Shopify, or it’s one we haven’t compared with Meta’s rules.", action: see("See what to do", "meta") };
      case "needs_information": return { marks: at("ask"), tone: "look", title: "We need to know more", text: "Meta has rules that may cover it, and the listing leaves that open.", action: see("Take a look", "meta") };
      default: return { marks: at("look"), tone: "look", title: "It’s no longer in your shop", text: "We couldn’t find it when we got to Meta’s rules.", action: see("See the product", "product") };
    }
  }
  if (recommended) {
    const limits = meta.state === "recommendable_with_limits", spend = checks.length ? ` Have a look at ${joined(checks)} before you spend.` : shop === "look" ? " There’s something to look at in your shop too." : "";
    return { marks: ["pass", shop, "pass"], tone: "yes", title: limits ? "Recommended, with conditions" : "Recommended", text: limits ? `Meta’s rules set a few conditions for the ad. You’ll see them before we write.${spend}` : shop === "pass" ? "It passes on money, shop and Meta’s rules." : `It passes on money and Meta’s rules.${spend}`, action: see("Start a brief", "brief") };
  }
  return { marks: ["pass", "look", "pass"], tone: "look", title: "Your look first", text: `It got through, but ${lookFirst(product, checked.review_reasons)}.`, action: see("See the product", "product") };
}

const WORDS = ["None", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
const counted = (n: number) => WORDS[n] ?? String(n);
/** Where the products of a round without a recommendation ended: "Four stopped at money and one needs a closer look." */
export function stoppedWords(lanes: readonly Lane[]): string {
  const at = (n: number) => lanes.filter((lane) => lane.marks[n] === "stop").length;
  const parts = [[at(0), "stopped at money"], [at(1), "stopped at your shop"], [at(2), "stopped at Meta’s rules"]] as Array<[number, string]>;
  const open = lanes.length - parts.reduce((sum, [n]) => sum + n, 0);
  if (open) parts.push([open, open === 1 ? "needs a closer look" : "need a closer look"]);
  const said = parts.filter(([n]) => n > 0).map(([n, words], i) => `${i ? counted(n).toLowerCase() : counted(n)} ${words}`);
  return said.length ? `${joined(said)}.` : "";
}
