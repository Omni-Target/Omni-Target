import { describe, expect, it } from "vitest";
import { describeBriefEconomics, parseBriefEconomics } from "@/lib/brief-economics";
import { acquisitionFromCampaigns, commitmentsFromCampaigns, type CampaignDay, type TrackedCampaign } from "./feedback";
import { budgetGuidance, performanceEvidence, recomputeGuidance, selectRecommendationType } from "./guidance";
import { recordedRows, runEconomics } from "./run";
import type { ReconciliationEvidence } from "./reconciliation";
import { toBriefEconomics } from "./snapshot";
import { buildScenario, COMPLETE_COSTS, HEALTHY_80, type Scenario } from "./__fixtures__/scenario";
import { POLICY_V3 } from "./__fixtures__/policy-v3";

/**
 * Which budget recommendation a product gets, and what it holds (owner decision 2026-12-28, "useful from day one").
 * ILLUSTRATIVE: the $80 product (contribution $30, break-even $30, target $21) under the policy active on staging. As of
 * 2026-11-24 with a 7-day attribution lag, days up to 2026-11-17 are old enough to judge.
 */
const AS_OF = "2026-11-24T00:00:00Z";
const LIMITS = { ad_test_limit: 600, ad_daily_limit: 100, ad_monthly_limit: 3000, purchase_event_basis: 1 } as const;
/** A store that opened today: a price and stock, and nothing else. */
const NEW_STORE: Scenario = { variants: [{ price: 80, cost: null, available: 50 }] };
/** The same store once its costs and expected rates are entered. Still no order, and no ad. */
const COSTS_ENTERED: Scenario = { variants: [{ price: 80, cost: 30, available: 500 }],
  inputs: { ...COMPLETE_COSTS, expected_discount_rate: { estimate: 0.05 }, expected_refund_rate: { estimate: 0.05 }, expected_return_rate: { estimate: 0.05 } } };
const SELLING_WITHOUT_COSTS: Scenario = { ...HEALTHY_80, variants: [{ price: 80, cost: null, units: 100, available: 500 }] };

const days = (n: number, spend: number, conversions: number, extra: Partial<CampaignDay> = {}, last = "2026-11-17"): CampaignDay[] =>
  Array.from({ length: n }, (_, i) => ({ day: new Date(Date.parse(`${last}T00:00:00Z`) - (n - 1 - i) * 86_400_000).toISOString().slice(0, 10),
    spend, conversions, conversion_value: conversions * 80, clicks: 40, impressions: 2000, fx_to_shop: 1, fx_source: "same currency", ...extra }));
const campaign = (results: CampaignDay[], patch: Partial<TrackedCampaign> = {}): TrackedCampaign => ({ id: "c-1", name: "Autumn test", product_ids: [1], status: "active",
  currency: "USD", daily_budget: 34, authorised_budget: 1000, max_loss: 600, recommendation_run_id: null, started_on: "2026-10-01", last_scaled_on: null, results, ...patch });
/** 40 purchases at $17 that can be judged, and a last week that cannot be yet. */
const SELLS_WELL = [...days(20, 34, 2), ...days(6, 34, 2, {}, "2026-11-23")];
const RECONCILED: ReconciliationEvidence = { from: "2026-10-28", to: "2026-11-24", timezone: "UTC", placed: 60, paid: 60, capi_sent: 60, capi_connected: true, orders_fresh_at: AS_OF, review: null };

/** The whole path a brief takes (service.ts), without the database: engine, readiness, type, record, snapshot, wording. */
function recommend(scenario: Scenario, options: { campaigns?: TrackedCampaign[]; testDays?: number; reconciliation?: ReconciliationEvidence | null; limits?: Scenario["inputs"] } = {}) {
  const built = buildScenario({ ...scenario, inputs: { ...scenario.inputs, ...(options.limits ?? LIMITS) }, policy: POLICY_V3.settings });
  const campaigns = options.campaigns ?? [];
  const result = runEconomics({ evidence: built.evidence, products: [{ product: built.product, inputs: built.inputs,
    acquisition: acquisitionFromCampaigns(campaigns, 1, "USD", AS_OF, built.policy) }], policy: built.policy,
    commitments: commitmentsFromCampaigns(campaigns, "USD", built.policy), monthlyLimit: built.inputs.ad_monthly_limit.value, testDays: options.testDays ?? 14 });
  const recorded = result.recommendations[0];
  const inputs = { performance: performanceEvidence({ campaigns, recommendation: recorded.output, policy: built.policy, asOf: recorded.args.asOf,
    dailyLimit: built.inputs.ad_daily_limit.value, reconciliation: options.reconciliation ?? null }),
    monthly_available: result.portfolio?.available ?? null, commitments_unknown: result.portfolio?.unknown_commitments ?? false };
  recorded.guidance = { inputs, output: budgetGuidance({ args: recorded.args, recommendation: recorded.output, ...inputs }) };
  const row = JSON.parse(JSON.stringify(recordedRows(result)[0]));
  const economics = toBriefEconomics(recorded.output, { runId: "run-1", policyVersion: 3, computedAt: AS_OF }, recorded.guidance.output);
  // Whatever the case: it recomputes from its record, the snapshot parses back to itself, and both stay small.
  expect(recomputeGuidance(row.inputs)).toEqual(recorded.guidance.output);
  expect(row.outputs.guidance).toEqual(JSON.parse(JSON.stringify(recorded.guidance.output)));
  expect(parseBriefEconomics(JSON.parse(JSON.stringify(economics)))).toEqual(economics);
  expect(JSON.stringify(row.inputs).length + JSON.stringify(row.outputs).length).toBeLessThan(30_000);
  return { engine: recorded.output, guidance: recorded.guidance.output!, economics, text: describeBriefEconomics(economics), row };
}
const said = (text: ReturnType<typeof describeBriefEconomics>) => JSON.stringify(text);

describe("choosing the type", () => {
  it("follows the readiness of the costs and of the ad results, each on its own", () => {
    expect([[false, false], [true, false], [false, true], [true, true]].map(([costs, performance]) => selectRecommendationType({ costs, performance })))
      .toEqual(["starter", "profitability_aware", "performance_scaling", "performance_scaling"]);
  });

  it("the four kinds of merchant, from what each really has", () => {
    const tests = [campaign(SELLS_WELL)];
    expect([recommend(NEW_STORE), recommend(COSTS_ENTERED), recommend(SELLING_WITHOUT_COSTS, { campaigns: tests }), recommend(HEALTHY_80, { campaigns: tests })]
      .map(({ guidance }) => [guidance.type, guidance.costs_complete])).toEqual([["starter", false], ["profitability_aware", true], ["performance_scaling", false], ["performance_scaling", true]]);
  });

  it("gives none for a product that cannot be advertised as it is", () => {
    for (const scenario of [{ ...HEALTHY_80, status: "draft" }, { variants: [] }] as Scenario[]) {
      const built = buildScenario({ ...scenario, policy: POLICY_V3.settings });
      const [{ args, output }] = runEconomics({ evidence: built.evidence, products: [{ product: built.product, inputs: built.inputs }], policy: built.policy, commitments: [], monthlyLimit: null }).recommendations;
      expect(budgetGuidance({ args, recommendation: output, performance: null, monthly_available: null, commitments_unknown: false }), output.verdict).toBeNull();
    }
  });
});

describe("starter", () => {
  it("asks a new merchant for one thing, the most they are comfortable spending, and suggests no amount itself", () => {
    const { guidance, text } = recommend(NEW_STORE, { limits: {} });
    expect(guidance).toMatchObject({ type: "starter", plan: { status: "needs_test_limit", total: null, daily: null }, performance: null, progress: null });
    expect(text).toMatchObject({ heading: "Choose a comfortable test amount to get your starter budget", daily: "Not set", total: "Not set", verdict_label: "Profitability not assessed yet" });
    expect(text.explanation).toContain("It is the only thing we need");
  });

  it("spreads the merchant's own limit over the test, never above it, and says that it is a limit", () => {
    const { guidance, text } = recommend(NEW_STORE, { limits: { ad_test_limit: 300 }, testDays: 14 });
    expect(guidance.plan).toEqual({ status: "planned", reason: null, total: 300, daily: 21.42, days: 14, limited_by: "test_limit", below_one_order: false });
    expect(text).toMatchObject({ heading: "Starter test: up to $300 over 14 days", daily: "Up to $21.42/day", total: "$300 maximum over 14 days", duration: "14-day test" });
    expect(text.explanation).toMatch(/your spending limit, not a budget we worked out as the best one/);
    expect(recommend(NEW_STORE, { limits: { ad_test_limit: 70 }, testDays: 7 })).toMatchObject({ guidance: { plan: { daily: 10, days: 7, below_one_order: true } },
      text: { explanation: expect.stringContaining("less than one order of this product brings in ($80 each)") } });
  });

  it("keeps to the smallest of the merchant's limits, and to the stock and the campaigns they have", () => {
    const plan = (limits: Scenario["inputs"], more: Partial<Scenario> = {}, campaigns: TrackedCampaign[] = []) => recommend({ ...NEW_STORE, ...more }, { limits, campaigns }).guidance.plan;
    expect(plan({ ad_test_limit: 300, ad_max_loss: 140 })).toMatchObject({ total: 140, daily: 10, limited_by: "max_loss" });
    expect(plan({ ad_test_limit: 300, ad_monthly_limit: 200 })).toMatchObject({ total: 200, limited_by: "monthly_limit" });
    expect(plan({ ad_test_limit: 300, ad_daily_limit: 5 })).toMatchObject({ total: 70, daily: 5, limited_by: "daily_limit" });
    const another = campaign(days(3, 10, 0), { product_ids: [2], authorised_budget: 5000, daily_budget: 100 });
    expect(plan({ ad_test_limit: 300, ad_monthly_limit: 200 }, {}, [another])).toMatchObject({ status: "none", reason: "PORTFOLIO_LIMIT_REACHED", total: null });
    expect(plan({ ad_test_limit: 300 }, {}, [campaign(days(3, 10, 0))])).toMatchObject({ status: "none", reason: "ALREADY_IN_ACTIVE_CAMPAIGN" });
    expect(plan({ ad_test_limit: 0.05 })).toMatchObject({ status: "none", reason: "BUDGET_BELOW_MINIMUM_TEST" });
    // Stock that is all needed for the usual orders stops it; stock that was never read, or is not tracked, does not.
    const selling = { variants: [{ price: 80, cost: null, units: 900, available: 5 }], orders: 900, recentUnits: 90 };
    expect(plan({ ad_test_limit: 300 }, selling)).toMatchObject({ status: "none", reason: "INVENTORY_LIMITED" });
    for (const variant of [{ price: 80, cost: null }, { price: 80, cost: null, tracked: false }]) expect(plan({ ad_test_limit: 300 }, { variants: [variant] })).toMatchObject({ status: "planned", total: 300 });
  });

  it("claims no profit, margin, break-even, sales or outcome, and shows no figure about them", () => {
    for (const limits of [{}, { ad_test_limit: 300 }]) {
      const { text, economics } = recommend(NEW_STORE, { limits });
      expect(economics).toMatchObject({ verdict: "INSUFFICIENT_DATA", budget: { test_budget: null, daily_budget: null } });
      expect(text.figures).toEqual([]);
      expect(text.reasons).toEqual([]);
      const { not_established, improves, ...claims } = text.recommendation!;
      expect(JSON.stringify([text.heading, text.daily, text.total, text.explanation, claims.based_on])).not.toMatch(/break-even|margin|ROAS|forecast|expect(ed)? sales|target cost/i);
      expect(not_established.join(" ")).toMatch(/profit margin.*before you lose money.*How many clicks or sales/);
      expect(improves[0]).toContain("Cost per item");
      expect(improves[1]).toMatch(/payment processing fees.*shipping cost per order.*never treat a blank as zero/);
    }
  });
});

describe("profitability-aware", () => {
  it("needs the costs and no ad: the engine's own verdict, figures and budget are shown unchanged", () => {
    const { engine, guidance, text } = recommend(COSTS_ENTERED);
    expect(engine).toMatchObject({ verdict: "PILOT", budget: { status: "recommended" } });
    expect(guidance).toMatchObject({ type: "profitability_aware", costs_complete: true, missing_costs: [], plan: null, performance: null, progress: null });
    const before = describeBriefEconomics(toBriefEconomics(engine, { runId: "run-1", policyVersion: 3, computedAt: AS_OF }));
    expect({ ...text, recommendation: null }).toEqual(before);
    expect(text.recommendation!.why).toMatch(/product costs and selling expenses into account.*still depends on how they perform/);
    expect(text.recommendation!.not_established[0]).toMatch(/Only a campaign can show that/);
  });

  it("a cost declared as none is a zero that is said out loud; a blank is asked for and settles nothing", () => {
    const declared = recommend(COSTS_ENTERED);
    expect(declared.text.recommendation!.based_on.join("\n")).toMatch(/do not apply, counted as zero: landed costs and other selling fees/i);
    expect(declared.text.recommendation!.based_on.join("\n")).toMatch(/Your own estimates.*discounts/);
    const without = (key: keyof typeof COMPLETE_COSTS) => { const inputs = { ...COSTS_ENTERED.inputs }; delete inputs[key]; return recommend({ ...COSTS_ENTERED, inputs }); };
    for (const [key, code, asked] of [["selling_fee_rate", "SELLING_FEES_UNCONFIRMED", "other selling fees"], ["shipping_cost_per_order", "SHIPPING_COST_MISSING", "shipping cost per order"]] as const) {
      const blank = without(key);
      expect(blank.guidance, key).toMatchObject({ type: "starter", costs_complete: false, missing_costs: [code] });
      expect(blank.engine.economics.contribution, key).toBeNull();
      expect(blank.text.recommendation!.improves[0], key).toContain(asked);
      // An entered 0 is as good as "does not apply".
      expect(recommend({ ...COSTS_ENTERED, inputs: { ...COSTS_ENTERED.inputs, [key]: 0 } }).guidance.type, key).toBe("profitability_aware");
    }
  });

  it("a new store with tax inside its prices can get there: its tax rate is one more optional answer", () => {
    const vat: Scenario = { ...COSTS_ENTERED, taxesIncluded: true };
    expect(recommend(vat).guidance).toMatchObject({ type: "starter", missing_costs: ["TAX_RATE_UNKNOWN"] });
    expect(recommend({ ...vat, inputs: { ...vat.inputs, price_tax_rate: 0.2 } }).guidance.type).toBe("profitability_aware");
  });

  it("costs that already exceed the revenue settle it, with the rest still missing: no starter plan for a certain loss", () => {
    const { engine, guidance, text } = recommend({ variants: [{ price: 10, cost: 12, available: 50 }] });
    expect(engine.verdict).toBe("DO_NOT_LAUNCH");
    expect(guidance).toMatchObject({ type: "profitability_aware", costs_complete: false, plan: null });
    expect(text).toMatchObject({ heading: "No budget recommended", daily: "None recommended", verdict_label: "Not recommended: likely to lose money", recommendation: { why: expect.stringContaining("already come to more than an order brings in") } });
    expect(text.warning!.text).toContain("Each order loses money before any advertising");
  });
});

describe("the warning of a loss", () => {
  const LOSING: Scenario = { ...HEALTHY_80, variants: [{ price: 80, cost: 70, units: 100, available: 500 }] };
  const BAD_ADS = days(20, 50, 1);   // $50 a sale, and a sale leaves $30

  it("is given for a loss the evidence shows: on the order itself, on its ads, and with costs still missing", () => {
    const shown = {
      order: recommend(LOSING), ads: recommend(HEALTHY_80, { campaigns: [campaign(BAD_ADS, { max_loss: null })], reconciliation: RECONCILED }),
      ended: recommend(HEALTHY_80, { campaigns: [campaign(BAD_ADS, { status: "ended" })] }),
      costs_missing: recommend(SELLING_WITHOUT_COSTS, { campaigns: [campaign(days(20, 200, 1), { max_loss: null })] }),
    };
    for (const [which, { text }] of Object.entries(shown)) {
      expect(text.warning, which).toMatchObject({ title: "Warning: this product is likely to lose money",
        text: expect.stringMatching(/^Based on all the evidence we have so far, advertising this product is likely to lose you money and not make a profit\. .+ whether to advertise is your decision\.$/) });
    }
    expect(shown.order.engine.verdict).toBe("DO_NOT_LAUNCH");
    expect(shown.order.text).toMatchObject({ heading: "No budget recommended", reasons: [], recommendation: { why: expect.stringContaining("nothing is left to pay for ads") } });
    expect(shown.order.text.figures).toContainEqual(["Contribution before advertising", expect.stringMatching(/^-\$\d/)]);
    expect(shown.costs_missing.text).toMatchObject({ verdict_label: "Not recommended: likely to lose money", heading: "Pause this campaign" });
    expect(JSON.stringify(shown.costs_missing.text)).not.toMatch(/has not been established|Whether these ads make a profit/);
  });

  it("is not given where a loss is not shown: costs or results that are missing, or ads over target but under break-even", () => {
    for (const { text } of [recommend({ variants: [{ price: 80, cost: null, available: 50 }] }), recommend(SELLING_WITHOUT_COSTS), recommend(HEALTHY_80), recommend(HEALTHY_80, { campaigns: [campaign(SELLS_WELL)], reconciliation: RECONCILED }),
      recommend(HEALTHY_80, { campaigns: [campaign(days(20, 54, 2))], reconciliation: RECONCILED })]) expect(text.warning).toBeNull();
  });
});

describe("performance-based", () => {
  it("with costs: the campaign rules decide, against what a sale can pay for", () => {
    const at = (results: CampaignDay[], reconciliation: ReconciliationEvidence | null = RECONCILED, patch: Partial<TrackedCampaign> = {}) => recommend(HEALTHY_80, { campaigns: [campaign(results, patch)], reconciliation });
    const up = at(SELLS_WELL);
    expect(up.guidance.performance).toMatchObject({ running: true, action: "increase", daily_budget: 34, next_daily_budget: 40.8, attribution: null, other_costs_must_stay_under: null });
    expect(up.text).toMatchObject({ heading: "Raise the budget to $40.80/day", daily: "$40.80/day", duration: "Already running" });
    expect(up.text.explanation).toMatch(/about \$17 in ads.*within your \$21 target.*below your \$30 break-even/);
    expect(up.text.figures).toEqual(expect.arrayContaining([["Ad spend", "$680"], ["Purchases from ads", "40"], ["Revenue from ads", "$3,200"], ["Cost per purchase (CPA)", "$17"],
      ["Return on ad spend (ROAS)", "4.70"], ["Impressions", "40,000"], ["Clicks", "800"], ["Click rate (CTR)", "2.00%"], ["Cost per click (CPC)", "$0.85"], ["Break-even cost per sale", "$30"]]));
    expect(at(days(20, 54, 2)).guidance.performance).toMatchObject({ action: "maintain", reasons: ["CPA_ABOVE_TARGET"] });   // $27: under break-even, over target
    expect(at(days(20, 50, 1), RECONCILED, { max_loss: null }).guidance.performance).toMatchObject({ action: "pause", reasons: ["CPA_ABOVE_BREAK_EVEN"], next_daily_budget: 0 });
    expect(up.text.recommendation!.based_on).toEqual(expect.arrayContaining(['Your running campaign "Autumn test": $680 spent and 40 purchases over 20 days',
      "The latest 6 days with results are left out, because sales can still be added to them", "The product's price and everything an order costs you"]));
    // Purchases that do not agree with Shopify's orders raise nothing, and the merchant is told.
    const unchecked = at(SELLS_WELL, { ...RECONCILED, placed: 5, paid: 5 });
    expect(unchecked.guidance.performance).toMatchObject({ action: "maintain", attribution: "ATTRIBUTION_OVER_COUNT" });
    expect(unchecked.text.recommendation!.not_established.join(" ")).toContain("Meta reports more purchases than Shopify recorded");
  });

  it("without costs: says plainly that profit is not established, and never advises more spend, whatever the return", () => {
    const { engine, guidance, text } = recommend(SELLING_WITHOUT_COSTS, { campaigns: [campaign(days(20, 4, 3))], reconciliation: RECONCILED });   // ROAS 60
    expect(engine.verdict).toBe("INSUFFICIENT_DATA");
    expect(guidance).toMatchObject({ type: "performance_scaling", costs_complete: false, performance: { action: "maintain", next_daily_budget: null, figures: { return_on_ad_spend: 60 } } });
    expect(text).toMatchObject({ verdict_label: "Profitability not assessed yet", heading: "Keep the budget as it is", daily: "$34/day, no change" });
    expect(text.explanation).toMatch(/cannot show whether each sale makes a profit, so we do not advise spending more until your costs are known/);
    expect(text.recommendation!.why).toContain("has not been established, because some of your costs are missing");
    expect(text.recommendation!.not_established[0]).toBe("Whether these ads make a profit. A good return on ad spend alone does not show it.");
    expect(said(text)).not.toMatch(/break-even|Contribution/i);
  });

  it("without costs, only a loss that no missing cost could undo lowers the spend", () => {
    // At most $76 is left of an order even if every unknown cost were nothing.
    const at = (results: CampaignDay[], patch: Partial<TrackedCampaign> = {}, scenario = SELLING_WITHOUT_COSTS) => recommend(scenario, { campaigns: [campaign(results, { max_loss: null, ...patch })] });
    const most = at(SELLS_WELL).engine.economics.contribution_upper_bound!;
    expect(most).toBeGreaterThan(50);
    expect(at(days(20, 200, 1)).guidance.performance).toMatchObject({ action: "pause", reasons: ["CPA_ABOVE_ORDER_VALUE"] });
    expect(at(days(20, most * 1.05, 1)).guidance.performance).toMatchObject({ action: "reduce", reasons: ["CPA_ABOVE_ORDER_VALUE"], next_daily_budget: null });
    expect(at(days(20, most * 0.95, 1)).guidance.performance).toMatchObject({ action: "maintain" });
    expect(at(days(5, 200, 0), { max_loss: 900 }).guidance.performance).toMatchObject({ action: "pause", reasons: ["LOSS_LIMIT_REACHED", "CPA_ABOVE_ORDER_VALUE"] });
    const guide = at(SELLS_WELL);
    const judged = guide.row.inputs.guidance.performance.running.measure;
    expect(guide.guidance.performance!.other_costs_must_stay_under).toBeCloseTo(80 - judged.cpa_upper, 2);
  });

  it("a few clicks, a few sales, days too recent, a diagnostic test or a shared campaign are not enough: it falls back, and says how far along they are", () => {
    const few = [campaign(days(10, 10, 0).map((d, i) => ({ ...d, conversions: i < 8 ? 1 : 0 })))];
    for (const [scenario, type] of [[SELLING_WITHOUT_COSTS, "starter"], [HEALTHY_80, "profitability_aware"]] as const) {
      const { guidance, text } = recommend(scenario, { campaigns: few });
      expect(guidance).toMatchObject({ type, performance: null, progress: { purchases: 8, needed: 20 } });
      expect(text.recommendation!.why).toContain("8 purchases that we can count so far, and we need about 20");
      const other = (patch: Partial<TrackedCampaign>, results = SELLS_WELL) => recommend(scenario, { campaigns: [campaign(results, patch)] }).guidance.type;
      expect(other({}, days(3, 1, 0))).toBe(type);
      expect(other({}, days(5, 34, 8, {}, "2026-11-23"))).toBe(type);   // 40 purchases, all in the last week
      expect(other({ purpose: "diagnostic" })).toBe(type);
      expect(other({ product_ids: [1, 2] })).toBe(type);
      expect(other({ product_ids: [2] })).toBe(type);
    }
  });

  it("results of campaigns that have ended still count: with costs the engine's budget applies, without them the merchant's limit", () => {
    const ended = [campaign(SELLS_WELL, { status: "ended" })];
    const known = recommend(HEALTHY_80, { campaigns: ended });
    expect(known.guidance).toMatchObject({ type: "performance_scaling", plan: null, performance: { running: false, action: null, window_days: 90 } });
    expect(known.engine).toMatchObject({ verdict: "GO" });
    expect(known.text.heading).toBe(`Controlled test: up to $${known.engine.budget.test_budget} over 14 days`);
    const unknown = recommend(SELLING_WITHOUT_COSTS, { campaigns: ended });
    expect(unknown.guidance).toMatchObject({ type: "performance_scaling", plan: { status: "planned", total: 600 }, performance: { action: null } });
    const lost = recommend(SELLING_WITHOUT_COSTS, { campaigns: [campaign(days(20, 200, 1), { status: "ended" })] });
    expect(lost.guidance).toMatchObject({ type: "performance_scaling", plan: null, performance: { action: null, reasons: ["CPA_ABOVE_ORDER_VALUE"] } });
    expect(lost.text).toMatchObject({ heading: "Do not run these ads again as they were", daily: "None" });
  });

  it("a figure no day recorded is left out, never shown as zero", () => {
    const { guidance, text } = recommend(HEALTHY_80, { campaigns: [campaign(days(20, 34, 2, { clicks: null, impressions: null, conversion_value: null }))] });
    expect(guidance.performance!.figures).toMatchObject({ clicks: null, impressions: null, revenue: null, return_on_ad_spend: null, purchases: 40 });
    expect(text.figures.map(([label]) => label)).not.toEqual(expect.arrayContaining(["Clicks"]));
    expect(said(text)).not.toContain("Revenue from ads");
  });
});
