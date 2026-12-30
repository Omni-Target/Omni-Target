import { groundTargetingProfile } from "./recommendation-evidence";
import { StoreData, TargetProduct } from "./store-data";
import { randomUUID } from "node:crypto";
import {
  callModel,
  MODEL_BUDGET_MS,
  ModelCallError,
  settleModelAttempt,
  startGenerationRun,
  type GenerationRun,
  type ModelContentBlockParam,
} from "@/platform/ai/gateway";
import { fetchExchangeRateSnapshot } from "./exchange-rates";
import { withdrawnEngineBudget } from "./budget-plan";
import { getAdvantagePlusGuidance } from "./advantage-plus";
import { compareProductsForTest, selectGatewayTestCandidate } from "./gateway-decision";
import { getEffectiveStoreCountry } from "./market-geography";
import type {
  CreativeHook,
  AdvantagePlusGuidance,
} from "./brief-pdf-types";
import { type TargetProductContext, type CatalogItem, siblingTitlesIn, withoutSiblingTitles } from "./validate-brief";
import { CORRECTIONS_CONTRACT, HOOKS_CONTRACT, LINE_CONTRACT, TARGETING_CONTRACT, type HookOutput } from "@/modules/creative/output-schema";
import { TEXT_LIMITS } from "@/modules/creative/structure";
import { CLAIM_GUIDANCE } from "@/modules/creative/claim-rules";
import type { ClaimEvidence } from "@/modules/creative/claims";
import { FINAL_READ_CONTRACT, FINAL_READ_SYSTEM, FINAL_READ_VERSION, finalReadRequest, flaggedBy, isFlagged, PHOTO_READ_CONTRACT, PHOTO_READ_SYSTEM, type FinalRead } from "@/modules/creative/final-read";
import { applyCorrections, applyRead, askedFor, correctionRequest, openDraft, pruneBrief, reviewBrief, reviewEdit, reviewOutcome, textsOf, type BriefDraft, type BriefRules, type FieldProblem, type Omission, type PrunedBrief } from "./campaigns/brief-repair";
import { DEFAULT_BRAND_VOICE, renderBrandVoice, withoutDashes } from "@/modules/creative/brand-voice";
import { pricePosition, renderCampaign, renderDecisions, renderMetaRules, renderNameRule, renderProductFacts, statableOffers, type BriefContext } from "./campaigns/brief-context";
import { normalizeCopyPunctuation } from "./campaigns/validate-copy";
import { applyLineEdit } from "./line-edit";
import type { RewriteKind } from "./line-rewrite";
import type { SavedAd } from "./photo-review";

// Model access goes through @/platform/ai/gateway (Phase 6, task 3). Every step here answers in structured JSON, checked by
// the gateway against the contracts in modules/creative (task 5).

/** A run for callers that do not pass one (the retired insights endpoint): its own request ID and the brief budget. */
function runFor(run: GenerationRun | undefined, userId?: string | null): GenerationRun {
  return run ?? startGenerationRun({ requestId: randomUUID(), workspaceId: null, userId: userId ?? null, budgetMs: MODEL_BUDGET_MS.brief });
}

// Defined in a dependency-free module (see generation-errors.ts); re-exported
// here so existing imports from the engine keep working.
import { BriefContentError } from "./campaigns/generation-errors";
export { BriefContentError };

/** What the steps that write a brief share (Phase 6, task 6). */
export interface BriefWriting {
  /** What the text is held to, judged anew at each check: an offer can end while the brief is being written. */
  rulesAt: (now: Date) => BriefRules;
  context: BriefContext;
}

/** The product as the rules and the prompts read it: its description holds what its catalogue claims say too. */
export function briefTarget(product: TargetProduct): TargetProductContext {
  return {
    id: product.id || product.name,
    title: product.name,
    description: [
      product.description,
      ...(product.catalog_claims || []).map((claim) => `${claim.key}: ${claim.value}`),
    ].filter(Boolean).join("\n"),
    tags: product.tags,
    product_type: product.product_type || product.collection,
    price: product.price ?? undefined,
    url: (product as { url?: string }).url,
  };
}

/**
 * Takes the other products' names out of a text of the merchant's. A shop can have thousands of products, so one pass over
 * all the texts finds the names that appear at all. The longest goes first: "Oak Bench" before "Oak".
 */
function withoutNamesOf(catalog: readonly CatalogItem[], title: string, texts: readonly (string | undefined)[]): (text: string) => string {
  const all = texts.filter(Boolean).join("\n");
  const named = siblingTitlesIn(all, title, catalog.map((item) => item.title))
    .sort((a, b) => b.length - a.length);
  return (text) => withoutSiblingTitles(text, title, named).trim();
}

/** The rest of the shop's products, whose names no brief may use: a package's own titles, else the snapshot's. */
export function siblingCatalog(storeData: StoreData, titles?: readonly string[]): CatalogItem[] {
  return titles
    ? titles.map((title, index) => ({ id: `sibling-${index}`, title }))
    : (storeData.products || []).map((item) => ({ id: item.id || item.name, title: item.name }));
}

export interface LocationResult {
  name: string;
  source: "from_data" | "recommended";
  percentage?: number | null;
  note?: string;
  country?: string;
  market_type?: "domestic" | "international";
}

export interface TimingOutput {
  peak_days: string[];
  launch_recommendation: string;
  reasoning: string;
}

export interface TargetingProfile {
  generation_status?: "generated" | "fallback";
  creative_hooks_status?: "generated" | "fallback";
  demographics: {
    gender: "All" | "Men" | "Women";
    demographic_justification: string;
    age_min: number;
    age_max: number;
    age_reasoning: string;
  };
  creative_hooks: CreativeHook[];
  optimization_reasoning: string;
  timing: TimingOutput;
}

/**
 * How the three video openings should feel. In the CEO's review of real ads (2026-12-28) the first one mostly read as a real moment,
 * the second as a montage and the third as a slogan over a staged scene. Both calls that write openings get these rules.
 */
const NATURAL_OPENINGS = `All three openings must feel like a real moment that someone happened to film, never like a staged advert. The second and third need this as much as the first:
- One person or animal, one place, one small thing going on, in one or two shots. No tour of places, no line-up of options, and no shot that is there only to display the product.
- Start in the middle of what they are doing. The product comes in because the moment calls for it, and the scene ends with it in use.
- Show a detail or an identity in what the person does with the product. Nobody announces it.
- The three texts are one flow: the on-screen text is the thought in that moment, the first line picks that thought up, and both belong to what the camera shows.
- Write both the way a person talks to a friend, in plain everyday words. No slogans, no lists of features, and nothing like "One bottle, every part of your day".
- Whoever speaks talks about the moment, and never gives a verdict on the product. "Hang on, where's my pencil?" is a moment. What someone thought of it, how well it did for them, or how they changed their mind about it is a customer's review, even when you invent the person: "I was sure I'd hate it, then it turned out lovely".
- The scene is yours to imagine, but what the product does in it is not: it does only what the merchant says. Say nothing about what other products are like.`;

/** Every brief pays for each word of it, so it holds only what changes the answer (owner decision D20, 2026-12-28). */
export const ADVANTAGE_PLUS_SYSTEM_PROMPT = `You plan the first Meta test of one product for a busy store owner: three video openings, and a first suggestion of who to show them to. On Meta the opening finds the buyer. The right person stops because they recognise the moment in it.

THE LIMITS OF THE JOB
- Write about this product only. Never mention or hint at another product, collection or accessory of the store.
- Never name a city, region, country, or interest in any field, and never recommend a launch day, a schedule, a budget or an optimisation event. Omnitarget decides those.
- Never write a customer's quote, review or complaint.
- What you are told about the store's records is there for your judgement. None of it goes into the ad.

WHAT YOU MAY SAY ABOUT THE PRODUCT (checked by code)
${CLAIM_GUIDANCE}

THE THREE OPENINGS
Write exactly 3, each on a different angle and with a different thing to say: (1) a practical problem or outcome, (2) a concrete detail the merchant gives, such as a material, a construction detail or how it is used, and (3) identity, occasion, or an offer listed as one you may state. Never make the same claim twice under different angles. Where the merchant says nothing that fits, write about the moment of use and state no product fact.
The angles:
- "Problem / Friction": a daily annoyance this product takes away. For functional, everyday things.
- "Identity / Status": who the buyer is, shown by a habit or a taste, such as the one who packs the night before.
- "Material / Craftsmanship": a material or a construction detail the merchant gives, seen and touched. Never conclude from it that the product lasts, holds up or performs.
- "Usability / Transformation": how it fits into an ordinary day, or what changes once it is there.
- "Contrarian / Curiosity": something unexpected about how people use this kind of product. Never a statistic or a surprising "fact" the merchant does not give.
- "Offer / Risk Reversal": only with an offer listed as one you may state, with exactly its value and nothing added.

${NATURAL_OPENINGS}

- visual_cue: at most ${TEXT_LIMITS.visualDirectionCharacters} characters, for whoever films it, with a phone if need be: who is there, what they are doing, the light and the framing.
- on_screen_text: at most ${TEXT_LIMITS.hookOnScreenWords} words, read in a glance.
- primary_text_hook: 1 or 2 sentences that carry on from the on-screen text and make someone stop scrolling.

WHO TO SHOW IT TO
This is your suggestion for a first test, and the brief says so. The store records nobody's age or gender: never say or imply that a range comes from its customers, orders or data. Where the merchant's intended audience names an age or a gender, follow it, but never go below 18.
- gender: "Women" for womenswear and women's cosmetics, "Men" for menswear and men's grooming, "All" for everything else.
- age_min and age_max: a realistic range for the product and its price, such as 22 to 45 for something on trend, or 28 to 55 for a costly investment.
- demographic_justification and age_reasoning: one sentence each on what about the product, or its price, suggests this. Use plain words that a founder would use, with no advertising jargon.`;

/**
 * ─── 1. Consolidate AI Calls (Single-Pass Intelligence) ───
 * Makes a single structured-output call for the Meta Advantage+ creative hooks and seed audience. Code writes the
 * product title, the optimization rationale and the launch timing. With `writing`, the hooks come back as the model wrote
 * them: the brief corrects its copy and its hooks together, in one call (`finishBrief`).
 */
async function generateRawTargetingProfile(
  storeData: StoreData,
  adSets: number,
  dailyBudget: number,
  userId?: string | null,
  targetProductOverride?: TargetProduct,
  excludedAngle?: string | null,
  run?: GenerationRun,
  /** The brief this is for; otherwise the hooks are held to the product's own text, and what breaks a rule is left out. */
  writing?: BriefWriting,
): Promise<Omit<TargetingProfile, "timing">> {
  const activeRun = runFor(run, userId);
  const storeCurrency = storeData.store?.currency || "USD";
  const monthlyOrders =
    storeData.orders.orders_last_30_days ?? 0;
  const guidance = getAdvantagePlusGuidance(monthlyOrders, storeData.prespend?.analytics?.recent_funnel);


  // Identify target single product using the proprietary Gateway Election engine
  const targetProduct =
    targetProductOverride ||
    (storeData.products && storeData.products.length > 0
      ? selectGatewayTestCandidate(storeData.products) ||
        [...storeData.products].sort(compareProductsForTest)[0]
      : {
          id: "default-product",
          name: storeData.store.name || "Main Collection Item",
          price: Math.round(storeData.orders.average_order_value || 50),
          units_sold: 10,
          revenue: 500,
          product_type: "General",
          collection: "General",
          description: "",
          tags: ["bestseller"],
        });

  const targetProductCtx = briefTarget(targetProduct as TargetProduct);
  const rules = writing?.rulesAt(new Date()) ?? ownRules(targetProductCtx, siblingCatalog(storeData));

  const targetProductTitle = targetProduct.name;
  // Matched product & attribution signals
  const matchedProduct = storeData.products?.find(
    (p) =>
      (p.id && targetProductCtx.id && p.id.toString() === targetProductCtx.id.toString()) ||
      p.name.trim().toLowerCase() === targetProductTitle.trim().toLowerCase()
  );

  // Other products' names stay in code (Phase 6, tasks 4 and 10): the rules find any that appears, and every text of the
  // merchant's that can hold one goes into the prompt without it.
  const aboutThisProduct = withoutNamesOf(rules.catalog, targetProductTitle, [
    targetProduct.description, ...(targetProduct.tags || []), ...(matchedProduct?.catalog_claims || []).map((claim) => claim.value),
  ]);
  const targetProductDescription =
    aboutThisProduct(targetProduct.description || "") || "None provided";
  const targetProductType =
    targetProduct.product_type ||
    (targetProduct as { collection?: string }).collection ||
    "General";
  const targetProductTags =
    (targetProduct.tags || []).map(aboutThisProduct).filter(Boolean).join(", ") || "None";
  // The target's own price only: when none is recorded the prompt says so (never the store's average order value).
  const targetProductPrice =
    typeof targetProduct.price === "number" && Number.isFinite(targetProduct.price) && targetProduct.price > 0
      ? `${targetProduct.price} ${storeCurrency}`
      : "Not recorded";
  const storeName = storeData.store.name;
  const storeCountry = getEffectiveStoreCountry(
    storeData.store.country,
    storeData.store.currency,
    storeData.orders.top_locations
  );

  const productDecision = matchedProduct?.product_decision;
  let productRole: string = productDecision
    ? `${productDecision.role === "Gateway" ? "Gateway Product" : productDecision.role === "Consideration" ? "Repeat Favorite" : productDecision.role === "Hybrid" ? "Sells to New and Returning Customers" : productDecision.role}: ${productDecision.role_reason}`
    : matchedProduct?.gateway_classification || "Insufficient Data";
  if (!productDecision && (
    matchedProduct?.gateway_classification === "Gateway"
  )) {
    const ftbPct = Math.round((matchedProduct?.first_time_buyer_ratio || 0.6) * 100);
    productRole = `Gateway Product (appeared in ${ftbPct}% of identified purchasers' first accessible paid orders)`;
  } else if (!productDecision && (
    matchedProduct?.gateway_classification === "Consideration"
  )) {
    productRole = "High-Consideration Product (frequently purchased by customers returning to the brand)";
  }

  const catalogClaims = (matchedProduct?.catalog_claims || [])
    .map((claim) => ({ key: claim.key, value: aboutThisProduct(claim.value) }))
    .filter((claim) => claim.value)
    .map((claim) => `${claim.key}: ${claim.value}`)
    .join("; ") || "None recorded";
  const prompt = `Target Product Context:
- Product Title: ${targetProductTitle}
- Product Description: ${targetProductDescription}
- Category: ${targetProductType}
- Tags (internal merchant labels, never state them as product facts): ${targetProductTags}
- Price: ${targetProductPrice}
- Catalogue claims recorded in Shopify metafields and metaobjects: ${catalogClaims}
- Options: ${rules.evidence.merchant.filter(({ source, text }) => source === "title" && text !== rules.evidence.title).map(({ text }) => text).join(", ") || "None"}
${[renderNameRule(rules.evidence), renderMetaRules(rules.meta), renderBrandVoice(rules.voice ?? DEFAULT_BRAND_VOICE)].filter(Boolean).join("\n")}
${writing ? `${renderCampaign(writing.context.campaign)}\n\n${renderDecisions(writing.context.decisions)}\n` : ""}
Role in Store: ${productRole}
Offers you may state, exactly (no others): ${statableOffers(rules.evidence)}

Store Name: ${storeName}
Home Market: ${storeCountry}
Price Position: ${pricePosition(targetProduct.price, storeData.orders.average_order_value)}

${excludedAngle ? `The ad copy is already written, and leads with this: "${excludedAngle}". Each of your 3 openings must lead with something else.\n` : ""}Write the three openings and the audience for "${targetProductTitle}".`;

  try {
    const targetingCall = await callModel("targeting", {
      system: [
        {
          type: "text",
          text: ADVANTAGE_PLUS_SYSTEM_PROMPT,
          cache_control: { type: "ephemeral" },
        },
      ],
      messages: [{ role: "user", content: prompt }],
      output: TARGETING_CONTRACT,
    }, activeRun);
    const response = targetingCall.message;

    console.log("[Anthropic Prompt Caching - Targeting Profile]", {
      input_tokens: response.usage.input_tokens,
      output_tokens: response.usage.output_tokens,
      stop_reason: response.stop_reason,
      cache_creation_input_tokens:
        (response.usage as unknown as { cache_creation_input_tokens?: number })
          .cache_creation_input_tokens ?? 0,
      cache_read_input_tokens:
        (response.usage as unknown as { cache_read_input_tokens?: number })
          .cache_read_input_tokens ?? 0,
    });

    const profile = targetingCall.output;
    // The shape is the gateway's to check; whether these ages can be used is decided here. Without usable demographics the
    // profile is a fallback, which the brief route refuses: the record says so.
    const { age_min: ageMin, age_max: ageMax } = profile.demographics;
    const hasAiDemographics = Number.isInteger(ageMin) && Number.isInteger(ageMax) && ageMin >= 18 && ageMax >= ageMin;
    if (!hasAiDemographics) await settleModelAttempt(activeRun, targetingCall, "targeting_unusable");

    const demographics = hasAiDemographics
      ? {
          ...profile.demographics,
          demographic_justification:
            profile.demographics.demographic_justification ||
            "Suggested from the product and its price, not from your customers' data.",
          age_reasoning:
            profile.demographics.age_reasoning ||
            "A suggested test range based on the product and its price, not observed customer age.",
        }
      : BROAD_DEMOGRAPHICS;

    let hooks: CreativeHook[] = profile.creative_hooks;
    const draft = openDraft(null, profile.creative_hooks, rules);
    if (hasAiDemographics) await recordReview(activeRun, targetingCall, draft, rules);
    if (!writing) {
      const pruned = pruneBrief(draft, rules);
      hooks = pruned.usable ? pruned.draft.hooks : [];
    }

    return {
      generation_status: hasAiDemographics ? "generated" : "fallback",
      creative_hooks_status: writing || hooks.length ? "generated" : "fallback",
      demographics,
      creative_hooks: hooks,
      optimization_reasoning: guidance.default_reasoning,
    };
  } catch (err) {
    // A coded failure ends the request (task 3); anything else keeps the fallback profile, which the brief route then
    // refuses as targeting_unusable before any charge.
    if (err instanceof ModelCallError) throw err;
    console.error("AI Advantage+ profile generation error:", err);
  }

  return {
    generation_status: "fallback",
    creative_hooks_status: "fallback",
    demographics: BROAD_DEMOGRAPHICS,
    creative_hooks: [],
    optimization_reasoning: guidance.default_reasoning,
  };
}

const BROAD_DEMOGRAPHICS: TargetingProfile["demographics"] = {
  gender: "All",
  demographic_justification:
    "Starting with broad gender targeting gives Meta the freedom to find the shoppers most interested in this product across your market.",
  age_min: 25,
  age_max: 44,
  age_reasoning:
    "Standard e-commerce age targeting (25-44) is recommended for early validation campaigns.",
};

/** What a product's own text supports, for a caller with no brief. It can support no offer and no policy. */
function ownRules(target: TargetProductContext, catalog: CatalogItem[]): BriefRules {
  const siblings = catalog.filter((item) => item.id !== target.id).map((item) => item.title);
  const evidence: ClaimEvidence = {
    title: target.title, category: null,
    merchant: [
      { id: "description", source: "catalogue", key: null, text: withoutSiblingTitles(target.description ?? "", target.title, siblings) },
      { id: "title", source: "title", key: null, text: target.title },
    ],
    offers: { facts: [], unavailable: "source_unavailable" }, policies: { facts: [], unavailable: "source_unavailable" },
  };
  return { evidence, target, catalog };
}

/** Records what the rules found in a step's answer, so that first-pass acceptance and repair success can be measured. */
export async function recordReview(run: GenerationRun, call: Parameters<typeof settleModelAttempt>[1], draft: BriefDraft, rules: BriefRules): Promise<void> {
  const found = reviewOutcome(reviewBrief(draft, rules).problems);
  if (!found) return;
  console.warn("[Brief review] The answer needs correcting:", found.ruleIds);
  await settleModelAttempt(run, call, found.outcome, found.ruleIds);
}

const CORRECTION_SYSTEM = `You correct single fields of a Meta ad brief that is otherwise finished. For each field you get its current text and what is wrong with it. Write the field again so that every problem is gone, and keep what was right: its idea, its tone and its place in the brief. When the merchant said something weaker than the current text, say exactly that. When a statement may not be made at all, leave it out and write about something else the merchant says, or about the moment of using the product.
Write calm, specific English. No exclamation marks, urgency, clichés, prices, stock counts, reviews or names of other products.

The check that found the problems reads words, not meaning, so it can be wrong about a plain description. Only where a field says that you may keep it, you may leave its text as it is, for one of two reasons:
- "merchant_says_it": the merchant says the same thing in slightly different words. Copy their exact words into quote.
- "about_another_thing": the words are about something other than this product, such as what the customer wears with it or no longer needs. Copy into quote the words of the current text that name that thing, with the words the check found in them.
Do not keep a line because it sounds likely, or because the product might well be so. In every other case keep is "no" and quote is empty. Always write the corrected text as well: code checks the reason, and uses your text when it does not hold.

${CLAIM_GUIDANCE}`;

export interface FinishedBrief {
  draft: BriefDraft;
  /** The fields the correction was asked for, with the rules each broke. */
  corrected: Array<{ field: string; ruleIds: string[] }>;
  omitted: Omission[];
  read: FinalRead;
}

/** What the reader says about an ad: one call of the stronger model. */
async function readAd(draft: Pick<BriefDraft, "copy" | "hooks">, rules: BriefRules, run: GenerationRun, photo: ModelContentBlockParam | null = null) {
  const lines = textsOf(draft);
  const text = finalReadRequest(renderProductFacts(rules.evidence), rules.evidence, lines, [renderNameRule(rules.evidence), renderMetaRules(rules.meta), renderBrandVoice(rules.voice ?? DEFAULT_BRAND_VOICE)]);
  const { output } = await callModel("final_read", {
    system: photo ? PHOTO_READ_SYSTEM : FINAL_READ_SYSTEM,
    messages: [{ role: "user", content: photo ? [photo, { type: "text", text }] : text }],
    output: photo ? PHOTO_READ_CONTRACT : FINAL_READ_CONTRACT,
  }, run);
  return { lines, answer: output };
}

/**
 * The final read of a brief that already keeps every rule (owner decisions D21 and D25): one call, always. The reader reports
 * what is wrong and writes those lines again, and `applyRead` decides what becomes of each. When it cannot be had the brief
 * ends here, unsaved and uncharged: no ad goes out unread. `photo` is the one the brief was written from; without it the
 * reader has the text alone.
 */
export async function finalRead(draft: BriefDraft, rules: BriefRules, run: GenerationRun, photo: ModelContentBlockParam | null = null): Promise<{ result: PrunedBrief; read: FinalRead }> {
  const { lines, answer } = await readAd(draft, rules, run, photo);
  const { result, read } = applyRead(draft, flaggedBy(answer.findings, lines, rules.evidence), answer.rewrites, rules);
  const named = (found: ReadonlyArray<{ field: string }>) => found.map(({ field }) => field);
  if (read.rewritten.length || read.removed.length) console.warn("[Final read] Lines rewritten and left out:", { rewritten: named(read.rewritten), removed: named(read.removed) });
  return { result, read: { version: FINAL_READ_VERSION, photo: photo !== null, ...read } };
}

/**
 * Turns the model's answers into a brief that keeps the rules (Phase 6, task 6; owner decision 2026-12-26). When something
 * breaks one, a single call corrects exactly those fields, copy and hooks together. What is still wrong after it is left
 * out, and the rest of the brief stands. The finished ad is then read once for meaning (`finalRead`). It throws when that
 * read fails, or when no usable brief remains: no headline, primary text or hook.
 */
export async function finishBrief(answer: BriefDraft, writing: BriefWriting, run: GenerationRun, photo: ModelContentBlockParam | null = null): Promise<FinishedBrief> {
  const rules = writing.rulesAt(new Date());
  const first = openDraft(answer.copy, answer.hooks, rules);
  const { problems } = reviewBrief(first, rules);
  const drafts = [first];
  let callFailure: ModelCallError | null = null;
  if (problems.length) {
    try {
      const call = await callModel("copy_retry", {
        system: CORRECTION_SYSTEM,
        messages: [{
          role: "user",
          content: [renderProductFacts(rules.evidence), renderNameRule(rules.evidence), renderMetaRules(rules.meta), renderBrandVoice(rules.voice ?? DEFAULT_BRAND_VOICE), renderCampaign(writing.context.campaign), correctionRequest(first, problems)].filter(Boolean).join("\n\n"),
        }],
        output: CORRECTIONS_CONTRACT,
      }, run);
      const corrected = applyCorrections(first, problems, call.output.corrections, rules);
      await recordReview(run, call, corrected, rules);
      drafts.unshift(corrected);
    } catch (error) {
      // Without a correction (a timeout, an unavailable model), what was right the first time can still make a brief.
      if (!(error instanceof ModelCallError)) throw error;
      callFailure = error;
    }
  }
  const latest = writing.rulesAt(new Date());
  const results = drafts.map((draft) => pruneBrief(draft, latest));
  const usable = results.find((result) => result.usable);
  if (usable?.usable) {
    const { result: left, read } = await finalRead(usable.draft, latest, run, photo);
    if (!left.usable) throw BriefContentError.from(left.problems);
    const fields = [...new Set(problems.map((problem) => problem.field))];
    return {
      draft: left.draft, omitted: [...usable.omitted, ...left.omitted], read,
      corrected: callFailure ? [] : fields.map((field) => ({ field, ruleIds: [...new Set(problems.filter((problem) => problem.field === field).map((problem) => problem.ruleId))].sort() })),
    };
  }
  if (callFailure) throw callFailure;
  throw BriefContentError.from(results[0].usable ? [] : results[0].problems);
}

export async function generateTargetingProfile(
  ...args: Parameters<typeof generateRawTargetingProfile>
): Promise<TargetingProfile> {
  return groundTargetingProfile(await generateRawTargetingProfile(...args), args[0]);
}

const LINE_SYSTEM = `You rewrite one line of a Meta ad that is otherwise finished, because the merchant asked for it. Give three different versions of the line, the best first. Each one has to stand in the ad as it is, in the place of the current line.
Say only what the merchant says about the product, or write about the moment of using it. Never add a detail, a benefit or a promise that is not there.
Write calm, specific English. No exclamation marks, urgency, clichés, prices, stock counts, reviews or names of other products.

${CLAIM_GUIDANCE}`;
const WANTED: Readonly<Record<RewriteKind, string>> = {
  shorter: "Say the same in clearly fewer words. Keep the one thing that matters most in it.",
  warmer: "Say the same the way a friendly shop owner would say it to one person, about as long as it is now. Warm, never gushing.",
  another: "Do the same job in the ad in another way: start from another detail that the merchant gives, or from another moment. Do not reuse its opening.",
};

/** One line of a saved ad, and what the merchant wants of it. `before` is the line as it is saved, `text` the words to start from. */
export interface LineToRewrite { brief: { ad: SavedAd; data: unknown }; field: string; before: string; text: string; how: RewriteKind; campaign: BriefContext["campaign"] }

/**
 * The line put another way (Phase 7), or null when nothing the writer gave can stand. Two calls: the writer gives a few versions and code
 * takes the first that keeps every rule; the reader then reads the ad with it, as it reads every ad (D21). What the reader finds in this
 * line and does not put right itself is never offered. What it says about the other lines is not asked here.
 */
export async function rewriteLine({ brief, field, before, text, how, campaign }: LineToRewrite, rules: BriefRules, run: GenerationRun): Promise<string | null> {
  const names = [rules.evidence.title, rules.evidence.brand ?? ""], plain = (words: string) => words.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase();
  const tidy = (words: string) => { const calm = normalizeCopyPunctuation({ headline: words.replace(/\s+/g, " ").trim() }).headline; return rules.voice?.emDashesAllowed ? calm : withoutDashes(calm, names); };
  const lines = textsOf(adDraft(brief.ad)), whole = lines.find((one) => one.field === field)?.text ?? "", part = field === "primaryText" && plain(whole) !== plain(before);
  const taken = new Set([before, text, ...lines.flatMap((one) => [one.text, ...one.text.split("\n")])].map(plain));
  const problems: FieldProblem[] = [];
  /** The ad with these words in the line's place, when they keep every rule. */
  const placed = (words: string): SavedAd | null => {
    if (!words || taken.has(plain(words)) || (how === "shorter" && words.length >= text.trim().length)) return null;
    const applied = applyLineEdit(brief, { field, before, text: words }, { by: "", at: "" });
    if (!applied.ok) return null;
    const { change, ad } = applied.result, found = reviewEdit(field, change.before, change.after, rules).problems;
    problems.push(...found);
    return found.length ? null : ad;
  };

  const angle = /^hook_(\d)/.exec(field), rest = lines.filter((one) => one.text.trim() && one.field !== field).map((one) => `${one.field}: ${JSON.stringify(one.text)}`);
  if (part) rest.unshift(...whole.split("\n").filter((one) => one.trim() && plain(one) !== plain(before)).map((one) => `primaryText, another paragraph: ${JSON.stringify(one)}`));
  const call = await callModel("copy_retry", {
    system: LINE_SYSTEM,
    messages: [{ role: "user", content: [
      renderProductFacts(rules.evidence), renderNameRule(rules.evidence), renderMetaRules(rules.meta), renderBrandVoice(rules.voice ?? DEFAULT_BRAND_VOICE), renderCampaign(campaign),
      `The line is ${askedFor(field, part)}.${angle ? ` Hook angle: "${brief.ad.hooks[Number(angle[1]) - 1]?.angle}".` : ""}\nCurrent text: ${JSON.stringify(text.trim())}\nWhat the merchant wants: ${WANTED[how]}`,
      `The rest of the ad stays as it is. Do not repeat or contradict it:\n${rest.join("\n")}`,
    ].filter(Boolean).join("\n\n") }],
    output: LINE_CONTRACT,
  }, run);
  const chosen = call.output.versions.map(tidy).find((words) => placed(words));
  if (!chosen) {
    const found = reviewOutcome(problems);
    await settleModelAttempt(run, call, found?.outcome ?? "style_rules_failed", found?.ruleIds ?? ["line_not_changed"]);
    return null;
  }

  const { lines: read, answer } = await readAd(adDraft(placed(chosen)!), rules, run);
  const wrong = flaggedBy(answer.findings.filter(({ line }) => line === field), read, rules.evidence).flagged.filter((one) => isFlagged(one, chosen));
  if (!wrong.length) return chosen;
  // The reader's own words are used where they stand for this line alone. It writes a field as a whole, so not for one paragraph of several.
  const better = part ? "" : tidy(answer.rewrites.find(({ line }) => line === field)?.text ?? "");
  return placed(better) && !wrong.some((one) => isFlagged(one, better)) ? better : null;
}
/** A saved ad as the rules and the reader take it. Its button and its angle are no line of it. */
const adDraft = ({ hooks, ...copy }: SavedAd): BriefDraft => ({ copy: { ...copy, cta: "Shop Now", angleUsed: "" }, hooks: hooks as HookOutput[] });

/** The merchant's credit-free retry for a saved brief's hooks: one call, and at most one correction. With what was left out. */
export async function generateCreativeHooksOnly(
  product: TargetProduct,
  excludedAngle: string | null,
  writing: BriefWriting,
  run: GenerationRun,
): Promise<{ hooks: HookOutput[]; omitted: Omission[]; kept?: BriefDraft["kept"]; read: FinalRead }> {
  const rules = writing.rulesAt(new Date());
  const hooksCall = await callModel("hooks_recovery", {
    system: `Write three distinct Meta feed creative hooks for one product, from what the merchant says about it. Each hook must have a specific opening visual of at most ${TEXT_LIMITS.visualDirectionCharacters} characters, on-screen text of at most eight words, and an opening primary-text line. Use one practical benefit, one construction or material detail the merchant gives, and one styling or identity angle; where the merchant gives no such detail, write about the moment of use instead. Give each hook a different angle. Avoid generic lines such as "Style it your way" or "A closer look at the details".\n\n${NATURAL_OPENINGS}\n\n${CLAIM_GUIDANCE}`,
    messages: [{
      role: "user",
      content: [
        renderProductFacts(rules.evidence),
        `Category: ${product.product_type || "unspecified"}\nTags (internal labels, never product facts): ${(product.tags || []).join(", ") || "none"}`,
        renderNameRule(rules.evidence),
        renderMetaRules(rules.meta),
        renderBrandVoice(rules.voice ?? DEFAULT_BRAND_VOICE),
        renderCampaign(writing.context.campaign),
        renderDecisions(writing.context.decisions),
        excludedAngle ? `Ad copy already leads with: ${excludedAngle}. Make the three hooks additive.` : "",
      ].filter(Boolean).join("\n\n"),
    }],
    output: HOOKS_CONTRACT,
  }, run);
  const hooks = hooksCall.output.creative_hooks;
  await recordReview(run, hooksCall, openDraft(null, hooks, rules), rules);
  const { draft, omitted, read } = await finishBrief({ copy: null, hooks }, writing, run);
  return { hooks: draft.hooks, omitted, kept: draft.kept, read };
}

// ─── Health Scoring Functions ───

function scoreProducts(products: StoreData["products"]): {
  score: number;
  max: number;
  status: "good" | "warning" | "bad";
} {
  const raw = Math.min(products.length / 20, 1) * 20;
  const score = Math.round(raw);
  return {
    score,
    max: 20,
    status:
      products.length >= 10 ? "good" : products.length >= 5 ? "warning" : "bad",
  };
}

function scoreOrders(orderCount: number): {
  score: number;
  max: number;
  status: "good" | "warning" | "bad";
} {
  const raw = Math.min(orderCount / 30, 1) * 30;
  const score = Math.round(raw);
  return {
    score,
    max: 30,
    status: orderCount >= 20 ? "good" : orderCount >= 5 ? "warning" : "bad",
  };
}

function scoreRetention(repeatRate: number): {
  score: number;
  max: number;
  status: "good" | "warning" | "bad";
} {
  const score = Math.round(repeatRate * 25);
  return {
    score,
    max: 25,
    status: repeatRate > 0.3 ? "good" : repeatRate > 0.1 ? "warning" : "bad",
  };
}

function scoreAvailability(products: StoreData["products"]): {
  score: number;
  max: number;
  status: "good" | "warning" | "bad";
} {
  if (products.length === 0) return { score: 0, max: 25, status: "bad" };
  const ratio = products.filter((p) => p.in_stock).length / products.length;
  const score = Math.round(ratio * 25);
  return {
    score,
    max: 25,
    status: ratio > 0.8 ? "good" : ratio > 0.5 ? "warning" : "bad",
  };
}

// ─── Interfaces ───────────────────────────────────────────────────────────────

export interface MetaRecommendations {
  generation_status?: "generated" | "fallback";
  creative_hooks_status?: "generated" | "fallback";
  lowDataWarning?: boolean;
  lowDataMessage?: string;
  newStoreCaution?: boolean;
  newStoreCautionMessage?: string;
  highBudgetWarning?: boolean;
  highBudgetWarningMessage?: string;
  budgetWarning?: boolean;
  budgetWarningMessage?: string;
  creative_hooks: CreativeHook[];
  advantage_plus_guidance: AdvantagePlusGuidance;
  targeting: {
    locations: LocationResult[];
    domestic_locations?: LocationResult[];
    international_locations?: LocationResult[];
    domestic_budget_formatted?: string;
    international_budget_formatted?: string;
    overseas_demand?: string[];
    age_min: number;
    age_max: number;
    age_reasoning: string;
    gender: "All" | "Men" | "Women" | "all" | "female" | "male";
    gender_reasoning?: string;
    interests: string[];
    interest_reasoning?: string;
    behaviours?: string[];
  };
  budget: {
    /** S0.6: revenue-derived budgets are withdrawn; amounts come only from the merchant's BudgetPlan. */
    status?: "withdrawn";
    rule_version?: string;
    /** Legacy (historical briefs only). */
    calculation?: import("./budget-evidence").BudgetCalculation;
    /** Legacy (historical briefs only). */
    recommended_daily?: number;
    recommended_duration_days: number;
    reasoning: string;
    currency: string;
    currency_symbol?: string;
    /** Legacy (historical briefs only). */
    tier?: "Starter" | "Testing" | "Growth" | "Scale";
    /** Legacy (historical briefs only). */
    breakdown?: {
      revenue_based: number;
      aov_based: number;
      goal_multipliers: Record<string, number>;
      meta_optimal_daily: number;
    };
    ad_sets: number;
    ad_set_reasoning?: string;
    optimization_event: {
      event: string;
      reasoning: string;
      upgrade_milestone?: string;
    };
    strategies: {
      label: string;
      daily: number;
      total_daily: number;
      description: string;
    }[];
    international_strategies?: {
      label: string;
      daily: number;
      total_daily: number;
      description: string;
    }[];
    international_recommended_daily?: number;
  };
  timing: TimingOutput;
  placements: {
    recommended: string[];
  };
  top_products_to_advertise: string[];
  products_to_avoid: string[];
  store_health_score: number;
  health_breakdown: {
    label: string;
    score: number;
    max: number;
    status: "good" | "warning" | "bad";
    percentage: number;
  }[];
  warnings: string[];
  opportunities: string[];
}

// ─── Main Engine ──────────────────────────────────────────────────────────────

export async function generateRecommendations(
  storeData: StoreData,
  /** Already read, or being read. Read here when not given. */
  dynamicExchangeRates?: Record<string, number> | Promise<Record<string, number>>,
  userId?: string | null,
  targetProductOverride?: TargetProduct,
  excludedAngle?: string | null,
  run?: GenerationRun,
  /** The brief this is for (Phase 6, task 6); its hooks then come back as written, for `finishBrief`. */
  writing?: BriefWriting,
): Promise<MetaRecommendations> {
  const storeCurrency = storeData.store.currency || "USD";
  const rates = await dynamicExchangeRates ?? (await fetchExchangeRateSnapshot()).rates;
  const exchangeRate = rates[storeCurrency];
  if (!Number.isFinite(exchangeRate) || exchangeRate <= 0) throw new Error(`No reliable exchange rate for ${storeCurrency}`);
  const monthlyOrders =
    storeData.orders.orders_last_30_days ?? 0;
  const guidance = getAdvantagePlusGuidance(monthlyOrders, storeData.prespend?.analytics?.recent_funnel);

  // ─── Before running calculations: data sufficiency check ───
  if ((storeData.orders.order_count ?? 0) < 20 && !targetProductOverride) {

    return {
      generation_status: "fallback",
      creative_hooks_status: "fallback",
      lowDataWarning: true,
      lowDataMessage:
        "We need at least 20 orders to generate reliable recommendations. Keep selling and check back soon.",
      creative_hooks: [],
      advantage_plus_guidance: {
        campaign_type: guidance.campaign_type,
        optimization_event: guidance.optimization_event,
        optimization_reasoning: guidance.default_reasoning,
        event_evidence: guidance.event_evidence,
        seed_audience_suggestions: {
          age_min: 25,
          age_max: 44,
          gender: "All",
          demographic_justification:
            "Starting with broad demographics gives Meta the freedom to discover your best buyers naturally.",
          seed_interests: [],
        },
      },
      targeting: {
        // Phase 5: locations come from the brief's recorded assessment (the product's own orders), never from here.
        locations: [],
        age_min: 25,
        age_max: 44,
        age_reasoning: "Age is a suggested test range, not observed customer age.",
        gender: "All",
        gender_reasoning:
          "We recommend starting with broad gender targeting to let Meta's pixel learn your buyer profile.",
        interests: [],
        interest_reasoning: "Omnitarget suggests interests only once Meta confirms them for the product (the brief's assessment), never from the AI.",
      },
      // S0.6: no budget amounts; the merchant sets the test budget (BudgetPlan).
      budget: withdrawnEngineBudget({
        currency: storeCurrency,
        currencySymbol: storeData.store.currency_symbol,
        optimizationEvent: { event: guidance.optimization_event, reasoning: guidance.default_reasoning },
      }),
      timing: {
        peak_days: [],
        launch_recommendation:
          "Launch anytime — gather data from your first campaign to optimise timing",
        reasoning: "No peak day data yet",
      },
      placements: {
        recommended: [
          "Facebook Feed",
          "Instagram Feed",
          "Instagram Stories",
          "Instagram Reels",
        ],
      },
      top_products_to_advertise: storeData.products
        .filter((p) => p.should_advertise)
        .slice(0, 5)
        .map((p) => p.name),
      products_to_avoid: storeData.products
        .filter((p) => !p.should_advertise)
        .map((p) => p.name),
      store_health_score: 20,
      health_breakdown: [
        {
          label: "Active Products",
          score: 5,
          max: 20,
          status: "warning",
          percentage: 25,
        },
        {
          label: "Recent Orders",
          score: 5,
          max: 30,
          status: "bad",
          percentage: 16,
        },
        {
          label: "Customer Retention",
          score: 5,
          max: 25,
          status: "bad",
          percentage: 20,
        },
        {
          label: "Product Availability",
          score: 5,
          max: 25,
          status: "bad",
          percentage: 20,
        },
      ],
      warnings: [
        "We need at least 20 orders to generate reliable recommendations. Keep selling and check back soon.",
      ],
      opportunities: [],
    };
  }

  // --- Check new store caution ---
  let newStoreCaution = false;
  let newStoreCautionMessage: string | undefined;

  if (storeData.orders.oldest_order_date) {
    const oldestDate = new Date(storeData.orders.oldest_order_date);
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    if (oldestDate > thirtyDaysAgo) {
      newStoreCaution = true;
      newStoreCautionMessage =
        "Your store is new — these recommendations will improve as more order data comes in.";
    }
  }


  // ── BUDGET (S0.6 containment) ──
  // Revenue-derived budgets are withdrawn: the engine produces no budget
  // amounts. The merchant sets a maximum test budget on the brief
  // (src/lib/budget-plan.ts); Phase 4 introduces per-product economics.
  const adSets = 1;

  // Run unified AI single-pass call
  const profile = await generateTargetingProfile(
    storeData,
    adSets,
    0, // budget is not an input to targeting (S0.6: no engine budget amounts)
    userId,
    targetProductOverride,
    excludedAngle,
    run,
    writing,
  );

  // --- Advantage+ Guidance & Creative Hooks ---
  const advantage_plus_guidance: AdvantagePlusGuidance = {
    campaign_type: guidance.campaign_type,
    optimization_event: guidance.optimization_event,
    optimization_reasoning: guidance.default_reasoning,
    event_evidence: guidance.event_evidence,
    seed_audience_suggestions: {
      age_min: profile.demographics.age_min,
      age_max: profile.demographics.age_max,
      gender: profile.demographics.gender,
      demographic_justification: profile.demographics.demographic_justification,
      // Phase 5: interests come only from the brief's assessment, verified by Meta.
      seed_interests: [],
    },
  };

  // The validated copy and deterministic recommendations remain useful when
  // hooks fail. Return an explicit empty hook set so the client can retry only
  // this step without paying for another copywriter call.
  const creative_hooks = profile.creative_hooks;

  // --- TARGETING (Backward compatibility) ---
  const gender = profile.demographics.gender;
  const finalAgeMin = profile.demographics.age_min || 25;
  const finalAgeMax = profile.demographics.age_max || 44;
  const finalAgeReasoning =
    profile.demographics.age_reasoning ||
    "Standard e-commerce age targeting (25-44) is highly recommended for early validation campaigns.";

  // --- TIMING ---
  const timing = profile.timing;

  // --- PLACEMENTS ---
  const placements = [
    "Facebook Feed",
    "Instagram Feed",
    "Instagram Stories",
    "Instagram Reels",
  ];

  // --- PRODUCTS ---
  const sortedProducts = [...storeData.products].sort(compareProductsForTest);
  const topProducts = sortedProducts
    .filter((p) => p.should_advertise)
    .slice(0, 5)
    .map((p) => p.name);
  const productsToAvoid = storeData.products
    .filter((p) => p.should_advertise === false)
    .map((p) => `${p.name}${p.reason ? ` (${p.reason})` : ""}`);

  // --- STORE HEALTH ---
  const productScore = scoreProducts(storeData.products);
  const orderScore = scoreOrders(storeData.orders.orders_last_30_days ?? 0);
  const retentionScore = scoreRetention(storeData.orders.repeat_customer_rate ?? 0);
  const availabilityScore = scoreAvailability(storeData.products);

  const healthBreakdown = [
    {
      label: "Active Products",
      score: productScore.score,
      max: productScore.max,
      status: productScore.status,
      percentage: Math.round((productScore.score / productScore.max) * 100),
    },
    {
      label: "Recent Orders",
      score: orderScore.score,
      max: orderScore.max,
      status: orderScore.status,
      percentage: Math.round((orderScore.score / orderScore.max) * 100),
    },
    {
      label: "Customer Retention",
      score: retentionScore.score,
      max: retentionScore.max,
      status: retentionScore.status,
      percentage: Math.round((retentionScore.score / retentionScore.max) * 100),
    },
    {
      label: "Product Availability",
      score: availabilityScore.score,
      max: availabilityScore.max,
      status: availabilityScore.status,
      percentage: Math.round(
        (availabilityScore.score / availabilityScore.max) * 100
      ),
    },
  ] as MetaRecommendations["health_breakdown"];

  const storeHealthScore =
    productScore.score +
    orderScore.score +
    retentionScore.score +
    availabilityScore.score;

  // --- WARNINGS ---
  const warnings: string[] = [...(storeData.data_quality?.warnings ?? ["History coverage is unverified. Sync the store before relying on historical claims."])];
  const outOfStockCount = storeData.products.filter((p) => p.in_stock === false).length;
  if (outOfStockCount > 0) {
    warnings.push(
      `${outOfStockCount} product${outOfStockCount > 1 ? "s" : ""} out of stock — these won't be recommended for ads`
    );
  }
  if (storeData.orders.orders_last_30_days === 0) {
    warnings.push(
      "No orders in last 30 days — targeting recommendations are limited without purchase data"
    );
  }

  const averageOrderValue = storeData.orders.average_order_value ?? 0;
  const currencyAovUSD = averageOrderValue / exchangeRate;
  if (currencyAovUSD > 0 && currencyAovUSD < 15) {
    warnings.push(
      `Low average order value (${Math.round(averageOrderValue).toLocaleString()} ${storeCurrency}) — ad costs may exceed profit per sale`
    );
  }

  if (newStoreCautionMessage) {
    warnings.push(newStoreCautionMessage);
  }

  // --- OPPORTUNITIES ---
  const opportunities: string[] = [];
  if ((storeData.orders.repeat_customer_rate ?? 0) > 0.2) {
    opportunities.push(
      "Your repeat customer rate is strong — create a lookalike audience from your top buyers for lower acquisition costs"
    );
  }
  if (storeData.orders.peak_days.length > 0) {
    opportunities.push(
      `Peak buying detected on ${storeData.orders.peak_days.slice(0, 2).join(" and ")} — consider launching campaigns 1-2 days earlier to build momentum`
    );
  }
  if (currencyAovUSD > 150) {
    opportunities.push(
      "High average order value — consider premium interest targeting for higher-intent audiences"
    );
  }


    return {
    generation_status: profile.generation_status,
    creative_hooks_status: profile.creative_hooks_status,
    ...(lowDataWarningCheck(storeData)
      ? {}
      : {
          newStoreCaution,
          newStoreCautionMessage,
        }),
    creative_hooks,
    advantage_plus_guidance,
    targeting: {
      // Phase 5: where to advertise and which interests to suggest come from the brief's recorded assessment
      // (the product's own orders, Shopify's markets and shipping, Meta's verified interests), never from the AI.
      locations: [],
      age_min: finalAgeMin,
      age_max: finalAgeMax,
      age_reasoning: finalAgeReasoning,
      gender,
      gender_reasoning: profile.demographics.demographic_justification,
      interests: [],
      interest_reasoning: "Omnitarget suggests interests only once Meta confirms them for the product (the brief's assessment), never from the AI.",
    },
    // S0.6: no revenue-derived amounts; the merchant sets the test budget (BudgetPlan).
    budget: withdrawnEngineBudget({
      currency: storeCurrency,
      currencySymbol: storeData.store.currency_symbol,
      optimizationEvent: {
        event: guidance.optimization_event,
        reasoning: guidance.default_reasoning,
        upgrade_milestone: guidance.event_evidence.conditional_alternative?.condition ||
          "Confirm the Purchase event in Meta Events Manager before publishing and reassess after measured results.",
      },
    }),
    timing,
    placements: {
      recommended: placements,
    },
    top_products_to_advertise: topProducts,
    products_to_avoid: productsToAvoid,
    store_health_score: storeHealthScore,
    health_breakdown: healthBreakdown,
    warnings,
    opportunities,
  };
}

function lowDataWarningCheck(storeData: StoreData): boolean {
  return (storeData.orders.order_count ?? 0) < 20;
}
