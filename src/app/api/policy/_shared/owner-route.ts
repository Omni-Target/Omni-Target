import "server-only";
import type { NextResponse } from "next/server";
import type { z } from "zod";
import { featureDisabledResponse } from "@/lib/api/feature-gate";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { apiError, apiOk } from "@/lib/api/response";
import { OWNER_REFUSAL_STATUS, type OwnerResult, type OwnerSession } from "@/modules/policy/owner";
import { currentWorkspaceFor } from "@/modules/workspaces/current";

/**
 * The owner endpoints' session (Phase 6.5, task 6.5-5). The workspace is the authenticated user's own current workspace
 * (current_workspace_for_actor returns only workspaces the user owns; the cookie only chooses among them), and it must
 * be active with a connected shop. Nothing in a request names the workspace or shop: request bodies are strict and have
 * no field for either. The policy functions check the owner again in the database (policy_owner_shop).
 *
 * The whole family is off unless POLICY_OWNER_API_ENABLED is "true" (lib/api/feature-gate.ts). Every endpoint calls this
 * first, so while it is off nothing is looked up, counted or recorded.
 */
export type OwnerSessionResult = { ok: true; session: OwnerSession } | { ok: false; response: NextResponse };

export async function ownerSession(rateLimit: { action: string; limit: number }): Promise<OwnerSessionResult> {
  const disabled = featureDisabledResponse("policy_owner_api");
  if (disabled) return { ok: false, response: disabled };
  const auth = await requireUser();
  if (!auth.ok) return auth;
  const limited = await enforceRateLimit({ action: rateLimit.action, identifier: auth.userId, limit: rateLimit.limit, windowSeconds: 600 });
  if (!limited.ok) return limited;
  let workspace;
  try {
    workspace = await currentWorkspaceFor(auth.userId);
  } catch (error) {
    console.error("[policy-owner] workspace lookup failed", error instanceof Error ? error.message : error);
    return { ok: false, response: apiError("Policy checks are temporarily unavailable. Please retry.", 503, "policy_unavailable") };
  }
  if (!workspace || workspace.status !== "active" || !workspace.shop_domain) {
    return { ok: false, response: apiError("Connect your Shopify store first", 409, "shop_not_connected") };
  }
  return { ok: true, session: { workspaceId: workspace.workspace_id, actorId: auth.userId } };
}

/** The owner result as the response: the value, or the refusal's status, client-safe message and code. */
export function ownerResponse<T>(result: OwnerResult<T>, status = 200): NextResponse {
  return result.ok ? apiOk(result.value, status) : apiError(result.message, OWNER_REFUSAL_STATUS[result.code], result.code);
}

const MAX_BODY_BYTES = 64 * 1024;

/** A JSON body of the given strict shape, or the 400 response. */
export async function ownerBody<S extends z.ZodType>(request: Request, schema: S): Promise<{ ok: true; body: z.infer<S> } | { ok: false; response: NextResponse }> {
  const invalid = (detail: string) => ({ ok: false as const, response: apiError(`Invalid request: ${detail}`, 400, "invalid_request") });
  const raw = await request.text().catch(() => null);
  if (raw === null || raw.length > MAX_BODY_BYTES) return invalid("body");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return invalid("body is not JSON");
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return invalid(issue.path.length > 0 ? issue.path.join(".") : issue.message);
  }
  return { ok: true, body: parsed.data };
}
