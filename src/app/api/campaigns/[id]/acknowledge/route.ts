import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { acknowledgeBriefRules, tenantFor } from "@/modules/campaigns/repository";

/**
 * The merchant confirms the rules of Meta's that no computer checked, before using a brief (owner decision RA-5). The rules
 * are the version's own record, never the request's, and the database writes who confirmed them and when, once. It is the
 * merchant's word: not a check, and not Meta's approval.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const versionId = body && typeof body === "object" ? (body as { versionId?: unknown }).versionId : null;
  if (![id, versionId].every((value) => typeof value === "string" && UUID.test(value))) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const tenant = await tenantFor(authResult.userId);
  if (!tenant) return NextResponse.json({ error: "Not found" }, { status: 404 });
  try {
    return NextResponse.json({ ok: true, confirmation: await acknowledgeBriefRules(tenant, id, versionId as string) });
  } catch (error) {
    const reason = error instanceof Error ? error.message : "";
    if (reason === "version_not_found") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (reason === "acknowledgement_not_needed") return NextResponse.json({ error: "This brief has nothing to confirm." }, { status: 409 });
    console.error("Brief confirmation failed", error);
    return NextResponse.json({ error: "Your confirmation could not be saved. Please try again." }, { status: 503 });
  }
}

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
