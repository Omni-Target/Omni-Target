import { NextResponse } from "next/server";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { getValidShopifyToken } from "@/lib/shopify-token";
import { BLOCKS, type Block } from "@/modules/ingestion/reading";
import { readAgain } from "@/modules/insights/import-status";
import { createLogger } from "@/platform/logger";

export const maxDuration = 15;

const log = createLogger({ module: "store-import" });
const NO_STORE = { "Cache-Control": "private, no-store" };
const answer = (body: unknown, status: number) => NextResponse.json(body, { status, headers: NO_STORE });

/** "Read it again" (Phase 7): one missing part of the current workspace's shop, or everything that is missing. Never starts a second import beside an open one. */
export async function POST(request: Request) {
  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const limited = await enforceRateLimit({ action: "store:read-again", identifier: auth.userId, limit: 20, windowSeconds: 3600 });
  if (!limited.ok) return limited.response;

  const body: unknown = await request.json().catch(() => null);
  const block = body && typeof body === "object" && "block" in body ? body.block : null;
  if (block !== "missing" && !BLOCKS.includes(block as Block)) return answer({ error: "Unknown part", code: "unknown_part" }, 400);

  try {
    const token = await getValidShopifyToken(auth.userId);
    if (token.status === "temporarily_unavailable") return answer({ error: "Shopify isn’t answering just now. Nothing has changed, so please try again in a minute.", code: "shopify_unavailable" }, 503);
    if (token.status !== "ok") return answer({ error: "Please reconnect your shop first.", code: "reconnect" }, 409);
    const outcome = await readAgain(auth.userId, block as Block | "missing");
    if (outcome === "not_connected") return answer({ error: "Please connect your shop first.", code: "not_connected" }, 409);
    return answer({ outcome }, outcome === "nothing_missing" ? 200 : 202);
  } catch (error) {
    log.warn("Part not requested again", { block }, error);
    return answer({ error: "We couldn’t start reading it again. Nothing has changed.", code: "not_requested" }, 503);
  }
}
