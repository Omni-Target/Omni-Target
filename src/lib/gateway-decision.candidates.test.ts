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
  orderByPairwisePreference,
  selectGatewayTestCandidate,
  type GatewayCandidateInput,
  type GatewaySnapshotCoverage,
  type GatewayTestCandidateList,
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
/** A product whose ID is not a decimal string (a number, or nothing), for the identity tests. */
const withId = (id: unknown, overrides: Partial<Product> = {}) => ({ ...product("1", overrides), id }) as unknown as Product;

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

/** Every rotation of the given items, and its reversal. */
const rotationsAndReversal = <T,>(items: readonly T[]): T[][] => [
  ...items.map((_, k) => [...items.slice(k), ...items.slice(0, k)]),
  [...items].reverse(),
];

/** A seeded shuffle (mulberry32), so the random permutations are the same on every run. */
const shuffles = <T,>(items: readonly T[], count: number, seed: number): T[][] => {
  let state = seed >>> 0;
  const random = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  return Array.from({ length: count }, () => {
    const copy = [...items];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  });
};

/** True when some three products are ordered a before b, b before c and c before a by the comparator. */
const hasCycle = (set: readonly GatewayCandidateInput[]) =>
  permutations(set).some(([a, b, c]) => c !== undefined && compareProductsForTest(a, b) < 0 && compareProductsForTest(b, c) < 0 && compareProductsForTest(c, a) < 0);

/**
 * Checks the procedure's guarantee on a ranked list: for every two candidates in different fallback groups, the earlier
 * one is not the one the comparator consistently prefers less, and an exact tie is in product-ID order.
 */
const keepsPreferences = (list: GatewayTestCandidateList<Product>) => {
  const group = new Map<string, number>();
  list.order.product_id_groups.forEach((members, index) => members.forEach((id) => group.set(id, index)));
  const entries = list.candidates;
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const a = entries[i].product;
      const b = entries[j].product;
      const sameGroup = group.has(a.id) && group.get(a.id) === group.get(b.id);
      if (sameGroup) {
        expect(compareProductIds(a.id, b.id)).toBeLessThan(0);
        continue;
      }
      const forward = compareProductsForTest(a, b);
      const backward = compareProductsForTest(b, a);
      expect(forward > 0 && backward < 0).toBe(false);
      if (forward === 0 && backward === 0) expect(compareProductIds(a.id, b.id)).toBeLessThan(0);
    }
  }
};

/**
 * The old `.sort(compareProductsForTest)` result for each input order of the mixed-score set (see R-OT2 below), as
 * Node's sort produced it: three different answers, and three different top products, for one set of products.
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

// The review's mixed-score example: every comparator dimension equal except the election score (B has none) and revenue.
const A = product("7", { revenue: 10 }, { election_score: score(90) });
const B = product("8", { revenue: 500 }, { election_score: undefined });
const C = product("9", { revenue: 900 }, { election_score: score(20) });
const letter = (p: { id?: unknown }) => ({ "7": "A", "8": "B", "9": "C" })[String(p.id)];
// Around the cycle: D and F (an exact tie) beat all three, E loses to all three.
const D = product("3", { revenue: 1_000 }, { election_score: score(95) });
const F = product("12", { revenue: 1_000 }, { election_score: score(95) });
const E = product("2", { revenue: 1 }, { election_score: score(5) });

describe("listGatewayTestCandidates (OT-ONEOFF-01, PR A)", () => {
  it("keeps selectGatewayTestCandidate's membership exactly and reports the version of its order", () => {
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(list.order_version).toBe(GATEWAY_CANDIDATE_ORDER_VERSION);
    expect(GATEWAY_CANDIDATE_ORDER_VERSION).toBe(1);
    expect(GATEWAY_RULE_VERSION).toBe(2);
    expect(list.status).toBe("ranked");
    expect(list.unranked).toEqual([]);
    expect(new Set(ids(list.candidates))).toEqual(new Set(mixedCatalogue.filter(previousMembership).map((p) => p.id)));
    expect(ids(list.candidates)).not.toContain("508");
    expect(list.candidates.map((entry) => entry.rank)).toEqual(list.candidates.map((_, index) => index + 1));
  });

  it("keeps the comparator's order on a set it orders consistently: every pairwise preference, ties by product ID", () => {
    const members = mixedCatalogue.filter(previousMembership);
    // Consistent here: no three members form a cycle, so the old sort had one answer whatever the input order.
    expect(hasCycle(members)).toBe(false);
    const list = listGatewayTestCandidates(mixedCatalogue);
    expect(ids(list.candidates)).toEqual([...members].sort((a, b) => compareProductsForTest(a, b) || compareProductIds(a.id, b.id)).map((p) => p.id));
    expect(list.order).toEqual({ exact_ties: 0, contradictions: 0, product_id_groups: [] });
    expect(list.candidates.every((entry) => entry.order_basis === "comparator")).toBe(true);
    keepsPreferences(list);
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
    for (const input of permutations(tied)) {
      const list = listGatewayTestCandidates(input);
      expect(ids(list.candidates)).toEqual(["2", "4", "10", "33"]);
      expect(list.order).toEqual({ exact_ties: 6, contradictions: 0, product_id_groups: [] });
      expect(selectGatewayTestCandidate(input)?.id).toBe("2");
    }
  });

  it("gives the same candidates and held order for every rotation, the reversal and random permutations of the input", () => {
    const expected = listGatewayTestCandidates(mixedCatalogue);
    for (const input of [...rotationsAndReversal(mixedCatalogue), ...shuffles(mixedCatalogue, 50, 108)]) {
      const list = listGatewayTestCandidates(input);
      expect(ids(list.candidates)).toEqual(ids(expected.candidates));
      expect(ids(list.held)).toEqual(ids(expected.held));
    }
  });

  describe("a legacy mixed-score set, where the comparator is not a strict weak order (R-OT2)", () => {
    it("forms a cycle: B before A by revenue, C before B by revenue, A before C by election score", () => {
      expect(compareProductsForTest(B, A)).toBeLessThan(0);
      expect(compareProductsForTest(C, B)).toBeLessThan(0);
      expect(compareProductsForTest(A, C)).toBeLessThan(0);
      expect(hasCycle([A, B, C])).toBe(true);
    });

    it("falls back to product-ID order for the cycle: A, B, C for all six input permutations, where the old sort's answer depended on the input", () => {
      const inputs = permutations([A, B, C]);
      expect(inputs).toHaveLength(6);
      for (const input of inputs) {
        const list = listGatewayTestCandidates(input);
        expect(ids(list.candidates).map((id) => letter({ id })).join("")).toBe("ABC");
        expect(list.candidates.map((entry) => entry.order_basis)).toEqual(["product_id", "product_id", "product_id"]);
        expect(list.order).toEqual({ exact_ties: 0, contradictions: 0, product_id_groups: [["7", "8", "9"]] });
        expect(selectGatewayTestCandidate(input)?.id).toBe("7");
      }
      // The old behaviour: one answer per input order, not one per set (pinned to document the OA-1 impact). The new
      // order matches none of them, and its top product (A) was the old top for two of the six input orders.
      const oldOrders = Object.fromEntries(inputs.map((input) => [input.map(letter).join(""), [...input].sort(compareProductsForTest).map(letter).join("")]));
      expect(oldOrders).toEqual(OLD_ORDERS_BY_INPUT);
      expect(Object.values(oldOrders)).not.toContain("ABC");
      expect(Object.values(oldOrders).filter((order) => order.startsWith("A"))).toHaveLength(2);
    });

    it("keeps every preference outside the cycle: D and F (tied) first, the cycle by ID, E last, for all 720 permutations", () => {
      const set = [A, B, C, D, E, F];
      const inputs = permutations(set);
      expect(inputs).toHaveLength(720);
      for (const input of inputs) {
        const list = listGatewayTestCandidates(input);
        expect(ids(list.candidates)).toEqual(["3", "12", "7", "8", "9", "2"]);
        expect(list.candidates.map((entry) => entry.order_basis)).toEqual(["comparator", "comparator", "product_id", "product_id", "product_id", "comparator"]);
        expect(list.order).toEqual({ exact_ties: 1, contradictions: 0, product_id_groups: [["7", "8", "9"]] });
      }
      keepsPreferences(listGatewayTestCandidates(set));
    });

    it("gives one order for a larger mixed-score set under rotation, reversal and random permutations, and keeps every preference across groups", () => {
      const large = Array.from({ length: 40 }, (_, i) =>
        product(String(1_000 + i), { revenue: (i * 53) % 1_000 }, { election_score: i % 3 === 0 ? undefined : score((i * 37) % 97) }),
      );
      const expected = listGatewayTestCandidates(large);
      expect(expected.order.product_id_groups.length).toBeGreaterThan(0);
      for (const input of [...rotationsAndReversal(large), ...shuffles(large, 100, 2026)]) {
        expect(ids(listGatewayTestCandidates(input).candidates)).toEqual(ids(expected.candidates));
      }
      keepsPreferences(expected);
    });
  });

  it("detects a contradiction from the real comparator (a NaN revenue) and orders that pair by product ID", () => {
    const X = product("21", { revenue: Number.NaN });
    const Y = product("20");
    const Z = product("19", {}, { election_score: score(99) });
    expect(Number.isNaN(compareProductsForTest(X, Y))).toBe(true);
    expect(Number.isNaN(compareProductsForTest(Y, X))).toBe(true);
    for (const input of permutations([X, Y, Z])) {
      const list = listGatewayTestCandidates(input);
      expect(ids(list.candidates)).toEqual(["19", "20", "21"]);
      expect(list.order).toEqual({ exact_ties: 0, contradictions: 1, product_id_groups: [["20", "21"]] });
      expect(list.candidates.map((entry) => entry.order_basis)).toEqual(["comparator", "product_id", "product_id"]);
    }
  });

  it("keeps every digit of IDs above Number.MAX_SAFE_INTEGER", () => {
    // Both strings become the same Number: 9007199254740993 cannot be represented and rounds to ...992.
    expect(Number("9007199254740993")).toBe(Number("9007199254740992"));
    const big = [product("9007199254740993"), product("9007199254740992"), product("90071992547409931")];
    for (const input of permutations(big)) {
      const list = listGatewayTestCandidates(input);
      expect(list.status).toBe("ranked");
      expect(ids(list.candidates)).toEqual(["9007199254740992", "9007199254740993", "90071992547409931"]);
    }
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

  describe("product identity: invalid or shared IDs rank nothing, and report every member", () => {
    const unrankedIds = (list: GatewayTestCandidateList<Product>) => list.unranked.map((entry) => [entry.product, entry.identity_problem, entry.reasons]);

    it("a shared ID: no candidate, no top, every Gateway member reported with its problem, the same for every input order", () => {
      const first = product("5");
      const second = product("5", { revenue: 2 });
      const other = product("6");
      const heldOne = product("7", { in_stock: false });
      const set = [first, second, other, heldOne];
      const expected = listGatewayTestCandidates(set);
      expect(expected.status).toBe("identity_invalid");
      expect(expected.candidates).toEqual([]);
      expect(expected.held).toEqual([]);
      expect(expected.order).toEqual({ exact_ties: 0, contradictions: 0, product_id_groups: [] });
      expect(selectGatewayTestCandidate(set)).toBeNull();
      // Membership is not changed to hide the problem: every Gateway member is reported, held ones with their reasons.
      expect(new Set(expected.unranked.map((entry) => entry.product))).toEqual(new Set(set));
      expect(expected.unranked.map((entry) => [entry.product.id, entry.identity_problem, entry.reasons])).toEqual([
        ["5", "duplicate_id", []],
        ["5", "duplicate_id", []],
        ["6", null, []],
        ["7", null, ["out_of_stock"]],
      ]);
      for (const input of permutations(set)) expect(unrankedIds(listGatewayTestCandidates(input))).toEqual(unrankedIds(expected));
    });

    it("a shared ID with a product that is not a Gateway, or the same ID as a number and a string, is a duplicate", () => {
      const gateway = product("40");
      const other = product("40", { gateway_classification: "Consideration" }, { role: "Consideration" });
      const list = listGatewayTestCandidates([gateway, other]);
      expect(list.status).toBe("identity_invalid");
      expect(list.unranked.map((entry) => [entry.product, entry.identity_problem])).toEqual([[gateway, "duplicate_id"]]);
      expect(listGatewayTestCandidates([product("20"), withId(20)]).unranked.map((entry) => entry.identity_problem)).toEqual(["duplicate_id", "duplicate_id"]);
    });

    it("invalid IDs (a GID, leading zeros, empty, missing, an unsafe number) rank nothing, the same for every input order", () => {
      const set = [
        withId("gid://shopify/Product/1"),
        withId("007"),
        withId(""),
        withId(undefined, { revenue: 3 }),
        withId(2 ** 53 + 2),
        product("8"),
      ];
      const expected = listGatewayTestCandidates(set);
      expect(expected.status).toBe("identity_invalid");
      expect(expected.unranked.map((entry) => entry.identity_problem)).toEqual([null, "invalid_id", "invalid_id", "invalid_id", "invalid_id", "invalid_id"]);
      expect(selectGatewayTestCandidate(set)).toBeNull();
      for (const input of permutations(set)) expect(unrankedIds(listGatewayTestCandidates(input))).toEqual(unrankedIds(expected));
    });

    it("a problem on a held product alone also ranks nothing: every product the list reports must be identifiable", () => {
      const list = listGatewayTestCandidates([product("1"), product("2", { in_stock: false }), product("2", { in_stock: false, revenue: 5 })]);
      expect(list.status).toBe("identity_invalid");
      expect(list.unranked.map((entry) => entry.identity_problem)).toEqual([null, "duplicate_id", "duplicate_id"]);
    });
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

describe("orderByPairwisePreference (the procedure, with injected comparators)", () => {
  type Item = { id: string; value: number };
  const items: Item[] = [
    { id: "30", value: 2 },
    { id: "4", value: 9 },
    { id: "100", value: 2 },
    { id: "17", value: 5 },
    { id: "9", value: 9 },
  ];
  const idOf = (item: Item) => item.id;
  const order = (input: readonly Item[], compare: (a: Item, b: Item) => number) => orderByPairwisePreference(input, compare, idOf);

  it("equals sorting by a consistent comparator with the product ID last, for every permutation, in n(n − 1) comparisons", () => {
    const byValue = (a: Item, b: Item) => b.value - a.value;
    for (const input of permutations(items)) {
      let calls = 0;
      const result = order(input, (a, b) => (calls++, byValue(a, b)));
      expect(result.items.map(idOf)).toEqual(["4", "9", "17", "30", "100"]);
      expect(result.exact_ties).toBe(2);
      expect(result.product_id_groups).toEqual([]);
      expect(calls).toBe(items.length * (items.length - 1));
    }
  });

  it("treats a comparator that prefers both sides, or 0 one way only, as a contradiction and orders those items by ID", () => {
    const bothPreferred = order(items, () => -1);
    expect(bothPreferred.items.map(idOf)).toEqual(["4", "9", "17", "30", "100"]);
    expect(bothPreferred.contradictions).toBe(10);
    expect(bothPreferred.product_id_groups.map((group) => group.map(idOf))).toEqual([["4", "9", "17", "30", "100"]]);
    const zeroOneWay = (a: Item, b: Item) => (compareProductIds(a.id, b.id) < 0 ? 0 : -1);
    for (const input of permutations(items)) {
      const result = order(input, zeroOneWay);
      expect(result.items.map(idOf)).toEqual(["4", "9", "17", "30", "100"]);
      expect(result.by_product_id).toEqual([true, true, true, true, true]);
    }
  });

  it("keeps preferences between groups: a three-product cycle ordered by ID between a consistent winner and loser", () => {
    // 9 beats everything, 100 loses to everything, and 4, 17 and 30 cycle: 4 before 17, 17 before 30, 30 before 4.
    const rank: Record<string, number> = { "9": 0, "100": 99 };
    const cycle: Record<string, string> = { "4": "17", "17": "30", "30": "4" };
    const compare = (a: Item, b: Item) => {
      const ra = rank[a.id] ?? 50;
      const rb = rank[b.id] ?? 50;
      if (ra !== rb) return ra - rb;
      return cycle[a.id] === b.id ? -1 : cycle[b.id] === a.id ? 1 : 0;
    };
    for (const input of permutations(items)) {
      const result = order(input, compare);
      expect(result.items.map(idOf)).toEqual(["9", "4", "17", "30", "100"]);
      expect(result.by_product_id).toEqual([false, true, true, true, false]);
      expect(result.product_id_groups.map((group) => group.map(idOf))).toEqual([["4", "17", "30"]]);
    }
  });

  it("orders nothing and one item without comparing", () => {
    let calls = 0;
    expect(order([], () => (calls++, 0)).items).toEqual([]);
    expect(order([items[0]], () => (calls++, 0)).items).toEqual([items[0]]);
    expect(calls).toBe(0);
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

describe("gatewayRankScope (R-OT3, final wording)", () => {
  const coverage = (status: "complete" | "partial" | "unknown", catalogue_products: number | null, snapshot_products = 150, sync_complete: boolean | null = true): GatewaySnapshotCoverage =>
    ({ generated_at: null, snapshot_products, catalogue_products, status, sync_complete, basis: "recorded" });
  const scopeOf = (products: Product[], cover: GatewaySnapshotCoverage, inputInStockOnly = true) =>
    gatewayRankScope({ coverage: cover, list: listGatewayTestCandidates(products), inputInStockOnly });
  const POLICY = "The rank uses your store's sales and stock data only; it is not a Meta ad-policy check.";

  it("names the in-stock Gateway candidates the rank was taken among, the snapshot's size and its coverage, and that it is not a policy check", () => {
    const scope = scopeOf(["1", "2", "3", "4"].map((id) => product(id)), coverage("complete", 150));
    expect(scope.sentence).toBe(`Ranked first among 4 in-stock Gateway candidates in your latest store snapshot of 150 products (covers your whole active catalogue). ${POLICY}`);
    expect(scope.top_phrase).toBe("ranked first among 4 in-stock Gateway candidates in your latest store snapshot of 150 products (covers your whole active catalogue)");
    expect(scope.position_phrase).toBe("ranks first among the 4 in-stock Gateway candidates");
    expect(scope.candidates).toBe(4);
    expect(scope.readiness_note).toBe("");
  });

  it("reads the candidates' kind from the list it was given, so two pages with different inputs never share a count", () => {
    // The dashboard gives every product; the products page only those marked in stock. A Gateway whose stock is not
    // recorded is a candidate on the first (it is not marked out of stock) and absent from the second.
    const products = [product("1"), product("2"), product("3", { in_stock: undefined })];
    const dashboard = scopeOf(products, coverage("partial", 2_400, 1_000), false);
    const productsPage = scopeOf(products.filter((p) => p.in_stock), coverage("partial", 2_400, 1_000), true);
    expect(dashboard.sentence).toBe(
      `Ranked first among 3 Gateway candidates not marked out of stock in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked). ${POLICY}`,
    );
    expect(productsPage.sentence).toBe(
      `Ranked first among 2 in-stock Gateway candidates in your latest store snapshot of 1,000 products (2,400 active products in your catalogue; the rest were not ranked). ${POLICY}`,
    );
    // Every candidate marked in stock: the dashboard says in-stock too.
    expect(scopeOf([product("1"), product("2")], coverage("complete", 150), false).population).toBe("in-stock Gateway candidates");
  });

  it("discloses a review-first and an unknown readiness separately", () => {
    const review = scopeOf([product("1", {}, { test_readiness: "review", readiness_reasons: ["Elevated return risk"] })], coverage("unknown", null, 1));
    expect(review.sentence).toBe(
      `The only in-stock Gateway candidate in your latest store snapshot of 1 product (whether it covers your whole catalogue is unknown). Its readiness needs review first. ${POLICY}`,
    );
    const unknown = scopeOf([product("1", { product_decision: undefined })], coverage("partial", null, 250));
    expect(unknown.readiness_note).toBe("Its readiness is unknown: this snapshot has no readiness assessment for it.");
    expect(unknown.sentence).toBe(
      `The only in-stock Gateway candidate in your latest store snapshot of 250 products (not your whole catalogue; the rest were not ranked). Its readiness is unknown: this snapshot has no readiness assessment for it. ${POLICY}`,
    );
    expect(unknown.position_phrase).toBe("is the only in-stock Gateway candidate");
  });

  it("says when the top candidate's place came from the product-ID fallback", () => {
    const scope = scopeOf([C, B, A], coverage("complete", 150));
    expect(scope.order_note).toBe("The ranking rules could not order the top 3 against each other, so they are listed by product ID.");
    expect(scope.sentence).toBe(
      `Ranked first among 3 in-stock Gateway candidates in your latest store snapshot of 150 products (covers your whole active catalogue). ${scope.order_note} ${POLICY}`,
    );
    // A cycle below the top is not the top's basis, so nothing is said.
    expect(scopeOf([A, B, C, D], coverage("complete", 150)).order_note).toBe("");
  });

  it("words zero candidates, and a sync that did not finish, without a rank", () => {
    const unfinished = coverage("unknown", null, 20, false);
    expect(scopeOf([], unfinished, true).sentence).toBe(
      "No in-stock Gateway candidates in your latest store snapshot of 20 products (whether it covers your whole catalogue is unknown; built from a sync that did not finish).",
    );
    const none = scopeOf([], unfinished, false);
    expect(none.sentence).toMatch(/^No Gateway candidates in your latest store snapshot of 20 products/);
    expect([none.top_phrase, none.position_phrase, none.policy_note]).toEqual([null, null, ""]);
  });

  it("says a list with an unusable product ID could not be ranked, and ranks nothing", () => {
    const scope = scopeOf([product("5"), product("5", { revenue: 2 }), product("6", { in_stock: false })], coverage("complete", 3, 3));
    expect(scope.sentence).toBe(
      "2 in-stock Gateway candidates in your latest store snapshot of 3 products (covers your whole active catalogue) could not be ranked, because some Gateway product IDs in it are missing, malformed or shared.",
    );
    expect([scope.top_phrase, scope.position_phrase, scope.policy_note, scope.readiness_note]).toEqual([null, null, "", ""]);
  });

  it("never claims a catalogue-wide rank, eligibility, approval or launch readiness", () => {
    const sets = [[], [product("1")], ["1", "2", "3"].map((id) => product(id)), [A, B, C], [product("1", { product_decision: undefined })]];
    for (const status of ["complete", "partial", "unknown"] as const) {
      for (const set of sets) {
        for (const inputInStockOnly of [true, false]) {
          const scope = scopeOf(set, coverage(status, status === "unknown" ? null : 300, 300), inputInStockOnly);
          for (const text of [scope.sentence, scope.top_phrase ?? "", scope.position_phrase ?? "", scope.snapshot_phrase]) {
            expect(text).not.toMatch(/best in your catalogue|#1|across your catalogue|eligible|approved|cleared|launch-ready|ready to launch/i);
          }
          expect(scope.snapshot_phrase).toContain("latest store snapshot");
        }
      }
    }
  });
});
