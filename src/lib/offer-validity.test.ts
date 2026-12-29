import { describe, expect, it } from "vitest";
import { offerValidityText, savedOfferValidUntil } from "./offer-validity";

describe("when a brief's offers end (task 6)", () => {
  it("is the earliest end its claim records and the merchant's own edits hold", () => {
    const brief = { evidence: { offerValidUntil: "2027-01-31T00:00:00.000Z" }, recovered_hooks_evidence: { offerValidUntil: "2027-01-10T09:30:00.000Z" } };
    expect(savedOfferValidUntil(brief)).toBe("2027-01-10T09:30:00.000Z");
    expect(savedOfferValidUntil({ ...brief, photo_review: { offerValidUntil: "2027-01-05T00:00:00.000Z" } })).toBe("2027-01-05T00:00:00.000Z");
    expect(savedOfferValidUntil({ evidence: { offerValidUntil: null } })).toBeNull();
    for (const older of [null, undefined, {}, { evidence: { rulesVersion: 1, mapping: [] } }, { evidence: { offerValidUntil: "soon" } }]) expect(savedOfferValidUntil(older)).toBeNull();
  });

  it("is one line with the date and time in UTC, or nothing", () => {
    expect(offerValidityText("2027-01-10T09:30:00.000Z")).toBe("Offer valid until January 10, 2027 at 9:30 AM UTC, from your Shopify discount. Stop these ads before then.");
    for (const none of [null, undefined, "", "soon"]) expect(offerValidityText(none)).toBeNull();
  });
});
