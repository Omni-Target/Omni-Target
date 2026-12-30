import { describe, expect, it } from "vitest";
import { MERCHANT_INPUT_KEYS } from "@/modules/economics/inputs";
import { changesOf, COST_FIELDS, entriesOf, LIMIT_FIELDS, numberIn, PURCHASE_FIELD, type StoredInput, wrongWith } from "./inputs";

const saved = (key: string, value: number, state: StoredInput["state"] = "merchant_entered"): StoredInput => ({ key, value, state, entered_at: "2026-12-28T10:00:00Z" });
const field = (key: string) => COST_FIELDS.find((one) => one.key === key)!;

describe("what a merchant types in Settings", () => {
  it("asks only for what the server knows", () => {
    for (const one of [...COST_FIELDS, ...LIMIT_FIELDS, PURCHASE_FIELD]) expect(MERCHANT_INPUT_KEYS).toContain(one.key);
  });

  it.each([["2.9", 2.9], ["2,9", 2.9], ["1,000", 1000], ["1,000.50", 1000.5], ["1 000", 1000], [".5", 0.5], ["0", 0], ["", null], ["abc", null], ["-3", null], ["3%", null], ["1.2.3", null]])("reads %j as %j", (text, n) => expect(numberIn(text)).toBe(n));

  it("asks about a share that is too high, and takes an empty field", () => {
    expect(wrongWith(field("payment_rate"), { text: "29", none: false })).toBe("29% is very high. Did you mean 2.9?");
    expect(wrongWith(field("expected_refund_rate"), { text: "120", none: false })).toBe("This can’t be more than 100%.");
    expect(wrongWith(field("payment_rate"), { text: "lots", none: false })).toBe("Write this as a number, like 2.9.");
    for (const fine of [{ text: "", none: false }, { text: "20", none: false }, { text: "", none: true }]) expect(wrongWith(field("payment_rate"), fine)).toBeNull();
  });

  it("keeps a 0, “Doesn’t apply” and an empty field apart, there and back", () => {
    const stored = [saved("payment_fixed_fee", 0), saved("selling_fee_rate", 0, "confirmed_none"), saved("price_tax_rate", 0.2)], entries = entriesOf(COST_FIELDS, stored);
    expect([entries.payment_fixed_fee, entries.selling_fee_rate, entries.shipping_cost_per_order, entries.price_tax_rate]).toEqual([{ text: "0", none: false }, { text: "", none: true }, { text: "", none: false }, { text: "20", none: false }]);
    expect(changesOf(COST_FIELDS, entries, stored)).toEqual([{ key: "payment_fixed_fee", value: 0, state: "merchant_entered" }, { key: "selling_fee_rate", value: 0, state: "confirmed_none" }, { key: "price_tax_rate", value: 0.2, state: "merchant_entered" }]);
  });

  it("clears what was emptied, and calls a guess a guess", () => {
    const entries = { ...entriesOf(COST_FIELDS, []), expected_return_rate: { text: "3", none: false } };
    expect(changesOf(COST_FIELDS, entries, [saved("shipping_cost_per_order", 4.6)])).toEqual([{ key: "shipping_cost_per_order", state: "cleared" }, { key: "expected_return_rate", value: 0.03, state: "merchant_estimate" }]);
  });
});
