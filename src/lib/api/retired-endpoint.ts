/**
 * Retired legacy endpoints (Phase S0.6 — SEC-08; closed for good by OT-ONEOFF-01, PR F).
 *
 * /api/generate-brief and /api/store/insights ran paid LLM calls without charging credits, on product facts from the
 * browser. They have no evidence package, so the advertising policy gate cannot cover them. Every hit is logged
 * (structured, for evidence) and answered with 410. Nothing turns them back on.
 */
function logEndpointHit(event: string, endpoint: string, request: Request | null, userId: string | null): void {
  console.warn(
    JSON.stringify({
      event,
      endpoint,
      user: userId,
      user_agent: request?.headers.get("user-agent")?.slice(0, 200) ?? null,
      referer: request?.headers.get("referer")?.slice(0, 200) ?? null,
      at: new Date().toISOString(),
    }),
  );
}

/**
 * Observation log for routes with no known caller that are scheduled for
 * removal (SEC-08: /api/dashboard/stats, /api/media/proxy). Behaviour is
 * unchanged; every hit is recorded so the S2.4 observation window can prove
 * there are no legitimate external callers before deletion.
 */
export function logDeprecatedEndpointHit(endpoint: string, request: Request | null, userId: string | null): void {
  logEndpointHit("deprecated_endpoint_hit", endpoint, request, userId);
}

/** The 410 response of a retired endpoint, after logging the hit. */
export function retiredEndpointResponse(endpoint: string, request: Request | null, userId: string | null): Response {
  logEndpointHit("retired_endpoint_hit", endpoint, request, userId);
  return Response.json(
    { error: "This endpoint has been retired.", code: "endpoint_retired" },
    { status: 410 },
  );
}
