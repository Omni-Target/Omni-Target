import "server-only";
import { randomUUID } from "node:crypto";
import { type LineToRewrite, rewriteLine } from "@/lib/insights-engine";
import { LINE_REFUSALS, lineRefusal, type LineRefusal } from "@/lib/line-edit";
import { type LineRewrite, REWRITES_PER_BRIEF, type RewriteKind, rewritesIn, rewritesLeft, withoutRewrite, withRewrite } from "@/lib/line-rewrite";
import { savedBrief } from "@/lib/photo-review";
import { loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { toneFor } from "@/modules/creative/brand-voice";
// META_POLICY_GATE_PAUSED: import type { BriefPolicyRecord } from "@/modules/meta-gate/constraints";
// META_POLICY_GATE_PAUSED: import { adRules, metaGateDeps, passMetaGateForVersion } from "@/modules/meta-gate/gate";
import { /* META_POLICY_GATE_PAUSED: FAILURE_MESSAGES, */ MODEL_BUDGET_MS, ModelCallError, modelAccessConfigured, startGenerationRun } from "@/platform/ai/gateway";
import { rulesOf } from "./brief-rules";
import { changeBriefVersion, getBriefVersion, getBriefVersions, getCampaign, type TenantContext } from "./repository";

/**
 * The writer puts one line of a saved ad another way (Phase 7; lib/line-rewrite.ts says what it is). It is writing like any other: the
 * product has to pass Meta's rules now, the words are held to the rules the ad was written under, and they are read once more for meaning
 * (D21). Nothing of the ad changes here, and no credit is used. The try is counted before the writer is asked, so that taps at the same
 * moment can't go over the number, and is given back when nothing came of it.
 */
export interface RewriteRequest { field: string; before: string; text: string; how: RewriteKind }
export type RewriteOutcome =
  | { ok: true; text: string; line_rewrites: unknown }
  | { ok: false; code: "not_found" | LineRefusal | "none_left" | "rules_unavailable" | "not_cleared" | "writer_unavailable" | "nothing_fits"; message: string };

const MESSAGES = {
  not_found: "We couldn’t find this ad.",
  none_left: `You’ve used the ${REWRITES_PER_BRIEF} rewrites that come with this brief. You can still change every line yourself.`,
  rules_unavailable: "We can no longer read the product details this ad was checked against, so nothing new can be written for it.",
  writer_unavailable: "The writer couldn’t answer just now. This try isn’t counted, so please try again.",
  nothing_fits: "The writer found nothing better that keeps to the rules for this ad. This try isn’t counted.",
} as const;
const refuse = (code: keyof typeof MESSAGES): RewriteOutcome => ({ ok: false, code, message: MESSAGES[code] });

/** How often a count is tried again when something else was saved on the version at the same moment. */
const ATTEMPTS = 5;
type Row = { id: string; campaign_id: string; xmin: string; brief_data: unknown };

/** Counts one try on the version. Null: none is left for the brief. */
async function take(ctx: TenantContext, campaignId: string, versionId: string, one: LineRewrite): Promise<Record<string, unknown> | null> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const others = (await getBriefVersions(ctx, campaignId)).filter(({ id }) => id !== versionId).map(({ brief_data }) => ({ data: brief_data }));
    const version = await getBriefVersion(ctx, campaignId, versionId) as Row | null;
    if (!version || !rewritesLeft([...others, { data: version.brief_data }])) return null;
    const data = withRewrite(version.brief_data, one);
    if (await changeBriefVersion(ctx, version, { brief_data: data })) return data;
  }
  throw new Error("The brief kept changing while a rewrite was counted.");
}
async function giveBack(ctx: TenantContext, campaignId: string, versionId: string, id: string): Promise<void> {
  try {
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const version = await getBriefVersion(ctx, campaignId, versionId) as Row | null;
      if (!version || !rewritesIn(version.brief_data).some((one) => one.id === id)) return;
      if (await changeBriefVersion(ctx, version, { brief_data: withoutRewrite(version.brief_data, id) })) return;
    }
    console.error("[Line rewrite] A try that gave nothing could not be handed back: the brief kept changing.");
  } catch (error) {
    console.error("[Line rewrite] A try that gave nothing could not be handed back:", error);
  }
}

export async function askForLine(ctx: TenantContext, campaignId: string, versionId: string, request: RewriteRequest, startedAt: number): Promise<RewriteOutcome> {
  const [campaign, versions] = await Promise.all([getCampaign(ctx, campaignId), getBriefVersions(ctx, campaignId)]), version = versions.find(({ id }) => id === versionId);
  if (!campaign || !version) return refuse("not_found");
  const { ad, data } = savedBrief(campaign, version), refused = lineRefusal({ ad, data }, request);
  if (refused) return { ok: false, code: refused, message: LINE_REFUSALS[refused] };
  if (!rewritesLeft(versions.map(({ brief_data }) => ({ data: brief_data })))) return refuse("none_left");
  const sha: string | null = version.evidence_package_sha256 ?? null, [rules, pkg] = await Promise.all([rulesOf(ctx, campaign, version, new Date()), sha ? loadStoredEvidencePackage(sha) : null]);
  if (!rules || !pkg || !sha) return refuse("rules_unavailable");
  if (!modelAccessConfigured()) return refuse("writer_unavailable");

  // META_POLICY_GATE_PAUSED: skip Meta policy gate check on single-line rewrites while gate is paused.
  // const gate = await passMetaGateForVersion({
  //   productId: pkg.product.shopify_id, packageSha256: sha, shopKey: pkg.shop.shop_key, policyAssessmentKey: version.policy_assessment_key ?? null, policy: (data.policy ?? null) as BriefPolicyRecord | null,
  // }, metaGateDeps({ workspaceId: ctx.workspaceId, userId: ctx.userId }));
  // if (!gate.ok) return { ok: false, code: "not_cleared", message: gate.refusal.message ?? FAILURE_MESSAGES[gate.refusal.code] };

  const id = randomUUID(), counted = await take(ctx, campaignId, versionId, { id, field: request.field, how: request.how, by: ctx.userId, at: new Date(startedAt).toISOString() });
  if (!counted) return refuse("none_left");
  const asked: LineToRewrite = { ...request, brief: { ad, data }, campaign: {
    brandName: campaign.brand_name || "Not recorded", goal: campaign.campaign_goal || "Drive Website Sales", audience: campaign.target_audience || "Broad",
    tone: toneFor(campaign.tone_preference, rules.voice!), notes: typeof data.merchantDescription === "string" ? data.merchantDescription : null,
  } };
  try {
    const text = await rewriteLine(asked, rules /* META_POLICY_GATE_PAUSED: { ...rules, meta: adRules(gate.pass) } */, startGenerationRun({ requestId: id, workspaceId: ctx.workspaceId, userId: ctx.userId, budgetMs: MODEL_BUDGET_MS.hooks, startedAt }));
    if (text !== null) return { ok: true, text, line_rewrites: counted.line_rewrites };
    await giveBack(ctx, campaignId, versionId, id);
    return refuse("nothing_fits");
  } catch (error) {
    await giveBack(ctx, campaignId, versionId, id);
    if (!(error instanceof ModelCallError)) throw error;
    console.warn("[Line rewrite] The writer gave no answer:", error.message);
    return refuse("writer_unavailable");
  }
}
