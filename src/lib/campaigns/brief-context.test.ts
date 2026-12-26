import { describe, expect, it } from "vitest";
import { claimEvidenceFromSnapshot } from "@/modules/briefs/evidence-package/claim-evidence";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import { decisionsFor, renderDecisions, renderNameRule, renderProductFacts } from "./brief-context";

/** What the models are told besides the product (Phase 6, task 6). The route's own test covers a full decision. ILLUSTRATIVE figures. */
const unavailable = { version: 1, status: "unavailable", verdict: null, reasons: [], notes: [], lines: [], unit: null, budget: null, reason: "No unit cost is recorded." } as unknown as BriefEconomics;
const notAssessed = { version: 1, status: "unavailable", verdict: null, market: null, readiness: null, guidance: null, reason: "Not assessed yet." } as unknown as BriefAssessment;

describe("Omnitarget's decisions", () => {
  it("says they are missing, and invents nothing, when they were not ready", () => {
    expect(renderDecisions(null)).toBe("Omnitarget's commercial and market decisions for this product are not available to you. Do not guess them.");
  });

  it("carries no amount when the economics could not be computed", () => {
    const text = renderDecisions(decisionsFor(unavailable, notAssessed));
    expect(text).not.toMatch(/\d/);
    expect(text).not.toMatch(/undefined|null|NaN/);
  });

  it("labels each with its source, and tells the model what they are for", () => {
    const text = renderDecisions([{ topic: "Readiness", text: "Ready", provenance: "omnitarget_calculated" }, { topic: "Interests", text: "Linen", provenance: "externally_confirmed" }]);
    expect(text).toContain("- Readiness (calculated by Omnitarget): Ready");
    expect(text).toContain("- Interests (confirmed by Meta): Linen");
    expect(text).toContain("do not recalculate, question or override them");
    expect(text).toContain("never put an amount, a verdict, a place, a channel or a targeting interest from them in any field");
  });
});

describe("the product's facts", () => {
  const evidence = (title: string) => claimEvidenceFromSnapshot({ title, brandName: "Ember", description: "Handmade. Scratch-resistant.", siblingTitles: [] });

  it("are what the merchant says, never called verified", () => {
    const text = renderProductFacts(evidence("Ember Oak Desk"));
    expect(text).toContain("Product: Ember Oak Desk\nWhat the merchant says about it in Shopify:\n- ");
    expect(text).toContain("Handmade. Scratch-resistant.");
    expect(text).toContain("Offers you may state, exactly (no others): None");
    expect(text).not.toMatch(/verified|certified|confirmed/i);
  });

  it("an ordinary title is stated as it is; only a restricted word in one is pointed out", () => {
    expect(renderNameRule(evidence("Scratch-Resistant Handmade Oak Desk"))).toBe("");
    expect(renderNameRule(evidence("Organic Cotton Tee"))).toMatch(/title contains "organic"/i);
  });
});
