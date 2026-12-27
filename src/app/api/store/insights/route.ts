import { requireUser } from "@/lib/api/require-user";
import { retiredEndpointResponse } from "@/lib/api/retired-endpoint";

/** Retired (SEC-08; OT-ONEOFF-01, PR F): always 410, with no model call. */
export async function GET(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  return retiredEndpointResponse("/api/store/insights", request, authResult.userId);
}
