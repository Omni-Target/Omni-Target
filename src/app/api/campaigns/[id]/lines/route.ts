import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { MAX_EDITED_TEXT } from "@/lib/photo-review";
import { uuidOrNull } from "@/lib/shopify-oauth";
import { saveLineEdit } from "@/modules/campaigns/line-edit";
import { tenantFor } from "@/modules/campaigns/repository";

const requestSchema = z.strictObject({
  versionId: z.string(),
  field: z.string().max(80),
  before: z.string().max(20_000),
  // Room for spaces around it; the limit itself is told in words.
  text: z.string().max(MAX_EDITED_TEXT * 4),
  confirmed: z.boolean().optional(),
});
const STATUS: Readonly<Record<string, number>> = { not_found: 404, text_changed: 409, has_question: 409, confirm_first: 409, rules_unavailable: 409 };

/**
 * POST /api/campaigns/:id/lines (Phase 7). The merchant writes one line of a saved ad in their own words. The rules are the saved brief's,
 * never the request's. No model is called and no credit is used.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const id = uuidOrNull((await params).id), parsed = requestSchema.safeParse(await request.json().catch(() => null)), versionId = parsed.success ? uuidOrNull(parsed.data.versionId) : null;
  if (!id || !parsed.success || !versionId) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const limited = await enforceRateLimit({ action: "campaigns:lines", identifier: auth.userId, limit: 120, windowSeconds: 600 });
  if (!limited.ok) return limited.response;
  try {
    const tenant = await tenantFor(auth.userId);
    if (!tenant) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { field, before, text, confirmed } = parsed.data, outcome = await saveLineEdit(tenant, id, versionId, { field, before, text, confirmed }, new Date());
    if (outcome.ok) return NextResponse.json({ ok: true, saved: outcome.saved });
    return NextResponse.json({ error: outcome.messages[0], messages: outcome.messages, code: outcome.code }, { status: STATUS[outcome.code] ?? 422 });
  } catch (error) {
    console.error("Line edit failed", error);
    return NextResponse.json({ error: "Your change could not be saved. Please try again." }, { status: 503 });
  }
}
