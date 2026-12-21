import { describe, expect, it } from "vitest";
import {
  GATEWAY_CANDIDATE_ORDER_VERSION,
  GATEWAY_RULE_VERSION,
  buildProductDecisions,
  canonicalProductId,
  compareProductIds,
  compareProductsForTest,
  describeGatewaySnapshotCoverage,
  gatewayRankScope,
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

/** Every ordering of the given items. */
const permutations = <T,>(items: readonly T[]): T[][] =>
  items.length <= 1 ? [[...items]] : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map((rest) => [item, ...rest]));

/** True when some three products are ordered a before b, b before c and c before a by the comparator. */
const hasCycle = (set: readonly GatewayCandidateInput[]) =>
  permutations(set).some(([a, b, c]) => c !== undefined && compareProductsForTest(a, b) < 0 && compareProductsForTest(b, c) < 0 && compareProductsForTest(c, a) < 0);

/**
 * The old `.sort(compareProductsForTest)` result for each input order of the mixed-score set (see R-OT2 below), as
 * Node's sort produces it: three different answers, and three different top products, for one set of products.
 */
const OLD_ORDERS_BY_INPUT: Record<string, string> = { ABC: "CBA", ACB: "ACB", BAC: "BAC", BCA: "ACB", CAB: "BAC", CBA: "CBA" };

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

  it("matches the old comparator order on a set the comparator orders consistently", () => {
    const members = mixedCatalogue.filter(previousMembership);
    // Consistent here: no three members form a cycle, so the old sort had one answer whatever the input order.
    expect(hasCycle(members)).toBe(false);
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(ids(list.candidates)).toEqual([...members].sort(compareProductsForTest).map((p) => p.id));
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

  describe("a legacy mixed-score set, where the comparator is not a strict weak order (R-OT2)", () => {
    // Every comparator dimension equal except the election score (B has none) and revenue, as in the review's example.
    const A = product("7", { revenue: 10 }, { election_score: score(90) });
    const B = product("8", { revenue: 500 }, { election_score: undefined });
    const C = product("9", { revenue: 900 }, { election_score: score(20) });
    const name = (p: { id?: unknown }) => ({ "7": "A", "8": "B", "9": "C" })[String(p.id)];

    it("forms a cycle: B before A by revenue, C before B by revenue, A before C by election score", () => {
      expect(compareProductsForTest(B, A)).toBeLessThan(0);
      expect(compareProductsForTest(C, B)).toBeLessThan(0);
      expect(compareProductsForTest(A, C)).toBeLessThan(0);
      expect(hasCycle([A, B, C])).toBe(true);
    });

    it("gives one order for all six input permutations, where the old sort's answer depended on the input order", () => {
      const inputs = permutations([A, B, C]);
      expect(inputs).toHaveLength(6);
      const newOrders = inputs.map((input) => ids(listGatewayTestCandidates(input).candidates).map((id) => name({ id })).join(""));
      const oldOrders = inputs.map((input) => [...input].sort(compareProductsForTest).map(name).join(""));
      expect(new Set(newOrders)).toEqual(new Set(["CBA"]));
      expect(new Set(newOrders.map((_, i) => selectGatewayTestCandidate(inputs[i])?.id))).toEqual(new Set(["9"]));
      // The old behaviour: one answer per input order, not one per set (pinned to document the OA-1 impact).
      expect(Object.fromEntries(inputs.map((input, i) => [input.map(name).join(""), oldOrders[i]]))).toEqual(OLD_ORDERS_BY_INPUT);
      expect(new Set(oldOrders).size).toBeGreaterThan(1);
    });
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

describe("describeGatewaySnapshotCoverage (R-OT1)", () => {
  const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: String(i + 1) }));
  type Recorded = {
    catalogue_count: { status: "known"; active_products: number; source: "shopify_count_api" | "mirror_active_count" } | { status: "unavailable" };
    product_read: "complete" | "truncated" | "failed";
    products_evaluated: number;
    snapshot_cap: number;
  };
  const known = (active_products: number, source: "shopify_count_api" | "mirror_active_count" = "shopify_count_api") =>
    ({ status: "known", active_products, source }) as const;
  const unavailable = { status: "unavailable" } as const;
  const snapshot = (products: number, coverage: Partial<Recorded>, ingestion_complete: boolean | undefined = true, total_products = products) => ({
    products: items(products),
    // store.total_products keeps its older meaning; the helper must not read it once provenance is recorded.
    store: { total_products },
    generated_at: "2026-12-21T10:00:00.000Z",
    data_quality: {
      ingestion_complete,
      product_coverage: { catalogue_count: unavailable, product_read: "complete", products_evaluated: products, snapshot_cap: 1_000, ...coverage },
    },
  });

  it("a known count and a complete read: complete, with the count", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(150, { catalogue_count: known(150) }))).toEqual({
      generated_at: "2026-12-21T10:00:00.000Z", snapshot_products: 150, catalogue_products: 150, status: "complete", sync_complete: true, basis: "recorded",
    });
  });

  it("a known count of zero is a count, not a missing one", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(0, { catalogue_count: known(0) }))).toMatchObject({ catalogue_products: 0, status: "complete" });
  });

  it("a failed count is never replaced by the products read: complete only when the read reached the end and the sync finished", () => {
    // total_products here is the fallback (the products read); it is ignored.
    expect(describeGatewaySnapshotCoverage(snapshot(40, { catalogue_count: unavailable }, true, 40))).toMatchObject({ catalogue_products: null, status: "complete" });
    expect(describeGatewaySnapshotCoverage(snapshot(40, { catalogue_count: unavailable }, false, 40))).toMatchObject({ catalogue_products: null, status: "unknown", sync_complete: false });
    expect(describeGatewaySnapshotCoverage(snapshot(0, { catalogue_count: unavailable, product_read: "failed" }, false, 0))).toMatchObject({ status: "unknown" });
  });

  it("a truncated product read is never complete, even with ingestion_complete true and a matching total", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(250, { catalogue_count: known(900), product_read: "truncated" }, true, 900))).toMatchObject({ catalogue_products: 900, status: "partial" });
    expect(describeGatewaySnapshotCoverage(snapshot(250, { catalogue_count: known(250), product_read: "truncated" }, true, 250))).toMatchObject({ status: "partial" });
  });

  it("a failed count and a truncated read together: partial, with no catalogue size", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(250, { catalogue_count: unavailable, product_read: "truncated" }, true, 250))).toMatchObject({ catalogue_products: null, status: "partial" });
  });

  it("products cut by the snapshot cap make it partial", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(1_000, { catalogue_count: known(1_400), products_evaluated: 1_400 }, true, 1_400))).toMatchObject({ catalogue_products: 1_400, status: "partial" });
  });

  it("a failed read with a known positive count is partial", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(0, { catalogue_count: known(12), product_read: "failed" }, false, 12))).toMatchObject({ status: "partial", catalogue_products: 12 });
  });

  it("a mirror count stands for the catalogue only while the import is complete", () => {
    expect(describeGatewaySnapshotCoverage(snapshot(30, { catalogue_count: known(30, "mirror_active_count") }, true))).toMatchObject({ catalogue_products: 30, status: "complete" });
    expect(describeGatewaySnapshotCoverage(snapshot(30, { catalogue_count: known(30, "mirror_active_count") }, false))).toMatchObject({ catalogue_products: null, status: "unknown" });
  });

  it("an older snapshot without provenance is never complete, and its total is never a catalogue size", () => {
    const legacy = (products: number, total_products?: number) => describeGatewaySnapshotCoverage({ products: items(products), store: { total_products }, data_quality: { ingestion_complete: true } });
    expect(legacy(150, 150)).toMatchObject({ basis: "legacy", catalogue_products: null, status: "unknown" });
    expect(legacy(1_000, 2_400)).toMatchObject({ basis: "legacy", catalogue_products: null, status: "partial" });
    expect(legacy(5)).toMatchObject({ basis: "legacy", status: "unknown" });
    expect(describeGatewaySnapshotCoverage({})).toMatchObject({ snapshot_products: 0, catalogue_products: null, status: "unknown", basis: "legacy" });
  });

  it("treats malformed provenance as not recorded", () => {
    for (const product_coverage of [
      { catalogue_count: { status: "known", active_products: -1, source: "shopify_count_api" }, product_read: "complete", products_evaluated: 3, snapshot_cap: 1_000 },
      { catalogue_count: { status: "known", active_products: 3, source: "guess" }, product_read: "complete", products_evaluated: 3, snapshot_cap: 1_000 },
      { catalogue_count: { status: "unavailable" }, product_read: "maybe", products_evaluated: 3, snapshot_cap: 1_000 },
      { catalogue_count: { status: "unavailable" }, product_read: "complete", products_evaluated: 1.5, snapshot_cap: 1_000 },
      "complete",
    ]) {
      expect(describeGatewaySnapshotCoverage({ products: items(3), store: { total_products: 3 }, data_quality: { ingestion_complete: true, product_coverage } })).toMatchObject({ basis: "legacy", status: "unknown" });
    }
  });
});

describe("gatewayRankScope (R-OT3)", () => {
  const coverage = (status: "complete" | "partial" | "unknown", catalogue_products: number | null, snapshot_products = 150, sync_complete: boolean | null = true) =>
    ({ generated_at: null, snapshot_products, catalogue_products, status, sync_complete, basis: "recorded" }) as const;

  it("names the eligible candidates, the snapshot's size and its catalogue coverage", () => {
    const scope = gatewayRankScope({ coverage: coverage("complete", 150), eligibleCandidates: 4, inStockOnly: true });
    expect(scope.sentence).toBe("Ranked first of 4 eligible in-stock Gateway candidates in your latest store snapshot of 150 products (covers your whole active catalogue).");
    expect(scope.top_phrase).toBe("the top-ranked of 4 eligible in-stock Gateway candidates in your latest store snapshot of 150 products (covers your whole active catalogue)");
    expect(scope.eligible_candidates).toBe(4);
  });

  it("says when the snapshot is partial, with or without a catalogue size, and when coverage is unknown", () => {
    expect(gatewayRankScope({ coverage: coverage("partial", 2_400, 1_000), eligibleCandidates: 12, inStockOnly: false }).sentence).toBe(
      "Ranked first of 12 eligible Gateway candidates in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked).",
    );
    expect(gatewayRankScope({ coverage: coverage("partial", null, 250), eligibleCandidates: 2, inStockOnly: true }).snapshot_phrase).toBe(
      "in your latest store snapshot of 250 products (not your whole catalogue; the rest were not ranked)",
    );
    expect(gatewayRankScope({ coverage: coverage("unknown", null, 1), eligibleCandidates: 1, inStockOnly: true }).sentence).toBe(
      "The only eligible in-stock Gateway candidate in your latest store snapshot of 1 product (whether it covers your whole catalogue is unknown).",
    );
  });

  it("says when the sync did not finish, and words zero and one candidate without a rank", () => {
    const unfinished = coverage("unknown", null, 20, false);
    expect(gatewayRankScope({ coverage: unfinished, eligibleCandidates: 0, inStockOnly: false }).sentence).toBe(
      "No eligible Gateway candidate in your latest store snapshot of 20 products (whether it covers your whole catalogue is unknown; built from a sync that did not finish).",
    );
    expect(gatewayRankScope({ coverage: unfinished, eligibleCandidates: 1, inStockOnly: false }).top_phrase).toMatch(/^the only eligible Gateway candidate in your latest store snapshot of 20 products/);
  });

  it("never claims a catalogue-wide rank", () => {
    for (const status of ["complete", "partial", "unknown"] as const) {
      for (const eligibleCandidates of [0, 1, 5]) {
        const scope = gatewayRankScope({ coverage: coverage(status, status === "unknown" ? null : 300, 300), eligibleCandidates, inStockOnly: true });
        for (const text of [scope.sentence, scope.top_phrase, scope.snapshot_phrase]) {
          expect(text).toContain("latest store snapshot");
          expect(text).not.toMatch(/best in your catalogue|#1|across your catalogue/i);
        }
      }
    }
  });
});
