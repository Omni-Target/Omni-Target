import { describe, expect, it } from "vitest";
import { recommendProduct } from "@/modules/economics/recommend";
import { buildScenario, COMPLETE_COSTS, HEALTHY_80, type Scenario } from "@/modules/economics/__fixtures__/scenario";
import { POLICY_V3 } from "@/modules/economics/__fixtures__/policy-v3";
import { QUALITY_FIELDS, type ProductQuality } from "@/modules/quality/rules";
import { budgetHeld, describeBriefAssessment, holdBudgetText, parseBriefAssessment } from "@/lib/brief-assessment";
import { assessmentRecomputes, assessProduct, guidanceAllowed, recordedRecommendationFrom, type AssessmentInputs, type RecordedRecommendation } from "./assessment";
import type { ChannelEvidence } from "./channels";
import type { GeographyEvidence } from "./geography";
import { canonicalJson, decideInterests, interestInputs, type MetaAnswer, type MetaInterest } from "./interests";
import type { MarketServiceability, ShopMarketContext } from "./serviceability";
import { toBriefAssessment } from "./snapshot";

/**
 * Phase 5, task 8: one product assessment under the order of authority, recomputed from its recorded inputs, and the
 * brief's snapshot of it. ILLUSTRATIVE products, orders and Meta answers.
 */
const LIMITS = { ad_test_limit: 1000, ad_max_loss: 600, ad_daily_limit: 50, ad_monthly_limit: 3000, purchase_event_basis: 1 };
const engine = (s: Scenario = HEALTHY_80) => {
  const built = buildScenario({ ...s, inputs: { ...COMPLETE_COSTS, ...LIMITS, ...s.inputs }, policy: POLICY_V3.settings });
  return recommendProduct({ ...built, asOf: "2026-11-24T00:00:00Z", freshness: { inventory: "2026-11-24T00:00:00Z" } });
};
const SERVICED: MarketServiceability = { rules_version: 1, target_country: "NG", status: "serviced", synced_at: null, explanation: "Sold and delivered to NG.",
  checks: { market: { state: "pass", evidence: "Active market Nigeria" }, shipping: { state: "pass", evidence: "Zone Domestic" } } };
const recorded = (patch: Partial<RecordedRecommendation> = {}): RecordedRecommendation =>
  ({ ...recordedRecommendationFrom("run-1", { ...engine(), market: SERVICED })!, ...patch });
const quality: ProductQuality = { calc_version: 1, counts: { present: 0, empty: 0, missing: 0, unavailable: 0, unverified: 0 },
  flags: Object.fromEntries(QUALITY_FIELDS.map((f) => [f, { state: "present", reason: `${f} present` }])) as ProductQuality["flags"] };
const CONTEXT: ShopMarketContext = { shop_country: "NG", markets: [{ name: "Nigeria", status: "ACTIVE", countries: ["NG"] }], zones: [],
  markets_read: true, shipping_read: true, synced_at: null };
const geo: GeographyEvidence = { as_of: "2026-11-30T00:00:00Z", window_days: 365,
  store: { orders: 100, with_country: 100, countries: [{ country: "NG", orders: 86 }, { country: "GB", orders: 14 }], regions: [], cities: [] },
  products: [{ product_id: 1, category_key: null, category: null, product: { orders: 40, with_country: 40, countries: [{ country: "NG", orders: 40 }],
    regions: [{ country: "NG", province: "Lagos", orders: 25 }], cities: [{ country: "NG", city: "Lagos", orders: 22 }, { country: "NG", city: "Abuja", orders: 9 }] } }] };
const channels: ChannelEvidence = { as_of: "2026-11-30T00:00:00Z", window_days: 365,
  store: { orders: 40, journey_known: 30, groups: [{ referrer_host: "www.google.com", utm_source: null, utm_medium: null, visit_source: null, source_name: "web",
    journey_known: true, orders: 30, first_orders: 20 }] },
  products: [{ product_id: 1, channels: { orders: 40, journey_known: 30, groups: [{ referrer_host: "www.google.com", utm_source: null, utm_medium: null,
    visit_source: null, source_name: "web", journey_known: true, orders: 30, first_orders: 20 }] } }] };
const SNOWBOARD: MetaInterest = { id: "6003071930229", name: "Snowboard", path: ["Interests", "Snowboard"], topic: "Sports and outdoors",
  disambiguation_category: null, audience_size_lower_bound: 8_879_634, audience_size_upper_bound: 10_442_450, audience_size: null };
const interestIn = interestInputs({ product_id: 1, title: "Freeride Snowboard", product_type: "Snowboards", vendor: null, category: null, status: "active",
  is_gift_card: false, price: 600, specifications: [] }, 500);
const answers: MetaAnswer[] = interestIn.seeds.map((s): MetaAnswer => ({ request: { kind: "search", q: s.term }, api_version: "v25.0", answered_at: "2026-11-30T09:00:00.000Z",
  ok: true, http_status: 200, error: null, data: s.term === "Snowboards" ? [SNOWBOARD] : [] }))
  .concat([{ request: { kind: "suggestion", interest_list: ["Snowboard"] }, api_version: "v25.0", answered_at: "2026-11-30T09:00:00.000Z", ok: true,
    http_status: 200, error: null, data: [] }]);
const inputs = (patch: Partial<AssessmentInputs> = {}): AssessmentInputs => ({
  version: 3, product_id: 1, assessed_at: "2026-11-30T10:00:00.000Z", recommendation: recorded(),
  readiness: { product: { product_id: 1, status: "active", online_store_url: "https://shop.example/products/board" }, storefront: "open", quality,
    policies: [{ type: "REFUND_POLICY", title: "Refund policy" }], tracking: { meta_connected: true, pixel_set: true } },
  geography: { evidence: geo, context: CONTEXT, requires_shipping: true }, channels,
  interests: { inputs: interestIn, research: { id: "research-1", output: decideInterests(interestIn, answers), researched_at: "2026-11-30T09:00:00.000Z", token_kind: "app" },
    unavailable: null },
  ...patch });

describe("the product assessment", () => {
  it("quotes the verdict and market, and gives located, measured and verified guidance for a product the economics allows to test", () => {
    const a = assessProduct(inputs());
    expect(a).toMatchObject({ version: 3, product_id: 1, economics_run_id: "run-1", interest_research_id: "research-1", verdict: recorded().verdict,
      market: SERVICED, readiness: { status: "READY", holds_budget: false },
      rules: { assessment: 3, serviceability: 1, readiness: 4, geography: 1, channels: 1, interests: 1 } });
    expect(guidanceAllowed(recorded())).toBe(true);
    expect(a.guidance.given).toBe(true);
    expect(a.guidance.geography).toMatchObject({ scope: "product", scope_orders: 40, target_country: "NG",
      cities: [{ name: "Lagos", orders: 22 }, { name: "Abuja", orders: 9 }] });
    expect(a.guidance.channels).toMatchObject({ status: "measured", channels: [{ channel: "google", status: "supported" }], meta: { status: "absent" } });
    expect(a.guidance.interests).toMatchObject({ status: "verified", interests: [{ meta_id: "6003071930229", api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z" }] });
  });

  it("gives no guidance, and is not ready, for a product that may not be advertised; the verdict is quoted unchanged", () => {
    for (const [verdict, reason] of [["INSUFFICIENT_DATA", "PRICE_UNKNOWN"], ["BLOCKED", "OUT_OF_STOCK"]] as const) {
      const a = assessProduct(inputs({ recommendation: recorded({ verdict, reasons: [reason] }) }));
      expect(a).toMatchObject({ verdict, interest_research_id: null, readiness: { status: "NOT_READY" },
        guidance: { given: false, geography: null, channels: null, interests: null } });
      expect(a.guidance.reason).toMatch(new RegExp(`economics engine says ${verdict.replace(/_/g, " ")}`));
    }
  });

  it("a product whose costs are not known yet gets the same guidance, and needs attention; an assessment recorded before that reads as it did", () => {
    const newMerchant = inputs({ recommendation: recorded({ verdict: "INSUFFICIENT_DATA", reasons: ["UNIT_COST_MISSING", "PAYMENT_FEES_MISSING"] }) });
    const a = assessProduct(newMerchant);
    expect(a).toMatchObject({ verdict: "INSUFFICIENT_DATA", readiness: { status: "NEEDS_ATTENTION", holds_budget: false }, guidance: { given: true, geography: { scope: "product" } } });
    const before = { ...newMerchant, version: 1 };
    const old = assessProduct(before);
    expect(old).toMatchObject({ version: 1, rules: { assessment: 1, readiness: 2 }, readiness: { status: "NOT_READY", holds_budget: true }, guidance: { given: false } });
    expect(assessmentRecomputes({ inputs: before, output: old })).toBe(true);
    // The brief's snapshot keeps the guidance, and holds an amount only for what really blocks.
    const brief = parseBriefAssessment(JSON.parse(JSON.stringify(toBriefAssessment(a, "a-1"))))!;
    expect(brief.guidance!.given).toBe(true);
    expect(budgetHeld(brief)).toBe(false);
    expect(budgetHeld(toBriefAssessment(old, "a-0"))).toBe(false);   // a brief saved then showed no amount, and still reads as it did
    const pageless = assessProduct({ ...newMerchant, readiness: { ...newMerchant.readiness, product: { product_id: 1, status: "active", online_store_url: null } } });
    expect(budgetHeld(toBriefAssessment(pageless, "a-2"))).toBe(true);
  });

  it("a product that is expected to lose money gets the same guidance, and its brief says so; recorded before that, it reads as it did", () => {
    const losing = inputs({ recommendation: recorded({ verdict: "DO_NOT_LAUNCH", reasons: ["NEGATIVE_CONTRIBUTION_MARGIN"] }) });
    const a = assessProduct(losing);
    expect(a).toMatchObject({ verdict: "DO_NOT_LAUNCH", readiness: { status: "NEEDS_ATTENTION", holds_budget: false }, guidance: { given: true } });
    const brief = parseBriefAssessment(JSON.parse(JSON.stringify(toBriefAssessment(a, "a-1"))))!;
    expect(brief.guidance!.given).toBe(true);
    expect(describeBriefAssessment(brief).readiness).toMatchObject({ label: "Can be advertised, but likely to lose money" });
    const old = assessProduct({ ...losing, version: 1 });
    expect(old).toMatchObject({ readiness: { status: "NOT_READY" }, guidance: { given: false } });
    expect(describeBriefAssessment(toBriefAssessment(old, "a-0")).readiness).toMatchObject({ label: "Not ready to advertise" });
  });

  it("holds the budget for a product without a page, without touching the verdict", () => {
    const base = inputs();
    const a = assessProduct({ ...base, readiness: { ...base.readiness, product: { product_id: 1, status: "active", online_store_url: null } } });
    expect(a).toMatchObject({ verdict: recorded().verdict, readiness: { status: "NOT_READY", holds_budget: true }, guidance: { given: true } });
  });

  it("never changes the verdict, gives guidance only to products that may be advertised, and recomputes from what is stored (seeded random inputs)", () => {
    let state = 11;
    const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)];
    for (let run = 0; run < 300; run++) {
      const verdict = pick(["GO", "PILOT", "DO_NOT_LAUNCH", "INSUFFICIENT_DATA", "BLOCKED"] as const);
      const market = pick([SERVICED, { ...SERVICED, status: "not_serviced" as const }, { ...SERVICED, status: "unknown" as const }, null]);
      const reasons = pick([["UNIT_COST_MISSING"], ["PRICE_UNKNOWN"]]);
      const base = inputs();
      const drawn: AssessmentInputs = { ...base, recommendation: recorded({ verdict, market, reasons }), version: pick([1, 2, 3]),
        readiness: { ...base.readiness, product: { product_id: 1, status: pick(["active", "draft"]), online_store_url: pick(["https://x/p", null]) },
          storefront: pick(["open", "password", "unknown", undefined]), tracking: { meta_connected: pick([true, false, null]), pixel_set: pick([true, false, null]) } },
        interests: rand() < 0.3 ? null : base.interests, channels: rand() < 0.3 ? null : base.channels };
      const a = assessProduct(drawn);
      expect(a.verdict).toBe(verdict);
      expect(a.guidance.given).toBe(drawn.version === 1 ? verdict === "GO" || verdict === "PILOT" : verdict !== "BLOCKED" && !(verdict === "INSUFFICIENT_DATA" && reasons[0] === "PRICE_UNKNOWN"));
      if (!a.guidance.given) expect(a.readiness.status).toBe("NOT_READY");
      expect(a.readiness.holds_budget).toBe(a.readiness.status === "NOT_READY");
      // A page shoppers cannot open is never READY, and only this version says so.
      if (a.readiness.launch) expect([a.version, a.readiness.status]).toEqual([3, "NEEDS_ATTENTION"]);
      if (a.version === 3 && a.readiness.status === "READY") expect(drawn.readiness.storefront).toBe("open");
      // Stored as jsonb returns it (keys reordered), it recomputes exactly.
      expect(assessmentRecomputes(JSON.parse(canonicalJson({ inputs: drawn, output: a })))).toBe(true);
    }
  });

  it("reads the recorded recommendation's quoted fields, and nothing else", () => {
    const r = recordedRecommendationFrom("run-9", { verdict: "PILOT", reasons: ["A", 3], notes: ["INVENTORY_LIMITED"], economics: { purchase_event_basis: "x", lines: {} },
      budget: { inventory: { units_for_ads: 12, sellable_units: 40 }, test_budget: 500 }, market: SERVICED });
    expect(r).toEqual({ run_id: "run-9", verdict: "PILOT", reasons: ["A"], notes: ["INVENTORY_LIMITED"], economics: {}, budget: { inventory: { units_for_ads: 12 } },
      market: SERVICED });
    expect(recordedRecommendationFrom("run-9", { verdict: "MAYBE" })).toBeNull();
  });
});

describe("the brief's assessment snapshot", () => {
  const snapshot = toBriefAssessment(assessProduct(inputs()), "assessment-1");

  it("round-trips through strict parsing, and drops what is malformed", () => {
    expect(parseBriefAssessment(JSON.parse(JSON.stringify(snapshot)))).toEqual(snapshot);
    const tampered = JSON.parse(JSON.stringify(snapshot));
    tampered.guidance.interests.interests.push({ name: "Online shopping", display_name: "Online shopping", api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z" });
    tampered.guidance.interests.interests[0].verified_at = "not a date";
    expect(parseBriefAssessment(tampered)!.guidance!.interests!.interests).toEqual([]);   // no Meta ID or no verification time: not an interest
    expect(parseBriefAssessment({ ...snapshot, verdict: "MAYBE" })).toBeNull();
    expect(parseBriefAssessment({ ...snapshot, verdict: "BLOCKED" })!.guidance!.given).toBe(false);
    expect(parseBriefAssessment({ version: 1, status: "unavailable", unavailable_reason: "nope" })).toEqual({ version: 1, status: "unavailable", unavailable_reason: "assessment_error" });
  });

  it("words readiness, located buyers, channels and verified interests with their evidence", () => {
    const t = describeBriefAssessment(snapshot);
    expect(t.readiness).toMatchObject({ status: "READY", label: "Ready to advertise" });
    expect(t.locations).toMatchObject({ heading: "Where buyers are in Nigeria", places: ["Lagos · 22 orders (55%)", "Abuja · 9 orders (23%)"] });
    expect(t.locations!.explanation).toMatch(/^From 40 of the product's own paid orders/);
    expect(t.cross_border).toEqual([]);
    expect(t.channels!.lines[0]).toMatch(/^Google \(search and YouTube\): 100% of orders with a recorded visit \(30\), sells the product/);
    expect(t.interests!.lines).toEqual([`Snowboard (Meta ID 6003071930229; 8,879,634–10,442,450 people): matches the product type "Snowboards"; confirmed 2026-11-30, Marketing API v25.0`]);
    expect(t.interests!.explanation).toMatch(/Advantage\+ audience/);
    expect(JSON.stringify(t)).not.toMatch(/online shopping/i);
  });

  it("says why there is no guidance or no assessment", () => {
    const blocked = describeBriefAssessment(toBriefAssessment(assessProduct(inputs({ recommendation: recorded({ verdict: "BLOCKED" }) })), "a"));
    expect(blocked).toMatchObject({ available: true, locations: null, channels: null, interests: null, readiness: { status: "NOT_READY" } });
    expect(blocked.note).toMatch(/no locations, channels or interests are suggested/);
    expect(describeBriefAssessment({ version: 1, status: "unavailable", unavailable_reason: "product_not_identified" }))
      .toMatchObject({ available: false, readiness: null, note: expect.stringMatching(/not linked to a product/) });
  });

  it("holds the displayed budget only when something other than the economics makes a product not ready", () => {
    const budget = { heading: "Pilot: up to ₦500 over 14 days", daily: "Up to ₦35/day", total: "₦500 maximum over 14 days", duration: "14-day test", explanation: "x", verdict: "PILOT" };
    const base = inputs();
    const notReady = toBriefAssessment(assessProduct({ ...base, readiness: { ...base.readiness, product: { product_id: 1, status: "draft", online_store_url: null } } }), "a");
    expect(budgetHeld(notReady)).toBe(true);
    expect(holdBudgetText(budget, notReady)).toMatchObject({ heading: "Budget held: not ready to advertise", daily: "Held", total: "Held", verdict: "PILOT" });
    expect(holdBudgetText(budget, notReady).explanation).toMatch(/^Product page: The product is not active in Shopify\. No amount is shown until this is fixed/);
    expect(holdBudgetText(budget, snapshot)).toBe(budget);
    const blocked = toBriefAssessment(assessProduct(inputs({ recommendation: recorded({ verdict: "BLOCKED" }) })), "a");
    expect(budgetHeld(blocked)).toBe(false);   // the economics already shows no amount, with its own reasons
    expect(holdBudgetText(budget, null)).toBe(budget);
  });
});
