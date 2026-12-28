import { countryName, describeBriefAssessment, readinessForWriter, type BriefAssessment } from "@/lib/brief-assessment";
import { describeBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { restrictedTitleWords, type ClaimEvidence } from "@/modules/creative/claims";
import { renderTone } from "@/modules/creative/brand-voice";
import { META_RULE_GUIDANCE, type MetaAdRules } from "@/modules/creative/meta-wording";

/**
 * What the model is told besides the product (Phase 6, task 6; owner decision 2026-12-26): the merchant's campaign, and
 * what Omnitarget's engines have already decided. The decisions are the recorded economics run (Phase 4) and product
 * assessment (Phase 5) in plain words; nothing is calculated here. Each says where it comes from. The model uses them to
 * choose what to write about. It cannot change them.
 *
 * Words, not figures (owner decision 2026-12-27): no contribution, cost, cost-per-sale limit, budget or spend leaves for the
 * model provider, and no order count. The exact figures stay in the engine and the saved brief. The one amount a prompt
 * holds is the product's own published price (evidence-package/prompt.ts).
 */
export interface CampaignSettings {
  brandName: string;
  goal: string;
  audience: string;
  tone: string;
  /** What the merchant typed about the product for this brief. */
  notes: string | null;
}

export type DecisionTopic =
  | "Commercial verdict" | "Economics" | "Proof from advertising" | "Room to advertise" | "Readiness" | "Market"
  | "Where buyers are" | "Other countries" | "Channels" | "Interests" | "Not available";
export interface Decision {
  topic: DecisionTopic;
  text: string;
  provenance: "omnitarget_calculated" | "externally_confirmed";
}

export interface BriefContext {
  campaign: CampaignSettings;
  /** Null only for a saved brief that recorded none (hooks recovery): the model is told so, and guesses nothing. */
  decisions: readonly Decision[] | null;
}

const MAX_DECISION_CHARACTERS = 500;

/** How sure the engine is, in its own classes (modules/economics/recommend.ts). No class is made here. */
const CONFIDENCE: Readonly<Record<string, string>> = {
  high: "The evidence for this is strong.", medium: "The evidence for this is fair.", low: "The evidence for this is thin.",
};
const ACQUISITION: Readonly<Record<string, string>> = {
  proven: "Ads for this product have already brought enough sales to judge what one costs.",
  indicative: "Ads for this product have brought a few sales, too few to judge what one costs.",
  established_demand: "The product already sells without ads. What a sale from an ad costs is not known.",
  unproven: "No ad has proved yet that it can sell this product. Expect buyers who do not know it.",
};
const TEST_SIZE = { controlled_test: "There is room for a controlled test.", pilot: "There is room for a small test only.", micro_pilot: "There is room for a very small, diagnostic test only." } as const;
const LIMITED_BY: Readonly<Record<string, string>> = {
  merchant: "The merchant's own spending limit sets its size.", inventory: "Stock limits it.", portfolio: "The merchant's other campaigns limit it.",
};

function roomToAdvertise(budget: BriefEconomics["budget"]): string | null {
  if (budget?.status === "awaiting_authority") return "The merchant has not set a spending limit yet.";
  if (budget?.status !== "recommended" || !budget.kind) return null;
  return [TEST_SIZE[budget.kind], LIMITED_BY[budget.binding ?? ""]].filter(Boolean).join(" ");
}

/**
 * The decisions the models receive. `complete` is false while the guidance (places, channels, interests) is still being
 * worked out, and guidance that failed is missing in the same way. The verdict and the readiness are always known, because
 * no brief is written without them (paid-eligibility.ts).
 */
export function decisionsFor(economics: BriefEconomics, assessment: BriefAssessment, complete = true): Decision[] {
  const money = describeBriefEconomics(economics);
  const market = describeBriefAssessment(assessment);
  const readiness = readinessForWriter(assessment);
  const { geography, channels } = (assessment.guidance?.given && assessment.guidance) || { geography: null, channels: null };
  const open = assessment.readiness?.checks.filter((check) => check.status !== "pass").map((check) => check.label.toLowerCase()) ?? [];
  const target = assessment.market?.target_country ?? null;
  const decision = (topic: DecisionTopic, text: string | null | undefined, provenance: Decision["provenance"] = "omnitarget_calculated"): Decision[] =>
    (text?.trim() ? [{ topic, text: text.trim().slice(0, MAX_DECISION_CHARACTERS), provenance }] : []);
  return [
    // An expected loss is for the merchant, who is warned of it and decides. It is no reason to write a weaker or a different ad.
    ...decision("Commercial verdict", money.warning ? "The merchant is told what advertising this product may cost them, and decides. Write the ad as you would for any other product."
      : money.verdict && [money.verdict_label, ...money.reasons.slice(0, 3)].join(". ")),
    ...decision("Economics", (economics.unit?.contribution ?? 0) > 0
      ? `An order pays for its own costs and leaves something for advertising. ${CONFIDENCE[economics.confidence?.economics ?? ""] ?? ""}` : null),
    ...decision("Proof from advertising", ACQUISITION[economics.confidence?.acquisition ?? ""]),
    ...decision("Room to advertise", roomToAdvertise(economics.budget)),
    ...decision("Readiness", readiness && `${readiness}${open.length ? `: ${open.join(", ")}` : ""}.`),
    ...decision("Market", assessment.market?.status === "serviced" ? `The store sells and delivers in ${countryName(target)}.`
      : assessment.market?.status === "unknown" ? `Whether the store delivers in ${countryName(target)} is not confirmed.` : null),
    ...decision("Where buyers are", (geography?.cities.length ? geography.cities : geography?.regions ?? []).slice(0, 5).map((place) => place.name).join(", ")),
    ...decision("Other countries", geography?.cross_border.filter((place) => place.recommended).slice(0, 3).map((place) => countryName(place.country)).join(", ")),
    ...decision("Channels", channels?.channels.slice(0, 4).map((channel) => `${channel.label}${channel.status === "supported" ? " (sells the product)" : ""}`).join(", ")),
    ...decision("Interests", market.interests?.names.slice(0, 8).join(", "), "externally_confirmed"),
    ...decision("Not available", complete && !assessment.failed_steps?.includes("guidance") ? null : "Where buyers are, which channels sell the product and which interests Meta confirms. You do not have these. Do not guess them."),
  ];
}

const PROVENANCE = { omnitarget_calculated: "calculated by Omnitarget", externally_confirmed: "confirmed by Meta" } as const;

export function renderDecisions(decisions: readonly Decision[] | null): string {
  if (!decisions?.length) return "Omnitarget's commercial and market decisions for this product are not available to you. Do not guess them.";
  return `What Omnitarget has decided about this product, from the store's own records. These decisions are final: do not recalculate, question or override them. Use them to judge what the buyer needs to hear, how familiar they are with the store, and what to emphasise. They are for you, not for the ad: never put a verdict, a place, a channel or a targeting interest from them in any field, and never write or work out a budget, a cost or any other amount.
${decisions.map(({ topic, text, provenance }) => `- ${topic} (${PROVENANCE[provenance]}): ${text}`).join("\n")}`;
}

/** The price beside the store's usual order, without the store's own figure: enough to judge how big a purchase this is. */
export function pricePosition(price: number | null | undefined, averageOrder: number | null | undefined): string {
  if (!price || !averageOrder || !(price > 0) || !(averageOrder > 0)) return "Unknown";
  const ratio = price / averageOrder;
  return ratio < 0.75 ? "Less than the store's usual order" : ratio > 1.25 ? "More than the store's usual order" : "About the same as the store's usual order";
}

/** What the merchant wants from this campaign, for the steps whose prompt does not already say it. */
export function renderCampaign({ brandName, goal, audience, tone, notes }: CampaignSettings): string {
  return `The merchant's campaign:
- Brand: ${brandName}
- Goal: ${goal}
- Intended audience: ${audience}
- Tone: ${renderTone(tone)}
- Merchant's notes for this brief: ${notes?.trim() || "None"}`;
}

/** Everything the merchant says about the product, and the offers that may be stated: what the claim rules compare with. */
export function renderProductFacts(evidence: ClaimEvidence): string {
  const said = evidence.merchant.filter(({ source, text }) => source !== "notes" && text.trim() && text !== evidence.title);
  return `Product: ${evidence.title}
What the merchant says about it in Shopify:
${said.map(({ key, source, text }) => `- ${key ? `${key}: ` : source === "title" ? "Option: " : ""}${text}`).join("\n") || "- Nothing more than its title"}
Offers you may state, exactly (no others): ${statableOffers(evidence)}`;
}

/** The offers a brief may state, by value. A discount no claim can rest on (a code, a minimum, no end date) is not shown. */
export function statableOffers(evidence: ClaimEvidence): string {
  const offers = evidence.offers.facts.map(({ value }) => (value.kind === "percentage" ? `${value.percent}% off` : `${value.amount} ${value.currency} off`));
  return [...new Set(offers)].join("; ") || "None";
}

/** A name may hold a word that no brief may state. The model is told, rather than corrected afterwards. */
export function renderNameRule(evidence: ClaimEvidence): string {
  const words = restrictedTitleWords(evidence);
  return words.length
    ? `The product's title contains ${words.map((word) => `"${word}"`).join(" and ")}, which may not be stated in the brief, even as part of the name. Refer to the product without it.`
    : "";
}

/** What Meta's rules ask of this product's ad, for every step that writes or corrects it. Empty when they ask nothing. */
export function renderMetaRules(meta: MetaAdRules | undefined): string {
  const rules = [
    ...(meta?.textRules ?? []).map((rule) => META_RULE_GUIDANCE[rule]).filter(Boolean),
    ...(meta?.minimumAge ? [`The ad may be shown only to people aged ${meta.minimumAge} and over: write for them, and never suggest a younger audience.`] : []),
  ];
  return rules.length ? `Meta's rules for advertising this product. Keep to each one in every text and in the visual direction:\n${rules.map((rule) => `- ${rule}`).join("\n")}` : "";
}
