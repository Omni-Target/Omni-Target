/**
 * Coded generation failures (Phase 6, task 3; AI-04, F6). Every failure before the commit returns a code, a message,
 * `charged: false` and the request ID, so the browser never polls for a receipt that cannot exist. Nothing here
 * changes which paths charge: the commit stays the only debit.
 *
 * The body also carries the message in `error`, the field the existing brief and hooks pages already display, so this
 * change needs no client change.
 *
 * The Meta rules gate's refusals (OT-ONEOFF-01) are of two kinds. Before any model call: the channel, the ruleset, the
 * assessment, the limits and the brief's age. After the model calls, with nothing saved: policy_changed_during_generation,
 * policy_constraint_violation, policy_gate_changed, policy_gate_busy and, for a new audience, policy_age_range_incompatible.
 * The same words serve a brief and its hooks. No message says that Meta approved or refused anything.
 */

export const FAILURE_STATUS = Object.freeze({
  product_not_found: 404,
  /** Phases 4 and 5 rule out a paid ad for the product; or whether they do is not known. No model is called (task 6). */
  product_not_eligible: 422,
  eligibility_unavailable: 503,
  /** Not a refusal: the evidence says advertising the product loses money, and the merchant has not yet said to go on. No model is called. */
  expected_loss: 409,
  /** The merchant's photo or video cannot be read. No model is called: no brief is written as if it had been seen. */
  media_unreadable: 422,
  model_timeout: 503,
  model_unavailable: 503,
  model_refused: 422,
  output_truncated: 502,
  output_invalid: 502,
  claims_unsupported: 422,
  style_rules_failed: 422,
  targeting_unusable: 502,
  hooks_unusable: 502,
  channel_generation_unsupported: 422,
  policy_ruleset_missing: 503,
  policy_ruleset_invalid: 503,
  policy_ruleset_stale: 409,
  policy_unavailable: 503,
  policy_withheld: 409,
  policy_constraint_unsupported: 409,
  policy_target_market_excluded: 422,
  policy_no_permitted_country: 422,
  policy_age_range_incompatible: 422,
  product_changed_since_brief: 409,
  policy_brief_predates_checks: 409,
  policy_changed_during_generation: 409,
  policy_constraint_violation: 422,
  /** The commit itself refused: the assessment no longer held under its locks (migrations 0071 and 0072). */
  policy_gate_changed: 409,
  /** The commit itself refused: it could not get a lock in time and rolled back (migration 0071). */
  policy_gate_busy: 503,
  /** The merchant stopped it, and the stop was recorded before the save could be: the commit cannot succeed any more. */
  generation_cancelled: 409,
} as const);

export type FailureCode = keyof typeof FAILURE_STATUS;

/** Failures the model call itself can end in, as opposed to a judgement about its output. */
export type ModelFailureCode = "model_timeout" | "model_unavailable" | "model_refused" | "output_truncated" | "output_invalid";

export const FAILURE_MESSAGES: Readonly<Record<FailureCode, string>> = Object.freeze({
  product_not_found: "This product could not be found in your store. No credit was charged.",
  product_not_eligible: "This product is not ready for a paid ad, so nothing was written for it. No credit was charged.",
  eligibility_unavailable: "Omnitarget could not check whether this product is ready for a paid ad. Please try again in a moment. No credit was charged.",
  expected_loss: "Based on all the evidence we have so far, advertising this product is likely to lose you money and not make a profit. You can still have the brief: the decision is yours. No credit was charged.",
  media_unreadable: "Your photo or video could not be read, so no brief was written. No credit was charged.",
  model_timeout: "The AI did not respond in time. Please try again. No credit was charged.",
  model_unavailable: "The AI is temporarily unavailable. Please try again in a moment. No credit was charged.",
  model_refused: "The AI declined to write this brief. No credit was charged.",
  output_truncated: "The AI's answer was cut off before it finished. Please try again. No credit was charged.",
  output_invalid: "The AI returned an answer we could not use. Please try again. No credit was charged.",
  claims_unsupported: "This brief could not be written without wording it may not use. Please retry. No credit was charged.",
  style_rules_failed: "This brief could not be written within the writing rules. Please retry. No credit was charged.",
  targeting_unusable: "Audience targeting could not be generated. Please retry. No credit was charged.",
  hooks_unusable: "Creative hooks could not be generated. Please retry. No credit was charged.",
  channel_generation_unsupported: "Briefs can only be written for Facebook and Instagram. No credit was charged.",
  policy_ruleset_missing: "We can't check products against Meta's rules right now, so nothing was written. Please try again later. No credit was charged.",
  policy_ruleset_invalid: "We can't check products against Meta's rules right now, so nothing was written. Please try again later. No credit was charged.",
  policy_ruleset_stale: "Our last review of Meta's rules is out of date, so nothing can be written until we finish a new one. Please try again later. No credit was charged.",
  policy_unavailable: "We couldn't check this product against Meta's rules, so nothing was written. Please try again in a few minutes. No credit was charged.",
  policy_withheld: "Our check against Meta's rules doesn't clear this product, so nothing was written. No credit was charged.",
  policy_constraint_unsupported: "Meta's rules set conditions for this product that we can't apply yet, so nothing was written. No credit was charged.",
  policy_target_market_excluded: "Our check against Meta's rules doesn't clear this product for your store's country, so nothing was written. No credit was charged.",
  policy_no_permitted_country: "We couldn't confirm a country where this product may be advertised, so nothing was written. No credit was charged.",
  policy_age_range_incompatible: "The audience for this ad is younger than Meta's rules allow for this product, so nothing was saved. Please start a new brief. No credit was charged.",
  product_changed_since_brief: "This product has changed in Shopify since the brief was made. Please start a new brief for it. No credit was charged.",
  policy_brief_predates_checks: "This brief was made before we checked products against Meta's rules. You can still read it. To write more, please start a new brief for the product. No credit was charged.",
  policy_changed_during_generation: "The product, or our check of it against Meta's rules, changed while this was being written, so nothing was saved. Please try again. No credit was charged.",
  policy_constraint_violation: "What was written didn't keep to Meta's rules for this product, so nothing was saved. Please try again. No credit was charged.",
  policy_gate_changed: "The product, or our check of it against Meta's rules, changed while this was being saved, so nothing was saved. Please try again. No credit was charged.",
  policy_gate_busy: "Your store's data was being updated, so this brief was not saved. Please try again in a moment. No credit was charged.",
  generation_cancelled: "You stopped this brief, so nothing was saved. No credit was charged.",
});

export interface FailureBody {
  code: FailureCode;
  message: string;
  /** The same message, in the field the existing pages read. */
  error: string;
  charged: false;
  requestId: string | null;
  /** With `claims_unsupported`: the wording that could not stay, where it is, and what it would need (task 6). */
  claims?: readonly RefusedClaim[];
}

export interface RefusedClaim {
  surface: string;
  claim: string;
  category: string;
  reason: string;
  needs: string;
}

export function failureBody(code: FailureCode, requestId: string | null, message: string = FAILURE_MESSAGES[code], claims: readonly RefusedClaim[] = []): FailureBody {
  return { code, message, error: message, charged: false, requestId, ...(claims.length ? { claims } : {}) };
}

export function failureStatus(code: FailureCode): number {
  return FAILURE_STATUS[code];
}

/** A model step that ended without usable output. Carries the step and, for API errors, the HTTP status. */
export class ModelCallError extends Error {
  constructor(
    readonly code: ModelFailureCode,
    readonly step: string,
    readonly detail: string | null = null,
    readonly status: number | null = null,
  ) {
    super(`${step}: ${code}${detail ? ` (${detail})` : ""}`);
    this.name = "ModelCallError";
  }
}
