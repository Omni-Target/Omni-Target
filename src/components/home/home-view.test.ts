import { describe, expect, it } from "vitest";
import type { StoreConfirmedParts, StoreData, StoreProduct } from "@/lib/store-data";
import { withoutUnconfirmed } from "@/lib/store-confirmed";
import type { StoreImportStatus } from "@/modules/insights/import-status";
import type { BlockState, ShopReading } from "@/modules/ingestion/reading";
import { homeModel, homeState, shortName, shownFirst, type Snapshot } from "./home-view";

const ALL: StoreConfirmedParts = { products: true, stock: true, orders: true, customers: true };
const NONE: StoreConfirmedParts = { products: false, stock: false, orders: false, customers: false };

const decision = (over: Record<string, unknown> = {}) => ({
  role: "Gateway", role_confidence: "high", test_readiness: "planning_candidate", readiness_reasons: [], first_order_count: 214, later_order_count: 20, identified_first_orders: 1180, ...over,
}) as unknown as StoreProduct["product_decision"];
const product = (id: string, name: string, over: Partial<StoreProduct> = {}): StoreProduct => ({
  id, name, revenue: 10, units_sold: 4, in_stock: true, price: 20, collection: "", image_url: `https://cdn/${id}.jpg`, should_advertise: true, description: "", tags: [], product_type: "",
  has_partial_stock: false, in_stock_variant_count: 1, total_variant_count: 1, unit_cost_coverage: "complete", unit_cost: 4, ...over,
});
const PRODUCTS = [
  product("1", "Fig & Cedar Candle", { product_decision: decision() }),
  product("2", "Bakuchiol Serum", { price: 34, product_decision: decision({ role: "Consideration", first_order_count: 60, later_order_count: 190 }) }),
  product("3", "Linen Towel", { in_stock: false, unit_cost: null, unit_cost_coverage: "missing", product_decision: decision({ role: "Insufficient Data", role_confidence: "insufficient", first_order_count: 0, later_order_count: 1 }) }),
];
function shop(parts: StoreConfirmedParts = ALL, over: { products?: StoreProduct[]; orders?: Partial<StoreData["orders"]>; customers?: StoreData["customers"]; total?: number } = {}): Snapshot {
  const products = over.products ?? PRODUCTS;
  const data = {
    store: { name: "Tansy & Vale", domain: "tansy.myshopify.com", currency: "USD", total_products: over.total ?? products.length },
    orders: {
      total_revenue: 5000, order_count: 118, average_order_value: 46.2, top_locations: [], peak_days: [], peak_hours: [], repeat_customer_rate: 0.23, orders_last_30_days: 118, revenue_last_30_days: 5000,
      revenue_last_60_days: 5000, oldest_order_date: "2025-01-03T10:00:00Z", median_days_to_second_order: 34, acquisition_channels: [{ channel: "Online Store", order_count: 100, percentage: 85 }],
      top_order_countries: [{ country: "US", order_count: 104 }], ...over.orders,
    },
    products, customers: over.customers ?? { total_count: 1180, new_count: 909, returning_count: 271 },
    data_quality: { schema_version: 10, ingestion_complete: true, confirmed: parts },
  } as unknown as StoreData;
  return withoutUnconfirmed(data, parts) as Snapshot;
}
const reading = (blocks: Partial<Record<keyof ShopReading["blocks"], BlockState>>, over: Partial<ShopReading> = {}): ShopReading => ({
  importId: "i-1", first: true, opening: true, phase: "reading", startedAt: "2026-12-30T10:00:00Z", lastNewsAt: "2026-12-30T10:01:00Z", endedAt: null,
  blocks: { products: "waiting", stock: "waiting", orders: "waiting", customers: "waiting", shop: "waiting", ...blocks }, ...over,
});
const status = (r: ShopReading, over: Partial<StoreImportStatus> = {}): StoreImportStatus => ({ connected: true, reading: r, snapshotAt: null, calculating: false, ...over });
const at = (data: Snapshot | null, s: StoreImportStatus | undefined, over: Partial<Parameters<typeof homeState>[0]> = {}) =>
  homeState({ store: { connected: true, data }, storeFailed: false, status: s, statusFailed: false, ...over });

describe("what Home shows", () => {
  const PRODUCTS_IN = { ...NONE, products: true };

  it("follows the first reading, part by part", () => {
    expect(at(null, status(reading({ products: "reading" })))).toBe("first-look");
    expect(at(null, status(reading({ products: "done" }), { calculating: true }))).toBe("first-look");
    expect(at(shop(PRODUCTS_IN), status(reading({ products: "done", stock: "done", orders: "reading" })))).toBe("arriving");
    // The orders are in, and their figures are still being worked out.
    expect(at(shop(PRODUCTS_IN), status(reading({ products: "done", orders: "done" }, { phase: "ended" }), { calculating: true }))).toBe("arriving");
    expect(at(shop(), status(reading({ products: "done", stock: "done", orders: "done", customers: "done", shop: "done" }, { phase: "ended" })))).toBe("home");
  });

  it("never calls a reading that has just finished a failure while its figures are fetched", () => {
    const finished = status(reading({ products: "done", stock: "done", orders: "done", customers: "done", shop: "done" }, { phase: "ended" }), { snapshotAt: "2026-12-30T10:05:00Z" });
    expect(at(null, finished)).toBe("wait");
    expect(at(shop(PRODUCTS_IN), finished)).toBe("arriving");
  });

  it("does not take an import that went quiet for one that ended", () => {
    expect(at(shop(PRODUCTS_IN), status(reading({ products: "done", orders: "unknown" }, { phase: "quiet" })))).toBe("arriving");
  });

  it("shows the products when the orders did not come, for whatever reason, and says nothing is there when nothing is", () => {
    for (const orders of ["unread", "needs_permission", "withheld"] as const) {
      expect(at(shop(PRODUCTS_IN), status(reading({ products: "done", stock: "done", orders, customers: orders }, { phase: "ended" })))).toBe("partial");
    }
    expect(at(null, status(reading({ products: "unread", orders: "unread" }, { phase: "ended" })))).toBe("not-read");
  });

  it("keeps Home when a part of it is missing, or is read again later", () => {
    expect(at(shop({ ...ALL, stock: false }), status(reading({ products: "done", stock: "unread", orders: "done", customers: "done" }, { phase: "ended", first: false })))).toBe("home");
    expect(at(shop(), status(reading({ products: "done", stock: "done", orders: "done", customers: "done", shop: "done" }, { first: false })))).toBe("home");
    expect(at(shop(), undefined, { statusFailed: true })).toBe("home");
  });

  it("tells a lost connection, no shop, no products and a failure apart", () => {
    expect(homeState({ store: { connected: false, reauthRequired: true }, storeFailed: false, status: undefined, statusFailed: false })).toBe("reconnect");
    expect(homeState({ store: { connected: false }, storeFailed: false, status: undefined, statusFailed: false })).toBe("no-shop");
    expect(at(shop(ALL, { products: [] }), undefined)).toBe("no-products");
    expect(homeState({ store: undefined, storeFailed: true, status: undefined, statusFailed: true })).toBe("trouble");
    expect(homeState({ store: undefined, storeFailed: false, status: undefined, statusFailed: false })).toBe("wait");
    expect(at(null, status(reading({ products: "done" }, { phase: "ended", first: false }), { snapshotAt: "x" }), { store: { connected: true, data: null, refreshing: true } })).toBe("wait");
  });
});

describe("what Home may say", () => {
  it("reads the whole picture when every part is in", () => {
    const model = homeModel(shop(), { trackingConfirmed: false });
    expect(model.story.lines).toEqual(["New people start with Fig & Cedar Candle.", "They come back for Bakuchiol Serum."]);
    expect(model.shelf).toEqual({ buyers: 1180, items: [{ id: "1", name: "Fig & Cedar Candle", picture: "https://cdn/1.jpg", count: 214 }, { id: "2", name: "Bakuchiol Serum", picture: "https://cdn/2.jpg", count: 60 }] });
    expect(model.best).toMatchObject({ count: 214, most: true, check: false });
    expect(model.products).toEqual({ known: true, total: 3, looked: 3, inStock: 2, soldOut: 1 });
    expect(model.average).toMatchObject({ value: 46.2, orders30: 118, few: false, prices: [20, 34] });
    expect(model.returning).toEqual({ came: 271, buyers: 1180, rate: 271 / 1180, days: 34 });
    expect(model.since).toBe("3 January 2025");
    expect(model.countries).toEqual([{ name: "United States", count: 104 }]);
    expect(model.todos.map((todo) => todo.key)).toEqual(["tracking", "costs", "sold-out"]);
  });

  it("says nothing about orders, buyers or a Gateway Product from products and stock alone", () => {
    const model = homeModel(shop({ ...NONE, products: true, stock: true }), { trackingConfirmed: null });
    expect(model).toMatchObject({ shelf: null, best: null, average: null, returning: null, orders: null, channels: [], countries: [], products: { total: 3, inStock: 2, soldOut: 1 } });
    expect(JSON.stringify(model.story)).not.toMatch(/New people start|come back for/);
    expect(model.todos.map((todo) => todo.key)).toEqual(["costs", "sold-out"]);
  });

  it("does not call a product sold out, or in stock, when the stock was not read", () => {
    const model = homeModel(shop({ ...ALL, stock: false }), { trackingConfirmed: true });
    expect(model.products).toMatchObject({ total: 3, inStock: null, soldOut: null });
    expect(model.best).toBeNull(); // the Gateway decision reads stock too
    expect(model.todos.map((todo) => todo.key)).toEqual(["costs"]);
    expect(model.average).not.toBeNull();
  });

  it("knows orders without buyers from no orders", () => {
    const unnamed = homeModel(shop({ ...ALL, customers: false }), { trackingConfirmed: true });
    expect(unnamed).toMatchObject({ shelf: null, returning: null, best: null });
    expect(unnamed.average).not.toBeNull();
    expect(unnamed.story.lines[0]).toBe("Your orders are in.");
    const bare = PRODUCTS.map((p) => ({ ...p, product_decision: decision({ role: "Insufficient Data", role_confidence: "insufficient", first_order_count: 0, later_order_count: 0, identified_first_orders: 0 }) }));
    const none = homeModel(shop(ALL, { products: bare, orders: { order_count: 0, average_order_value: 0, orders_last_30_days: 0 }, customers: { total_count: 0, new_count: 0, returning_count: 0 } }), { trackingConfirmed: true });
    expect(none).toMatchObject({ orders: 0, average: null, returning: null, shelf: null });
    expect(none.story).toMatchObject({ early: true, lines: ["You haven’t had any orders yet."] });
  });

  it("draws no conclusion from a handful of orders", () => {
    const bare = PRODUCTS.map((p, i) => ({ ...p, product_decision: decision({ role: "Insufficient Data", role_confidence: "insufficient", first_order_count: 3 - i, later_order_count: 0, identified_first_orders: 7 }) }));
    const model = homeModel(shop(ALL, { products: bare, orders: { order_count: 7, orders_last_30_days: 7 }, customers: { total_count: 7, new_count: 7, returning_count: 0 } }), { trackingConfirmed: true });
    expect(model.story).toMatchObject({ early: true, lines: ["It’s too early to say what brings people in."] });
    expect(model.story.lead).toContain("7 orders so far");
    expect(model.best).toBeNull();
    expect(model.average?.few).toBe(true);
    expect(model.returning).toMatchObject({ came: 0, buyers: 7 });
  });

  it("asks for a check first when the candidate's readiness is to be reviewed or is not known", () => {
    for (const readiness of ["review", undefined]) {
      const products = [product("1", "Candle", { product_decision: decision({ test_readiness: readiness }) }), ...PRODUCTS.slice(1)];
      expect(homeModel(shop(ALL, { products }), { trackingConfirmed: true }).best).toMatchObject({ check: true });
    }
  });

  it("does not say an emerging product brings new people in", () => {
    const products = [product("1", "Candle", { product_decision: decision({ role: "Hybrid", acquisition_momentum: { is_emerging_gateway: true } }) })];
    const model = homeModel(shop(ALL, { products }), { trackingConfirmed: true });
    expect(model.best?.product.name).toBe("Candle");
    expect(model.story.lines.join(" ")).not.toContain("New people start with Candle");
  });

  it("keeps a heading readable when a title is very long", () => {
    expect(shortName("Candle")).toBe("Candle");
    expect(shortName("Hand poured fig and cedar soy wax candle in an amber glass jar, 220 g")).toBe("Hand poured fig and cedar soy wax candle in an…");
  });

  it("shows a few products large: what can be bought and has a picture comes first", () => {
    const list = [product("1", "Sold out", { in_stock: false }), product("2", "No picture", { image_url: "" }), product("3", "Candle"), product("4", "Stock not read", { in_stock: null }), product("5", "Mug")];
    expect(shownFirst(list, 4).map((p) => p.name)).toEqual(["Candle", "Stock not read", "Mug", "No picture"]);
    expect(shownFirst(list.slice(0, 2), 4)).toHaveLength(2);
  });
});
