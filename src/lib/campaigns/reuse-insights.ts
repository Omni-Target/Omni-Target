import type { MetaRecommendations } from "@/lib/insights-engine";
import { HOOKS_CONTRACT, type HookOutput } from "@/modules/creative/output-schema";

/** A voice change should reuse the product's saved audience, budget and hooks. */
export function reusableRecommendationsFromVersions(
  versions: Array<{ brief_data?: unknown }>,
  productName: string,
  campaignGoal: string,
): MetaRecommendations | null {
  for (let i = versions.length - 1; i >= 0; i--) {
    const context = versions[i]?.brief_data;
    if (!context || typeof context !== "object" || Array.isArray(context)) continue;
    const saved = context as Record<string, unknown>;
    if (saved.productName !== productName || saved.goal !== campaignGoal) continue;
    const insights = saved.aiInsights;
    if (!insights || typeof insights !== "object" || Array.isArray(insights)) continue;
    const candidate = insights as Record<string, unknown>;
    if (Array.isArray(candidate.creative_hooks) &&
        candidate.targeting && typeof candidate.targeting === "object" &&
        candidate.budget && typeof candidate.budget === "object" &&
        candidate.advantage_plus_guidance && typeof candidate.advantage_plus_guidance === "object") {
      return withoutAiTargeting(withRecoveredHooks(insights as MetaRecommendations, saved.recovered_creative_hooks));
    }
  }
  return null;
}

/** Hooks the merchant recovered for a saved version replace its own, as the brief page shows them. */
function withRecoveredHooks(insights: MetaRecommendations, recovered: unknown): MetaRecommendations {
  return Array.isArray(recovered) && recovered.length > 0
    ? { ...insights, creative_hooks: recovered, creative_hooks_status: "generated" }
    : insights;
}

/**
 * The hooks a version can start from (Phase 6, tasks 5 and 6): those with today's shape and an angle that still exists,
 * which every newly written hook has. Saved ones may be older than today's rules, and an offer they state may have ended, so the new version corrects or
 * leaves out what breaks one, and writes any that are missing (`finishBrief`). The saved version itself never changes.
 */
export function wellFormedHooks(saved: unknown): HookOutput[] {
  if (!Array.isArray(saved)) return [];
  return saved.flatMap((hook) => {
    const answer = HOOKS_CONTRACT.check({ creative_hooks: [hook] });
    return answer.ok ? answer.value.creative_hooks : [];
  });
}

/**
 * Phase 5, task 8: a brief's locations and interests come only from its recorded product assessment. A profile saved by an
 * older brief version may still hold AI-written locations and interests; none is carried into a new brief.
 */
export function withoutAiTargeting(recommendations: MetaRecommendations): MetaRecommendations {
  const targeting: Record<string, unknown> = { ...recommendations.targeting, locations: [], interests: [] };
  for (const key of ["domestic_locations", "international_locations", "overseas_demand", "domestic_budget_formatted", "international_budget_formatted"]) delete targeting[key];
  const seed = recommendations.advantage_plus_guidance?.seed_audience_suggestions;
  return {
    ...recommendations,
    targeting: targeting as MetaRecommendations["targeting"],
    advantage_plus_guidance: seed
      ? { ...recommendations.advantage_plus_guidance, seed_audience_suggestions: { ...seed, seed_interests: [] } }
      : recommendations.advantage_plus_guidance,
  };
}
