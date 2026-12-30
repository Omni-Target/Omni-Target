import { describe, expect, it } from "vitest";
import { entriesOf, exampleSale, COST_FIELDS, type StoredInput } from "@/components/settings/inputs";
import { buildScenario, COMPLETE_COSTS, type Scenario } from "./__fixtures__/scenario";
import { POLICY_V3 } from "./__fixtures__/policy-v3";
import { productMoney } from "./check";
import { recommendProduct } from "./recommend";

/** The example in Settings is worked out in the browser while the merchant types: it must say what the engine says of the same product. */
const GUESSED = { expected_discount_rate: { estimate: 0.05 }, expected_refund_rate: { estimate: 0.02 }, expected_return_rate: { estimate: 0.03 }, price_tax_rate: 0.2 };
const engine = (inputs: NonNullable<Scenario["inputs"]>, price: number, cost: number) => productMoney(recommendProduct({ asOf: "2026-11-24T00:00:00Z", freshness: { inventory: "2026-11-24T00:00:00Z" },
  ...buildScenario({ variants: [{ price, cost, available: 50 }], taxesIncluded: "price_tax_rate" in inputs, inputs, policy: POLICY_V3.settings }) }))!;
const stored = (inputs: NonNullable<Scenario["inputs"]>) => Object.entries(inputs).map(([key, v]): StoredInput => ({ key, entered_at: "2026-11-01T00:00:00Z",
  ...(v === "none" ? { value: 0, state: "confirmed_none" } : typeof v === "object" ? { value: v.estimate, state: "merchant_estimate" } : { value: v as number, state: "merchant_entered" }) }));

describe("the example sale in Settings", () => {
  it.each([["every cost", { ...COMPLETE_COSTS, ...GUESSED }, 80, 20], ["percentages of everything", { ...COMPLETE_COSTS, ...GUESSED, selling_fee_rate: 0.08, landed_cost_rate: 0.12, fulfilment_cost_per_unit: 0.75 }, 47.5, 13.2], ["a loss", { ...COMPLETE_COSTS, ...GUESSED }, 20, 15]])("agrees with the engine to the cent: %s", (_, inputs, price, cost) => {
    const real = engine(inputs, price, cost), shown = exampleSale({ price, unit_cost: cost }, entriesOf(COST_FIELDS, stored(inputs)), "USD");
    expect(real.kept).not.toBeNull();
    for (const part of ["taken", "product", "delivery", "fees", "given_back", "kept"] as const) expect(Math.abs(shown[part]! - real[part]!), part).toBeLessThan(0.0201);
    expect(shown.loses).toBe(shown.kept! <= 0);
    expect([shown.at_most, shown.missing]).toEqual([null, []]);
  });

  it("gives no profit while a cost is empty, only the most it could be", () => {
    const shown = exampleSale({ price: 80, unit_cost: 20 }, entriesOf(COST_FIELDS, stored({ payment_rate: 0.025, payment_fixed_fee: 0.3 })), "USD");
    expect(shown).toMatchObject({ kept: null, delivery: null, fees: 2.3, at_most: 57.7 });
    expect(shown.missing).toEqual(expect.arrayContaining(["import", "fees", "delivery"]));
  });
});
