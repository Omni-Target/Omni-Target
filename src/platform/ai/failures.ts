/**
 * Coded generation failures (Phase 6, task 3; AI-04, F6). Every failure before the commit returns a code, a message,
 * `charged: false` and the request ID, so the browser never polls for a receipt that cannot exist. Nothing here
 * changes which paths charge: the commit stays the only debit.
 *
 * The body also carries the message in `error`, the field the existing brief and hooks pages already display, so this
 * change needs no client change.
 *
 * The advertising policy gate's refusals (OT-ONEOFF-01, PR F) are of two kinds. Before any model call: the channel, the
 * ruleset, the assessment, the limits and the brief's age. After the model calls, with nothing saved: the last four, and
 * policy_age_range_incompatible for a new brief. A message never says Meta approved or refused anything.
 */

export const FAILURE_STATUS = Object.freeze({
  product_not_found: 404,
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
} as const);

export type FailureCode = keyof typeof FAILURE_STATUS;

/** Failures the model call itself can end in, as opposed to a judgement about its output. */
export type ModelFailureCode = "model_timeout" | "model_unavailable" | "model_refused" | "output_truncated" | "output_invalid";

export const FAILURE_MESSAGES: Readonly<Record<FailureCode, string>> = Object.freeze({
  product_not_found: "This product could not be found in your store. No credit was charged.",
  model_timeout: "The AI did not respond in time. Please try again. No credit was charged.",
  model_unavailable: "The AI is temporarily unavailable. Please try again in a moment. No credit was charged.",
  model_refused: "The AI declined to write this brief. No credit was charged.",
  output_truncated: "The AI's answer was cut off before it finished. Please try again. No credit was charged.",
  output_invalid: "The AI returned an answer we could not use. Please try again. No credit was charged.",
  claims_unsupported: "We could not validate the product claims in this copy. Please retry. No credit was charged.",
  style_rules_failed: "The copy did not meet the writing rules. Please retry. No credit was charged.",
  targeting_unusable: "Audience targeting could not be generated. Please retry. No credit was charged.",
  hooks_unusable: "Creative hooks could not be generated. Please retry. No credit was charged.",
  channel_generation_unsupported: "Briefs can only be written for Facebook and Instagram. No credit was charged.",
  policy_ruleset_missing: "Our advertising policy check is not available, so briefs cannot be written right now. Please try again later. No credit was charged.",
  policy_ruleset_invalid: "Our advertising policy check is not available, so briefs cannot be written right now. Please try again later. No credit was charged.",
  policy_ruleset_stale: "Our advertising policy rules are being reviewed, so briefs cannot be written right now. Please try again later. No credit was charged.",
  policy_unavailable: "Our advertising policy check could not be completed. Please try again in a moment. No credit was charged.",
  policy_withheld: "Our advertising policy check does not clear this product, so nothing was written. No credit was charged.",
  policy_constraint_unsupported: "This product can only be advertised within limits that briefs cannot apply yet. No credit was charged.",
  policy_target_market_excluded: "Our advertising policy check does not clear this product for your store's home market. No credit was charged.",
  policy_no_permitted_country: "We could not confirm a country where this product may be advertised. No credit was charged.",
  policy_age_range_incompatible: "The brief's age range is below the minimum age for advertising this product, so nothing was saved. No credit was charged.",
  product_changed_since_brief: "This product has been updated since the brief was made. Please start a new brief for it. No credit was charged.",
  policy_brief_predates_checks: "This brief was made before the advertising policy checks that now apply. Please start a new brief for the product. No credit was charged.",
  policy_changed_during_generation: "The product or its policy check changed while the brief was being written, so it was not saved. Please try again. No credit was charged.",
  policy_constraint_violation: "The brief did not keep to this product's advertising limits, so it was not saved. Please try again. No credit was charged.",
  policy_gate_changed: "The product or its policy check changed while the brief was being saved, so it was not saved. Please try again. No credit was charged.",
  policy_gate_busy: "Your store's data was being updated, so this brief was not saved. Please try again in a moment. No credit was charged.",
});

export interface FailureBody {
  code: FailureCode;
  message: string;
  /** The same message, in the field the existing pages read. */
  error: string;
  charged: false;
  requestId: string | null;
}

export function failureBody(code: FailureCode, requestId: string | null, message: string = FAILURE_MESSAGES[code]): FailureBody {
  return { code, message, error: message, charged: false, requestId };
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
