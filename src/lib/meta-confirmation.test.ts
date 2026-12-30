import { describe, expect, it } from "vitest";
import { confirmationLines, MAX_MERCHANT_CHECKS, merchantChecks, needsConfirmation } from "./meta-confirmation";

const CHECK = "Nothing in the ad makes people feel bad about their body, looks or hygiene.";
const BRIEF = { policy: { merchant_checks: [{ rule: "no_inferiority_statements", text: CHECK }] } };

describe("what a saved version asks its creator to confirm", () => {
  it("is what the version recorded, and nothing for a brief without such a rule or without a record", () => {
    expect(merchantChecks(BRIEF)).toEqual([CHECK]);
    for (const brief of [null, undefined, {}, { policy: null }, { policy: { merchant_checks: "x" } }, { policy: { merchant_checks: [null, {}, { text: 1 }] } }]) expect(merchantChecks(brief)).toEqual([]);
    expect(merchantChecks({ policy: { merchant_checks: Array.from({ length: 40 }, () => ({ text: CHECK })) } })).toHaveLength(MAX_MERCHANT_CHECKS);
  });

  it("is needed until it is recorded", () => {
    expect(needsConfirmation({ brief_data: BRIEF })).toBe(true);
    expect(needsConfirmation({ brief_data: BRIEF, policy_acknowledgement: { by: "user-1" } })).toBe(false);
    expect(needsConfirmation({ brief_data: {} })).toBe(false);
  });

  it("is said in the copied text and the PDF, never as Meta's approval", () => {
    expect(confirmationLines([], true)).toEqual([]);
    expect(confirmationLines([CHECK], false)).toEqual([CHECK, "Not confirmed yet."]);
    expect(confirmationLines([CHECK], true).join(" ")).toContain("not Meta's approval");
  });
});
