import { describeBriefAssessment, holdBudgetText, type BriefAssessment } from "@/lib/brief-assessment";
import { describeBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { restrictedTitleWords, type ClaimEvidence } from "@/modules/creative/claims";

/**
 * What the model is told besides the product (Phase 6, task 6; owner decision 2026-12-26): the merchant's campaign, and
 * what Omnitarget's engines have already decided. The decisions are the recorded economics run (Phase 4) and product
 * assessment (Phase 5) in the words the brief itself shows; nothing is calculated here. Each says where it comes from. The
 * model uses them to choose what to write about. It cannot change them, and the claim rules keep amounts out of its text.
 */
export interface CampaignSettings {
  brandName: string;
  goal: string;
  audience: string;
  tone: string;
  /** What the merchant typed about the product for this brief. */
  notes: string | null;
}

export type DecisionTopic = "Commercial verdict" | "Economics per order" | "Advertising budget" | "Readiness" | "Market" | "Where buyers are" | "Other countries" | "Channels" | "Interests";
export interface Decision {
  topic: DecisionTopic;
  text: string;
  provenance: "omnitarget_calculated" | "externally_confirmed";
}

export interface BriefContext {
  campaign: CampaignSettings;
  /** Null when they were not ready in time: the model is told so, and guesses nothing. */
  decisions: readonly Decision[] | null;
}

const MAX_DECISION_CHARACTERS = 500;
const SHOWN_FIGURES = ["Contribution before advertising", "Break-even cost per sale", "Target cost per sale"];

export function decisionsFor(economics: BriefEconomics, assessment: BriefAssessment): Decision[] {
  const money = holdBudgetText(describeBriefEconomics(economics), assessment);
  const market = describeBriefAssessment(assessment);
  const figures = money.figures.filter(([label]) => SHOWN_FIGURES.includes(label)).map(([label, value]) => `${label}: ${value}`);
  const decision = (topic: DecisionTopic, text: string | null | undefined, provenance: Decision["provenance"] = "omnitarget_calculated"): Decision[] =>
    (text?.trim() ? [{ topic, text: text.trim().slice(0, MAX_DECISION_CHARACTERS), provenance }] : []);
  return [
    ...decision("Commercial verdict", [money.verdict_label, ...money.reasons.slice(0, 3)].join(". ")),
    ...decision("Economics per order", figures.join("; ")),
    ...decision("Advertising budget", money.verdict ? money.heading : null),
    ...decision("Readiness", market.readiness
      ? [market.readiness.label, ...market.readiness.checks.filter((check) => check.status !== "pass").slice(0, 3).map((check) => `${check.label}: ${check.evidence}`)].join(". ")
      : market.note),
    ...decision("Market", market.market),
    ...decision("Where buyers are", market.locations?.places.slice(0, 5).join("; ")),
    ...decision("Other countries", market.cross_border.slice(0, 3).join(" ")),
    ...decision("Channels", market.channels?.lines.slice(0, 4).join("; ")),
    ...decision("Interests", market.interests?.names.slice(0, 8).join(", "), "externally_confirmed"),
  ];
}

const PROVENANCE = { omnitarget_calculated: "calculated by Omnitarget", externally_confirmed: "confirmed by Meta" } as const;

export function renderDecisions(decisions: readonly Decision[] | null): string {
  if (!decisions?.length) return "Omnitarget's commercial and market decisions for this product are not available to you. Do not guess them.";
  return `What Omnitarget has decided about this product, from the store's own records. These decisions are final: do not recalculate, question or override them. Use them to judge what the buyer needs to hear, how familiar they are with the store, and what to emphasise. They are for you, not for the ad: never put an amount, a verdict, a place, a channel or a targeting interest from them in any field.
${decisions.map(({ topic, text, provenance }) => `- ${topic} (${PROVENANCE[provenance]}): ${text}`).join("\n")}`;
}

/** What the merchant wants from this campaign, for the steps whose prompt does not already say it. */
export function renderCampaign({ brandName, goal, audience, tone, notes }: CampaignSettings): string {
  return `The merchant's campaign:
- Brand: ${brandName}
- Goal: ${goal}
- Intended audience: ${audience}
- Tone: ${tone}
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
