/**
 * Charge-safety guard for brief generation (Phase S0.6 — AI-03).
 *
 * The insights engine degrades to a generic audience (25–44, everyone) when
 * the targeting step's answer cannot be used. Committing such a brief charged
 * the merchant a credit for output the product did not actually generate. The
 * generate route calls this guard as soon as the step has answered, before it
 * spends on a correction and long before the commit (the only step that debits
 * credits), so the request fails with "no credit was charged" instead. The
 * copy and the hooks have no generic fallback: `finishBrief` throws when none
 * of them can be used.
 */
import { TargetingGenerationError } from "./generation-errors";

export { TargetingGenerationError };

/** Throws if the AI targeting step fell back to defaults. */
export function assertUsableTargeting(recommendations: { generation_status?: "generated" | "fallback" }): void {
  if (recommendations.generation_status === "fallback") throw new TargetingGenerationError();
}
