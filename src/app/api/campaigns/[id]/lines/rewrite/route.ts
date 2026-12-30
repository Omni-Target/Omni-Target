import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { REWRITE_KINDS } from "@/lib/line-rewrite";
import { MAX_EDITED_TEXT } from "@/lib/photo-review";
import { uuidOrNull } from "@/lib/shopify-oauth";
import { askForLine } from "@/modules/campaigns/line-rewrite";
import { tenantFor } from "@/modules/campaigns/repository";

/** The writer and the final read have 45 seconds between them (MODEL_BUDGET_MS.hooks). */
export const maxDuration = 60;

const requestSchema = z.strictObject({
  versionId: z.string(),
  field: z.string().max(80),
  /** The line as it is saved, and the words that stand in the editor now. */
  before: z.string().max(20_000),
  text: z.string().max(MAX_EDITED_TEXT * 4),
  how: z.enum(REWRITE_KINDS),
});
const STATUS: Readonly<Record<string, number>> = { not_found: 404, writer_unavailable: 503, nothing_fits: 422, text_missing: 422, text_too_long: 422 };

/**
 * POST /api/campaigns/:id/lines/rewrite (Phase 7). The writer puts one line of a saved ad another way: shorter, warmer, or once more. Free,
 * a few times for each brief. The answer is a proposal, and the ad stays as it is until the merchant saves the words.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const startedAt = Date.now(), auth = await requireUser();
  if (!auth.ok) return auth.response;
  const id = uuidOrNull((await params).id), parsed = requestSchema.safeParse(await request.json().catch(() => null)), versionId = parsed.success ? uuidOrNull(parsed.data.versionId) : null;
  if (!id || !parsed.success || !versionId) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  // A try that gives nothing is not counted for the merchant, so how often the writer may be asked at all is held here.
  const limited = await enforceRateLimit({ action: "campaigns:rewrite", identifier: auth.userId, limit: 20, windowSeconds: 3600 });
  if (!limited.ok) return limited.response;
  try {
    const tenant = await tenantFor(auth.userId);
    if (!tenant) return NextResponse.json({ error: "Not found" }, { status: 404 });
    const { field, before, text, how } = parsed.data, outcome = await askForLine(tenant, id, versionId, { field, before, text, how }, startedAt);
    if (outcome.ok) return NextResponse.json({ ok: true, text: outcome.text, line_rewrites: outcome.line_rewrites });
    return NextResponse.json({ error: outcome.message, code: outcome.code }, { status: STATUS[outcome.code] ?? 409 });
  } catch (error) {
    console.error("Line rewrite failed", error);
    return NextResponse.json({ error: "The writer couldn’t answer just now. Please try again." }, { status: 503 });
  }
}
