import { NextResponse } from "next/server";
import { z } from "zod";
import { featureDisabledResponse } from "@/lib/api/feature-gate";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { requireUser } from "@/lib/api/require-user";
import { apiError, apiOk, apiServerError } from "@/lib/api/response";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { readShopInsights } from "@/modules/insights/repository";
import { metaRecommendationDeps } from "@/modules/meta-recommendation/deps";
import { META_RECOMMENDATION_RATE_LIMIT, recommendMetaCandidates } from "@/modules/meta-recommendation/orchestrator";
import { currentWorkspaceFor } from "@/modules/workspaces/current";

/**
 * POST /api/meta/recommendation (OT-ONEOFF-01, PR D). The merchant asks for the next batch of Gateway candidates to be
 * checked for Meta: Phase 4, Phase 5 and the Meta policy assessment (modules/meta-recommendation/orchestrator.ts). The
 * body is `{ cursor?: string }` and nothing else: the workspace and shop are the signed-in user's own current ones, and
 * products come only from that shop's stored snapshot. Only on this explicit request: no page load or job calls it.
 *
 * Off unless META_RECOMMENDATION_ENABLED is "true" (lib/api/feature-gate.ts): refused before anything else runs. When it
 * is on, the orchestrator still refuses before any recorded work unless evidence capture (migration 0070) is available.
 */
const BODY = z.strictObject({ cursor: z.string().min(1).max(4096).optional() });
const MAX_BODY_BYTES = 8 * 1024;

export async function POST(request: Request) {
  const disabled = featureDisabledResponse("meta_recommendation");
  if (disabled) return disabled;

  const auth = await requireUser();
  if (!auth.ok) return auth.response;
  const limited = await enforceRateLimit({ action: "meta:recommendation", identifier: auth.userId, ...META_RECOMMENDATION_RATE_LIMIT });
  if (!limited.ok) return limited.response;

  // The cap is on the body's bytes, measured before it is decoded or parsed; invalid UTF-8 is refused.
  const bytes = await request.arrayBuffer().catch(() => null);
  let json: unknown = null;
  try {
    const raw = bytes === null || bytes.byteLength > MAX_BODY_BYTES ? null : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    json = raw === null ? null : raw.trim() === "" ? {} : JSON.parse(raw);
  } catch {
    json = null;
  }
  const parsed = BODY.safeParse(json);
  if (!parsed.success) return apiError("Invalid request: body", 400, "invalid_request");

  try {
    const workspace = await currentWorkspaceFor(auth.userId);
    if (!workspace || workspace.status !== "active" || !workspace.shop_domain) return apiError("Connect your Shopify store first", 404, "shop_not_connected");
    const key = await shopKeyFor(workspace.shop_domain);
    if (key === null) return apiError("Connect your Shopify store first", 404, "shop_not_connected");
    const shopKey = Number(key);
    const stored = await readShopInsights(shopKey);
    const snapshot = stored?.data ?? null;
    const result = await recommendMetaCandidates(
      { shopKey, snapshot: { data: snapshot, computedAt: stored?.computedAt ?? null }, cursor: parsed.data.cursor },
      metaRecommendationDeps({ workspaceId: workspace.workspace_id, userId: auth.userId, shopKey, shopDomain: workspace.shop_domain, snapshot }),
    );
    if (result.ok) return apiOk(result.response);
    if (result.code === "policy_channel_unavailable") {
      return NextResponse.json({ error: result.message, code: result.code, channel: { channel: "meta", ready: false } }, { status: result.status });
    }
    return apiError(result.message, result.status, result.code);
  } catch (error) {
    return apiServerError("meta-recommendation", error);
  }
}
