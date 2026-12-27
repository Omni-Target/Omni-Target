import type { NextResponse } from "next/server";
import { apiError, type ApiErrorBody } from "./response";

/**
 * Server-side gates for API families that are built but deliberately not offered yet (Phase 6.5 close-out, 2026-12-26).
 * Each is off unless its own variable is exactly "true" in the deployment's configuration; unset, empty, "1", "TRUE" or
 * anything else is off. A gated route asks first, before its own sign-in check, the rate limit, any database call and any
 * module, so a refused request reads and records nothing. (proxy.ts still sends a signed-out request to /login first.)
 * The Meta policy ruleset being active, and the runtime able to use it, opens neither.
 *
 *   policy_owner_api      POLICY_OWNER_API_ENABLED     the /api/policy endpoints and the brief page's Meta check that calls them (OA-5)
 *   meta_recommendation   META_RECOMMENDATION_ENABLED  POST /api/meta/recommendation: waiting for migration 0070
 *
 * What must be true before either is turned on: architecture/phase-6.5-policy.md, "API exposure".
 */
export type GatedFeature = "policy_owner_api" | "meta_recommendation";

export const FEATURE_FLAG: Readonly<Record<GatedFeature, string>> = Object.freeze({
  policy_owner_api: "POLICY_OWNER_API_ENABLED",
  meta_recommendation: "META_RECOMMENDATION_ENABLED",
});

export function featureEnabled(feature: GatedFeature, env: Record<string, string | undefined> = process.env): boolean {
  return env[FEATURE_FLAG[feature]] === "true";
}

/** The 503 when the feature is off, the same for every gated route; null when it is on. */
export function featureDisabledResponse(feature: GatedFeature): NextResponse<ApiErrorBody> | null {
  return featureEnabled(feature) ? null : apiError("This feature is not available yet.", 503, "feature_not_enabled");
}
