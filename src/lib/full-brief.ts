import { budgetHeld, countryName, describeBriefAssessment, holdBudgetText, locationScopeText, parseBriefAssessment } from "./brief-assessment";
import { type BriefEconomics, describeBriefBudget, describeBriefEconomics, formatAmount, parseBriefEconomics } from "./brief-economics";
import type { BriefPDFParams } from "./brief-pdf-types";
import { readBudgetPlan } from "./budget-plan";
import { offerValidityText } from "./offer-validity";
import type { ProductMoney } from "./product-check";
import { type CheckWords, shopWords } from "./readiness-words";

/**
 * Everything a brief says, in the words and the order a merchant reads it (Phase 7; Claude Design, file 05). The page and the PDF both draw
 * this, so they can never say different things. What the brief does not hold is a gap with its reason, never a value we made up. Pure.
 */
export type Said = { known: true; text: string; note: string | null } | { known: false; title: string; note: string };
export interface Opening { angle: string; first: string; film: string; screen: string }
export interface Shown { label: string; text: string; note?: string | null }

export interface FullBrief {
  product: string;
  brand: string;
  written: string;
  price: string | null;
  url: string | null;
  picture: string | null;
  ad: { main: string[]; headline: string; description: string | null; button: string; allowed: string[]; goal: string; note: string | null; offer: string | null };
  openings: Opening[];
  who: { age: Said; gender: string | null; place: Said; spots: string[]; abroad: string[]; from: { text: string; rows: string[] } | null; interests: string[]; interestsNote: string; noInterests: string };
  money: {
    warning: { title: string; text: string } | null;
    /** The kind of advice and why it is this one. */
    kind: { title: string; text: string } | null;
    total: string | null; daily: string | null; days: number;
    heading: string; explanation: string;
    kept: { amount: string; atMost: boolean; loses: boolean } | null;
    /** An average order cut into where its money goes; null when the brief does not hold it. */
    sale: ProductMoney | null;
    figures: Array<[label: string, value: string]>;
    basedOn: string[]; notKnown: string[]; improves: string[];
    when: { text: string; note: string };
  };
  setup: { rows: Shown[]; steps: Array<{ title: string; text: string }> };
  checks: { shop: { total: number; open: CheckWords[] } | null; meta: { look: "open" | "conditions" | "unknown"; title: string; text: string }; points: string[]; leftOut: string[]; more: string[] };
  why: { text: string; note: string | null; buyers: { first: number; back: number; all: number } | null };
  after: Array<{ title: string; text: string }>;
}

const clean = (value: string | null | undefined) => value?.trim() || null;
const list = (words: readonly string[]) => (words.length > 1 ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}` : words[0] ?? "");
const some = (count: number, one: string, more = `${one}s`) => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
const EVENTS: Readonly<Record<string, string>> = { AddToCart: "Add to cart", InitiateCheckout: "Checkouts started", Purchase: "Purchases" };
const eventName = (event: string) => (event === "AddToCart" ? "Add to Cart" : event === "InitiateCheckout" ? "Initiate Checkout" : event);

/** The engine's names for its figures, as a merchant would say them. A name that is not here is shown as it is. */
const FIGURES: Readonly<Record<string, string>> = {
  "Net revenue per order": "What an order brings in", "Variable costs per order": "What an order costs you", "Contribution before advertising": "What you keep from a sale, before ads",
  "Contribution margin": "The share of a sale you keep", "Break-even cost per sale": "The most ads can cost you per sale", "Break-even per paid order": "The same, for each order that is paid",
  "Purchases counted": "When Meta counts a sale", "Target cost per sale": "What to aim for per sale", "Break-even ROAS": "Return on ad spend where you lose nothing", "Target ROAS": "Return on ad spend to aim for",
  "Most contribution could be, from known figures": "The most you could keep from a sale, from the costs we know",
};

const LOW_DATA = "Shopify doesn’t say much about this product yet, so look over the age and the interests before you start.";
/** Older notes were written for our own screens. The two that mean the same are said once. */
const moreOf = (warnings: readonly string[]) => [...new Set(warnings.map((one) => (/^Limited product data|^New or early catalog/.test(one) ? LOW_DATA : one)))];

/** The order the figures are about, from the lines the brief keeps: added up as the product's own page does (modules/economics/check.ts). */
function saleOf(economics: BriefEconomics | null, loses: boolean): ProductMoney | null {
  const unit = economics?.unit, lines = new Map((economics?.lines ?? []).map((line) => [line.key, line.amount]));
  if (!unit || !economics?.currency || !lines.has("gross_revenue")) return null;
  const sum = (...keys: string[]) => keys.reduce<number | null>((total, key) => { const amount = lines.get(key) ?? null; return total === null || amount === null ? null : total + amount; }, 0);
  return {
    currency: economics.currency, units_per_order: 1, taken: sum("gross_revenue", "shipping_revenue"), product: sum("product_cost", "landed_cost"), delivery: sum("shipping_cost", "fulfilment_cost"), fees: sum("payment_fees", "selling_fees"),
    given_back: sum("discounts", "refunds", "tax_included", "return_handling"), kept: unit.contribution, at_most: unit.contribution === null ? unit.contribution_upper_bound : null, ad_limit: unit.break_even_cpa,
    loses, estimated: false, orders_read: true, cost: "known", missing: [],
  };
}

const SET_BY: Readonly<Record<string, string>> = {
  merchant: "It stays within the most you said you’d spend.", inventory: "We kept it to what your stock can cover.", portfolio: "We kept it to what your other tests leave over.", policy: "We keep a first test small on purpose.",
};
/** The engine's own amounts in plain sentences. Null: the wording of lib/budget-recommendation or lib/brief-assessment stands. */
function plainBudget({ held, economics, starter, advised, plan, money, checks }: { held: boolean; economics: BriefEconomics | null; starter: boolean; advised: boolean; plan: ReturnType<typeof readBudgetPlan>; money: (n: number) => string; checks: readonly CheckWords[] }): { heading: string; explanation: string } | null {
  if (held) return { heading: "We’re holding the amount back for now", explanation: `${checks.filter((check) => check.look === "fail").map((check) => `${check.title}: ${check.text}.`).join(" ")} We’ll suggest an amount once that’s fixed.`.trim() };
  if (!economics) return plan.basis === "merchant_cap" && plan.max_total_budget !== null
    ? { heading: `Spend up to ${money(plan.max_total_budget)} over ${plan.duration_days} days`, explanation: "You set this limit yourself, and we’ve split it evenly over the days. It isn’t a forecast, because we didn’t know this product’s costs when we wrote the brief." }
    : { heading: "We can’t suggest an amount yet", explanation: "We’d need to know what this product costs you and how it sells. Until then, choose an amount you can afford to lose." };
  const budget = economics.budget, unit = economics.unit;
  if (starter || advised || !budget || !unit || economics.status !== "computed") return null;
  if (budget.status === "recommended" && budget.test_budget !== null && economics.verdict !== "DO_NOT_LAUNCH") {
    const sales = budget.sales_at_target_cpa;
    return { heading: `Test it with up to ${money(budget.test_budget)} over ${budget.test_days} days`, explanation: [
      sales && unit.target_cpa !== null ? `That’s enough for about ${some(sales, "sale")} if each one costs you ${money(unit.target_cpa)} in ads.` : null, SET_BY[budget.binding ?? ""] ?? null,
      budget.max_experimental_loss !== null ? `Stop if you’ve lost ${money(budget.max_experimental_loss)}.` : null, budget.kind === "micro_pilot" ? "It’s too small to prove that ads pay off, so don’t raise the budget because of this test alone." : null,
      "These are limits and not a forecast. Meta may spend less, and a sale may cost you more.",
    ].filter(Boolean).join(" ") };
  }
  if (budget.status === "withheld") return { heading: "We can’t suggest an amount yet", explanation: `${(economics.reasons ?? []).map((reason) => reason.text).join(" ")} We don’t guess the missing figures.`.trim() };
  return null;
}

const NO_INTERESTS: Readonly<Record<string, string>> = {
  none_relevant: "Meta’s list has none that fit this product.", not_researched: "We hadn’t looked them up when this brief was written.", stale: "Our list was too old to use when this brief was written.", unavailable: "We couldn’t reach Meta’s list when we wrote this.",
};

/** What a saved version records about Meta's rules (`brief_data.policy`). Null: it was written without that check. */
export function savedPolicy(data: unknown): NonNullable<BriefPDFParams["policy"]> | null {
  const policy = (data as { policy?: { decision?: unknown; assessed_at?: unknown } } | null | undefined)?.policy;
  return policy && (policy.decision === "allow" || policy.decision === "allow_with_constraints") ? { decision: policy.decision, assessed_at: typeof policy.assessed_at === "string" ? policy.assessed_at : null } : null;
}
const dayOf = (iso: string | null) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : null;
};

export function fullBriefOf(params: BriefPDFParams): FullBrief {
  const economics = parseBriefEconomics(params.budget_economics), assessment = parseBriefAssessment(params.assessment), told = assessment ? describeBriefAssessment(assessment) : null;
  const currency = economics?.currency ?? params.budget?.currency ?? null, money = (amount: number) => (currency ? formatAmount(amount, currency) : amount.toLocaleString("en"));
  const guidance = params.advantage_plus_guidance, seed = guidance?.seed_audience_suggestions, event = guidance?.optimization_event ?? "Purchase", hooks = params.creative_hooks ?? [];
  const { copy } = params;

  // ── Money ──
  const words = economics ? describeBriefEconomics(economics) : null, plan = readBudgetPlan(params.budget_plan, currency ?? "USD", params.budget?.currency_symbol ?? null), held = budgetHeld(assessment);
  const budget = holdBudgetText(describeBriefBudget(plan, economics), assessment), advice = economics?.recommendation ?? null, action = advice?.performance?.action ?? null;
  const engine = economics?.budget?.status === "recommended" ? economics.budget : null, starter = advice?.plan?.status === "planned" ? advice.plan : null;
  const given = held || action !== null ? null : economics ? starter ? { total: starter.total, daily: starter.daily, days: starter.days } : engine && !words?.warning ? { total: engine.test_budget, daily: engine.daily_budget, days: engine.test_days } : null
    : plan.basis === "merchant_cap" ? { total: plan.max_total_budget, daily: plan.daily_cap, days: plan.duration_days } : null;
  const days = given?.days ?? plan.duration_days, unit = economics?.status === "computed" ? economics.unit ?? null : null, costsMissing = advice !== null && !advice.costs_complete && economics?.verdict !== "DO_NOT_LAUNCH";
  const daily = given?.daily != null ? money(given.daily) : null, kept = unit?.contribution ?? null, most = unit?.contribution_upper_bound ?? null;
  const peak = params.timing?.peak_days ?? [];

  // ── Who sees it ──
  const area = assessment?.guidance?.given ? assessment.guidance.geography : null, scope = assessment?.location_scope ?? null, spots = area ? (area.cities.length ? area.cities : area.regions) : [];
  const target = area?.target_country ?? assessment?.market?.target_country ?? null;
  const old = !assessment ? (params.targeting?.domestic_locations?.length ? params.targeting.domestic_locations : params.targeting?.locations ?? []) : [];
  const oldNames = [...new Set(old.map((one) => (one.name || one.city || "").split(",")[0].trim()).filter(Boolean))], fromOrders = old.length > 0 && old.every((one) => one.source === "from_data");
  const place: Said = target || scope ? {
    known: true, text: scope?.mode === "allowed_only" ? list(scope.countries.map(countryName)) : target ? countryName(target) : "Any country but the ones left out",
    note: [spots.length ? told?.locations?.explanation ?? null : area ? "No city or region stands out enough to name." : null, scope && !(spots.length && told?.locations?.explanation?.includes(locationScopeText(scope))) ? locationScopeText(scope) : null].filter(Boolean).join(" ") || null,
  } : oldNames.length ? { known: true, text: list(oldNames), note: fromOrders ? "These come from your past orders." : "The writer suggested these. They don’t come from your orders, so check them before you spend." }
    : { known: false, title: "We don’t know where your buyers are", note: assessment ? told?.note ?? "We can’t read enough addresses on your orders, and we won’t guess." : "This brief was written before we looked at where your orders go." };
  const ages = seed ? (seed.age_max >= 65 ? `${seed.age_min} and over` : `${seed.age_min} to ${seed.age_max}`) : null, gender = seed?.gender === "Women" ? "Women" : seed?.gender === "Men" ? "Men" : "All genders";
  const guessed = params.ageSuggested === false, found = told?.interests ?? null, legacy = !assessment ? seed?.seed_interests ?? params.targeting?.interests ?? [] : [], interests = assessment ? found?.names ?? [] : legacy;

  // ── The checks ──
  const checks = assessment?.readiness?.checks ?? [], shop = checks.length ? shopWords(checks, { country: target, kept: unit ? kept : undefined }) : null, tracking = shop?.checks.find((check) => check.key === "tracking");
  const seen = params.policy ? dayOf(params.policy.assessed_at) : null, notApproval = `${seen ? `We checked on ${seen}. ` : ""}This isn’t Meta’s approval, because Meta reviews every ad itself.`;

  const plain = plainBudget({ held, economics, starter: advice?.plan != null, advised: advice?.performance != null, plan, money, checks: shop?.checks ?? [] });

  // ── Why this product ──
  const about = params.gatewayInsight ?? null, role = about?.productDecision ?? null, later = role?.follow_up_60d ?? null;
  const why: FullBrief["why"] = role && role.identified_first_orders > 0 ? {
    text: `${role.first_order_count > 0 ? `${some(role.first_order_count, "person", "people")} had it in their first order` : "Nobody has started with it yet"}, out of ${some(role.identified_first_orders, "first order")} we can see. ${
      later && later.eligible_first_order_buyers > 0 ? `${later.buyers_with_another_order.toLocaleString("en")} of the ${later.eligible_first_order_buyers.toLocaleString("en")} who started with it at least 60 days ago came back within 60 days.` : ""}`.trim(),
    note: `${role.identified_later_orders > 0 ? `It’s also in ${role.later_order_count.toLocaleString("en")} of ${some(role.identified_later_orders, "later order")}. ` : ""}This comes from your Shopify orders, read on ${dayOf(role.as_of) ?? role.as_of.slice(0, 10)}.`,
    buyers: { first: role.first_order_count, back: Math.min(role.first_order_count, later?.buyers_with_another_order ?? 0), all: role.identified_first_orders },
  } : params.isNewLaunch ? { text: "It’s new, so there are no orders to learn from yet. A small test shows you who it’s for.", note: null, buyers: null }
    : about?.firstTimeBuyerCount && about.uniqueCustomerCount ? { text: `${about.firstTimeBuyerCount.toLocaleString("en")} of the ${about.uniqueCustomerCount.toLocaleString("en")} people who bought it were new to your shop.`, note: null, buyers: null }
      : about?.unitsSold ? { text: `You’ve sold ${about.unitsSold.toLocaleString("en")} of them, and we can’t tell from your orders who buys it first.`, note: null, buyers: null }
        : { text: "This brief was written without your order history, so we can’t say who buys this product.", note: null, buyers: null };

  // ── After the test ──
  const limit = unit?.break_even_cpa != null && unit.break_even_cpa > 0 && !words?.warning ? money(unit.break_even_cpa) : null;
  const after = [
    { title: "Orders are coming in", text: words?.warning ? "Orders don’t mean that this product makes money. Don’t raise the budget while you’re likely to lose money on it. Change its price, its costs or the ad first."
      : costsMissing || !unit ? "Orders alone don’t show a profit. Add your costs in Settings first, and stay within the most you want to spend until then."
        : `${limit ? `Check that a sale costs you less than ${limit} in ads, because above that you lose money.` : "Check that what you keep covers the cost of the ads."} Then raise the budget slowly, by about a fifth every three or four days.` },
    { title: "Many carts, few orders", text: "Take a look at your checkout. Surprise delivery costs, ways to pay or the returns note can put people off." },
    { title: "Few clicks", text: `The opening isn’t catching people’s attention. ${hooks.length > 1 ? `Try another of the ${hooks.length === 3 ? "three" : hooks.length}` : "Try a new opening"}, and keep the rest as it is.` },
  ];

  const shopify = guidance?.campaign_type === "Advantage+ Shopping Campaign (ASC)", funnel = guidance?.event_evidence?.recent_funnel ?? params.decisionEvidence?.recent_funnel ?? null;
  const placeWords = place.known ? place.text : null;
  return {
    product: params.productName, brand: params.brandName, written: params.generatedAt, price: currency && params.productPrice && params.productPrice > 0 ? money(params.productPrice) : null, url: params.productUrl ?? null, picture: about?.currentProductImage ?? null,
    ad: {
      main: copy.primaryText.split(/\n+/).map((line) => line.trim()).filter(Boolean), headline: copy.headline, description: clean(copy.description), button: copy.cta, allowed: params.allowedButtons ?? [], goal: params.campaignGoal,
      note: clean(copy.copywriterNote), offer: offerValidityText(params.offerValidUntil),
    },
    openings: hooks.map((hook) => ({ angle: hook.angle, first: hook.primary_text_hook, film: hook.visual_cue, screen: hook.on_screen_text })),
    who: {
      age: !ages ? { known: false, title: "We have no age range for this brief", note: "If you know your buyers, choose one in Meta." }
        : guessed ? { known: false, title: "We have no age range for this brief", note: `The writer couldn’t suggest one, so we used ${ages}, ${gender.toLowerCase()}. If you know your buyers better, change it in Meta.` }
          : { known: true, text: ages, note: `${clean(seed?.demographic_justification) ? `${clean(seed?.demographic_justification)} ` : ""}The writer suggested this. Shopify doesn’t tell us how old your buyers are.` },
      gender: guessed || !seed ? null : gender, place, spots: told?.locations?.places ?? [], abroad: told?.cross_border ?? [], from: told?.channels && (told.channels.explanation || told.channels.lines.length) ? { text: told.channels.explanation, rows: told.channels.lines } : null, interests,
      interestsNote: assessment ? `We found these in Meta’s own list${found && assessment.guidance?.interests?.researched_at ? ` on ${dayOf(assessment.guidance.interests.researched_at)}` : ""}. Advantage+ treats them as suggestions, not limits.` : "The writer suggested these, and we didn’t look them up in Meta’s list. Advantage+ treats them as suggestions, not limits.",
      noInterests: `${NO_INTERESTS[assessment?.guidance?.interests?.status ?? ""] ?? (assessment ? "We couldn’t work them out for this product." : "This brief doesn’t hold any.")} Advantage+ works without them too.`,
    },
    money: {
      warning: words?.warning ?? null, kind: words?.recommendation ? { title: words.recommendation.label, text: words.recommendation.why } : null,
      total: given?.total != null ? money(given.total) : null, daily: action !== null && !held ? budget.daily : daily, days, heading: plain?.heading ?? budget.heading, explanation: plain?.explanation ?? budget.explanation,
      kept: kept !== null ? { amount: money(kept), atMost: false, loses: kept <= 0 } : most !== null && most > 0 ? { amount: money(most), atMost: true, loses: false } : null,
      sale: saleOf(economics, Boolean(words?.warning)),
      figures: (words?.figures ?? []).map(([label, value]) => [FIGURES[label] ?? label, value]),
      basedOn: words?.recommendation?.based_on ?? [], notKnown: words?.recommendation?.not_established ?? [], improves: words?.recommendation?.improves ?? [],
      when: assessment?.readiness?.launch === "blocked" ? { text: "Don’t start yet, because your shop isn’t ready for visitors", note: `${(shop?.checks ?? []).filter((check) => check.look === "fail").map((check) => `${check.text}.`).join(" ")} Fix that first, or people who click your ad won’t be able to buy.`.trim() }
        : peak.length ? { text: `Have it running before ${peak.length === 1 ? peak[0] : list(peak.slice(0, 2))}`, note: "Those are the days most of your orders come in. Keep the ads on through the quieter days too, so Meta can learn." }
        : { text: "Start once your shop and your ad are ready", note: "We can’t name a best day from your orders, so we haven’t picked one." },
    },
    setup: {
      rows: [
        { label: "Campaign", text: shopify ? "Advantage+ Shopping Campaign" : "Manual Sales with Advantage+ Audience" },
        { label: "Meta aims for", text: EVENTS[event] ?? event, note: tracking?.look === "pass" ? "Purchase tracking is set up in your shop, but we haven’t checked it with Meta." : `We can’t confirm that Meta receives this from your shop. Check that ${eventName(event)} is active in Meta Events Manager before you publish.` },
        ...(funnel && funnel.cart_sessions !== null && funnel.checkout_sessions !== null && funnel.completed_checkout_sessions !== null ? [{ label: "What your shop saw", text: `In ${funnel.window_days} days, ${some(funnel.cart_sessions, "visit")} had something in the cart, ${funnel.checkout_sessions.toLocaleString("en")} reached checkout and ${funnel.completed_checkout_sessions.toLocaleString("en")} finished it.`, note: "That’s what Shopify counted. It doesn’t show whether Meta receives your sales." }] : []),
        { label: "Where it shows", text: "Advantage+ placements, on Instagram and Facebook", note: "Meta chooses between Reels, Stories and the feed." },
        { label: "Ad sets", text: "One is enough. More would split a small budget." },
      ],
      steps: [
        { title: "Campaign", text: `Create a campaign and choose Sales. Then choose ${shopify ? "Advantage+ Shopping Campaign" : "Manual Sales Campaign with Advantage+ Audience"}.` },
        { title: "Ad set", text: `Check that the ${eventName(event)} event is active. ${action !== null && !held ? "Keep to the budget above" : daily ? `Set ${daily} a day` : "Set an amount a day that you can afford to lose"}${ages ? `, ages ${ages}${gender === "All genders" ? "" : `, ${gender.toLowerCase()}`}` : ""}${placeWords ? `, ${placeWords}` : ""}${interests.length ? ", and add the interests as suggestions" : ""}.` },
        { title: "Ad", text: `Upload your picture${hooks.length ? ` or ${hooks.length === 1 ? "the opening" : `one of the ${hooks.length === 3 ? "three" : hooks.length} openings`}` : ""}. Paste the main text${copy.description ? ", the headline and the description" : " and the headline"}. Choose the button “${copy.cta}”.` },
      ],
    },
    checks: {
      shop: shop && { total: shop.checks.length, open: shop.checks.filter((check) => check.look !== "pass") },
      meta: params.policy?.decision === "allow" ? { look: "open", title: "We found no Meta rule against this product", text: notApproval }
        : params.policy ? { look: "conditions", title: "Meta allows this product, with conditions", text: `The ad was written to keep to them. ${notApproval}` }
          : { look: "unknown", title: "This brief doesn’t say what Meta’s rules say", text: "It was written without that check. Meta reviews every ad itself and could still turn it down." },
      points: params.metaChecks ?? [], leftOut: params.leftOut ?? [], more: moreOf(params.warnings ?? []),
    },
    why, after,
  };
}

const heading = (title: string, lines: ReadonlyArray<string | null | undefined | false>) => { const kept = lines.filter((line): line is string => Boolean(line)); return kept.length ? [title.toUpperCase(), ...kept, ""] : []; };
const said = (label: string, answer: Said) => (answer.known ? [`${label}: ${answer.text}`, answer.note] : [`${label}: not known. ${answer.note}`]);
/** The whole brief as plain text, to paste somewhere else. */
export function fullBriefText(brief: FullBrief): string {
  const { ad, who, money, setup, checks, why } = brief;
  return [
    `Brief for ${brief.product}`, `Written ${brief.written} for ${brief.brand}.${brief.price ? ` ${brief.price}.` : ""}`, brief.url, "",
    ...heading("The ad", [...ad.main, `Headline: ${ad.headline}`, ad.description && `Description: ${ad.description}`, `Button: ${ad.button}`, `Goal: ${ad.goal}`, ad.note && `Copywriter’s note: ${ad.note}`, ad.offer]),
    ...heading(brief.openings.length === 1 ? "One opening" : "Openings", brief.openings.flatMap((one, i) => [`${i + 1}. ${one.angle}`, `Say first: “${one.first}”`, `What to film: ${one.film}`, `Words on the screen: ${one.screen}`])),
    ...heading("Who sees it", [...said("Age", who.age), who.gender && `Gender: ${who.gender}`, ...said("Place", who.place), ...who.spots, ...who.abroad.map((line) => `Buyers abroad: ${line}`), who.from && `Where buyers come from: ${who.from.text}`, ...(who.from?.rows ?? []),
      who.interests.length ? `Interests: ${who.interests.join(", ")}` : `Interests: none. ${who.noInterests}`, who.interests.length > 0 && who.interestsNote]),
    ...heading("Money and test", [money.warning && `${money.warning.title}. ${money.warning.text}`, money.kind && `${money.kind.title}. ${money.kind.text}`, money.heading, money.total && `In total: ${money.total}`, money.daily && `A day: ${money.daily}`, `Length: ${money.days} days`, money.explanation,
      ...money.figures.map(([label, value]) => `${label}: ${value}`), ...money.basedOn.map((line) => `Based on: ${line}`), ...money.notKnown.map((line) => `Not known: ${line}`), ...money.improves.map((line) => `What would help: ${line}`), `When to start: ${money.when.text}. ${money.when.note}`]),
    ...heading("Set it up in Meta", [...setup.rows.flatMap((row) => [`${row.label}: ${row.text}`, row.note]), ...setup.steps.map((step, i) => `${i + 1}. ${step.title}: ${step.text}`)]),
    ...heading("Checks and limits", [...shopLines(checks.shop).flatMap((line) => [`${line.title}. ${line.text}`]), `${checks.meta.title}. ${checks.meta.text}`, ...checks.points, ...checks.leftOut.map((line) => `Left out of this ad: ${line}`), ...checks.more]),
    ...heading("Why this product", [why.text, why.note]),
    ...heading("After the test", ["Give Meta 48 to 72 hours before you change anything.", ...brief.after.map((one) => `${one.title}: ${one.text}`)]),
  ].filter((line) => line !== null).join("\n").trim();
}

/** What the shop's checks come to: one line when all is fine, else one for each that is open. */
export function shopLines(shop: FullBrief["checks"]["shop"]): Array<{ look: CheckWords["look"]; title: string; text: string }> {
  if (!shop) return [{ look: "unknown", title: "We didn’t check your shop for this brief", text: "Look at the product’s page in your shop, its stock and its delivery before you start." }];
  if (!shop.open.length) return [{ look: "pass", title: `All ${shop.total} shop checks look fine`, text: "We looked at the page, stock, delivery, images, price, refunds and tracking." }];
  const fine = shop.total - shop.open.length;
  return [...shop.open.map((check) => ({ look: check.look, title: check.fix?.title ?? `${check.title}: ${check.text}`, text: check.fix?.text ?? "" })), ...(fine ? [{ look: "pass" as const, title: fine === 1 ? "One other shop check looks fine" : `The other ${fine} shop checks look fine`, text: "" }] : [])];
}
