import { requireUser } from "@/lib/api/require-user";
import { logDeprecatedEndpointHit, retiredEndpointResponse } from "@/lib/api/retired-endpoint";

const ENDPOINT = "/api/generate-brief";

/**
 * Retired for good (Phase 6, task 5; SEC-08): it called a model without charging a credit and had no caller in the app.
 * It answers 410 whatever LEGACY_AI_ENDPOINTS_ENABLED says, and no longer holds any way to call a model. That flag still
 * governs /api/store/insights.
 */
export async function POST(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;

  const retired = retiredEndpointResponse(ENDPOINT, request, authResult.userId);
  if (retired) return retired;
  logDeprecatedEndpointHit(ENDPOINT, request, authResult.userId);
  return Response.json({ error: "This endpoint has been retired.", code: "endpoint_retired" }, { status: 410 });
}
