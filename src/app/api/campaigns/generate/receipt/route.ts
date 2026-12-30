import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { getGenerationReceiptById, tenantFor } from "@/modules/campaigns/repository";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;

  const requestId = new URL(request.url).searchParams.get("requestId");
  if (!requestId || !UUID_PATTERN.test(requestId)) {
    return NextResponse.json({ error: "Invalid request ID" }, { status: 400, headers: NO_STORE });
  }

  try {
    const tenant = await tenantFor(authResult.userId);
    const receipt = tenant ? await getGenerationReceiptById(tenant, requestId) : null;
    if (!receipt) {
      return NextResponse.json({ status: "pending" }, { status: 202, headers: NO_STORE });
    }
    // The merchant stopped it (generate/cancel): there is no brief, and there will be none for this request.
    if (receipt.status === "cancelled") {
      return NextResponse.json({ status: "cancelled", charged: false }, { headers: NO_STORE });
    }
    return NextResponse.json({ status: "complete", receipt }, { headers: NO_STORE });
  } catch {
    return NextResponse.json({ error: "Brief save status is temporarily unavailable." }, { status: 503, headers: NO_STORE });
  }
}
