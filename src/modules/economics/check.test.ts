import { describe, expect, it } from "vitest";
import { buildScenario, COMPLETE_COSTS, HEALTHY_80, type Scenario } from "./__fixtures__/scenario";
import { POLICY_V3 } from "./__fixtures__/policy-v3";
import { productMoney } from "./check";
import { recommendProduct } from "./recommend";

const moneyOf = (scenario: Scenario) => productMoney(recommendProduct({ ...buildScenario({ ...scenario, policy: POLICY_V3.settings }), asOf: "2026-11-24T00:00:00Z", freshness: { inventory: "2026-11-24T00:00:00Z" } }))!;
const cents = (amount: number) => Math.round(amount * 100);

describe("what a sale leaves, in the parts a merchant thinks in", () => {
  it("adds up to what the buyer pays, to the cent", () => {
    for (const scenario of [HEALTHY_80, { ...HEALTHY_80, discountRate: 0.13, refundRate: 0.07, refundedOrders: 6, returns: 4, taxesIncluded: true, taxShare: 0.09, shippingPerOrder: 5.35 }]) {
      const m = moneyOf(scenario);
      expect(m).toMatchObject({ currency: "USD", at_most: null, missing: [], cost: "known", orders_read: true, loses: false });
      expect(cents(m.product!) + cents(m.delivery!) + cents(m.fees!) + cents(m.given_back!) + cents(m.kept!)).toBe(cents(m.taken!));
      expect(m.ad_limit).toBeGreaterThan(0);
    }
  });

  it("names what is missing, and gives a most instead of a sum", () => {
    const m = moneyOf({ ...HEALTHY_80, variants: [{ price: 80, cost: null, units: 100, available: 500 }] });
    expect(m).toMatchObject({ product: null, kept: null, ad_limit: null, cost: "missing", missing: ["cost"] });
    expect(m.at_most).toBeGreaterThan(0);
    const bare = moneyOf({ variants: [{ price: 80, cost: 20, available: 5 }] });
    expect(bare).toMatchObject({ kept: null, delivery: null, fees: null, cost: "known" });
    expect(bare.missing).toEqual(expect.arrayContaining(["delivery", "fees"]));
    expect(moneyOf({ ...HEALTHY_80, variants: [{ price: 80, cost: 0, units: 100, available: 500 }] }).cost).toBe("zero");
  });

  it("says that a sale loses money, and when a part is an estimate", () => {
    const loses = moneyOf({ ...HEALTHY_80, inputs: COMPLETE_COSTS, variants: [{ price: 20, cost: 15, units: 100, available: 500 }] });
    expect(loses.loses).toBe(true);
    expect(loses.kept).toBeLessThanOrEqual(0);
    const guess = { ...HEALTHY_80.inputs, expected_discount_rate: { estimate: 0.1 }, expected_refund_rate: { estimate: 0.05 }, expected_return_rate: { estimate: 0.05 } };
    expect(moneyOf({ variants: [{ price: 80, cost: 20, available: 50 }], inputs: guess }).estimated).toBe(true);
  });
});
