import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { apiError } from "@/lib/api/response";
import { canonicalProductId } from "@/lib/gateway-decision";
import { wordsLeftOut } from "@/modules/briefs/left-out";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { createLogger } from "@/platform/logger";

export const dynamic = "force-dynamic";
export const maxDuration = 15;

const log = createLogger({ module: "product-words" });
const requestSchema = z.strictObject({ words: z.string().max(20_000).nullable() });

/** POST /api/store/products/:id/words (Phase 7). Which of the merchant's words an ad would leave out, and why. It reads; no model is called and no credit is used. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const productId = Number(canonicalProductId((await params).id)), parsed = requestSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return apiError("Invalid request", 400, "invalid_request");
  const limited = await enforceRateLimit({ action: "products:words", identifier: auth.userId, limit: 120, windowSeconds: 600 });
  if (!limited.ok) return limited.response;
  try {
    const workspace = await currentWorkspaceFor(auth.userId);
    const leftOut = workspace?.status === "active" && Number.isSafeInteger(productId) && productId > 0 ? await wordsLeftOut({ workspaceId: workspace.workspace_id, userId: auth.userId, productId, words: parsed.data.words }) : null;
    return leftOut ? NextResponse.json({ left_out: leftOut }, { headers: { "Cache-Control": "private, no-store" } }) : apiError("We couldn’t find this product in your shop.", 404, "product_not_found");
  } catch (error) {
    log.error("The words could not be checked", { productId }, error);
    return apiError("We couldn’t check these words just now.", 503, "words_unavailable");
  }
}
