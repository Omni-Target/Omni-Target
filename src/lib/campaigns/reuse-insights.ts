import type { MetaRecommendations } from "@/lib/insights-engine";
import { HOOKS_CONTRACT, type HookOutput } from "@/modules/creative/output-schema";
import { hookSetErrors, ruleIds } from "@/modules/creative/structure";
import { checkClaims, claimRuleIds, hookClaimTexts, type ClaimEvidence } from "@/modules/creative/claims";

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
  return Array.isArray(recovered) && recovered.length === 3
    ? { ...insights, creative_hooks: recovered, creative_hooks_status: "generated" }
    : insights;
}

/**
 * Whether saved hooks may go into a new version (Phase 6, tasks 5 and 6). They may be older than today's rules, and an offer
 * or a policy they state may have changed, so they are held to both here: the contract's shape and angles, exactly three,
 * distinct angles, the text limits, and every claim against the evidence as it is now. Hooks that break one are not
 * repaired or cut; the result names what they break, never their text.
 */
export function checkReusedHooks(saved: unknown, evidence: ClaimEvidence): { hooks: HookOutput[] } | { hooks: null; broken: string[] } {
  const answer = HOOKS_CONTRACT.check({ creative_hooks: saved });
  if (!answer.ok) return { hooks: null, broken: answer.issues };
  const hooks = answer.value.creative_hooks;
  const broken = [...ruleIds(hookSetErrors(hooks)), ...claimRuleIds(checkClaims(hookClaimTexts(hooks), evidence))];
  return broken.length ? { hooks: null, broken } : { hooks };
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
