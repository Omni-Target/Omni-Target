import { describe, expect, it } from "vitest";
import { META_OUTCOMES } from "@/lib/meta-eligibility";
import type { CheckedProduct, MetaRecommendationAnswer, MetaState } from "@/lib/meta-recommendation";
import { gateOf, needsFreshShop, stepsOf } from "./outcomes";
import { addRound, laneOf, stoppedWords } from "./shop-check";

const GO = { verdict: "GO", reasons: [] };
const READY = { status: "READY" as const, blocking_checks: [] as string[] };
const checked = (over: Partial<CheckedProduct>): CheckedProduct => ({ product_id: "1", rank: 1, review_reasons: [], stopped_at: null, economics: GO, readiness: READY, meta: { state: "recommendable" }, ...over });
const lane = (over: Partial<CheckedProduct>, recommended = false) => laneOf(checked(over), { recommended });

describe("one line of the whole-shop check", () => {
  it("calls a product recommended only when the server's own list has it", () => {
    expect(lane({}, true)).toMatchObject({ marks: ["pass", "pass", "pass"], title: "Recommended", action: { go: "brief" } });
    expect(lane({ meta: { state: "recommendable_with_limits" } }, true).title).toBe("Recommended, with conditions");
    const states: MetaState[] = ["recommendable", "recommendable_with_limits", "recommendable_after_review"];
    for (const state of states) expect(JSON.stringify(lane({ meta: { state } }))).not.toMatch(/recommend/i);
    const stops: Array<Partial<CheckedProduct>> = [
      { stopped_at: "economics", economics: { ...GO, verdict: "DO_NOT_LAUNCH" } }, { stopped_at: "readiness", readiness: { ...READY, status: "NOT_READY" } },
      ...(["prohibited", "needs_information", "not_covered", "requirement_outstanding", "limits_not_supported", "not_checked"] as const).map((state) => ({ stopped_at: "policy" as const, meta: { state } })),
    ];
    for (const stop of stops) expect(JSON.stringify(lane(stop))).not.toMatch(/recommend|approved/i);
  });

  it("ends where the product stopped, and never marks what was not checked", () => {
    expect(lane({ stopped_at: "economics", economics: { ...GO, verdict: "DO_NOT_LAUNCH" } }).marks).toEqual(["stop", "none", "none"]);
    expect(lane({ stopped_at: "readiness", readiness: { ...READY, status: "NOT_READY", blocking_checks: ["product_page"] } })).toMatchObject({ marks: ["pass", "stop", "none"], text: "Buyers can’t open its page yet." });
    expect(lane({ stopped_at: "readiness", readiness: null }).marks).toEqual(["pass", "look", "none"]);
    expect(lane({ stopped_at: "policy", meta: { state: "prohibited" } })).toMatchObject({ marks: ["pass", "pass", "stop"], action: { go: "meta" } });
  });

  it("a missing cost is an open question that a brief does not wait for, not a stop", () => {
    const missing = lane({ stopped_at: "economics", economics: { ...GO, verdict: "INSUFFICIENT_DATA", reasons: ["UNIT_COST_MISSING"] } });
    expect(missing).toMatchObject({ marks: ["look", "none", "none"], tone: "look", action: { label: "Add the cost" } });
    expect(missing.text).toContain("You can still write a brief");
    expect(lane({ stopped_at: "economics", economics: { verdict: null, reasons: ["economics_unavailable"] } }).text).toContain("on our side");
  });

  it("says what to look at in the shop before money is spent", () => {
    const one = lane({ readiness: { ...READY, status: "NEEDS_ATTENTION", blocking_checks: ["tracking", "returns"] } }, true);
    expect(one.marks[1]).toBe("look");
    expect(one.text).toContain("your purchase tracking and your refund policy before you spend");
    expect(lane({ review_reasons: ["3 of 5 variants in stock."], meta: { state: "recommendable_after_review" } }).text).toBe("It got through, but some of its options are sold out.");
  });
});

describe("the rounds of a check", () => {
  const round = (ids: number[], over: Partial<MetaRecommendationAnswer> = {}) => ({
    products: ids.map((id) => checked({ product_id: String(id), rank: id })), recommendations: ids.slice(0, 1).map((id) => ({ product_id: String(id), rank: id })),
    coverage: { candidates_total: 7, snapshot_products: 20, catalogue_products: 24 }, next_cursor: "c", ...over,
  }) as MetaRecommendationAnswer;
  it("adds each round to the list, and counts the rest of the shop", () => {
    const first = addRound(null, round([1, 2, 3, 4, 5])), both = addRound(first, round([6, 7], { next_cursor: null }));
    expect(first).toMatchObject({ total: 7, others: 17, next: "c", recommended: ["1"] });
    expect([both.products.length, both.recommended, both.next]).toEqual([7, ["1", "6"], null]);
  });
  it("sums up a round in which nothing passed", () => {
    const money = lane({ stopped_at: "economics", economics: { ...GO, verdict: "DO_NOT_LAUNCH" } }), ask = lane({ stopped_at: "policy", meta: { state: "needs_information" } });
    expect(stoppedWords([money, money, money, money, ask])).toBe("Four stopped at money and one needs a closer look.");
    expect(stoppedWords([ask])).toBe("One needs a closer look.");
  });
});

describe("the eleven outcomes", () => {
  it("only the two that let a brief be written offer one, and only one of them opens the barrier fully", () => {
    expect(META_OUTCOMES.filter((outcome) => stepsOf({ outcome, detail: null }).includes("write"))).toEqual(["allowed", "allowed_with_limits"]);
    expect(META_OUTCOMES.filter((outcome) => gateOf({ outcome, detail: null }) === "open")).toEqual(["allowed"]);
  });
  it("draws what could not be judged as open, never as a ban", () => {
    for (const outcome of ["unclear", "missing_category", "category_not_covered", "rules_expired", "unavailable"] as const) expect(gateOf({ outcome, detail: null })).not.toBe("closed");
    expect(gateOf({ outcome: "unclear", detail: "word_in_listing" })).toBe("question");
    expect(gateOf({ outcome: "market_not_allowed", detail: "country_unknown" })).toBe("unchecked");
    expect(gateOf({ outcome: "market_not_allowed", detail: null })).toBe("closed");
  });
  it("offers a fresh reading of the shop wherever something is changed in Shopify first", () => {
    expect(META_OUTCOMES.filter((outcome) => needsFreshShop(stepsOf({ outcome, detail: null })))).toEqual(["prohibited", "missing_category", "category_not_covered"]);
  });
});
