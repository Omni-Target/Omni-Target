import { describe, expect, it } from "vitest";
import type { AiInsights, GeneratedCopy, StoreInsights } from "@/components/campaigns/types";
import type { BriefAssessment } from "./brief-assessment";
import { type BriefEconomics, describeBriefEconomics, lossNotice, parseBriefEconomics } from "./brief-economics";
import { buildBriefHTML } from "./brief-html-template";
import { parseBriefPdfParams } from "./brief-pdf-schema";
import type { AdFigures, BriefRecommendation } from "./budget-recommendation";
import { buildBriefPdfPayload, type BuildBriefPdfPayloadParams } from "./campaigns/brief";
import { fullBriefOf, fullBriefText, savedPolicy } from "./full-brief";

/**
 * What a brief says, on its page, in the copied text and in the PDF: all three draw `fullBriefOf`, so each promise is checked on the text
 * and on the document, as the PDF route parses it. ILLUSTRATIVE figures; how they are worked out is tested in modules/economics.
 */
const copy: GeneratedCopy = { headline: "Ride further", primaryText: "Built for deep snow.", description: "Freeride board.", cta: "Shop Now", copywriterNote: "" };
const HOOKS = ["one", "two", "three"].map((n) => ({ angle: `Angle ${n}`, visual_cue: `Film ${n}.`, on_screen_text: `Screen ${n}.`, primary_text_hook: `Say ${n}.` }));
const aiInsights = {
  advantage_plus_guidance: { campaign_type: "Manual Sales with Advantage+ Audience", optimization_event: "Purchase", optimization_reasoning: "Purchase.",
    seed_audience_suggestions: { age_min: 25, age_max: 44, gender: "All", demographic_justification: "Broad.", seed_interests: ["AI Interest Fashion"] } },
  targeting: { locations: [{ name: "AI City London" }], age_min: 25, age_max: 44, gender: "All", interests: ["AI Interest Fashion"] },
  // What briefs from before the budget engine still hold: sized from the shop's sales, and withdrawn.
  budget: { currency: "USD", ad_sets: 1, recommended_daily: 14238, reasoning: "Scaled from your store's regular monthly sales: $3,000,000 baseline.", breakdown: { revenue_based: 3_000_000 },
    optimization_event: { event: "Purchase", reasoning: "" }, strategies: [{ label: "Sweet Spot", daily: 14238, total_daily: 14238, description: "" }] },
  timing: { peak_days: [], launch_recommendation: "", reasoning: "" }, creative_hooks: HOOKS, creative_hooks_status: "generated",
} as unknown as AiInsights;
const storeInsights = { store: { currency: "USD", country: "United States" }, orders: { peak_days: [] } } as unknown as StoreInsights;

const engine = (patch: Partial<BriefEconomics> = {}): BriefEconomics => ({
  version: 1, status: "computed", run_id: "run-1", product_id: 1, calc_version: "econ-1.2.0", policy_version: 3, computed_at: "2026-12-28T10:00:00.000Z", currency: "USD", verdict: "PILOT",
  reasons: [{ code: "NO_SALES_HISTORY", text: "The product has no sales in the last year." }], notes: [], confidence: { economics: "low", acquisition: "unproven", overall: "low", why: [] },
  unit: { net_revenue: 72, variable_costs: 42, contribution: 30, contribution_margin: 0.4167, break_even_cpa: 30, maximum_viable_cpa: 26, target_cpa: 21, break_even_roas: 2.4, target_roas: 3.43, platform_target_roas: 3.6, contribution_upper_bound: null },
  lines: [{ key: "product_cost", label: "Product cost (unit cost)", amount: 30, source: "observed" }, { key: "selling_fees", label: "Other selling fees", amount: 0, source: "confirmed_none" }],
  budget: { status: "recommended", kind: "pilot", test_budget: 210, daily_budget: 15, test_days: 14, max_experimental_loss: 210, binding: "policy", ceilings: { merchant: 600, inventory: null, portfolio: null, policy: 210 }, sales_at_target_cpa: 10 },
  ...patch,
});
const withheld = { ...engine().budget!, status: "withheld" as const, kind: null, test_budget: null, daily_budget: null, test_days: null, max_experimental_loss: null, binding: null, sales_at_target_cpa: null };
const unknownCosts: Partial<BriefEconomics> = { verdict: "INSUFFICIENT_DATA", budget: withheld, lines: [],
  reasons: [{ code: "UNIT_COST_MISSING", text: "No unit cost is recorded in Shopify for the product's variants." }],
  unit: { ...Object.fromEntries(Object.keys(engine().unit!).map((key) => [key, null])), contribution_upper_bound: 76 } as BriefEconomics["unit"] };
const recommendation = (patch: Partial<BriefRecommendation>): BriefRecommendation => ({ type: "starter", costs_complete: false, missing_costs: ["UNIT_COST_MISSING", "PAYMENT_FEES_MISSING"], price: 80, target_country: "US", plan: null, performance: null, progress: null, ...patch });
const figures: AdFigures = { days: 20, waiting_days: 6, spend: 680, purchases: 40, revenue: 3200, impressions: 40000, clicks: 800, click_rate: 0.02, cost_per_click: 0.85, cost_per_purchase: 17, return_on_ad_spend: 4.7, revenue_per_purchase: 80 };
const running = { running: true, campaign_name: "Autumn test", window_days: null, reasons: [], attribution: null, currency: "USD", daily_budget: 34, next_daily_budget: null, figures, other_costs_must_stay_under: null } as const;
const PLAN = { status: "planned", reason: null, total: 300, daily: 21.42, days: 14, limited_by: "test_limit", below_one_order: false } as const;
const STARTER = engine({ ...unknownCosts, recommendation: recommendation({ plan: PLAN }) });
const NO_LIMIT = engine({ ...unknownCosts, recommendation: recommendation({ plan: { ...PLAN, status: "needs_test_limit", reason: "TEST_LIMIT_MISSING", total: null, daily: null, limited_by: null } }) });
const PROFITABILITY = engine({ recommendation: recommendation({ type: "profitability_aware", costs_complete: true, missing_costs: [] }) });
const PERFORMANCE = engine({ ...unknownCosts, recommendation: recommendation({ type: "performance_scaling", performance: { ...running, reasons: [], action: "maintain", other_costs_must_stay_under: 55 } }) });
const CASES: Array<[string, BriefEconomics]> = [["Starter budget recommendation", STARTER], ["Profitability-aware budget recommendation", PROFITABILITY], ["Performance-based scaling recommendation", PERFORMANCE]];

const assessment = (patch: Partial<BriefAssessment> = {}): BriefAssessment => ({
  version: 1, status: "assessed", assessment_id: "a-1", product_id: 1, assessed_at: "2026-11-30T10:00:00.000Z", economics_run_id: "run-1", verdict: "PILOT",
  market: { status: "serviced", target_country: "NG", explanation: "Sold and delivered to NG." }, readiness: { status: "READY", holds_budget: false, explanation: "Every check passes.", checks: [] },
  guidance: {
    given: true, reason: null,
    geography: { scope: "product", scope_orders: 40, window_days: 365, target_country: "NG", explanation: "From 40 of the product's own paid orders with a shipping address.", regions: [], cities: [{ name: "Lagos", country: "NG", orders: 22, share: 0.55 }], cross_border: [] },
    channels: { status: "unknown", scope: "none", orders: 40, attributed: 0, coverage: 0, explanation: "Where buyers come from is not known.", channels: [], meta: { status: "unknown", share: null } },
    interests: { status: "verified", explanation: "1 interest confirmed.", researched_at: "2026-11-30T09:00:00.000Z", token_kind: "app", not_found: ["Mountain Snowboard"], unchecked: [],
      interests: [{ meta_id: "6003071930229", name: "Snowboard", display_name: "Snowboard", topic: "Sports", audience_lower: 8_879_634, audience_upper: 10_442_450, found_by: "search", seed_term: "Snowboards", seed_source: "product_type", api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z" }] },
  },
  ...patch,
});
const page = { key: "product_page", label: "Product page", status: "fail" as const };
const NOT_READY = assessment({ readiness: { status: "NOT_READY", holds_budget: true, explanation: "Not ready.", checks: [{ ...page, blocking: true, evidence: "The product is not active in Shopify.", fix: "Publish it." }] } });
const TRACKING = { key: "tracking", label: "Purchase tracking", status: "attention" as const, blocking: false, evidence: "Omnitarget cannot see a Meta pixel.", fix: "Connect Meta." };
const LOCKED = assessment({ readiness: { status: "NEEDS_ATTENTION", holds_budget: false, launch: "blocked", explanation: "Do not publish an ad yet.",
  checks: [{ ...page, blocking: false, evidence: "Shoppers cannot open this product's page: your store asks visitors for a password.", fix: "Remove the password." }, TRACKING] } });

const params = (change: Partial<BuildBriefPdfPayloadParams> = {}) => buildBriefPdfPayload({ generatedCopy: copy, selectedCta: "Shop Now", aiInsights, storeInsights, goal: "Drive Website Sales", selectedStrategyIndex: 1, selectedDuration: 14,
  brandName: "Board Co", productName: "Freeride", productPrice: 80, gatewayInsight: null, isNewLaunch: false, ...change });
const plain = (html: string) => html.slice(html.indexOf("<body>")).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** What the merchant reads, as the copied text and as the PDF, from what the PDF route lets through. */
async function shown(change: Partial<BuildBriefPdfPayloadParams> = {}) {
  const parsed = parseBriefPdfParams(JSON.parse(JSON.stringify(params(change))));
  if (!parsed.ok) throw new Error("the PDF route would refuse this brief");
  return { text: fullBriefText(fullBriefOf(parsed.params)).replace(/\s+/g, " "), pdf: plain(await buildBriefHTML(parsed.params)) };
}
const each = async (change: Partial<BuildBriefPdfPayloadParams>, check: (words: string, where: string) => void) => { for (const [where, words] of Object.entries(await shown(change))) check(words, where); };

describe("the ad", () => {
  it("is printed exactly as it was written, with only what it has", async () => {
    const stored = { headline: "AirPods Pro Case, Shot in 4K", primaryText: "Fits your iPhone 15 & AirPods.\nSee shop.example:8080/cases,new.", description: "By McQueen & deBeer;two sizes,XL included.", copywriterNote: "Lead with the fit:it is why people look." };
    await each({ generatedCopy: { ...stored, cta: "Shop Now" } }, (words, where) => { for (const line of [stored.headline, ...stored.primaryText.split("\n"), stored.description, stored.copywriterNote, ...HOOKS.flatMap((hook) => [hook.visual_cue, hook.on_screen_text, hook.primary_text_hook])]) expect(words, where).toContain(line); });
    await each({ generatedCopy: { ...copy, description: "", copywriterNote: null }, aiInsights: { ...aiInsights, creative_hooks: HOOKS.slice(0, 1) } }, (words) => expect(words).not.toMatch(/Copywriter’s note|Description:|Say two|three openings|null|undefined/));
    expect(fullBriefOf(params({ aiInsights: { ...aiInsights, creative_hooks: [] } })).openings).toEqual([]);
  });

  it("says when an offer in it ends, and nothing without one", async () => {
    await each({ offerValidUntil: "2027-01-31T23:00:00.000Z" }, (words) => expect(words).toContain("Offer valid until January 31, 2027 at 11:00 PM UTC"));
    await each({ offerValidUntil: null }, (words) => expect(words).not.toContain("Offer valid until"));
  });
});

describe("who sees it", () => {
  it("shows the places and Meta's own interests from the assessment, never the writer's", async () => {
    await each({ economics: engine(), assessment: assessment() }, (words) => {
      for (const one of ["Nigeria", "Lagos · 22 orders (55%)", "Snowboard"]) expect(words).toContain(one);
      expect(words).not.toMatch(/AI Interest Fashion|AI City London|Mountain Snowboard/);
    });
  });

  it("says that an age is the writer's suggestion, and of an older brief that places and interests are too", async () => {
    await each({}, (words) => {
      expect(words).toContain("The writer suggested this. Shopify doesn’t tell us how old your buyers are.");
      expect(words).toContain("The writer suggested these. They don’t come from your orders");
      expect(words).toContain("AI Interest Fashion");
    });
    expect(fullBriefOf(params()).who.interestsNote).toMatch(/writer/);
    expect(fullBriefOf({ ...params(), ageSuggested: false }).who.age).toMatchObject({ known: false });
  });

  it("always says where it may not be advertised, with places or without, and never “nationwide” (OT-ONEOFF-01, R3-5)", async () => {
    const limited = assessment({ location_scope: { mode: "all_except", countries: ["SE", "NO"] } });
    for (const one of [limited, { ...limited, guidance: { ...limited.guidance!, geography: { ...limited.guidance!.geography!, cities: [] } } }]) await each({ assessment: one }, (words) => {
      expect(words).toContain("do not advertise this product in Norway, Sweden.");
      expect(words).not.toMatch(/nationwide|worldwide/i);
    });
  });
});

describe("the money", () => {
  it.each(CASES)("%s: its name, why, what it is based on, its limits and what would improve it are all there", async (label, economics) => {
    expect(parseBriefEconomics(JSON.parse(JSON.stringify(economics)))).toEqual(economics);
    const said = describeBriefEconomics(economics).recommendation!;
    await each({ economics }, (words, where) => {
      for (const text of [label, said.why, ...said.based_on, ...said.not_established, ...said.improves]) expect(words, `${where}: ${text}`).toContain(text);
      for (const [other] of CASES) if (other !== label) expect(words, where).not.toContain(other);
      expect(words, where).not.toContain("likely to lose");
    });
  });

  it("starter: the merchant's own limit, and nothing about profit on orders alone", async () => {
    await each({ economics: STARTER }, (words, where) => {
      for (const amount of ["$300", "$21.42"]) expect(words, where).toContain(amount);
      expect(words, where).toContain("Orders alone don’t show a profit.");
      expect(words, where).not.toMatch(/INSUFFICIENT|What you keep from a sale|The most ads can cost you|raise the budget slowly/);
    });
  });

  it("starter without a limit: asks for that one amount and invents none", async () => {
    await each({ economics: NO_LIMIT }, (words, where) => {
      expect(words, where).toContain("Enter the most you are comfortable spending on this test.");
      expect(words.replace(/\$80\b/g, "").replace(/\$76\b/g, ""), where).not.toMatch(/\$\d/);   // its price, and what a sale could leave at most
    });
  });

  it("performance-based: what to do now, and that profit isn't known without the costs", async () => {
    await each({ economics: PERFORMANCE }, (words, where) => { for (const text of ["Keep the budget as it is", "$34/day, no change", "4.70", "less than about $55"]) expect(words, `${where}: ${text}`).toContain(text); });
  });

  it("a likely loss: the warning first, no amount recommended, and the decision left to the merchant (D22)", async () => {
    const LOSING = engine({ verdict: "DO_NOT_LAUNCH", reasons: [{ code: "NEGATIVE_CONTRIBUTION_MARGIN", text: "Each order loses money before any advertising: variable costs exceed net revenue." }],
      unit: { ...engine().unit!, contribution: -10, contribution_margin: -0.1389, break_even_cpa: 0, maximum_viable_cpa: 0, target_cpa: 0, break_even_roas: null, target_roas: null, platform_target_roas: null },
      budget: { ...withheld, status: "zero", test_budget: 0, daily_budget: 0 }, recommendation: recommendation({ type: "profitability_aware", costs_complete: true, missing_costs: [] }) });
    const warning = describeBriefEconomics(LOSING).warning!.text;
    expect(warning).toContain("whether to advertise is your decision");
    await each({ economics: LOSING }, (words, where) => {
      expect(words, where).toContain(warning);
      expect(words.indexOf("Profitability-aware budget recommendation"), where).toBeGreaterThan(words.indexOf(warning));
      for (const text of ["spend only what you can afford to lose", "-$10", "Don’t raise the budget while you’re likely to lose money on it."]) expect(words, `${where}: ${text}`).toContain(text);
      expect(words, where).not.toMatch(/DO NOT LAUNCH|Do not launch|\$-10|raise the budget slowly/);
    });
    expect(lossNotice(LOSING)).toContain("You can still have the brief: the decision is yours. No credit was charged.");
    for (const [, economics] of CASES) expect(lossNotice(economics)).toBeNull();
  });

  it("holds every amount back while the product isn't ready for ads", async () => {
    for (const economics of [engine(), STARTER, PROFITABILITY, PERFORMANCE]) await each({ economics, assessment: NOT_READY }, (words, where) => {
      expect(words, where).toContain("We’re holding the amount back for now");
      expect(words, where).toContain("It isn’t active in Shopify");
      expect(words, where).not.toMatch(/\$21\.42|\$300|\$210|\$15\b|\$34\/day/);
    });
  });

  it("an engine's test in plain sentences, as limits and not a forecast", async () => {
    await each({ economics: engine(), assessment: assessment() }, (words) => {
      for (const text of ["Test it with up to $210 over 14 days", "about 10 sales if each one costs you $21 in ads", "Stop if you’ve lost $210.", "limits and not a forecast"]) expect(words).toContain(text);
      expect(words).not.toMatch(/Pilot:|PILOT|policy/);
    });
  });

  it("an older brief: the merchant's own limit or no amount at all, never one sized from the shop's sales (S0.6, BIZ-01, BIZ-04)", async () => {
    await each({ maxTestBudget: 280 }, (words) => { for (const text of ["Spend up to $280 over 14 days", "$20", "You set this limit yourself"]) expect(words).toContain(text); });
    await each({}, (words) => { expect(words).toContain("We can’t suggest an amount yet"); expect(words.replace(/\$80\b/g, "")).not.toMatch(/\$\d/); });
    for (const maxTestBudget of [280, null]) await each({ maxTestBudget }, (words) => expect(words).not.toMatch(/14,238|3,000,000|Sweet Spot|monthly sales|overseas|Combined/i));
  });

  it("promises no profit, and invents no cost (BIZ-05)", async () => {
    for (const economics of [null, engine(), STARTER, PROFITABILITY]) await each({ economics }, (words) => expect(words).not.toMatch(/keeps each order profitable|Profitable Orders|exceptional return|guarantees? (?:a )?profit/i));
  });
});

describe("before it goes live", () => {
  it("a shop that visitors can't open is said, with not starting yet, and the budget stays", async () => {
    await each({ economics: engine(), assessment: LOCKED }, (words) => {
      for (const text of ["Buyers can’t open your shop yet", "Don’t start yet, because your shop isn’t ready for visitors", "$210"]) expect(words).toContain(text);
      expect(words).not.toMatch(/All \d+ shop checks look fine/);
    });
  });

  it("never says that Meta receives the sales: not from the goal, the merchant's word or what Shopify counted", async () => {
    const said = assessment({ readiness: { ...LOCKED.readiness!, checks: [{ ...TRACKING, status: "pass", evidence: "The merchant confirms it.", fix: null }] } });
    const store = { ...storeInsights, prespend: { analytics: { window_days: 90, recent_funnel: { source: "shopifyql_sessions", window_days: 30, sessions: 400, cart_sessions: 50, checkout_sessions: 25, completed_checkout_sessions: 12, checkout_conversion_rate: 0.48 } } } } as unknown as StoreInsights;
    for (const one of [LOCKED, assessment(), null]) await each({ assessment: one, storeInsights: store }, (words) => {
      expect(words).toContain("We can’t confirm that Meta receives this from your shop.");
      expect(words).toContain("In 30 days, 50 visits had something in the cart, 25 reached checkout and 12 finished it.");
      expect(words).toContain("It doesn’t show whether Meta receives your sales.");
    });
    await each({ assessment: said }, (words) => expect(words).toContain("Purchase tracking is set up in your shop, but we haven’t checked it with Meta."));
  });

  it("says what was found about Meta's rules, and never that Meta approved it", async () => {
    const at = { assessed_at: "2026-12-27T10:00:00.000Z" };
    for (const [policy, words] of [[{ decision: "allow", ...at }, "We found no Meta rule against this product"], [{ decision: "allow_with_constraints", ...at }, "Meta allows this product, with conditions"], [null, "This brief doesn’t say what Meta’s rules say"]] as const) {
      const text = fullBriefText(fullBriefOf({ ...params(), policy }));
      expect(text).toContain(words);
      expect(text).toContain("Meta reviews every ad itself");
      if (policy) expect(text).toContain("We checked on 27 December. This isn’t Meta’s approval");
    }
    expect(savedPolicy({ policy: { decision: "refuse" } })).toBeNull();
    expect(savedPolicy({ policy: { decision: "allow", ...at } })).toEqual({ decision: "allow", ...at });
  });
});

describe("why this product", () => {
  const productDecision = { logic_version: 1 as const, source: "shopify_accessible_paid_orders_and_catalog" as const, as_of: "2026-09-22T00:00:00.000Z", role: "Gateway" as const, role_confidence: "directional" as const,
    first_order_count: 8, identified_first_orders: 12, first_order_reach: 0.6667, later_order_count: 1, identified_later_orders: 12, later_order_reach: 0.0833, role_reason: "", follow_up_60d: { eligible_first_order_buyers: 8, buyers_with_another_order: 3, repeat_rate: 0.375 },
    test_readiness: "hold" as const, readiness_reasons: [], limitations: [] };

  it("counts the buyers it can see, with where that comes from", async () => {
    await each({ gatewayInsight: { currentProductClassification: "Gateway", currentProductName: "Freeride", productDecision } }, (words) => {
      for (const text of ["8 people had it in their first order, out of 12 first orders we can see.", "3 of the 8 who started with it at least 60 days ago came back within 60 days.", "This comes from your Shopify orders, read on 22 September"]) expect(words).toContain(text);
    });
  });

  it("says so when it can't tell, and calls nothing a Gateway product", async () => {
    await each({}, (words) => { expect(words).toContain("written without your order history"); expect(words).not.toMatch(/Gateway|First-Order Magnet/); });
    await each({ isNewLaunch: true }, (words) => expect(words).toContain("there are no orders to learn from yet"));
  });
});
