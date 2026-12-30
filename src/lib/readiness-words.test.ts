import { describe, expect, it } from "vitest";
import { assessReadiness, type ReadinessInput } from "@/modules/intelligence/readiness";
import type { MarketServiceability } from "@/modules/intelligence/serviceability";
import type { ProductQuality } from "@/modules/quality/rules";
import type { ShopCheck } from "./product-check";
import { checkWords, shopWords, type CheckContext } from "./readiness-words";

const flags = (over: Record<string, { state: string; reason: string }> = {}) => ({ calc_version: 1, counts: {}, flags: {
  images: { state: "present", reason: "featured" }, description: { state: "present", reason: "set" }, compare_at_price: { state: "empty", reason: "not_on_sale" }, return_eligibility: { state: "unavailable", reason: "no_product_rule" }, ...over } }) as unknown as ProductQuality;
const market = (status: MarketServiceability["status"]): MarketServiceability => ({ rules_version: 1, target_country: "US", status, synced_at: null, explanation: "x", checks: { market: { state: "pass", evidence: "" }, shipping: { state: "pass", evidence: "" } } });
type Rec = ReadinessInput["recommendation"];
const rec = (over: Partial<Rec> = {}): Rec => ({ verdict: "PILOT", reasons: [], notes: [], economics: { purchase_event_basis: "paid" }, budget: { inventory: { units_for_ads: 40 } }, ...over });
const input = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  product: { product_id: 1, status: "active", online_store_url: "https://a.example/p", published_at: "2026-01-01", page_read: true }, storefront: "open", quality: flags(), market: market("serviced"),
  recommendation: rec(), policies: [{ type: "REFUND_POLICY", title: "Refund policy" }], tracking: { meta_connected: true, pixel_set: true }, ...over });
/** The engine's own answer in words, so that a sentence that changes there fails here. */
const said = (key: string, over: Partial<ReadinessInput> = {}, context: CheckContext = { country: "US", kept: 12 }) => {
  const word = checkWords(assessReadiness(input(over)).checks.find((check) => check.key === key) as ShopCheck, context)!;
  return [word.look, word.text, word.fix?.action?.to ?? (word.fix ? "words" : null)];
};
const page = (over: Partial<ReadinessInput["product"]>, storefront: ReadinessInput["storefront"] = "unknown") => said("product_page", { product: { ...input().product, ...over }, storefront });

describe("the shop checks in a merchant's words", () => {
  it("says that all nine pass", () => {
    const words = shopWords(assessReadiness(input()).checks, { country: "US", kept: 12 });
    expect(words).toMatchObject({ passed: 9, first: null });
    expect(words.checks.map((word) => word.text)).toEqual(["A sale leaves you money", "It opens for buyers", "United States", "There’s enough for a test", "It has a picture to use", "We can write from it", "Nothing looks off", "We found one in your shop", "Meta can see your sales"]);
  });

  it("tells apart what the engine marks the same way", () => {
    expect(said("economics", { recommendation: rec({ verdict: "DO_NOT_LAUNCH", reasons: ["NEGATIVE_CONTRIBUTION_MARGIN"] }) }, { kept: -2 })).toEqual(["attention", "A sale leaves you nothing", "words"]);
    expect(said("economics", { recommendation: rec({ verdict: "DO_NOT_LAUNCH", reasons: ["CPA_ABOVE_BREAK_EVEN"] }) })).toEqual(["attention", "A sale leaves you too little for ads", "words"]);
    expect(said("economics", { recommendation: rec({ verdict: "INSUFFICIENT_DATA", reasons: ["UNIT_COST_MISSING"] }) }, { kept: null })).toEqual(["unknown", "Some costs are missing", "costs"]);
    expect(said("economics", { recommendation: rec({ verdict: "INSUFFICIENT_DATA", reasons: ["PRICE_UNKNOWN"] }) })).toEqual(["fail", "It has no price", "product"]);
    expect(said("economics", { recommendation: rec({ verdict: "BLOCKED", reasons: ["GIFT_CARD"] }) })[0]).toBe("fail");
    expect(page({ status: "draft" })).toEqual(["fail", "It isn’t active in Shopify", "product"]);
    expect(page({ online_store_url: null, published_at: null })).toEqual(["fail", "It isn’t in your online store", "product"]);
    expect(page({}, "password")).toEqual(["fail", "Your shop asks visitors for a password", "password"]);
    expect(page({ online_store_url: null, page_read: false })).toEqual(["unknown", "We haven’t read this from Shopify yet", "refresh"]);
    for (const over of [{}, { online_store_url: null }]) expect(page(over)).toEqual(["unknown", "We couldn’t tell if it opens for buyers", "words"]);
    expect(said("market", { market: market("not_serviced") })).toEqual(["fail", "Not to United States yet", "shipping"]);
    for (const none of [null, market("unknown")]) expect(said("market", { market: none })[0]).toBe("unknown");
    expect(said("stock", { recommendation: rec({ notes: ["INVENTORY_LIMITED"] }) })).toEqual(["attention", "There isn’t enough for a full test", "product"]);
    expect(said("stock", { recommendation: rec({ notes: ["INVENTORY_STALE"] }) })).toEqual(["attention", "The number may be out of date", "refresh"]);
    expect(said("stock", { recommendation: rec({ budget: { inventory: null } }) })[0]).toBe("pass");
    expect(said("compare_at_price", { quality: flags({ compare_at_price: { state: "unverified", reason: "not_above_price" } }) })[0]).toBe("attention");
    expect(said("returns", { policies: [] })).toEqual(["attention", "We didn’t find one", "policies"]);
    expect(said("returns", { policies: null })[0]).toBe("unknown");
    expect(said("returns", { quality: flags({ return_eligibility: { state: "unverified", reason: "tag" } }) })).toEqual(["attention", "This product may have its own terms", "product"]);
    for (const key of ["images", "description", "compare_at_price"]) expect(said(key, { quality: null })).toEqual(["unknown", "We haven’t read this from Shopify yet", "refresh"]);
  });

  it("does not tick a product that has no picture, no description or no stock number", () => {
    expect(said("images", { quality: flags({ images: { state: "empty", reason: "none" } }) })).toEqual(["attention", "It has no picture", "product"]);
    expect(said("images", { quality: flags({ images: { state: "missing", reason: "no_featured" } }) })[1]).toBe("It has no main picture");
    expect(said("description", { quality: flags({ description: { state: "empty", reason: "none" } }) })).toEqual(["attention", "It has no description", "product"]);
    expect(said("stock", { recommendation: rec({ notes: ["INVENTORY_UNKNOWN"], budget: { inventory: { units_for_ads: 0 } } }) })[0]).toBe("unknown");
  });

  it("a sold-out product has one thing to fix, and its money is still told", () => {
    const soldOut = assessReadiness(input({ recommendation: rec({ verdict: "BLOCKED", reasons: ["OUT_OF_STOCK"] }) })).checks;
    expect(shopWords(soldOut, { country: "US", kept: 12 })).toMatchObject({ passed: 8, first: { key: "stock", text: "It’s sold out" } });
    expect(shopWords(soldOut, { country: "US", kept: null })).toMatchObject({ passed: 7, first: { key: "stock" } });
  });

  it("sends nobody to a screen that does not exist", () => {
    expect(said("tracking", { tracking: { meta_connected: false, pixel_set: false }, recommendation: rec({ economics: { purchase_event_basis: "unconfirmed" } }) })).toEqual(["attention", "We can’t see them reaching Meta", "meta"]);
    expect(said("tracking", { tracking: { meta_connected: null, pixel_set: null }, recommendation: rec({ economics: {} }) })[0]).toBe("unknown");
    expect(said("tracking", { recommendation: rec({ economics: { purchase_event_basis: "unconfirmed" } }) })).toEqual(["attention", "We don’t know when Meta counts a sale", "costs"]);
    expect(said("tracking", { tracking: { meta_connected: false, pixel_set: false } })).toEqual(["pass", "You told us Meta counts your sales", null]);
  });
});
