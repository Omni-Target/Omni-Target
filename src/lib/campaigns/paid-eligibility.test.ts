import { describe, expect, it } from "vitest";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics, BriefVerdict } from "@/lib/brief-economics";
import { assessReadiness } from "@/modules/intelligence/readiness";
import { paidEligibility } from "./paid-eligibility";

/** Which products a brief may be written for (Phase 6, task 6; owner decision 2026-12-27). The routes' own tests prove that no model is called. */
const economics = (verdict: BriefVerdict, reasons: string[] = []) => ({ version: 1, status: "computed", verdict, reasons: reasons.map((text) => ({ code: "X_Y", text })) }) as unknown as BriefEconomics;
const assessment = (status: string, checks: unknown[] = []) => ({ version: 1, status: "assessed", verdict: "PILOT", readiness: { status, holds_budget: status === "NOT_READY", explanation: "Not ready to advertise: stock.", checks } }) as unknown as BriefAssessment;
const VERDICTS: BriefVerdict[] = ["GO", "PILOT", "DO_NOT_LAUNCH", "INSUFFICIENT_DATA", "BLOCKED"];

describe("paid eligibility", () => {
  it("allows exactly GO and PILOT with a readiness that is not NOT_READY", () => {
    const allowed = VERDICTS.flatMap((verdict) => ["READY", "NEEDS_ATTENTION", "NOT_READY"].filter((status) => paidEligibility(economics(verdict), assessment(status)).eligible).map((status) => `${verdict} ${status}`));
    expect(allowed).toEqual(["GO READY", "GO NEEDS_ATTENTION", "PILOT READY", "PILOT NEEDS_ATTENTION"]);
  });

  it("agrees with Phase 5's own reading of every verdict: what it calls NOT_READY is what is refused", () => {
    for (const verdict of VERDICTS) {
      const { status } = assessReadiness({
        product: { product_id: 1, status: "active", online_store_url: "https://example.com/p", page_read: true }, quality: null, market: null, policies: null, tracking: { meta_connected: null, pixel_set: null },
        recommendation: { verdict, reasons: [], notes: [], economics: {}, budget: { inventory: null } },
      });
      expect(paidEligibility(economics(verdict), assessment(status)).eligible, verdict).toBe(status !== "NOT_READY");
    }
  });

  it("gives the recorded reasons in the merchant's words, at most three", () => {
    const result = paidEligibility(economics("INSUFFICIENT_DATA", ["No unit cost is recorded.", "Payment fees are not entered.", "Shipping is not entered.", "A fourth."]), assessment("NOT_READY"));
    expect(result).toEqual({ eligible: false, code: "product_not_eligible", message: "This product is not ready for a paid ad, so nothing was written for it. Its economics cannot be worked out yet. No unit cost is recorded. Payment fees are not entered. Shipping is not entered. No credit was charged." });
    expect(paidEligibility(economics("GO"), assessment("NOT_READY", [{ label: "Stock", status: "fail", blocking: true, evidence: "No stock is available.", fix: "Restock before advertising." }, { label: "Images", status: "attention", blocking: false, evidence: "No images.", fix: null }])))
      .toMatchObject({ message: expect.stringContaining("for it. No stock is available. Restock before advertising. No credit") });
    expect(paidEligibility(economics("GO"), assessment("NOT_READY"))).toMatchObject({ message: expect.stringContaining("Not ready to advertise: stock.") });
  });

  it("allows nothing it does not know: another try helps only when the check itself failed", () => {
    const missing = (unavailable_reason?: string) => ({ version: 1, status: "unavailable", unavailable_reason }) as unknown as BriefEconomics;
    for (const [one, two] of [[null, null], [undefined, assessment("READY")], [missing("engine_error"), null], [missing(), assessment("READY")], [economics("GO"), null], [economics("PILOT"), { version: 1, status: "unavailable" }]] as const) {
      expect(paidEligibility(one, two as BriefAssessment | null)).toMatchObject({ eligible: false, code: "eligibility_unavailable" });
    }
    for (const reason of ["shop_not_connected", "product_not_identified", "product_not_in_store_data", "currency_unknown"]) expect(paidEligibility(missing(reason), null)).toMatchObject({ eligible: false, code: "product_not_eligible" });
  });
});
