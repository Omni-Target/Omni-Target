import type { MetaEligibility } from "@/lib/meta-eligibility";
import type { GateState } from "./gate";

/** How each of Meta's outcomes is drawn (Claude Design, file 04). The words come from the server. */
const GATES: Record<MetaEligibility["outcome"], GateState> = {
  allowed: "open", allowed_with_limits: "conditions", needs_answer: "question", unclear: "question", prohibited: "closed", needs_permission: "closed",
  missing_category: "question", category_not_covered: "unavailable", market_not_allowed: "closed", rules_expired: "unavailable", unavailable: "unavailable",
};
export const gateOf = (outcome: MetaEligibility["outcome"]): GateState => GATES[outcome] ?? "unavailable";
