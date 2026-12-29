import { NextResponse } from "next/server";
import { z } from "zod";
import { requireUser } from "@/lib/api/require-user";
import { MAX_EDITED_TEXT } from "@/lib/photo-review";
import { uuidOrNull } from "@/lib/shopify-oauth";
import { savePhotoDecision } from "@/modules/campaigns/photo-review";
import { tenantFor } from "@/modules/campaigns/repository";

const text = z.string().max(20_000);
const requestSchema = z.object({
  versionId: z.string(),
  finding: z.object({ line: text, quote: text, why: text }),
  decision: z.enum(["keep", "edit", "remove"]),
  place: z.object({ field: z.string().max(80), text }).nullable(),
  // Room for spaces around it; the limit itself is told in words.
  text: z.string().max(MAX_EDITED_TEXT * 4).nullable(),
});
const STATUS: Readonly<Record<string, number>> = { not_found: 404, not_open: 409, text_changed: 409, rules_unavailable: 409 };

/**
 * The merchant keeps, edits or removes a line that the photo may contradict (owner decision D24). The finding, the text and the
 * rules are the saved brief's, never the request's: it only names them. It is the merchant's own decision. No model is called and
 * no credit is used.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const id = uuidOrNull((await params).id);
  const parsed = requestSchema.safeParse(await request.json().catch(() => null));
  const versionId = parsed.success ? uuidOrNull(parsed.data.versionId) : null;
  if (!id || !parsed.success || !versionId) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  try {
    const tenant = await tenantFor(authResult.userId);
    if (!tenant) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { finding, decision, place, text: wording } = parsed.data;
    const outcome = await savePhotoDecision(tenant, id, versionId, { finding, decision, place, text: wording }, new Date());
    if (outcome.ok) return NextResponse.json({ ok: true, saved: outcome.saved });
    return NextResponse.json({ error: outcome.messages[0], messages: outcome.messages, code: outcome.code }, { status: STATUS[outcome.code] ?? 422 });
  } catch (error) {
    console.error("Photo decision failed", error);
    return NextResponse.json({ error: "Your answer could not be saved. Please try again." }, { status: 503 });
  }
}
