import "server-only";
import { NextResponse } from "next/server";
import { generationSummary, type GenerationRun } from "@/platform/ai/attempts";
import { failureBody, failureStatus } from "@/platform/ai/failures";
import { MODEL_ROUTING_VERSION, PRICE_VERSION } from "@/platform/ai/models";
import { createLogger } from "@/platform/logger";
import type { GateRefusal } from "./gate";

const log = createLogger({ module: "meta-gate" });

/**
 * A gate refusal as a response: its code, that nothing was charged and, for a withheld product, the reasons. Nothing was
 * saved. With a run, the model calls were already made: the usage they wasted is logged with the code (Revision 3, R3-2).
 */
export function refusalResponse(refusal: GateRefusal, context: { requestId: string | null; workspaceId?: string; run?: GenerationRun | null }): NextResponse {
  const { requestId, workspaceId, run } = context;
  const wasted = run && run.attempts.length > 0 ? generationSummary(run, MODEL_ROUTING_VERSION, PRICE_VERSION) : null;
  log.warn(wasted ? "brief refused after generation" : "brief refused before generation", {
    code: refusal.code, requestId: requestId ?? undefined, workspaceId, problems: refusal.problems.slice(0, 20), ...(wasted ? { wasted } : {}),
  });
  const response = NextResponse.json({ ...failureBody(refusal.code, requestId), ...refusal.details }, { status: failureStatus(refusal.code) });
  if (refusal.code === "policy_gate_busy") response.headers.set("Retry-After", "5");
  return response;
}
