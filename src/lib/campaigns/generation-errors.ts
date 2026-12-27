import type { UnsupportedClaim } from "@/modules/creative/claims";
import { isMetaProblem, reviewOutcome, type FieldProblem } from "./brief-repair";

/**
 * Brief-generation failure types that mean "nothing was saved or charged".
 * Kept free of the insights engine (which initialises the database client on
 * import), so guards and tests can import them alone.
 */

/**
 * No usable brief was left after the one correction (Phase 6, tasks 5 and 6): nothing that could stand as the headline or
 * the primary text, or no hook. The code says what stood in the way, and `claims` what could not be stated.
 */
export class BriefContentError extends Error {
  constructor(
    readonly code: "hooks_unusable" | "style_rules_failed" | "claims_unsupported" | "policy_constraint_violation" = "hooks_unusable",
    readonly claims: readonly UnsupportedClaim[] = [],
  ) {
    super("No usable brief was left after its correction.");
    this.name = "BriefContentError";
  }

  static from(problems: readonly FieldProblem[]): BriefContentError {
    const claims = problems.flatMap(({ claim }) => (claim ? [claim] : []));
    // The merchant can add the missing detail for a claim, so that is said first; Meta's rules are the reason otherwise.
    return new BriefContentError(!claims.length && problems.some(isMetaProblem) ? "policy_constraint_violation" : reviewOutcome(problems)?.outcome, claims);
  }
}

export class TargetingGenerationError extends Error {
  constructor() {
    super("Audience targeting could not be generated.");
    this.name = "TargetingGenerationError";
  }
}
