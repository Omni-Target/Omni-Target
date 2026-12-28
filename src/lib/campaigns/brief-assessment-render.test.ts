import { describe, expect, it } from "vitest";
import { buildBriefPdfPayload, buildBriefText } from "@/lib/campaigns/brief";
import { buildBriefHTML } from "@/lib/brief-html-template";
import { parseBriefPdfParams } from "@/lib/brief-pdf-schema";
import { describeEventTracking, type BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";

/**
 * Phase 5, task 8: every surface (plain text, PDF payload and HTML) renders the brief's recorded assessment, never the AI's
 * locations or interests, and holds the amounts of a product that is not ready to advertise. ILLUSTRATIVE figures.
 */
const copy: GeneratedCopy = { headline: "Ride further", primaryText: "Built for deep snow.", description: "Freeride board.", cta: "Shop Now", copywriterNote: "" };
const aiInsights = {
  advantage_plus_guidance: { campaign_type: "Manual Sales with Advantage+ Audience", optimization_event: "Purchase", optimization_reasoning: "Purchase.",
    seed_audience_suggestions: { age_min: 25, age_max: 44, gender: "All", demographic_justification: "Broad.", seed_interests: ["AI Interest Fashion"] } },
  targeting: { locations: [{ name: "AI City London" }], age_min: 25, age_max: 44, gender: "All", interests: ["AI Interest Fashion"] },
  budget: { currency: "NGN", reasoning: "", ad_sets: 1, optimization_event: { event: "Purchase", reasoning: "" }, strategies: [] },
  timing: { peak_days: [], launch_recommendation: "", reasoning: "" },
  creative_hooks: [],
} as unknown as AiInsights;
const storeInsights = { store: { currency: "NGN", country: "Nigeria" }, orders: { peak_days: [] } } as unknown as StoreInsights;
const economics: BriefEconomics = {
  version: 1, status: "computed", run_id: "run-1", product_id: 1, calc_version: "econ-1.2.0", policy_version: 3, computed_at: "2026-11-30T10:00:00.000Z",
  currency: "NGN", verdict: "PILOT", reasons: [], notes: [], confidence: { economics: "high", acquisition: "unproven", overall: "low", why: [] },
  unit: { net_revenue: 10000, variable_costs: 4000, contribution: 6000, contribution_margin: 0.6, break_even_cpa: 6000, maximum_viable_cpa: 6000, target_cpa: 4200,
    break_even_roas: 1.67, target_roas: 2.38, platform_target_roas: null, contribution_upper_bound: null },
  lines: [],
  budget: { status: "recommended", kind: "pilot", test_budget: 42000, daily_budget: 3000, test_days: 14, max_experimental_loss: 42000, binding: null,
    ceilings: { merchant: 50000, inventory: null, portfolio: null, policy: 42000 }, sales_at_target_cpa: 10 },
};
const assessment = (patch: Partial<BriefAssessment> = {}): BriefAssessment => ({
  version: 1, status: "assessed", assessment_id: "a-1", product_id: 1, assessed_at: "2026-11-30T10:00:00.000Z", economics_run_id: "run-1", verdict: "PILOT",
  market: { status: "serviced", target_country: "NG", explanation: "Sold and delivered to NG." },
  readiness: { status: "READY", holds_budget: false, explanation: "Ready to advertise: every check passes.", checks: [] },
  guidance: {
    given: true, reason: null,
    geography: { scope: "product", scope_orders: 40, window_days: 365, target_country: "NG", explanation: "From 40 of the product's own paid orders with a shipping address.",
      regions: [], cities: [{ name: "Lagos", country: "NG", orders: 22, share: 0.55 }], cross_border: [] },
    channels: { status: "unknown", scope: "none", orders: 40, attributed: 0, coverage: 0, explanation: "Where buyers come from is not known: 0 of 40 paid orders carry a recorded visit.",
      channels: [], meta: { status: "unknown", share: null } },
    interests: { status: "verified", explanation: "1 interest confirmed in Meta's targeting options on 2026-11-30 (Marketing API v25.0). Suggestions for Advantage+ audience.",
      researched_at: "2026-11-30T09:00:00.000Z", token_kind: "app", not_found: ["Mountain Snowboard"], unchecked: [],
      interests: [{ meta_id: "6003071930229", name: "Snowboard", display_name: "Snowboard", topic: "Sports and outdoors", audience_lower: 8_879_634,
        audience_upper: 10_442_450, found_by: "search", seed_term: "Snowboards", seed_source: "product_type", api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z" }] },
  },
  ...patch,
});
const notReady = assessment({ readiness: { status: "NOT_READY", holds_budget: true, explanation: "Not ready to advertise: product page.",
  checks: [{ key: "product_page", label: "Product page", status: "fail", blocking: true, evidence: "The product is not active in Shopify.", fix: "Publish it." }] } });
const common = { generatedCopy: copy, selectedCta: "Shop Now", aiInsights, storeInsights, goal: "Drive Website Sales", selectedStrategyIndex: 1, selectedDuration: 14, economics };
const payload = (a: BriefAssessment | null) => buildBriefPdfPayload({ ...common, brandName: "Board Co", productName: "Freeride", gatewayInsight: null, isNewLaunch: false,
  assessment: a });

describe("plain text", () => {
  it("shows the assessment's located buyers and Meta-confirmed interests, never the AI's", () => {
    const text = buildBriefText({ ...common, assessment: assessment() });
    expect(text).toContain("Where buyers are in Nigeria: Lagos · 22 orders (55%)");
    expect(text).toContain("Snowboard (Meta ID 6003071930229; 8,879,634–10,442,450 people)");
    expect(text).toContain("── READY TO ADVERTISE? ──\nReady to advertise. Ready to advertise: every check passes.");
    expect(text).not.toMatch(/AI Interest Fashion|AI City London|Online Shopping/);
    expect(text).toContain("Test budget: ₦42,000 maximum over 14 days");
  });

  it("holds the amounts of a product that is not ready, keeping the verdict", () => {
    const text = buildBriefText({ ...common, assessment: notReady });
    expect(text).toContain("Budget held: not ready to advertise");
    expect(text).toContain("Daily budget: Held");
    expect(text).toContain("Test budget: Held");
    expect(text).toContain("Verdict: PILOT: a small, limited test");
    expect(text).not.toContain("₦42,000");
    expect(text).toContain("Product page (Fails): The product is not active in Shopify. Fix: Publish it.");
  });

  it("keeps a brief saved before Phase 5 as it was stored", () => {
    const text = buildBriefText({ ...common });
    expect(text).toContain("Suggested Interests (AI Starting Hints): AI Interest Fashion");
    expect(text).not.toContain("READY TO ADVERTISE");
  });
});

describe("PDF", () => {
  it("carries the assessment through the schema and renders it, not the AI's locations or interests", async () => {
    const parsed = parseBriefPdfParams(JSON.parse(JSON.stringify(payload(assessment()))));
    expect(parsed).toMatchObject({ ok: true });
    const html = await buildBriefHTML(payload(assessment()));
    expect(html).toContain("Where buyers are in Nigeria");
    expect(html).toContain("Lagos · 22 orders (55%)");
    expect(html).toContain("Meta interests (Advantage+ audience suggestions)");
    expect(html).toContain("Meta ID 6003071930229");
    expect(html).not.toMatch(/AI Interest Fashion|AI City London|Suggested interests \(Starting hints\)|Saved before Omnitarget/);
    expect(html).toContain("₦42,000");
  });

  it("holds the amounts of a product that is not ready", async () => {
    const html = await buildBriefHTML(payload(notReady));
    expect(html).toContain("Budget held: not ready to advertise");
    expect(html).toContain("Blocks advertising: The product is not active in Shopify.");
    expect(html).not.toContain("₦42,000");
  });

  it("escapes the assessment's text, and labels the AI's suggestions on a brief saved before Phase 5", async () => {
    const hostile = assessment({ readiness: { status: "NEEDS_ATTENTION", holds_budget: false, explanation: "<script>alert(1)</script>", checks: [] } });
    const html = await buildBriefHTML(payload(hostile));
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    const legacy = await buildBriefHTML(payload(null));
    expect(legacy).toContain("Saved before Omnitarget took locations and interests from recorded data");
    expect(legacy).toContain("AI Interest Fashion");
  });
});

describe("what stands between a brief and its launch (2026-12-29)", () => {
  const TRACKING = { key: "tracking", label: "Purchase tracking", status: "attention" as const, blocking: false,
    evidence: "Omnitarget cannot see a Meta pixel or Conversions API connection for this shop.", fix: "Connect Meta in Omnitarget." };
  const locked = assessment({ readiness: { status: "NEEDS_ATTENTION", holds_budget: false, launch: "blocked",
    explanation: "Do not publish an ad yet: your store asks visitors for a password.", checks: [
      { key: "product_page", label: "Product page", status: "fail", blocking: false, evidence: "Shoppers cannot open this product's page: your store asks visitors for a password.", fix: "Remove the password." }, TRACKING] } });
  /** As the PDF route parses it. */
  const pdf = async (a: BriefAssessment | null) => {
    const parsed = parseBriefPdfParams(JSON.parse(JSON.stringify(payload(a))));
    if (!parsed.ok) throw new Error("the PDF schema refused the brief");
    return buildBriefHTML(parsed.params);
  };

  it("a locked storefront is said first in the text and at the PDF's launch panel, and the budget stays", async () => {
    const text = buildBriefText({ ...common, assessment: locked });
    const html = await pdf(locked);
    expect(text).toContain("── READY TO ADVERTISE? ──\nNot ready to launch. Do not publish an ad yet");
    expect(text).toContain("Product page (Stops the launch): Shoppers cannot open");
    expect(html).toContain("<strong>Not ready to launch:</strong> Shoppers cannot open this product&#39;s page: your store asks visitors for a password. Remove the password.");
    for (const surface of [text, html]) {
      expect(surface).not.toMatch(/Ready to advertise[.,]|Blocks advertising|Budget held/);
      expect(surface).toContain("₦42,000");
    }
  });

  it("the campaign's goal is never shown as tracking that was verified", async () => {
    for (const a of [locked, assessment(), null]) {
      const text = buildBriefText({ ...common, assessment: a });
      for (const surface of [text, await pdf(a)]) {
        expect(surface).toContain("Purchase tracking: not confirmed");
        expect(surface).toContain("Purchase is the goal chosen for this campaign, not proof that it is being measured.");
      }
      expect(text).toContain("Optimization Event: Purchase");
    }
    // What Omnitarget can see is said as that; a connection or the merchant's word is no check with Meta.
    expect(describeEventTracking("Purchase", locked).text).toContain(TRACKING.evidence);
    const said = assessment({ readiness: { ...locked.readiness!, checks: [{ ...TRACKING, status: "pass", evidence: "The merchant confirms Meta counts a purchase when it is paid.", fix: null }] } });
    expect(describeEventTracking("Purchase", said)).toEqual({ label: "Purchase tracking: set up, not checked with Meta",
      text: expect.stringMatching(/^The merchant confirms.*Omnitarget has not checked that Meta receives these events\./) });
    // Purchase tracking says nothing about another event.
    expect(describeEventTracking("AddToCart", said).label).toBe("Add to Cart tracking: not confirmed");
  });
});

describe("a brief whose policy assessment limits its countries (OT-ONEOFF-01, R3-5)", () => {
  const LIMIT = "Location limit: do not advertise this product in Norway, Sweden.";
  const limited = (places: boolean): BriefAssessment => {
    const a = assessment({ location_scope: { mode: "all_except", countries: ["SE", "NO"] } });
    return places ? a : { ...a, guidance: { ...a.guidance!, geography: { ...a.guidance!.geography!, cities: [] } } };
  };
  /** The text, and the PDF from what the PDF route parses. */
  const surfaces = async (a: BriefAssessment) => {
    const parsed = parseBriefPdfParams(JSON.parse(JSON.stringify(payload(a))));
    if (!parsed.ok) throw new Error("the PDF schema refused the brief");
    return [buildBriefText({ ...common, assessment: a }), await buildBriefHTML(parsed.params)];
  };

  it("says the limit in the text and in the PDF, with places or without", async () => {
    for (const a of [limited(true), limited(false)]) for (const surface of await surfaces(a)) expect(surface).toContain(LIMIT);
  });

  it("never calls a brief with no place left nationwide or worldwide", async () => {
    for (const surface of await surfaces(limited(false))) expect(surface).not.toMatch(/nationwide|worldwide/i);
  });
});
