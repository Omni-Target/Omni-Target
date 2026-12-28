import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ReadinessCard } from "@/components/campaigns/assessment-panels";
import { BudgetPlanner } from "@/components/campaigns/budget-planner";
import { TargetingSummary } from "@/components/campaigns/targeting-summary";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";
import type { BriefAssessment } from "@/lib/brief-assessment";
import { describeBriefEconomics, lossNotice, parseBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { buildBriefHTML } from "@/lib/brief-html-template";
import { parseBriefPdfParams } from "@/lib/brief-pdf-schema";
import type { AdFigures, BriefRecommendation } from "@/lib/budget-recommendation";
import { buildBriefPdfPayload, buildBriefText } from "./brief";

/**
 * Every surface (the brief's budget card, the PDF, the plain text) says which of the three types of budget recommendation it
 * shows, why, what it is based on, what it does not establish and what would improve it. ILLUSTRATIVE figures; how each is
 * worked out is tested in src/modules/economics/guidance.test.ts.
 */
const copy: GeneratedCopy = { headline: "Ride further", primaryText: "Built for deep snow.", description: "Freeride board.", cta: "Shop Now", copywriterNote: "" };
const aiInsights = { budget: { currency: "USD", reasoning: "", ad_sets: 1, optimization_event: { event: "Purchase", reasoning: "" }, strategies: [] }, timing: { peak_days: [] }, creative_hooks: [] } as unknown as AiInsights;
const storeInsights = { store: { currency: "USD", country: "United States" }, orders: { peak_days: [] } } as unknown as StoreInsights;

const engine = (patch: Partial<BriefEconomics>): BriefEconomics => ({
  version: 1, status: "computed", run_id: "run-1", product_id: 1, calc_version: "econ-1.2.0", policy_version: 3, computed_at: "2026-12-28T10:00:00.000Z", currency: "USD", verdict: "PILOT",
  reasons: [{ code: "NO_SALES_HISTORY", text: "The product has no sales in the last year." }], notes: [], confidence: { economics: "low", acquisition: "unproven", overall: "low", why: [] },
  unit: { net_revenue: 72, variable_costs: 42, contribution: 30, contribution_margin: 0.4167, break_even_cpa: 30, maximum_viable_cpa: 26, target_cpa: 21, break_even_roas: 2.4, target_roas: 3.43, platform_target_roas: 3.6, contribution_upper_bound: null },
  lines: [{ key: "product_cost", label: "Product cost (unit cost)", amount: 30, source: "observed" }, { key: "selling_fees", label: "Other selling fees", amount: 0, source: "confirmed_none" }],
  budget: { status: "recommended", kind: "pilot", test_budget: 210, daily_budget: 15, test_days: 14, max_experimental_loss: 210, binding: "policy", ceilings: { merchant: 600, inventory: null, portfolio: null, policy: 210 }, sales_at_target_cpa: 10 },
  ...patch,
});
const withheld = { ...engine({}).budget!, status: "withheld" as const, kind: null, test_budget: null, daily_budget: null, test_days: null, max_experimental_loss: null, binding: null, sales_at_target_cpa: null };
const unknownCosts: Partial<BriefEconomics> = { verdict: "INSUFFICIENT_DATA", budget: withheld, lines: [],
  reasons: [{ code: "UNIT_COST_MISSING", text: "No unit cost is recorded in Shopify for the product's variants." }, { code: "PAYMENT_FEES_MISSING", text: "Payment processing fees are not entered." }],
  unit: { ...Object.fromEntries(Object.keys(engine({}).unit!).map((key) => [key, null])), contribution_upper_bound: 76 } as BriefEconomics["unit"] };
const recommendation = (patch: Partial<BriefRecommendation>): BriefRecommendation => ({ type: "starter", costs_complete: false, missing_costs: ["UNIT_COST_MISSING", "PAYMENT_FEES_MISSING"], price: 80, target_country: "US", plan: null, performance: null, progress: null, ...patch });
const figures: AdFigures = { days: 20, waiting_days: 6, spend: 680, purchases: 40, revenue: 3200, impressions: 40000, clicks: 800, click_rate: 0.02, cost_per_click: 0.85, cost_per_purchase: 17, return_on_ad_spend: 4.7, revenue_per_purchase: 80 };
const running = { running: true, campaign_name: "Autumn test", window_days: null, reasons: [], attribution: null, currency: "USD", daily_budget: 34, next_daily_budget: null, figures, other_costs_must_stay_under: null } as const;

const PLAN = { status: "planned", reason: null, total: 300, daily: 21.42, days: 14, limited_by: "test_limit", below_one_order: false } as const;
const STARTER = engine({ ...unknownCosts, recommendation: recommendation({ plan: PLAN }) });
const NO_LIMIT = engine({ ...unknownCosts, recommendation: recommendation({ plan: { ...PLAN, status: "needs_test_limit", reason: "TEST_LIMIT_MISSING", total: null, daily: null, limited_by: null } }) });
const PROFITABILITY = engine({ recommendation: recommendation({ type: "profitability_aware", costs_complete: true, missing_costs: [] }) });
const PERFORMANCE = engine({ ...unknownCosts, recommendation: recommendation({ type: "performance_scaling", performance: { ...running, reasons: [], action: "maintain", other_costs_must_stay_under: 55 } }) });
const RAISE = engine({ verdict: "GO", reasons: [], recommendation: recommendation({ type: "performance_scaling", costs_complete: true, missing_costs: [], performance: { ...running, reasons: [], action: "increase", next_daily_budget: 40.8 } }) });
const CASES: Array<[string, BriefEconomics]> = [["Starter budget recommendation", STARTER], ["Profitability-aware budget recommendation", PROFITABILITY], ["Performance-based scaling recommendation", PERFORMANCE]];

const common = { generatedCopy: copy, selectedCta: "Shop Now", aiInsights, storeInsights, goal: "Drive Website Sales", selectedStrategyIndex: 1, selectedDuration: 14 };
const unescaped = (html: string) => html.replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const planner = (economics: BriefEconomics | null, assessment: BriefAssessment | null = null) => unescaped(renderToStaticMarkup(<BudgetPlanner aiInsights={aiInsights} storeInsights={storeInsights} selectedDuration={14} setSelectedDuration={() => {}}
  maxTestBudget={null} setMaxTestBudget={() => {}} economics={economics} assessment={assessment} />));
const payload = (economics: BriefEconomics | null, assessment: BriefAssessment | null = null) => buildBriefPdfPayload({ ...common, brandName: "Board Co", productName: "Freeride", gatewayInsight: null, isNewLaunch: false, economics, assessment });
const pdf = async (economics: BriefEconomics | null, assessment: BriefAssessment | null = null) => unescaped(await buildBriefHTML(payload(economics, assessment)));
const plain = (economics: BriefEconomics | null, assessment: BriefAssessment | null = null) => buildBriefText({ ...common, economics, assessment });
const everywhere = async (economics: BriefEconomics) => ({ planner: planner(economics), pdf: await pdf(economics), plain: plain(economics) });

describe("what stands between a brief and its launch, on the page (2026-12-29)", () => {
  const locked: BriefAssessment = { version: 1, status: "assessed", verdict: "PILOT", market: null, readiness: { status: "NEEDS_ATTENTION", holds_budget: false, launch: "blocked", explanation: "Do not publish an ad yet.",
    checks: [{ key: "product_page", label: "Product page", status: "fail", blocking: false, evidence: "Your store asks visitors for a password.", fix: "Remove the password." },
      { key: "tracking", label: "Purchase tracking", status: "attention", blocking: false, evidence: "Omnitarget cannot see a Meta pixel.", fix: null }] } };

  it("the readiness card says that the product is not ready to launch, never that it is ready", () => {
    const shown = unescaped(renderToStaticMarkup(<ReadinessCard assessment={locked} />));
    for (const text of ["Not ready to launch", "Do not publish an ad yet.", "Stops the launch", "Remove the password."]) expect(shown).toContain(text);
    expect(shown).not.toMatch(/Ready to advertise[^?]|Blocks advertising/);
  });

  it("the campaign settings say beside the goal that purchase tracking is not confirmed", () => {
    const shown = unescaped(renderToStaticMarkup(<TargetingSummary aiInsights={aiInsights} storeInsights={storeInsights} loadingAiInsights={false} assessment={locked} />));
    expect(shown).toContain("Purchase tracking: not confirmed");
    expect(shown).toContain("Purchase is the goal chosen for this campaign, not proof that it is being measured. Omnitarget cannot see a Meta pixel.");
  });
});

describe("the three types, wherever the merchant sees a budget", () => {
  it.each(CASES)("%s: its name, why, what it is based on, its limits and what would improve it are all in view", async (label, economics) => {
    expect(parseBriefEconomics(JSON.parse(JSON.stringify(economics)))).toEqual(economics);
    expect(parseBriefPdfParams(JSON.parse(JSON.stringify(payload(economics))))).toMatchObject({ ok: true });
    const { recommendation: r, heading } = describeBriefEconomics(economics);
    for (const [surface, shown] of Object.entries(await everywhere(economics))) {
      for (const text of [label, heading, r!.why, ...r!.based_on, ...r!.not_established, ...r!.improves]) expect(shown, `${surface}: ${text}`).toContain(text);
      for (const [other] of CASES) if (other !== label) expect(shown, surface).not.toContain(other);
    }
    // In the card itself: nothing is behind a tooltip or a closed section.
    expect(planner(economics)).not.toMatch(/ title="|<details/);
    expect(planner(economics)).toContain('href="/settings#costs"');
  });

  it("starter: shows the merchant's own limit as a limit, and nothing about profit, break-even or scaling on orders alone", async () => {
    for (const [surface, shown] of Object.entries(await everywhere(STARTER))) {
      expect(shown, surface).toContain("Up to $21.42/day");
      expect(shown, surface).toContain("$300 maximum over 14 days");
      expect(shown, surface).toContain("Profitability not assessed yet");
      expect(shown, surface).not.toMatch(/Break-even c|Contribution (margin|before)|Target cost per sale|\$76|INSUFFICIENT DATA/);
    }
    const html = await pdf(STARTER);
    expect(html).toContain("Orders alone do not show a profit.");
    expect(html).not.toContain("increase your daily budget gradually");
  });

  it("starter without a limit: asks for that one amount and invents none", async () => {
    for (const [surface, shown] of Object.entries(await everywhere(NO_LIMIT))) {
      expect(shown, surface).toContain("Choose a comfortable test amount to get your starter budget");
      expect(shown.replace(/\$80\b/g, ""), surface).not.toMatch(/\$\d/);   // the product's own price is the only amount
    }
    expect(planner(NO_LIMIT)).toContain("Most you will spend on this test (USD)");
  });

  it("performance-based: what the ads did, what to do now, and that profit is not established without costs", async () => {
    for (const [surface, shown] of Object.entries(await everywhere(PERFORMANCE))) {
      for (const text of ["Keep the budget as it is", "$34/day, no change", "Return on ad spend (ROAS)", "4.70", "has not been established, because some of your costs are missing", "less than about $55"]) expect(shown, `${surface}: ${text}`).toContain(text);
    }
    expect(planner(RAISE)).toContain("Raise the budget to $40.80/day");
  });

  it("a product that is likely to lose money: a plain warning first in the budget section, no recommended amount, and the decision left to the merchant", async () => {
    const LOSING = engine({ verdict: "DO_NOT_LAUNCH", reasons: [{ code: "NEGATIVE_CONTRIBUTION_MARGIN", text: "Each order loses money before any advertising: variable costs exceed net revenue." }],
      unit: { ...engine({}).unit!, contribution: -10, contribution_margin: -0.1389, break_even_cpa: 0, maximum_viable_cpa: 0, target_cpa: 0, break_even_roas: null, target_roas: null, platform_target_roas: null },
      budget: { ...withheld, status: "zero", test_budget: 0, daily_budget: 0 }, recommendation: recommendation({ type: "profitability_aware", costs_complete: true, missing_costs: [] }) });
    const said = "Based on all the evidence we have so far, advertising this product is likely to lose you money and not make a profit. Each order loses money before any advertising: variable costs exceed net revenue. The brief is still yours to use: whether to advertise is your decision.";
    for (const [surface, shown] of Object.entries(await everywhere(LOSING))) {
      expect(shown, surface).toContain(said);
      for (const text of ["No budget recommended", "None recommended", "spend only what you can afford to lose", "-$10"]) expect(shown, `${surface}: ${text}`).toContain(text);
      expect(shown, surface).not.toMatch(/DO NOT LAUNCH|Do not launch|\$-10/);
      const section = shown.slice(shown.lastIndexOf(said));
      expect(section.indexOf("Profitability-aware budget recommendation"), `${surface}: before everything else in the section`).toBeGreaterThan(0);
    }
    expect(planner(LOSING)).toContain('role="alert"');
    const html = await pdf(LOSING);
    expect(html).toContain("Do not raise the budget while this product is likely to lose money.");
    expect(html).toContain("Orders coming in do not mean this product makes money.");
    expect(html).not.toMatch(/increase your daily budget gradually|Break-even ceiling/);
    // Before the brief is written the merchant reads the same evidence. Every other product shows neither.
    expect(lossNotice(LOSING)).toBe(said.replace("The brief is still yours to use: whether to advertise is your decision.", "You can still have the brief: the decision is yours. No credit was charged."));
    for (const [, economics] of CASES) {
      expect(lossNotice(economics)).toBeNull();
      for (const shown of Object.values(await everywhere(economics))) expect(shown).not.toContain("likely to lose");
    }
  });

  it("a product that is not ready to advertise has its amounts held, whatever the type", async () => {
    const held = (verdict: "PILOT" | "INSUFFICIENT_DATA") => ({ version: 1, status: "assessed", verdict, market: null, guidance: { given: false, reason: null, geography: null, channels: null, interests: null },
      readiness: { status: "NOT_READY", holds_budget: true, explanation: "Not ready to advertise: product page.", checks: [{ key: "product_page", label: "Product page", status: "fail", blocking: true, evidence: "The product is not active in Shopify.", fix: "Publish it." }] } }) as BriefAssessment;
    for (const [economics, verdict] of [[STARTER, "INSUFFICIENT_DATA"], [PROFITABILITY, "PILOT"], [PERFORMANCE, "INSUFFICIENT_DATA"]] as const) {
      for (const shown of [planner(economics, held(verdict)), await pdf(economics, held(verdict)), plain(economics, held(verdict))]) {
        expect(shown).toContain("Budget held: not ready to advertise");
        expect(shown).not.toMatch(/\$21\.42|\$300|\$210|\$34\/day/);
      }
    }
  });
});

describe("briefs saved before the types", () => {
  it("read as they did: no type, the same verdict, wording and amounts", async () => {
    const saved = engine({});
    expect(describeBriefEconomics(saved)).toMatchObject({ recommendation: null, verdict_label: "PILOT: a small, limited test", heading: "Pilot: up to $210 over 14 days" });
    expect(describeBriefEconomics(engine(unknownCosts))).toMatchObject({ recommendation: null, verdict_label: "INSUFFICIENT DATA: no recommendation yet", heading: "No budget recommendation yet", daily: "Withheld" });
    for (const shown of Object.values(await everywhere(saved))) expect(shown).not.toMatch(/budget recommendation|What this is based on|Based on:/);
    expect(await pdf(saved)).toContain("Recommended Daily Budget");
    expect(planner(null)).toContain("Test budget");
  });

  it("a recommendation that cannot be read is dropped, not rendered", () => {
    for (const broken of [{ type: "guaranteed" }, { type: "starter", plan: { status: "planned", total: "300" } }, { type: "performance_scaling" }, "starter"]) {
      expect(parseBriefEconomics({ ...STARTER, recommendation: broken })).not.toHaveProperty("recommendation");
    }
  });
});
