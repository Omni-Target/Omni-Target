import { describe, expect, it } from "vitest";
import { claimEvidenceFromSnapshot } from "@/modules/briefs/evidence-package/claim-evidence";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import { decisionsFor, pricePosition, renderDecisions, renderMetaRules, renderNameRule, renderProductFacts } from "./brief-context";

/** What the models are told besides the product (Phase 6, task 6). The route's own test covers a full decision. ILLUSTRATIVE figures. */
const economics = (over: Record<string, unknown> & { budget?: object } = {}) => ({
  version: 1, status: "computed", currency: "USD", verdict: "PILOT", reasons: [], notes: [], confidence: { economics: "low", acquisition: "established_demand", overall: "low", why: ["7 product orders (high needs 100)"] },
  unit: { net_revenue: 88.2, variable_costs: 46.83, contribution: 41.37, contribution_margin: 0.469, break_even_cpa: 41.37, target_cpa: 28.96, break_even_roas: 2.13, target_roas: 3.05, contribution_upper_bound: null },
  lines: [], ...over,
  budget: { status: "recommended", kind: "pilot", test_budget: 579.13, daily_budget: 41.36, test_days: 14, max_experimental_loss: 579.13, sales_at_target_cpa: 20, binding: "policy", ...over.budget },
}) as unknown as BriefEconomics;
const assessed = (over: Record<string, unknown> = {}) => ({
  version: 1, status: "assessed", verdict: "PILOT", market: { status: "unknown", target_country: "GB", explanation: "Shipping zone \"Zone 7\" was not read." },
  readiness: { status: "NEEDS_ATTENTION", holds_budget: false, explanation: "", checks: [{ label: "Stock", status: "attention", blocking: false, evidence: "12 units for advertising.", fix: null }] },
  guidance: { given: true, reason: null, geography: null, interests: null,
    channels: { status: "measured", explanation: "", channels: [{ label: "Instagram", orders: 31, share: 0.62, first_order_share: 0.4, status: "supported" }, { label: "Email", orders: 9, share: 0.18, first_order_share: 0.1, status: "present" }] } },
  ...over,
}) as unknown as BriefAssessment;
const topic = (name: string, ...args: Parameters<typeof decisionsFor>) => decisionsFor(...args).find((one) => one.topic === name)?.text;

describe("Omnitarget's decisions", () => {
  it("says they are missing, and invents nothing, when they were not ready", () => {
    expect(renderDecisions(null)).toBe("Omnitarget's commercial and market decisions for this product are not available to you. Do not guess them.");
  });

  it("is words: no amount, count, share or zone name from the record", () => {
    const text = renderDecisions(decisionsFor(economics(), assessed()));
    expect(text).not.toMatch(/\d|%|\$|undefined|null|NaN|Zone/);
    expect(text).toContain("- Channels (calculated by Omnitarget): Instagram (sells the product), Email");
    expect(text).toContain("- Market (calculated by Omnitarget): Whether the store delivers in United Kingdom is not confirmed.");
    expect(text).toContain("Ready to advertise, with things to improve: stock.");
  });

  it("does not tell the writer that the store is still locked: that is for the merchant, and no reason for another ad (2026-12-29)", () => {
    const { readiness } = assessed();
    const checks = [{ key: "product_page", label: "Product page", status: "fail", blocking: false, evidence: "Your store asks visitors for a password.", fix: null }] as const;
    for (const launch of ["blocked", "unconfirmed"] as const) {
      const text = renderDecisions(decisionsFor(economics(), assessed({ readiness: { ...readiness!, checks: [...checks], launch } })));
      expect(text).toContain("Ready to advertise, with things to improve: product page.");
      expect(text).not.toMatch(/launch|password|publish/i);
    }
  });

  it("says how sure the economics are, what ads have proved and how much room there is, in the engine's own classes", () => {
    for (const [level, said] of [["high", "strong"], ["medium", "fair"], ["low", "thin"]]) {
      expect(topic("Economics", economics({ confidence: { economics: level, acquisition: "proven", overall: level, why: [] } }), assessed())).toContain(`The evidence for this is ${said}.`);
    }
    for (const [found, said] of [["proven", "already brought enough sales"], ["indicative", "too few to judge"], ["established_demand", "already sells without ads"], ["unproven", "No ad has proved yet"]]) {
      expect(topic("Proof from advertising", economics({ confidence: { economics: "low", acquisition: found, overall: "low", why: [] } }), assessed())).toContain(said);
    }
    for (const [budget, said] of [
      [{ kind: "controlled_test" }, "There is room for a controlled test."], [{ kind: "pilot", binding: "inventory" }, "There is room for a small test only. Stock limits it."],
      [{ kind: "micro_pilot", binding: "merchant" }, "There is room for a very small, diagnostic test only. The merchant's own spending limit sets its size."], [{ status: "awaiting_authority" }, "The merchant has not set a spending limit yet."],
    ] as const) expect(topic("Room to advertise", economics({ budget }), assessed())).toBe(said);
    // What the record does not say is not filled in.
    expect(topic("Economics", economics({ unit: undefined }), assessed())).toBeUndefined();
    expect(topic("Room to advertise", economics({ budget: { status: "withheld", kind: null } }), assessed())).toBeUndefined();
  });

  it("names what is still being worked out, and only then", () => {
    expect(topic("Not available", economics(), assessed(), false)).toContain("Do not guess them.");
    expect(topic("Not available", economics(), assessed())).toBeUndefined();
  });

  it("puts the price beside the store's usual order without the store's figure", () => {
    expect([[60, 100], [80, 100], [120, 100], [130, 100]].map(([price, usual]) => pricePosition(price, usual))).toEqual([
      "Less than the store's usual order", "About the same as the store's usual order", "About the same as the store's usual order", "More than the store's usual order"]);
    for (const [price, usual] of [[null, 100], [100, null], [0, 100], [NaN, 100]]) expect(pricePosition(price, usual)).toBe("Unknown");
  });

  it("labels each with its source, and tells the model what they are for", () => {
    const text = renderDecisions([{ topic: "Readiness", text: "Ready", provenance: "omnitarget_calculated" }, { topic: "Interests", text: "Linen", provenance: "externally_confirmed" }]);
    expect(text).toContain("- Readiness (calculated by Omnitarget): Ready");
    expect(text).toContain("- Interests (confirmed by Meta): Linen");
    expect(text).toContain("do not recalculate, question or override them");
    expect(text).toContain("never put a verdict, a place, a channel or a targeting interest from them in any field, and never write or work out a budget, a cost or any other amount");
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

describe("Meta's rules for the product (OT-ONEOFF-01)", () => {
  it("are told as instructions, with the youngest the ad is shown to, and not at all when there are none", () => {
    const text = renderMetaRules({ textRules: ["no_weapon_offered", "no_pinching_fat_directions"], minimumAge: 18 });
    expect(text.match(/^- /gm)).toHaveLength(3);
    for (const words of ["Do not offer a weapon for sale", "pinching body fat", "aged 18 and over"]) expect(text).toContain(words);
    expect(text).not.toMatch(/no_weapon|approved/);
    for (const none of [undefined, { textRules: [], minimumAge: null }]) expect(renderMetaRules(none)).toBe("");
  });
});
