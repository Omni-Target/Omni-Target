/**
 * Coded generation failures (Phase 6, task 3; AI-04, F6). Every failure before the commit returns a code, a message,
 * `charged: false` and the request ID, so the browser never polls for a receipt that cannot exist. Nothing here
 * changes which paths charge: the commit stays the only debit.
 *
 * The body also carries the message in `error`, the field the existing brief and hooks pages already display, so this
 * change needs no client change.
 */

export const FAILURE_STATUS = Object.freeze({
  product_not_found: 404,
  /** Phases 4 and 5 rule out a paid ad for the product; or whether they do is not known. No model is called (task 6). */
  product_not_eligible: 422,
  eligibility_unavailable: 503,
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
  /** The commit itself refused: it could not get a lock in time and rolled back (migration 0071). */
  policy_gate_busy: 503,
} as const);

export type FailureCode = keyof typeof FAILURE_STATUS;

/** Failures the model call itself can end in, as opposed to a judgement about its output. */
export type ModelFailureCode = "model_timeout" | "model_unavailable" | "model_refused" | "output_truncated" | "output_invalid";

export const FAILURE_MESSAGES: Readonly<Record<FailureCode, string>> = Object.freeze({
  product_not_found: "This product could not be found in your store. No credit was charged.",
  product_not_eligible: "This product is not ready for a paid ad, so nothing was written for it. No credit was charged.",
  eligibility_unavailable: "Omnitarget could not check whether this product is ready for a paid ad. Please try again in a moment. No credit was charged.",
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
  policy_gate_busy: "Your store's data was being updated, so this brief was not saved. Please try again in a moment. No credit was charged.",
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
