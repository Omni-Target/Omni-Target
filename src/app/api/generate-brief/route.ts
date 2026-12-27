import { requireUser } from "@/lib/api/require-user";
import { retiredEndpointResponse } from "@/lib/api/retired-endpoint";

/** Retired for good (Phase 6, task 5; SEC-08): it called a model without charging a credit. Always 410, with no model call. */
export async function POST(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  return retiredEndpointResponse("/api/generate-brief", request, authResult.userId);
}
