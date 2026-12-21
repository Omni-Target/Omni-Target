import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  after: vi.fn(),
  hasConnectedShop: vi.fn(),
  loadStoreInsights: vi.fn(),
  dispatchShopInsights: vi.fn(),
}));
vi.mock("next/server", () => ({ after: m.after }));
vi.mock("@clerk/nextjs/server", () => ({ auth: m.auth }));
vi.mock("@/modules/workspaces/current", () => ({ hasConnectedShop: m.hasConnectedShop }));
vi.mock("@/modules/insights/read", () => ({ loadStoreInsights: m.loadStoreInsights }));
vi.mock("@/modules/jobs/trigger", () => ({ dispatchShopInsights: m.dispatchShopInsights, insightsWindow: (kind: string) => `${kind}-window` }));

import { GET } from "./route";

const POLICY = "The rank uses your store's sales and stock data only; it is not a Meta ad-policy check.";

const decision = (test_readiness: "planning_candidate" | "review", readiness_reasons: string[] = []) => ({
  logic_version: 2,
  source: "shopify_accessible_paid_orders_and_catalog",
  as_of: "2026-12-01T00:00:00.000Z",
  role: "Gateway",
  role_confidence: "strong",
  first_order_count: 8,
  identified_first_orders: 20,
  first_order_reach: 0.4,
  later_order_count: 1,
  identified_later_orders: 10,
  later_order_reach: 0.1,
  role_reason: "fixture",
  follow_up_60d: { eligible_first_order_buyers: 8, buyers_with_another_order: 2, repeat_rate: 0.25 },
  test_readiness,
  readiness_reasons,
  limitations: [],
});

const gateway = (id: string, name: string, readiness: "planning_candidate" | "review", reasons: string[] = []) => ({
  id, name, in_stock: true, units_sold: 20, revenue: 2_000, price: 100, gateway_classification: "Gateway",
  product_decision: decision(readiness, reasons),
});

/** A schema 10 snapshot whose catalogue count is known and whose product read was complete or truncated. */
const snapshot = (products: unknown[], activeProducts: number, product_read: "complete" | "truncated" = "complete") => ({
  store: { total_products: Math.max(activeProducts, products.length) },
  orders: { orders_last_30_days: 3, repeat_customer_rate: 0.1 },
  products,
  generated_at: "2026-12-16T10:00:00.000Z",
  data_quality: {
    schema_version: 10,
    ingestion_complete: true,
    product_coverage: {
      catalogue_count: { status: "known", active_products: activeProducts, source: "mirror_active_count" },
      product_read,
      products_evaluated: products.length,
      snapshot_cap: 1_000,
    },
  },
});

const audit = async (data: unknown) => {
  m.loadStoreInsights.mockResolvedValueOnce({ shopDomain: "s.myshopify.com", data });
  return (await GET()).json() as Promise<{ positives: string[]; recommendations: string[] }>;
};

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.auth.mockResolvedValue({ userId: "user_1" });
  m.hasConnectedShop.mockResolvedValue(true);
});

describe("the readiness audit names its Gateway candidate within the evaluated snapshot (OT-ONEOFF-01, PR A)", () => {
  it("names a planning_candidate as the test candidate, ranked within the snapshot", async () => {
    const body = await audit(snapshot([gateway("11", "Linen Shirt", "planning_candidate"), { id: "12", name: "Socks", in_stock: true, units_sold: 50 }], 2));
    expect(body.positives[0]).toBe(
      'Test candidate: "Linen Shirt", the only in-stock Gateway candidate in your latest store snapshot of 2 products (covers your whole active catalogue). ' +
        `${POLICY} ` +
        "8 of 20 identified first orders (40%) contained this product. In stock and ready to promote. " +
        "Make sure your unit profit margin leaves healthy room for ad spend before launching.",
    );
    expect(body.recommendations[0]).toContain('Test "Linen Shirt" as the first cold-acquisition candidate');
  });

  it("never names a review candidate as ready or recommends testing it before review", async () => {
    const body = await audit(snapshot([gateway("21", "Wool Coat", "review", ["Elevated return risk"])], 1_400, "truncated"));
    expect(body.positives[0]).toMatch(
      /^Gateway candidate to review first: "Wool Coat", the only in-stock Gateway candidate in your latest store snapshot of 1 product \(1,400 active products in your catalogue; the rest were not ranked\)\. The rank uses/,
    );
    expect(body.positives[0]).toContain("Its readiness needs review before any test: Elevated return risk.");
    expect(body.positives.join(" ")).not.toContain("Test candidate:");
    expect(body.recommendations[0]).toBe(
      'Review the readiness of "Wool Coat" before testing it. Once it is ready, keep the first test focused on one product so its results are interpretable.',
    );
    expect(body.recommendations.join(" ")).not.toMatch(/Test "Wool Coat"|Start with a focused test on "Wool Coat"/);
  });

  it("counts the in-stock Gateway candidates apart from the snapshot's products (R-OT3)", async () => {
    const outOfStock = { ...gateway("31", "Sold-out Scarf", "planning_candidate"), in_stock: false };
    const body = await audit(snapshot([
      gateway("32", "Canvas Tote", "planning_candidate"), gateway("33", "Wool Socks", "planning_candidate"), outOfStock,
      { id: "34", name: "Gift Card", in_stock: true, units_sold: 3 },
    ], 4));
    expect(body.positives[0]).toMatch(
      /^Test candidate: "Canvas Tote", ranked first among 2 in-stock Gateway candidates in your latest store snapshot of 4 products \(covers your whole active catalogue\)\./,
    );
  });

  it("does not describe an older snapshot without provenance as covering the catalogue", async () => {
    const legacy = { ...snapshot([gateway("41", "Old Bag", "planning_candidate")], 1), data_quality: { schema_version: 9, ingestion_complete: true } };
    expect((await audit(legacy)).positives[0]).toContain("in your latest store snapshot of 1 product (whether it covers your whole catalogue is unknown)");
  });

  it("discloses an unknown readiness apart from review first, and never as a test candidate", async () => {
    const undecided = { ...gateway("51", "Felt Hat", "planning_candidate"), product_decision: undefined };
    const body = await audit(snapshot([undecided], 1));
    expect(body.positives[0]).toMatch(/^Gateway candidate, readiness unknown: "Felt Hat", the only in-stock Gateway candidate in your latest store snapshot of 1 product/);
    expect(body.positives[0]).toContain("This snapshot has no readiness assessment for it");
    expect(body.positives.join(" ")).not.toMatch(/Test candidate:|review first|eligible/);
    expect(body.recommendations[0]).toBe('Review the readiness of "Felt Hat" before testing it. Once it is ready, keep the first test focused on one product so its results are interpretable.');
  });

  it("names no product when the candidates' IDs cannot rank them, and says why", async () => {
    const body = await audit(snapshot([gateway("61", "Tote A", "planning_candidate"), gateway("61", "Tote B", "planning_candidate")], 2));
    expect(body.positives[0]).toBe(
      "2 in-stock Gateway candidates in your latest store snapshot of 2 products (covers your whole active catalogue) could not be ranked, because some Gateway product IDs in it are missing, malformed or shared. Review the product evidence before choosing a product to test.",
    );
    expect(body.positives.join(" ")).not.toMatch(/Test candidate:|Tote A|Tote B/);
    expect(body.recommendations.join(" ")).not.toMatch(/Tote A|Tote B/);
  });

  it("breaks an exact tie by product ID, whatever order the snapshot lists the products in", async () => {
    const a = gateway("1000", "Tote A", "planning_candidate");
    const b = gateway("999", "Tote B", "planning_candidate");
    expect((await audit(snapshot([a, b], 2))).positives[0]).toContain('"Tote B"');
    expect((await audit(snapshot([b, a], 2))).positives[0]).toContain('"Tote B"');
  });
});
