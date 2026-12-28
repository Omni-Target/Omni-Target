/**
 * The three types of budget recommendation (owner decision 2026-12-28, "useful from day one"), as a brief keeps them, and
 * the only wording for them (brief view, PDF, plain text). The type and every figure were decided and computed by the engine
 * (src/modules/economics/guidance.ts) and recorded with its run; nothing is decided or calculated here.
 *
 * Every recommendation says what it is, why it is shown, what it is based on, what it does not establish, and what would
 * improve it. Client-safe: no server imports. Briefs saved before this have no type and keep their wording.
 */
import type { BudgetPlanText } from "./budget-plan";
import type { BriefVerdict } from "./brief-economics";

export type RecommendationType = "starter" | "profitability_aware" | "performance_scaling";
export type SpendAction = "increase" | "maintain" | "reduce" | "pause";
export interface BriefReason { code: string; text: string }

/** What the ads did, over days old enough to judge. Shop currency. Null: a day did not record it, so the total is unknown. */
export interface AdFigures {
  days: number;
  /** Recent days left out, because sales can still be added to them. */
  waiting_days: number;
  spend: number;
  purchases: number;
  revenue: number | null;
  impressions: number | null;
  clicks: number | null;
  click_rate: number | null;
  cost_per_click: number | null;
  cost_per_purchase: number | null;
  return_on_ad_spend: number | null;
  revenue_per_purchase: number | null;
}

/** The merchant's own limit, spread over the test. A spending limit, never a calculated budget. */
export interface StarterPlan {
  status: "planned" | "needs_test_limit" | "none";
  /** Why there is no amount, as a reason code. */
  reason: string | null;
  total: number | null;
  daily: number | null;
  days: number;
  limited_by: "test_limit" | "max_loss" | "monthly_limit" | "daily_limit" | null;
  /** The amount is less than one order of the product sells for. */
  below_one_order: boolean;
}

/** The engine works with reason codes; a brief keeps each with its text. */
export interface PerformanceAdvice<Reason = BriefReason> {
  running: boolean;
  campaign_name: string | null;
  /** Set when the figures are of all the product's test campaigns over this many days, not of one running campaign. */
  window_days: number | null;
  /** Null when no campaign is running: there is no spend to change. */
  action: SpendAction | null;
  reasons: Reason[];
  /** Why Meta's purchase count cannot be relied on yet, when it cannot. */
  attribution: Reason | null;
  /** The campaign's own currency, which its daily budgets are in. */
  currency: string | null;
  daily_budget: number | null;
  next_daily_budget: number | null;
  figures: AdFigures;
  /** Only while costs are missing: what an order may cost in all, besides ads, for these sales to leave anything. */
  other_costs_must_stay_under: number | null;
}

export interface BriefRecommendation<Reason = BriefReason> {
  type: RecommendationType;
  /** Whether every cost the profit calculation needs is known. */
  costs_complete: boolean;
  /** Reason codes of the inputs still missing. */
  missing_costs: string[];
  price: number | null;
  /** Where the product can be sold and delivered; null when that is not confirmed. */
  target_country: string | null;
  plan: StarterPlan | null;
  performance: PerformanceAdvice<Reason> | null;
  /** Ad results that exist but are too few to judge. */
  progress: { purchases: number; needed: number } | null;
}

// ── Strict reading: anything malformed is dropped rather than rendered ────────────────────────────────────────────────

const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);
const count = (v: unknown): number => Math.max(0, num(v) ?? 0);
const code = (v: unknown): string | null => (typeof v === "string" && /^[A-Z_]{2,64}$/.test(v) ? v : null);
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | null => (allowed.includes(v as T) ? (v as T) : null);
const reason = (v: unknown): BriefReason | null => {
  const r = obj(v);
  const c = code(r?.code);
  return r && c && typeof r.text === "string" ? { code: c, text: r.text.slice(0, 400) } : null;
};
const present = <T>(v: T | null): v is T => v !== null;

function parsePlan(value: unknown): StarterPlan | null {
  const p = obj(value);
  const status = oneOf(p?.status, ["planned", "needs_test_limit", "none"] as const);
  if (!p || !status) return null;
  const [total, daily] = [num(p.total), num(p.daily)];
  if (status === "planned" && (total === null || daily === null)) return null;
  return { status, reason: code(p.reason), total, daily, days: count(p.days),
    limited_by: oneOf(p.limited_by, ["test_limit", "max_loss", "monthly_limit", "daily_limit"] as const), below_one_order: p.below_one_order === true };
}

function parsePerformance(value: unknown): PerformanceAdvice | null {
  const p = obj(value);
  const f = obj(p?.figures);
  if (!p || !f) return null;
  return {
    running: p.running === true, campaign_name: typeof p.campaign_name === "string" ? p.campaign_name.slice(0, 200) : null, window_days: num(p.window_days),
    action: oneOf(p.action, ["increase", "maintain", "reduce", "pause"] as const),
    reasons: (Array.isArray(p.reasons) ? p.reasons : []).slice(0, 10).map(reason).filter(present), attribution: reason(p.attribution),
    currency: typeof p.currency === "string" && /^[A-Z]{3}$/.test(p.currency) ? p.currency : null, daily_budget: num(p.daily_budget), next_daily_budget: num(p.next_daily_budget),
    figures: { days: count(f.days), waiting_days: count(f.waiting_days), spend: count(f.spend), purchases: count(f.purchases), revenue: num(f.revenue), impressions: num(f.impressions),
      clicks: num(f.clicks), click_rate: num(f.click_rate), cost_per_click: num(f.cost_per_click), cost_per_purchase: num(f.cost_per_purchase),
      return_on_ad_spend: num(f.return_on_ad_spend), revenue_per_purchase: num(f.revenue_per_purchase) },
    other_costs_must_stay_under: num(p.other_costs_must_stay_under),
  };
}

export function parseBriefRecommendation(value: unknown): BriefRecommendation | null {
  const r = obj(value);
  const type = oneOf(r?.type, ["starter", "profitability_aware", "performance_scaling"] as const);
  if (!r || !type) return null;
  const plan = parsePlan(r.plan);
  const performance = parsePerformance(r.performance);
  if ((type === "starter" && !plan) || (type === "performance_scaling" && !performance)) return null;
  const progress = obj(r.progress);
  return {
    type, costs_complete: r.costs_complete === true, missing_costs: (Array.isArray(r.missing_costs) ? r.missing_costs : []).slice(0, 20).map(code).filter(present),
    price: num(r.price), target_country: typeof r.target_country === "string" && /^[A-Z]{2}$/.test(r.target_country) ? r.target_country : null,
    plan, performance, progress: progress ? { purchases: count(progress.purchases), needed: count(progress.needed) } : null,
  };
}

// ── Wording ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export const RECOMMENDATION_LABELS: Readonly<Record<RecommendationType, string>> = {
  starter: "Starter budget recommendation",
  profitability_aware: "Profitability-aware budget recommendation",
  performance_scaling: "Performance-based scaling recommendation",
};

export interface RecommendationText {
  type: RecommendationType;
  label: string;
  why: string;
  based_on: string[];
  not_established: string[];
  improves: string[];
  /** What the ads did, labelled. */
  figures: Array<[string, string]>;
  /** The budget wording, when it is not the engine's own (which needs every cost). */
  budget: BudgetPlanText | null;
}

/** What the brief's recorded economics say, for the wording around the recommendation. */
export interface RecommendationContext {
  verdict: BriefVerdict;
  currency: string;
  money: (amount: number, currency?: string) => string;
  countryName: (code: string) => string;
  /** The per-order lines the calculation used, with where each came from. */
  lines: ReadonlyArray<{ label: string; amount: number | null; source: string }>;
  target_cpa: number | null;
  break_even_cpa: number | null;
  /** The engine recommends an amount, within the merchant's limits and stock. */
  engine_budget: boolean;
  /** The evidence points to a loss, and the budget section warns of it. */
  likely_loss: boolean;
}

/** What to add for a missing cost: in Shopify, or in Settings. */
const IN_SHOPIFY: Readonly<Record<string, string>> = {
  UNIT_COST_MISSING: "In Shopify, add the product's \"Cost per item\": what you pay for each one.",
  UNIT_COST_PARTIAL: "In Shopify, add the \"Cost per item\" for the variants that do not have one yet.",
  UNIT_COST_ZERO: "In Shopify, the \"Cost per item\" is 0. Enter the real cost, or confirm in Omnitarget that it costs you nothing.",
  UNIT_COST_CURRENCY_MISMATCH: "In Shopify, enter the \"Cost per item\" in your store's own currency.",
};
const IN_SETTINGS: Readonly<Record<string, string>> = {
  PAYMENT_FEES_MISSING: "payment processing fees", SHIPPING_COST_MISSING: "shipping cost per order", FULFILMENT_COST_MISSING: "packing costs",
  SELLING_FEES_UNCONFIRMED: "other selling fees", LANDED_COST_UNCONFIRMED: "import, freight and duty costs", RETURN_COST_MISSING: "the cost of handling a return",
  DISCOUNT_RATE_UNKNOWN: "the discounts you expect to give", RETURN_RATE_UNVERIFIED: "the refunds and returns you expect", TAX_RATE_UNKNOWN: "the tax rate included in your prices",
};
const joined = (items: readonly string[]) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "");
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : more}`;

/** The costs still missing, and that "none" is an answer too. */
function missingCosts(codes: readonly string[]): string[] {
  const settings = codes.map((c) => IN_SETTINGS[c]).filter(Boolean);
  return [...codes.map((c) => IN_SHOPIFY[c]).filter(Boolean),
    ...(settings.length ? [`In Settings, under Costs and advertising limits, add ${joined(settings)}. If one does not apply to you, say so there or enter 0: we never treat a blank as zero.`] : [])];
}
const adResults = (needed: number | null) => `Ad results for this product: ${needed ? `about ${needed} purchases from its ads` : "more purchases from its ads"} would let us judge the campaign itself. Omnitarget cannot bring in results from Meta yet.`;

const NO_STARTER: Readonly<Record<string, string>> = {
  ALREADY_IN_ACTIVE_CAMPAIGN: "This product already has a running campaign, so we do not suggest a second budget. Let that campaign gather results first.",
  INVENTORY_LIMITED: "All the stock you have is expected to go to your usual orders, so none is left to advertise. Restock first.",
  PORTFOLIO_LIMIT_REACHED: "Your other campaigns already use your whole monthly advertising limit. Raise the limit in Settings, or wait until one ends.",
  COMMITMENTS_UNKNOWN: "We cannot tell how much of your monthly limit your running campaigns will use, so we do not plan more spending on top.",
  BUDGET_BELOW_MINIMUM_TEST: "The amount is too small to spread over the test. Choose a higher limit or a shorter test.",
};
const LIMITED_BY: Readonly<Record<NonNullable<StarterPlan["limited_by"]>, string>> = {
  test_limit: "the most you chose to spend on this test", max_loss: "the most you said you are willing to lose on a test",
  monthly_limit: "what is left of your monthly advertising limit", daily_limit: "your own daily limit, kept up for the whole test",
};

function starterBudget(plan: StarterPlan, price: number | null, money: RecommendationContext["money"]): BudgetPlanText {
  if (plan.status === "planned" && plan.total !== null && plan.daily !== null) {
    return {
      heading: `Starter test: up to ${money(plan.total)} over ${plan.days} days`, daily: `Up to ${money(plan.daily)}/day`,
      total: `${money(plan.total)} maximum over ${plan.days} days`, duration: `${plan.days}-day test`,
      explanation: `This is ${LIMITED_BY[plan.limited_by ?? "test_limit"]}, spread evenly. It is your spending limit, not a budget we worked out as the best one for you. `
        + (plan.below_one_order && price !== null ? `It is less than one order of this product brings in (${money(price)} each), so use it to see whether people are interested, not to prove that the product sells. ` : "")
        + "A first test can end without a sale, so spend only what you can afford to learn with, and stop at this amount.",
    };
  }
  const unset = { daily: "Not set", total: "Not set", duration: `${plan.days}-day test` };
  return plan.status === "needs_test_limit"
    ? { ...unset, heading: "Choose a comfortable test amount to get your starter budget",
      explanation: "Enter the most you are comfortable spending on this test. It is the only thing we need: we spread it evenly over the days of the test. We do not suggest the amount ourselves, because nothing we know yet can tell us what the right one is." }
    : { ...unset, heading: "No starter budget for now", explanation: NO_STARTER[plan.reason ?? ""] ?? NO_STARTER.BUDGET_BELOW_MINIMUM_TEST };
}

function describeStarter(r: BriefRecommendation, c: RecommendationContext): Omit<RecommendationText, "type" | "label" | "figures"> {
  const plan = r.plan as StarterPlan;
  return {
    why: `You are getting a starter recommendation because we do not yet know enough about this product's costs${r.progress ? "" : " or its ad results"} to work out profit or judge a campaign. That is normal for a new store or a new product. `
      + (r.progress ? `Its ads have brought ${many(r.progress.purchases, "purchase")} that we can count so far, and we need about ${r.progress.needed} to judge them. ` : "")
      + "It helps you plan a first ad test with what we know today.",
    based_on: [
      ...(plan.status === "planned" ? [`Your own limit: ${LIMITED_BY[plan.limited_by ?? "test_limit"]}`] : []),
      `The test length you chose: ${plan.days} days`,
      ...(r.price !== null ? [`The product's price: ${c.money(r.price)}`] : []),
      ...(r.target_country ? [`Where you sell: your store sells and delivers in ${c.countryName(r.target_country)}`] : []),
    ],
    not_established: [
      "Your profit margin, or whether ads for this product can make a profit.",
      "How much you can pay in ads for a sale before you lose money.",
      "How many clicks or sales the test will bring.",
      "Whether Meta accepts this daily amount: it has a minimum of its own.",
    ],
    improves: [...missingCosts(r.missing_costs), adResults(r.progress?.needed ?? null)],
    budget: starterBudget(plan, r.price, c.money),
  };
}

/** Which costs the calculation used, by where each came from: a cost declared as none is said to be zero, never left out. */
function costBasis(c: RecommendationContext): string[] {
  const from = (...sources: string[]) => c.lines.filter((l) => sources.includes(l.source)).map((l) => l.label.toLowerCase());
  const none = from("confirmed_none");
  const estimates = from("merchant_estimate");
  const proxies = from("store_proxy");
  return [
    ...(none.length ? [`Costs you said do not apply, counted as zero: ${joined(none)}`] : []),
    ...(estimates.length ? [`Your own estimates, because there is little order history yet: ${joined(estimates)}`] : []),
    ...(proxies.length ? [`Your store's averages, because this product has few orders of its own: ${joined(proxies)}`] : []),
  ];
}

function describeProfitability(r: BriefRecommendation, c: RecommendationContext): Omit<RecommendationText, "type" | "label" | "figures"> {
  if (!r.costs_complete) {
    return {
      why: "We do not know all of this product's costs, but the ones we know already come to more than an order brings in. Ads would add to that loss.",
      based_on: ["The product's price and the costs we know"],
      not_established: ["The exact loss on each order: the missing costs can only make it larger."],
      improves: ["A higher price or lower costs for this product.", ...missingCosts(r.missing_costs)], budget: null,
    };
  }
  const guessed = c.lines.some((l) => l.source === "merchant_estimate" || l.source === "store_proxy");
  const ownHistory = guessed ? ["More orders of this product, so that your own history replaces the estimates."] : [];
  const wholeBusiness = "Whether your whole business makes a profit: rent, salaries and other fixed costs are not in these figures.";
  if (c.likely_loss) {
    return {
      why: "This recommendation takes your product costs and selling expenses into account. " + ((c.break_even_cpa ?? 0) > 0
        ? "Its ads have cost more for each sale than a sale leaves you."
        : "Together they come to more than an order brings in, so nothing is left to pay for ads."),
      based_on: ["The product's price and everything an order costs you", ...costBasis(c)],
      not_established: ["Whether a different price, lower costs or different ads would change this.", wholeBusiness],
      improves: ["A higher price or lower costs for this product.", ...ownHistory], budget: null,
    };
  }
  return {
    why: "This recommendation takes your product costs and selling expenses into account, so it shows what you can afford to pay in ads for a sale. "
      + (r.progress ? `Its ads have brought ${many(r.progress.purchases, "purchase")} that we can count so far, and we need about ${r.progress.needed} to judge them. ` : "We do not have ad results for this product yet. ")
      + "Whether the ads make a profit still depends on how they perform.",
    based_on: ["The product's price and everything an order costs you", ...costBasis(c), ...(c.engine_budget ? ["Your spending limits and the stock you have for ads"] : [])],
    not_established: [
      "That your ads will reach the target cost per sale. Only a campaign can show that.",
      "How many sales the test will bring.",
      wholeBusiness,
    ],
    improves: [adResults(r.progress?.needed ?? null), ...ownHistory],
    budget: null,
  };
}

function performanceBudget(p: PerformanceAdvice, r: BriefRecommendation, c: RecommendationContext): BudgetPlanText | null {
  const reasons = p.reasons.map((x) => x.text).join(" ");
  if (p.action === null) {
    if (r.plan) return starterBudget(r.plan, r.price, c.money);
    return r.costs_complete || !p.reasons.length ? null
      : { heading: "Do not run these ads again as they were", daily: "None", total: "None", duration: "No test", explanation: reasons };
  }
  const inCampaign = (n: number) => `${c.money(n, p.currency ?? c.currency)}/day`;
  const base = { total: "Set in your running campaign", duration: "Already running" };
  const now = p.daily_budget !== null ? inCampaign(p.daily_budget) : null;
  const next = p.next_daily_budget !== null ? inCampaign(p.next_daily_budget) : null;
  const cost = p.figures.cost_per_purchase !== null ? c.money(p.figures.cost_per_purchase) : null;
  switch (p.action) {
    case "increase":
      return { ...base, heading: next ? `Raise the budget to ${next}` : "Raise the budget", daily: next ?? "More than now",
        explanation: (cost !== null && c.target_cpa !== null && c.break_even_cpa !== null
          ? `Each sale costs about ${cost} in ads. That is within your ${c.money(c.target_cpa)} target, and below your ${c.money(c.break_even_cpa)} break-even even after allowing for chance. ` : "")
          + "Make this one change, then wait for new results before the next. It is a step your results support, not a promise that more spend brings the same results." };
    case "reduce":
      return { ...base, heading: next ? `Lower the budget to ${next}` : "Lower the budget", daily: next ?? (now ? `Less than ${now}` : "Less than now"), explanation: reasons };
    case "pause":
      return { ...base, heading: "Pause this campaign", daily: inCampaign(0), explanation: reasons };
    default:
      return { ...base, heading: "Keep the budget as it is", daily: now ? `${now}, no change` : "No change",
        explanation: r.costs_complete ? reasons
          : `${reasons || "These results give no reason to spend less."} They cannot show whether each sale makes a profit, so we do not advise spending more until your costs are known.`
            + (p.other_costs_must_stay_under !== null ? ` As a guide: these sales can only leave you something if everything else an order costs you comes to less than about ${c.money(p.other_costs_must_stay_under)}.` : "") };
  }
}

function adFigureRows(f: AdFigures, money: RecommendationContext["money"]): Array<[string, string]> {
  const row = (label: string, value: number | null, format: (n: number) => string): Array<[string, string]> => (value === null ? [] : [[label, format(value)]]);
  const whole = (n: number) => n.toLocaleString("en-US");
  return [
    ["Ad spend", money(f.spend)], ["Purchases from ads", whole(f.purchases)],
    ...row("Revenue from ads", f.revenue, money), ...row("Cost per purchase (CPA)", f.cost_per_purchase, money),
    ...row("Return on ad spend (ROAS)", f.return_on_ad_spend, (n) => n.toFixed(2)), ...row("Impressions", f.impressions, whole), ...row("Clicks", f.clicks, whole),
    ...row("Click rate (CTR)", f.click_rate, (n) => `${(n * 100).toFixed(2)}%`), ...row("Cost per click (CPC)", f.cost_per_click, money),
  ];
}

function describePerformance(r: BriefRecommendation, c: RecommendationContext): Omit<RecommendationText, "type" | "label"> {
  const p = r.performance as PerformanceAdvice;
  const f = p.figures;
  const costs = r.costs_complete;
  return {
    why: `This product's ads have enough results to judge, so this recommendation uses what they actually did${costs ? ", together with your costs" : ""}. `
      + (costs ? "Your profitability assessment is only as good as the costs you entered."
        : c.verdict === "DO_NOT_LAUNCH" ? "The costs we know already come to more than an order brings in."
        : c.likely_loss ? "Some of your costs are missing, but what these ads cost for each sale is already more than an order can leave."
        : "Whether they make a profit has not been established, because some of your costs are missing."),
    based_on: [
      `${p.window_days === null && p.campaign_name ? `Your running campaign "${p.campaign_name}"` : `This product's ad campaigns${p.window_days ? ` in the last ${p.window_days} days` : ""}`}: `
        + `${c.money(f.spend)} spent and ${many(f.purchases, "purchase")} over ${many(f.days, "day")}`,
      ...(f.waiting_days ? [`The latest ${many(f.waiting_days, "day")} with results ${f.waiting_days === 1 ? "is" : "are"} left out, because sales can still be added to them`] : []),
      ...(costs ? ["The product's price and everything an order costs you", ...costBasis(c)] : []),
    ],
    not_established: [
      ...(costs ? [] : c.likely_loss ? ["The exact loss on each sale: the missing costs can only make it larger."] : ["Whether these ads make a profit. A good return on ad spend alone does not show it.", "Your profit margin, or how much you can pay in ads for a sale."]),
      ...(p.attribution ? [p.attribution.text] : []),
      "That future results will match past ones.",
      "Purchases and revenue are as the ad platform counted them.",
    ],
    improves: [...missingCosts(r.missing_costs), ...(p.attribution ? ["Compare the purchases Meta reports with your Shopify orders for the same days."] : []),
      ...(costs ? ["Keep your costs up to date in Settings, so this stays right as they change."] : [])],
    figures: adFigureRows(f, c.money),
    budget: performanceBudget(p, r, c),
  };
}

/** The only wording for a type of recommendation. */
export function describeRecommendation(r: BriefRecommendation, context: RecommendationContext): RecommendationText {
  const text = r.type === "starter" ? { ...describeStarter(r, context), figures: [] }
    : r.type === "profitability_aware" ? { ...describeProfitability(r, context), figures: [] } : describePerformance(r, context);
  return { type: r.type, label: RECOMMENDATION_LABELS[r.type], ...text, based_on: text.based_on.map(capital) };
}
