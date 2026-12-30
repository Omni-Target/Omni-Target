import type { MetaEligibility, MetaOutcome } from "@/lib/meta-eligibility";
import type { GateState } from "./gate";

/** How each of Meta's outcomes is drawn, and what can be done from there (Claude Design, file 04 R03 to R19). The words come from the server. */
const GATES: Record<MetaOutcome, GateState> = {
  allowed: "open", allowed_with_limits: "conditions", needs_answer: "question", unclear: "unavailable", prohibited: "closed", needs_permission: "closed",
  missing_category: "unchecked", category_not_covered: "unchecked", market_not_allowed: "closed", rules_expired: "unavailable", unavailable: "unavailable",
};
export function gateOf({ outcome, detail }: Pick<MetaEligibility, "outcome" | "detail">): GateState {
  if (detail === "word_in_listing") return "question";
  if (detail === "country_unknown") return "unchecked";
  if (detail === "conditions_unsupported") return "conditions";
  return GATES[outcome] ?? "unavailable";
}

/** `another`: choose another product. `shopify`, `category`, `settings`: the place in Shopify where it is put right. */
export type Step = "write" | "another" | "again" | "shopify" | "category" | "settings" | "product";
/** The main thing to do comes first. An answer that is asked for has its own button. */
export function stepsOf({ outcome, detail }: Pick<MetaEligibility, "outcome" | "detail">): Step[] {
  if (detail === "word_in_listing") return ["again", "shopify"];
  if (detail === "country_unknown") return ["settings", "again"];
  switch (outcome) {
    case "allowed": case "allowed_with_limits": return ["write", "another"];
    case "needs_answer": return [];
    case "missing_category": return ["category", "again"];
    case "category_not_covered": case "prohibited": return ["another", "shopify"];
    case "rules_expired": return ["product"];
    case "unavailable": return ["again", "product"];
    default: return ["another"];
  }
}
/** Something is changed in Shopify first, so the shop has to be read again before a new check can see it. */
export const needsFreshShop = (steps: readonly Step[]) => steps.some((step) => step === "shopify" || step === "category" || step === "settings");

export const metaRulesHref = (id: string) => `/meta-rules?product=${encodeURIComponent(id)}`;
