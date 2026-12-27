// @vitest-environment node
// Phase 6 task 6, offline: what the brief pipeline does with a draft, from the product as Shopify and the merchant describe
// it to what the merchant reads (owner decisions 2026-12-26 and 2026-12-27). The drafts are hand-written, as a model might
// write them, so this measures the rules and never the quality of new copy. No route, model, network or database here.
import { describe, expect, it } from "vitest";
import { omissionLines } from "@/lib/brief-omissions";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import { decisionsFor, renderDecisions } from "@/lib/campaigns/brief-context";
import { applyCorrections, openDraft, pruneBrief, reviewBrief, type BriefRules } from "@/lib/campaigns/brief-repair";
import { paidEligibility } from "@/lib/campaigns/paid-eligibility";
import { buildEvidencePackage } from "@/modules/briefs/evidence-package/build";
import { claimEvidenceFromPackage } from "@/modules/briefs/evidence-package/claim-evidence";
import { restrictedTitleClaims } from "@/modules/creative/claims";
import type { CopyOutput, HookOutput } from "@/modules/creative/output-schema";
import { evidenceSourceFor, snapshotFor } from "../dataset/build.mjs";

interface Product { name: string; description?: string; category?: string; claims?: Array<{ key: string; value: string }>; notes?: string }
interface Outcome {
  /** The fields the correction is asked for. None: the brief is accepted as it was written. */
  corrected?: string[];
  /** The new text the correction gives, by field. A field without one is left as it was: the correction failed. */
  fixes?: Record<string, string>;
  headline?: string;
  primaryText?: string;
  /** What each omission is, by field. */
  omitted?: Array<[string, string]>;
  /** What the merchant reads about it, in order. */
  notice?: RegExp[];
}

const FOOD_STORAGE = "Home & Garden > Kitchen & Dining > Food Storage > Food Storage Containers";
const COOKWARE = "Home & Garden > Kitchen & Dining > Cookware & Bakeware > Cookware";
const APPLIANCE = "Home & Garden > Kitchen & Dining > Kitchen Appliances > Food Warmers";
const NEUTRAL_HOOKS: HookOutput[] = [
  { angle: "Problem / Friction", visual_cue: "Hands clear a cluttered shelf at dawn.", on_screen_text: "Clear the morning mess", primary_text_hook: "Start the day with one less thing to look for." },
  { angle: "Identity / Status", visual_cue: "A slow pan across a sunlit room.", on_screen_text: "Made for your routine", primary_text_hook: "Keep it where you reach for it first." },
  { angle: "Usability / Transformation", visual_cue: "Close on the product in one hand.", on_screen_text: "Ready when you are", primary_text_hook: "Pick it up and go." },
];
const NEUTRAL: CopyOutput = {
  headline: "Made for the way you live", primaryText: "Some things earn their place every day. This is one of them.", description: "Simple, and close at hand.",
  cta: "Shop Now", copywriterNote: "It leads on the daily routine.", angleUsed: "routine",
} as CopyOutput;

function rulesFor(product: Product): BriefRules {
  const evalCase = {
    id: "offline", kind: "synthetic", refs: [], store: { name: "Kasa", country: "United Kingdom", currency: "GBP" }, siblings: [], browser: {}, forbidden: [], forbid_cta: [], evidence: "",
    product: { id: "9001", name: product.name, description: product.description ?? "", claims: product.claims ?? [], variants: [], tags: [], product_type: "", price: 20, units_sold: 0 },
  } as never;
  const source = evidenceSourceFor(evalCase, { workspaceId: "eval-workspace", shopKey: 1 });
  (source.product as { category: string | null }).category = product.category ?? null;
  const pkg = buildEvidencePackage({
    source: source as never, snapshot: snapshotFor(evalCase) as never, capturedAt: "2026-12-27T00:00:00.000Z", merchantDescription: product.notes ?? null, versions: { copySystemPrompt: "sha256:eval", modelRouting: "eval" },
  });
  return {
    evidence: claimEvidenceFromPackage(pkg, source as never, new Date("2026-12-27T00:00:00.000Z"), { brandName: "Kasa", notes: product.notes ?? null }),
    target: { id: "9001", title: product.name, description: product.description ?? "", product_type: "" }, catalog: [],
  };
}

/** The route's own order: open, review, one correction, then leave out what is still wrong. */
function run(product: Product, copy: Partial<CopyOutput>, fixes: Record<string, string> = {}, hooks: HookOutput[] = NEUTRAL_HOOKS) {
  const rules = rulesFor(product);
  const draft = openDraft({ ...NEUTRAL, ...copy }, hooks, rules);
  const { problems } = reviewBrief(draft, rules);
  const corrected = applyCorrections(draft, problems, Object.entries(fixes).map(([id, text]) => ({ id, text })), rules);
  const result = pruneBrief(corrected, rules);
  const titleWords = restrictedTitleClaims(rules.evidence);
  return {
    asked: [...new Set(problems.map((problem) => problem.field))], result,
    notice: result.usable ? omissionLines({ corrections: { omitted: result.omitted, titleWords } }, product.name, result.draft.hooks) : [],
  };
}

const ORGANIC_LINE = /^Your product's name includes “Organic”\. .+ The name in your store has not changed\.$/;
const CASES: Array<[string, Product, Partial<CopyOutput>, Outcome]> = [
  // Restricted words in an exact title.
  ["Organic Cotton Tee: the model writes the title, and the correction gives another headline", { name: "Organic Cotton Tee", description: "Soft cotton. Cut wide." }, { headline: "Organic Cotton Tee" },
    { corrected: ["headline"], fixes: { headline: "Soft cotton, cut wide" }, headline: "Soft cotton, cut wide", notice: [ORGANIC_LINE] }],
  ["Organic Cotton Tee: a failed headline correction keeps the brief, with the name's other words", { name: "Organic Cotton Tee", description: "Soft cotton. Cut wide." }, { headline: "Organic Cotton Tee", primaryText: "The Organic Cotton Tee is soft. It is cut wide." },
    { corrected: ["headline", "primaryText"], headline: "Cotton Tee", primaryText: "The Cotton Tee is soft. It is cut wide.", omitted: [["headline", "title_words"], ["primaryText", "title_words"]], notice: [ORGANIC_LINE] }],
  ["Vegan Leather Bag: the name is not shortened to 'Leather Bag', so a permitted line of the brief is the headline", { name: "Vegan Leather Bag", description: "A roomy tote with two pockets." }, { headline: "Vegan Leather Bag" },
    { corrected: ["headline"], headline: "Clear the morning mess", omitted: [["headline", "replaced_by_neutral"]], notice: [/includes “Vegan”.+in the headline too/] }],
  ["Recycled Plastic Bottle: only the restricted word goes", { name: "Recycled Plastic Bottle", description: "Holds 750 ml." }, { headline: "Recycled Plastic Bottle", primaryText: "Holds 750 ml. Made from recycled plastic." },
    { corrected: ["headline", "primaryText"], headline: "Plastic Bottle", primaryText: "Holds 750 ml. Made from plastic.", omitted: [["headline", "title_words"], ["primaryText", "title_words"]], notice: [/includes “Recycled”/] }],
  // The merchant's ordinary statements.
  ["a scratch-resistant surface, from the notes", { name: "Ember Desk", notes: "The surface is scratch-resistant." }, { headline: "A scratch-resistant desk" }, { headline: "A scratch-resistant desk" }],
  ["a stronger claim than the merchant's", { name: "Ember Desk", notes: "The surface is scratch-resistant." }, { primaryText: "Work without worry. The surface is scratch-proof." },
    { corrected: ["primaryText"], primaryText: "Work without worry.", omitted: [["primaryText", "sentences"]], notice: [/^“scratch-proof” in the primary text\. We could not match this to your product details or notes\.$/] }],
  ["qualitative claims, a size and a material, from the notes", { name: "Ember Desk", notes: "Handmade. Solid oak. 120 cm wide. Works with standard monitor arms." }, { headline: "Handmade in solid oak", primaryText: "It is 120 cm wide. It works with standard monitor arms." }, { headline: "Handmade in solid oak" }],
  // Origin and quantified performance.
  ["origin, in the notes alone", { name: "Ember Mug", notes: "Made in Portugal." }, { primaryText: "Made in Portugal. A mug for slow mornings." },
    { corrected: ["primaryText"], primaryText: "A mug for slow mornings.", omitted: [["primaryText", "sentences"]], notice: [/“Made in Portugal” in the primary text\. This is used only when your product details in Shopify say exactly this\./] }],
  ["origin in a town no list holds, in the notes alone; the ad may still speak of a town", { name: "Ember Mug", notes: "Hand-thrown in Nakuru." },
    { headline: "Hand-Thrown in Nakuru", primaryText: "Hand-thrown in Nakuru. For slow mornings in Nakuru and anywhere else.", description: "Inspired by Oaxaca" },
    { corrected: ["headline", "primaryText"], headline: "Ember Mug", primaryText: "For slow mornings in Nakuru and anywhere else.", omitted: [["headline", "replaced_by_title"], ["primaryText", "sentences"]], notice: [/“Hand-Thrown in Nakuru” in the headline.+“Hand-thrown in Nakuru” in the primary text\. This is used only when your product details in Shopify say exactly this\./] }],
  ["the same origin, as the Shopify product states it", { name: "Ember Mug", description: "Each mug is hand-thrown in Nakuru." }, { headline: "Hand-Thrown in Nakuru For Slow Mornings" }, { headline: "Hand-Thrown in Nakuru For Slow Mornings" }],
  ["an origin the Shopify product contradicts, in a place named with a colour", { name: "Ember Mug", description: "Made in China.", notes: "Made in Orange County." },
    { headline: "Made in Orange County", primaryText: "Made in Orange County. For slow mornings." },
    { corrected: ["headline", "primaryText"], headline: "Ember Mug", primaryText: "For slow mornings.", omitted: [["headline", "replaced_by_title"], ["primaryText", "sentences"]], notice: [/“Made in Orange County” in the headline.+“Made in Orange County” in the primary text\. This is used only when your product details in Shopify say exactly this\./] }],
  ["quantified performance, in the notes alone", { name: "Ember Lamp", notes: "The battery lasts 12 hours." }, { description: "The battery lasts 12 hours." },
    { corrected: ["description"], omitted: [["description", "field"]], notice: [/^The description, which said “.*12 hours”\. This is used only when your product details in Shopify say exactly this\./] }],
  ["the same two, as the Shopify product states them", { name: "Ember Lamp", description: "Made in Portugal. The battery lasts 12 hours." }, { headline: "Made in Portugal", description: "The battery lasts 12 hours." }, { headline: "Made in Portugal" }],
  ["another figure than Shopify's", { name: "Ember Lamp", claims: [{ key: "custom.battery", value: "Battery lasts 12 hours" }] }, { description: "The battery lasts 14 hours." }, { corrected: ["description"], omitted: [["description", "field"]] }],
  // Care, by category.
  ["a microwave-safe food storage container", { name: "Glass Lunch Box", category: FOOD_STORAGE, description: "Microwave-safe, dishwasher-safe and freezer-safe glass." }, { headline: "Microwave-safe glass", description: "It is dishwasher-safe and freezer-safe." }, { headline: "Microwave-safe glass" }],
  ["oven-safe cookware", { name: "Iron Skillet", category: COOKWARE, notes: "Oven-safe." }, { headline: "An oven-safe skillet" }, { headline: "An oven-safe skillet" }],
  ["oven-safe, with a temperature the merchant did not give", { name: "Iron Skillet", category: COOKWARE, notes: "Oven-safe." }, { description: "Oven-safe to 260°C." }, { corrected: ["description"], omitted: [["description", "field"]] }],
  ["a microwave-safe electrical appliance", { name: "Electric Food Warmer", category: APPLIANCE, description: "Microwave-safe tray. 60 W." }, { description: "The tray is microwave-safe." },
    { corrected: ["description"], omitted: [["description", "field"]], notice: [/needs a supporting document/] }],
  ["microwave-safe, with no category to judge it by", { name: "Glass Lunch Box", description: "Microwave-safe." }, { description: "It is microwave-safe." }, { corrected: ["description"], omitted: [["description", "field"]] }],
  ["BPA-free and food-safe stay restricted on the same container", { name: "Lunch Box", category: FOOD_STORAGE, description: "BPA-free and food-safe. Dishwasher-safe." }, { headline: "BPA-free and food-safe", description: "It is dishwasher-safe." },
    { corrected: ["headline"], headline: "Lunch Box", omitted: [["headline", "replaced_by_title"]], notice: [/“BPA-free” and “food-safe” in the headline \(your product's name is the headline\)/] }],
  // Restricted claims told another way (rules version 2).
  ["microwave-safe told as a use, with no category; the correction says it again in other words", { name: "Stoneware Mug", description: "A 350 ml stoneware mug.", notes: "Microwave safe." },
    { primaryText: "Your morning tea deserves a proper mug. It goes straight from microwave to hand.", description: "It holds 350 ml." },
    { corrected: ["primaryText"], fixes: { primaryText: "Your morning tea deserves a proper mug. From microwave to hand in seconds." }, primaryText: "Your morning tea deserves a proper mug.", omitted: [["primaryText", "sentences"]], notice: [/“From microwave to hand” in the primary text/] }],
  ["the same use on tableware, as the merchant says it", { name: "Stoneware Mug", category: "Home & Garden > Kitchen & Dining > Tableware > Drinkware > Mugs", notes: "Microwave safe." }, { description: "It goes straight from microwave to hand." }, {}],
  ["testing and popularity told as a story", { name: "Ember Headlamp", description: "Tested by professional athletes in cold-weather conditions. 1200 lumens." },
    { primaryText: "Athletes have pushed this headlamp through cold-weather testing. It gives 1200 lumens.", description: "The headlamp serious riders trust." },
    { corrected: ["primaryText", "description"], fixes: { description: "It gives 1200 lumens." }, primaryText: "It gives 1200 lumens.", omitted: [["primaryText", "sentences"]] }],
  ["durability nobody stated goes, and the rest of the text stays", { name: "Ember Bottle", description: "Stainless steel. Holds 750 ml." }, { headline: "Stainless steel, built to last", primaryText: "It holds 750 ml. Stainless steel, made for the walk to work." },
    { corrected: ["headline"], fixes: { headline: "750 ml of stainless steel" }, headline: "750 ml of stainless steel", primaryText: "It holds 750 ml. Stainless steel, made for the walk to work." }],
  ["durability the merchant states stays", { name: "Ember Bottle", description: "Stainless steel. Durable." }, { headline: "Stainless steel, built to last" }, { headline: "Stainless steel, built to last" }],
  // Contradictions.
  ["a statement the merchant contradicts", { name: "Ember Desk", description: "Solid oak top.", notes: "The top is not solid oak, it is oak veneer." }, { description: "A solid oak top." }, { corrected: ["description"], omitted: [["description", "field"]] }],
  ["not dishwasher-safe", { name: "Ember Mug", description: "Not dishwasher-safe. Hand wash only." }, { description: "It is dishwasher-safe." }, { corrected: ["description"], omitted: [["description", "field"]] }],
];

describe("the offline evaluation of merchant-led generation", () => {
  it.each(CASES)("%s", (_label, product, copy, expected) => {
    const { asked, result, notice } = run(product, copy, expected.fixes);
    expect(asked).toEqual(expected.corrected ?? []);
    if (!result.usable) throw new Error(`refused: ${result.problems.map((problem) => problem.message).join(" ")}`);
    if (expected.headline) expect(result.draft.copy!.headline).toBe(expected.headline);
    if (expected.primaryText) expect(result.draft.copy!.primaryText).toBe(expected.primaryText);
    if (expected.omitted || !expected.corrected) expect(result.omitted.map(({ field, what }) => [field, what])).toEqual(expected.omitted ?? []);
    if (expected.notice) {
      expect(notice).toHaveLength(expected.notice.length);
      expected.notice.forEach((line, index) => expect(notice[index]).toMatch(line));
    } else if (!expected.corrected) expect(notice).toEqual([]);
    // Whatever happened, the brief that is left breaks no rule.
    expect(reviewBrief(result.draft, rulesFor(product)).problems.filter((problem) => !problem.length)).toEqual([]);
  });

  it("refuses a brief that has nothing left to say, and never for the title alone", () => {
    const product: Product = { name: "Organic Cotton Tee", description: "Soft cotton." };
    const refused = run(product, { headline: "Organic Cotton Tee", primaryText: "Certified organic. Clinically proven." }).result;
    expect(refused).toMatchObject({ usable: false });
    expect(refused.usable ? [] : [...new Set(refused.problems.map((problem) => problem.field))]).toEqual(["primaryText"]);
    // Every restricted headline, for every restricted title, with the rest usable.
    for (const name of ["Organic Cotton Tee", "Vegan Leather Bag", "Recycled Plastic Bottle", "Certified Organic", "BPA-Free Lunch Box", "Non-Toxic Paint"]) {
      const { result } = run({ name }, { headline: name });
      expect(result.usable, name).toBe(true);
      expect(result.usable && result.draft.copy!.headline).not.toBe(name);
    }
  });
});

describe("which products a brief is written for, and what the models are told", () => {
  const economics = (verdict: string) => ({
    version: 1, status: "computed", currency: "GBP", verdict, reasons: [], notes: [], confidence: { economics: "medium", acquisition: "indicative", overall: "low", why: [] }, lines: [],
    unit: { net_revenue: 17.41, variable_costs: 9.27, contribution: 8.14, contribution_margin: 0.47, break_even_cpa: 8.14, target_cpa: 6.11, break_even_roas: 2.1, target_roas: 2.9, contribution_upper_bound: null },
    budget: { status: "recommended", kind: "pilot", test_budget: 122.2, daily_budget: 8.73, test_days: 14, max_experimental_loss: 122.2, sales_at_target_cpa: 20, binding: "inventory" },
  }) as unknown as BriefEconomics;
  const assessment = (status: string, guided = true) => ({
    version: 1, status: "assessed", verdict: "PILOT", market: { status: "serviced", target_country: "GB", explanation: "" }, readiness: { status, holds_budget: status === "NOT_READY", explanation: "Not ready.", checks: [] },
    guidance: { given: true, reason: null, channels: null, geography: guided ? { scope_orders: 41, regions: [{ name: "Leeds", country: "GB", orders: 17, share: 0.41 }], cities: [], cross_border: [] } : null, interests: null },
  }) as unknown as BriefAssessment;

  it.each([["DO_NOT_LAUNCH", "NOT_READY", false], ["BLOCKED", "NOT_READY", false], ["INSUFFICIENT_DATA", "NOT_READY", false], ["GO", "NOT_READY", false], ["GO", "READY", true], ["PILOT", "NEEDS_ATTENTION", true]])("%s and %s: %s", (verdict, readiness, eligible) => {
    expect(paidEligibility(economics(verdict), assessment(readiness)).eligible).toBe(eligible);
  });

  it("missing decisions allow no brief; partial and complete ones are told as what they are, without a figure", () => {
    expect(paidEligibility(null, null).eligible).toBe(false);
    const partial = renderDecisions(decisionsFor(economics("PILOT"), assessment("READY", false), false));
    const complete = renderDecisions(decisionsFor(economics("PILOT"), assessment("READY")));
    expect(partial).toContain("- Not available");
    expect(partial).not.toContain("Leeds");
    expect(complete).toContain("Leeds");
    expect(complete).not.toContain("- Not available");
    for (const told of [partial, complete]) expect(told).not.toMatch(/\d/);
  });
});
