import { describe, expect, it } from "vitest";
import {
  GATEWAY_CANDIDATE_ORDER_VERSION,
  GATEWAY_RULE_VERSION,
  buildProductDecisions,
  canonicalProductId,
  compareProductIds,
  compareProductsForTest,
  describeGatewaySnapshotCoverage,
  gatewaySnapshotScope,
  listGatewayTestCandidates,
  selectGatewayTestCandidate,
  type GatewayCandidateInput,
} from "./gateway-decision";
import type { ProductDecisionEvidence } from "./store-data";

// OT-ONEOFF-01, PR A: the shared, deterministic Gateway candidate list.

const decision = (overrides: Partial<ProductDecisionEvidence> = {}): ProductDecisionEvidence => ({
  logic_version: GATEWAY_RULE_VERSION,
  source: "shopify_accessible_paid_orders_and_catalog",
  as_of: "2026-12-01T00:00:00.000Z",
  role: "Gateway",
  role_confidence: "strong",
  first_order_count: 10,
  identified_first_orders: 40,
  first_order_reach: 0.25,
  later_order_count: 2,
  identified_later_orders: 20,
  later_order_reach: 0.1,
  role_reason: "fixture",
  follow_up_60d: { eligible_first_order_buyers: 10, buyers_with_another_order: 3, repeat_rate: 0.3 },
  election_score: {
    total: 70,
    breakdown: { entry_lift: 30, retention_ltv: 15, momentum: 10, basket_economics: 5, operational_readiness: 10 },
  },
  test_readiness: "planning_candidate",
  readiness_reasons: [],
  limitations: [],
  ...overrides,
});

type Product = GatewayCandidateInput & { id: string };
const product = (id: string, overrides: Partial<Product> = {}, decisionOverrides?: Partial<ProductDecisionEvidence>): Product => ({
  id,
  in_stock: true,
  revenue: 1_000,
  gateway_classification: "Gateway",
  product_decision: decision(decisionOverrides),
  ...overrides,
});

const ids = (list: { product: { id?: unknown } }[]) => list.map((entry) => entry.product.id);
const score = (total: number) => ({ total, breakdown: decision().election_score!.breakdown });

/** The membership rule selectGatewayTestCandidate used before PR A, copied verbatim as the reference. */
const previousMembership = (p: GatewayCandidateInput) => {
  const role = p.product_decision?.role || p.gateway_classification;
  const isGatewayOrEmerging = role === "Gateway" || p.product_decision?.acquisition_momentum?.is_emerging_gateway === true;
  const notOnHold = p.in_stock !== false && p.product_decision?.test_readiness !== "hold";
  return isGatewayOrEmerging && notOnHold;
};

const emerging = { velocity_trend: "accelerating", is_emerging_gateway: true } as unknown as ProductDecisionEvidence["acquisition_momentum"];

const mixedCatalogue: Product[] = [
  product("501", {}, { election_score: score(82) }),
  product("502", {}, { election_score: score(64) }),
  product("503", {}, { test_readiness: "review", readiness_reasons: ["Elevated return risk"], return_evidence: { risk: "review" } as ProductDecisionEvidence["return_evidence"] }),
  product("504", { gateway_classification: "Consideration" }, { role: "Consideration", acquisition_momentum: emerging, election_score: score(90) }),
  product("505", { in_stock: false }, { test_readiness: "hold", readiness_reasons: ["Out of stock"] }),
  product("506", {}, { test_readiness: "hold", readiness_reasons: ["Core variant stockout"] }),
  product("507", { in_stock: false }),
  product("508", { gateway_classification: "Consideration" }, { role: "Consideration" }),
  product("509", { in_stock: false, gateway_classification: "Hybrid" }, { role: "Hybrid", test_readiness: "hold" }),
  product("510", { product_decision: undefined }),
];

describe("listGatewayTestCandidates (OT-ONEOFF-01, PR A)", () => {
  it("keeps selectGatewayTestCandidate's membership exactly and reports the version of its order", () => {
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(list.order_version).toBe(GATEWAY_CANDIDATE_ORDER_VERSION);
    expect(GATEWAY_CANDIDATE_ORDER_VERSION).toBe(1);
    expect(GATEWAY_RULE_VERSION).toBe(2);
    expect(new Set(ids(list.candidates))).toEqual(new Set(mixedCatalogue.filter(previousMembership).map((p) => p.id)));
    expect(ids(list.candidates)).not.toContain("508");
    expect(list.candidates.map((entry) => entry.rank)).toEqual(list.candidates.map((_, index) => index + 1));
  });

  it("orders by the existing comparator wherever it decides, unchanged", () => {
    const list = listGatewayTestCandidates(mixedCatalogue);
    const comparatorOrder = mixedCatalogue.filter(previousMembership).sort(compareProductsForTest).map((p) => p.id);
    expect(ids(list.candidates)).toEqual(comparatorOrder);
  });

  it("does not change roles, scores, readiness or confidence: it returns the products it was given", () => {
    const before = JSON.stringify(mixedCatalogue);
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(JSON.stringify(mixedCatalogue)).toBe(before);
    for (const entry of [...list.candidates, ...list.held]) expect(mixedCatalogue).toContain(entry.product);
  });

  it("separates planning_candidate from review, and never invents readiness for a product without a decision", () => {
    const list = listGatewayTestCandidates(mixedCatalogue);
    const readiness = Object.fromEntries(list.candidates.map((entry) => [entry.product.id, entry.readiness]));
    expect(readiness).toEqual({ "501": "planning_candidate", "502": "planning_candidate", "503": "review", "504": "planning_candidate", "510": null });
  });

  it("reports held Gateway and emerging-Gateway products with every reason, and nothing else", () => {
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(Object.fromEntries(list.held.map((entry) => [entry.product.id, entry.reasons]))).toEqual({
      "505": ["out_of_stock", "readiness_hold"],
      "506": ["readiness_hold"],
      "507": ["out_of_stock"],
    });
    // A held product that is neither a Gateway nor an emerging Gateway (509) is in neither list.
    expect([...ids(list.candidates), ...ids(list.held)]).not.toContain("509");
  });

  it("breaks exact ties by product ID, numerically, whatever the input order", () => {
    const tied = ["10", "2", "33", "4"].map((id) => product(id));
    expect(ids(listGatewayTestCandidates(tied).candidates)).toEqual(["2", "4", "10", "33"]);
    expect(ids(listGatewayTestCandidates([...tied].reverse()).candidates)).toEqual(["2", "4", "10", "33"]);
    expect(selectGatewayTestCandidate(tied)?.id).toBe("2");
    expect(selectGatewayTestCandidate([...tied].reverse())?.id).toBe("2");
  });

  it("gives the same order for every rotation and the reversal of the input", () => {
    const expected = listGatewayTestCandidates(mixedCatalogue);
    const rotations = mixedCatalogue.map((_, k) => [...mixedCatalogue.slice(k), ...mixedCatalogue.slice(0, k)]);
    for (const input of [...rotations, [...mixedCatalogue].reverse()]) {
      const list = listGatewayTestCandidates(input);
      expect(ids(list.candidates)).toEqual(ids(expected.candidates));
      expect(ids(list.held)).toEqual(ids(expected.held));
    }
  });

  it("is deterministic even where the comparator cannot separate products consistently (an election score on one side only)", () => {
    const set = [
      product("7", { revenue: 10 }, { election_score: score(90) }),
      product("8", { revenue: 500 }, { election_score: undefined, follow_up_60d: { eligible_first_order_buyers: 0, buyers_with_another_order: 0, repeat_rate: null } }),
      product("9", { revenue: 900 }, { election_score: score(20) }),
    ];
    const orders = [set, [...set].reverse(), [set[1], set[0], set[2]], [set[2], set[0], set[1]]].map((input) => ids(listGatewayTestCandidates(input).candidates));
    for (const order of orders) expect(order).toEqual(orders[0]);
  });

  it("keeps every digit of IDs above Number.MAX_SAFE_INTEGER", () => {
    // Both strings become the same Number: 9007199254740993 cannot be represented and rounds to ...992.
    expect(Number("9007199254740993")).toBe(Number("9007199254740992"));
    const big = [product("9007199254740993"), product("9007199254740992"), product("90071992547409931")];
    const expected = ["9007199254740992", "9007199254740993", "90071992547409931"];
    expect(ids(listGatewayTestCandidates(big).candidates)).toEqual(expected);
    expect(ids(listGatewayTestCandidates([...big].reverse()).candidates)).toEqual(expected);
    expect(compareProductIds("9007199254740993", "9007199254740992")).toBeGreaterThan(0);
    expect(compareProductIds("9007199254740993", "9007199254740993")).toBe(0);
  });

  it("accepts only exact positive integer IDs, and orders anything else after them by its text", () => {
    expect(canonicalProductId("8123456789012")).toBe("8123456789012");
    expect(canonicalProductId(8123456789012)).toBe("8123456789012");
    expect(canonicalProductId(2 ** 53)).toBeNull();
    expect(canonicalProductId("0123")).toBeNull();
    expect(canonicalProductId("gid://shopify/Product/1")).toBeNull();
    expect(canonicalProductId("12.5")).toBeNull();
    expect(canonicalProductId(-3)).toBeNull();
    expect(canonicalProductId(1.5)).toBeNull();
    expect(canonicalProductId(null)).toBeNull();
    expect(compareProductIds("99", "default-product")).toBeLessThan(0);
    expect(compareProductIds(undefined, "default-product")).toBeLessThan(0);
    expect(compareProductIds(12, "12")).toBe(0);
  });

  it("reports a Gateway built by the engine and held for stock with both reasons, as the wrapper's result agrees", () => {
    // The fixture of gateway-decision.test.ts's "keeps a first-order gateway on stock hold" case.
    const asOf = "2026-09-22T00:00:00.000Z";
    const orders = Array.from({ length: 12 }, (_, index) => {
      const customerId = index + 1;
      return [
        {
          id: 100 + customerId,
          customer: { id: customerId },
          created_at: "2026-06-01T12:00:00.000Z",
          line_items: [{ product_id: index < 8 ? 1 : 3 }, ...(index < 2 ? [{ product_id: 2 }] : [])],
        },
        {
          id: 200 + customerId,
          customer: { id: customerId },
          created_at: index === 0 ? "2026-08-15T12:00:00.000Z" : "2026-06-20T12:00:00.000Z",
          line_items: [{ product_id: index === 0 ? 1 : index < 8 ? 2 : 3 }],
        },
      ];
    }).flat();
    const decisions = buildProductDecisions(orders, [
      { id: 1, variants: [{ inventory_quantity: 0 }], unit_cost_coverage: "complete" as const },
      { id: 2, variants: [{ inventory_quantity: 9 }], unit_cost_coverage: "complete" as const },
      { id: 3, variants: [{ inventory_quantity: 9 }, { inventory_quantity: 0 }], unit_cost_coverage: "partial" as const },
    ], { asOf, ingestionComplete: true });
    expect(decisions.get(1)?.role).toBe("Gateway");
    expect(decisions.get(1)?.test_readiness).toBe("hold");
    const products = [1, 2, 3].map((id) => ({ id, in_stock: id !== 1, gateway_classification: decisions.get(id)!.role, product_decision: decisions.get(id)! }));
    const list = listGatewayTestCandidates(products);
    expect(selectGatewayTestCandidate(products)?.id ?? null).toBe(list.candidates[0]?.product.id ?? null);
    expect(list.held.find((entry) => entry.product.id === 1)?.reasons).toEqual(["out_of_stock", "readiness_hold"]);
  });
});

describe("describeGatewaySnapshotCoverage and gatewaySnapshotScope (OT-ONEOFF-01, PR A)", () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }));

  it("reports a snapshot holding every catalogue product it counted as complete", () => {
    const coverage = describeGatewaySnapshotCoverage({
      products: items(150),
      store: { total_products: 150 },
      generated_at: "2026-12-16T10:00:00.000Z",
      data_quality: { ingestion_complete: true },
    });
    expect(coverage).toEqual({
      generated_at: "2026-12-16T10:00:00.000Z",
      snapshot_products: 150,
      catalogue_products: 150,
      status: "complete",
      sync_complete: true,
    });
    expect(gatewaySnapshotScope(coverage)).toBe("the 150 products in your latest store snapshot");
  });

  it("reports a truncated snapshot (the builder's top products only) as partial, with both counts", () => {
    const coverage = describeGatewaySnapshotCoverage({ products: items(1_000), store: { total_products: 2_400 } });
    expect(coverage).toEqual({ generated_at: null, snapshot_products: 1_000, catalogue_products: 2_400, status: "partial", sync_complete: null });
    expect(gatewaySnapshotScope(coverage)).toBe("the 1,000 products in your latest store snapshot (of 2,400 in your catalogue)");
  });

  it("does not guess a catalogue size the snapshot did not record", () => {
    for (const total_products of [undefined, null, Number.NaN, -1, 1.5]) {
      const coverage = describeGatewaySnapshotCoverage({ products: items(1), store: { total_products } });
      expect(coverage).toMatchObject({ catalogue_products: null, status: "unknown" });
      expect(gatewaySnapshotScope(coverage)).toBe("the 1 product in your latest store snapshot (catalogue size not recorded)");
    }
    expect(describeGatewaySnapshotCoverage({})).toMatchObject({ snapshot_products: 0, catalogue_products: null, status: "unknown" });
  });

  it("says when the sync that built the snapshot did not finish", () => {
    const coverage = describeGatewaySnapshotCoverage({ products: items(2), store: { total_products: 2 }, data_quality: { ingestion_complete: false } });
    expect(coverage.sync_complete).toBe(false);
    expect(gatewaySnapshotScope(coverage)).toBe("the 2 products in your latest store snapshot, whose sync did not finish");
  });
});
