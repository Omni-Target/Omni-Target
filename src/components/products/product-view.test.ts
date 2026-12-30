import { describe, expect, it } from "vitest";
import type { Snapshot } from "@/components/home/home-view";
import { withoutUnconfirmed } from "@/lib/store-confirmed";
import type { StoreData, StoreProduct } from "@/lib/store-data";
import { type CatalogueQuestion, dotsOf, firstBuyersOf, heroSentence, lacks, leadingProducts, pageOf, rowsOf, summarise } from "./product-view";

const product = (id: string, over: Partial<StoreProduct> & { first?: number; back?: number; role?: string; strong?: boolean } = {}): StoreProduct => {
  const { first = 0, back = 0, role = "Insufficient Data", strong, ...rest } = over;
  return {
    id, name: `Product ${id}`, price: 20, revenue: 0, units_sold: first, in_stock: true, collection: "", image_url: "https://x/p.png", should_advertise: true, description: "Words", tags: [], product_type: "Candles",
    has_partial_stock: false, in_stock_variant_count: 1, total_variant_count: 1, unit_cost: 5, unit_cost_coverage: "complete", price_less_unit_cost: 15,
    product_decision: { role, role_confidence: strong ? "strong" : "directional", first_order_count: first, identified_first_orders: 100, later_order_count: 0, test_readiness: "planning_candidate", follow_up_60d: { eligible_first_order_buyers: first, buyers_with_another_order: back, repeat_rate: null } },
    ...rest,
  } as unknown as StoreProduct;
};
const shop = (products: StoreProduct[], over: Record<string, unknown> = {}): Snapshot => ({
  store: { name: "Shop", domain: "a.myshopify.com", currency: "USD", total_products: products.length }, orders: { order_count: 200, oldest_order_date: "2026-01-03" }, products, customers: {},
  data_quality: { schema_version: 10, confirmed: { products: true, stock: true, orders: true, customers: true } }, ...over,
} as unknown as Snapshot);
const seven = [product("1", { first: 9 }), product("2", { first: 40, role: "Gateway", strong: true }), product("3", { in_stock: false }), product("4", { unit_cost: null, unit_cost_coverage: "missing", price_less_unit_cost: null, price: 90 }), product("5", { product_type: "Mugs" }), product("6"), product("7")];
const catalogueOf = (snapshot: Snapshot, question: CatalogueQuestion) => ({ ...summarise(snapshot), rows: rowsOf(snapshot.products, question) });
const ask = { search: "", show: "all", sort: "best" } as const;

describe("the list of products", () => {
  it("counts, filters, searches and sorts what the shop has", () => {
    const list = catalogueOf(shop(seven), ask);
    expect(list.counts).toEqual({ all: 7, "in-stock": 6, "sold-out": 1, gateway: 1, "no-cost": 1 });
    expect(list).toMatchObject({ most: 40, large: false, total: 7 });
    expect(list.rows[0].product.id).toBe("2");
    expect(list.rows.at(-1)!.product.id).toBe("3");
    expect(catalogueOf(shop(seven), { ...ask, search: "mug" }).rows.map((row) => row.product.id)).toEqual(["5"]);
    expect(catalogueOf(shop(seven), { ...ask, show: "no-cost" }).rows.map((row) => row.product.id)).toEqual(["4"]);
    expect(catalogueOf(shop(seven), { ...ask, sort: "left" }).rows.at(-1)!.product.id).toBe("4");
    expect(catalogueOf(shop(seven), { ...ask, sort: "price-high" }).rows[0].product.id).toBe("4");
  });

  it("draws few products large when there is little to compare", () => {
    expect(catalogueOf(shop(seven, { orders: { order_count: 2 } }), ask).large).toBe(true);
    expect(catalogueOf(shop(seven.slice(0, 4)), ask).large).toBe(true);
  });

  it("offers no filter and no number that rests on a part that is not in", () => {
    const partial = withoutUnconfirmed(shop(seven) as unknown as StoreData, { products: true, stock: false, orders: false, customers: false }) as unknown as Snapshot;
    const list = catalogueOf(partial, ask);
    expect(list.counts).toEqual({ all: 7, "no-cost": 1 });
    expect(list.large).toBe(true);
    expect(list.rows.every((row) => row.first === null && row.role === null && row.lacks.sold === "unknown")).toBe(true);
  });

  it("gives one page of what fits, and the last one when a later one is asked for", () => {
    const { products } = shop(seven), names = { ...ask, sort: "name" } as const;
    expect(pageOf(products, names, 2, 3)).toMatchObject({ matches: 7, page: 2, pages: 3, rows: [{ product: { id: "4" } }, { product: { id: "5" } }, { product: { id: "6" } }] });
    expect(pageOf(products, names, 9, 3)).toMatchObject({ page: 3, rows: [{ product: { id: "7" } }] });
    expect(pageOf(products, { ...names, search: "nothing like it" }, 1, 3)).toEqual({ matches: 0, page: 1, pages: 1, rows: [] });
    expect(Object.keys(pageOf(products, names, 1, 1).rows[0].product).sort()).toEqual(["id", "image_url", "in_stock", "name", "price"]);
  });

  it("keeps with the pages only the products they lead with, and the numbers of all of them", () => {
    const many = [...Array.from({ length: 60 }, (_, i) => product(String(100 + i), { in_stock: false, image_url: "" })), ...seven], whole = shop(many), leads = leadingProducts(whole);
    expect(leads.length).toBeLessThanOrEqual(28);
    expect(leads.map((one) => one.id)).toEqual(expect.arrayContaining(["1", "2"])); // what people bought first
    expect(summarise(whole)).toMatchObject({ stored: 67, counts: { all: 67, "sold-out": 61 }, queue: ["2"] });
  });

  it("names what Shopify is missing, and never what was simply not read", () => {
    const flags = (set: Record<string, [string, string]>) => ({ quality: { calc_version: 1, counts: {}, flags: Object.fromEntries(Object.entries(set).map(([key, [state, reason]]) => [key, { state, reason }])) } }) as unknown as Partial<StoreProduct>;
    expect(lacks(product("1"))).toEqual({ sold: null, missing: [] });
    expect(lacks(product("1", { ...flags({ images: ["empty", "none"], description: ["empty", "none"] }), in_stock: false }))).toEqual({ sold: "out", missing: ["No picture", "No description"] });
    expect(lacks(product("1", { ...flags({ images: ["unavailable", "not_read"], description: ["present", "set"] }), image_url: "" })).missing).toEqual([]);
  });
});

describe("a product's own page", () => {
  const say = (p: StoreProduct, over: Partial<Parameters<typeof heroSentence>[1]> = {}) => heroSentence(p, { most: 40, orders: "known", money: null, ...over });
  it("says the one thing to know first", () => {
    expect(say(product("1", { in_stock: false, first: 40, role: "Gateway" }))).toMatch(/^It’s sold out/);
    expect(say(product("1", { first: 40, role: "Gateway", strong: true }))).toBe("More new customers start with this product than with anything else you sell. We think it’s a solid gateway product.");
    // R-OT3: a comparison names what was compared, for everybody to read, when part of the catalogue was left out of it.
    expect(say(product("1", { first: 40, role: "Gateway", strong: true }), { whole: false })).toBe("More new customers start with this product than with any other product we could compare. We think it’s a solid gateway product.");
    expect(say(product("1", { first: 20, role: "Gateway" }))).toBe("It turns up more in first orders than in later ones, so it tends to bring new people in. It’s an early sign, so start with a small test.");
    expect(say(product("1", { first: 9 }))).toBe("Nine people have started with it, so it’s too early to say who it’s for. That isn’t a bad sign.");
    expect(say(product("1", { first: 0 }))).toBe("Nobody has started with it yet, so it’s too early to say who it’s for. That isn’t a bad sign.");
    expect(say(product("1", { role: "Hybrid", first: 9, unit_cost: null, unit_cost_coverage: "missing" }))).toMatch(/both buy this one\. Add its cost/);
  });
  it("names nobody while the orders are not in", () => {
    const bare = { ...product("1"), product_decision: undefined };
    expect(say(bare, { orders: "coming" })).toMatch(/still on their way/);
    expect(say(bare, { orders: "unknown" })).toMatch(/we won’t guess/);
    expect(firstBuyersOf(bare)).toBeNull();
  });
  it("draws one dot for each person, and says so when a dot stands for more", () => {
    expect(dotsOf({ first: 2, back: 1, all: 6 }, 100)).toEqual({ per: 1, dots: { back: 1, first: 2, all: 6 }, columns: 20 });
    expect(dotsOf({ first: 214, back: 38, all: 1_180 }, 100)).toEqual({ per: 1, dots: { back: 38, first: 214, all: 1_180 }, columns: 100 });
    const large = dotsOf({ first: 1, back: 0, all: 40_000 }, 100);
    expect(large.per).toBe(50);
    expect(large.dots).toEqual({ back: 0, first: 1, all: 800 });
  });
});
