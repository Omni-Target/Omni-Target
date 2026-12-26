import "server-only";
import { COPY_SYSTEM } from "@/lib/campaigns/copy-prompt";
import type { StoreData } from "@/lib/store-data";
import { captureEvidencePackage } from "@/modules/briefs/evidence-package/capture";
import { evidenceStoreAvailable } from "@/modules/briefs/evidence-package/repository";
import { runAndRecordEconomics } from "@/modules/economics/service";
import { assessAndRecordProduct } from "@/modules/intelligence/assessment-service";
import { assessProductPolicy, defaultPolicyServiceDeps, policyChannelReadiness } from "@/modules/policy/service";
import { promptVersion } from "@/platform/ai/attempts";
import { MODEL_ROUTING_VERSION } from "@/platform/ai/models";
import type { MetaRecommendationDeps } from "./orchestrator";

/** The signed-in user's own current workspace and its shop, resolved on the server. Nothing here comes from the browser. */
export interface MetaRecommendationSession {
  workspaceId: string;
  userId: string;
  shopKey: number;
  shopDomain: string;
  /** The shop's stored snapshot: capture's calculated values come from it, as the brief route's do. */
  snapshot: StoreData | null;
}

/**
 * The orchestrator's stages, each the existing module's own entry point, bound to the session (OT-ONEOFF-01, PR D):
 * Phase 4's recorded run with trigger `portfolio` (OA-2), Phase 5's full recorded assessment, which researches Meta
 * interests for GO and PILOT and reuses research within 30 days (OA-3), and PR B's readiness precheck, policy
 * assessment and capture. No stage is reimplemented, and none is changed.
 */
export function metaRecommendationDeps(session: MetaRecommendationSession): MetaRecommendationDeps {
  const policy = defaultPolicyServiceDeps();
  const versions = { copySystemPrompt: promptVersion(COPY_SYSTEM, undefined), modelRouting: MODEL_ROUTING_VERSION };
  return {
    channelReadiness: () => policyChannelReadiness("meta", policy),
    captureAvailable: evidenceStoreAvailable,
    runEconomics: async (productIds) => {
      const { runId, result } = await runAndRecordEconomics({ shopKey: session.shopKey, productIds, trigger: "portfolio", requestedBy: session.userId });
      return { runId, recommendations: result.recommendations };
    },
    assessProduct: (productId, economicsRunId) =>
      assessAndRecordProduct({ shopKey: session.shopKey, shopDomain: session.shopDomain, productId, economicsRunId, requestedBy: session.userId }),
    assessPolicy: (productId, packageSha256) =>
      assessProductPolicy({ workspaceId: session.workspaceId, actorId: session.userId, productId, channel: "meta", packageSha256 }, policy),
    capture: (productId) =>
      captureEvidencePackage({ workspaceId: session.workspaceId, userId: session.userId, productId, snapshot: { shopKey: session.shopKey, data: session.snapshot }, versions }),
  };
}
