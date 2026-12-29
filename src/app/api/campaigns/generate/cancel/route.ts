import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { cancelGeneration, getGenerationReceiptById, tenantFor } from "@/modules/campaigns/repository";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Stops a brief that is being written (Phase 7; architecture/generation-stream.md). "cancelled" is a promise: no save or charge for
 * this request can succeed any more, even when the server that writes it has not noticed yet. "complete" means that the brief was saved
 * first; it stays, with its charge. Any other answer means that nothing was stopped, and the receipt will say how it ended.
 */
export async function POST(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  const limited = await enforceRateLimit({ action: "campaigns:cancel", identifier: userId, limit: 60, windowSeconds: 3600 });
  if (!limited.ok) return limited.response;

  const body: unknown = await request.json().catch(() => null);
  const requestId = body && typeof body === "object" && "requestId" in body ? body.requestId : null;
  if (typeof requestId !== "string" || !UUID_PATTERN.test(requestId)) {
    return NextResponse.json({ error: "Invalid request ID" }, { status: 400, headers: NO_STORE });
  }

  try {
    const tenant = await tenantFor(userId);
    if (!tenant) return NextResponse.json({ error: "no_workspace" }, { status: 409, headers: NO_STORE });
    if (await cancelGeneration(tenant, requestId) === "cancelled") {
      return NextResponse.json({ status: "cancelled", charged: false, requestId }, { headers: NO_STORE });
    }
    return NextResponse.json({ status: "complete", requestId, receipt: await getGenerationReceiptById(tenant, requestId) }, { status: 409, headers: NO_STORE });
  } catch {
    return NextResponse.json({ status: "unknown", error: "The brief could not be stopped, and may still be saved." }, { status: 503, headers: NO_STORE });
  }
}
