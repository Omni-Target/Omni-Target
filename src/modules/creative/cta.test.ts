import { describe, expect, it } from "vitest";
import { META_API_VERSION } from "@/lib/meta-api";
import { confirmedCtas, CTA_LABELS, CTA_MAP_VERSION, META_CTA_CHECK, META_CTA_TYPES, type CtaLabel } from "./cta";

// The buttons and Meta's names for them (Phase 6, task 5; I4).

describe("the mapping", () => {
  it("holds the seven approved buttons", () => {
    expect(CTA_MAP_VERSION).toBe(1);
    expect(META_CTA_TYPES).toEqual({
      "Shop Now": "SHOP_NOW", "Learn More": "LEARN_MORE", "Order Now": "ORDER_NOW", "Get Offer": "GET_OFFER",
      "Sign Up": "SIGN_UP", "Book Now": "BOOK_NOW", "Contact Us": "CONTACT_US",
    });
  });

  it("was checked against the Meta API version the application pins: a new version needs a new check", () => {
    expect(META_CTA_CHECK.apiVersion).toBe(META_API_VERSION);
    expect(META_CTA_CHECK.source).toMatch(new RegExp(`^https://developers\\.facebook\\.com/docs/marketing-api/.+/${META_API_VERSION.replace(".", "\\.")}$`));
    expect(META_CTA_CHECK.checkedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect([...META_CTA_CHECK.confirmed].sort()).toEqual(Object.values(META_CTA_TYPES).sort());
  });
});

describe("a value Meta's reference does not confirm", () => {
  const all = new Set<CtaLabel>(CTA_LABELS);

  it("is never offered, however suitable", () => {
    expect(confirmedCtas(all)).toEqual(CTA_LABELS);
    expect(confirmedCtas(all, ["LEARN_MORE", "SHOP_NOW"])).toEqual(["Shop Now", "Learn More"]);
    expect(confirmedCtas(all, [])).toEqual([]);
  });

  it("keeps the fixed order whatever order the buttons were found in", () => {
    expect(confirmedCtas(new Set<CtaLabel>(["Contact Us", "Learn More", "Shop Now"]))).toEqual(["Shop Now", "Learn More", "Contact Us"]);
  });
});
