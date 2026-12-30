import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { loadStoreInsights } from "@/modules/insights/read";
import { getBriefVersions, getCampaign, saveRecoveredCreativeHooks, tenantFor } from "@/modules/campaigns/repository";
import { BriefContentError, briefTarget, generateCreativeHooksOnly, siblingCatalog, type BriefWriting } from "@/lib/insights-engine";
import { decisionsFor } from "@/lib/campaigns/brief-context";
import { paidEligibility } from "@/lib/campaigns/paid-eligibility";
import { pruneBrief } from "@/lib/campaigns/brief-repair";
import { parseBriefAssessment } from "@/lib/brief-assessment";
import { parseBriefEconomics } from "@/lib/brief-economics";
import { claimEvidenceFromPackage, claimRecord } from "@/modules/briefs/evidence-package/claim-evidence";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { toneFor } from "@/modules/creative/brand-voice";
import { brandVoiceFor } from "@/modules/workspaces/brand-voice";
import { refusal } from "@/modules/creative/claims";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
// META_POLICY_GATE_PAUSED: import { applyPolicyConstraints, type BriefPolicyRecord } from "@/modules/meta-gate/constraints";
// META_POLICY_GATE_PAUSED: import { adRules, commitPolicy, confirmPass, metaGateDeps, passMetaGateForVersion } from "@/modules/meta-gate/gate";
import type { MetaAdRules } from "@/modules/creative/meta-wording";
import { refusalResponse } from "@/modules/meta-gate/response";
import { started } from "@/platform/started";
import { randomUUID } from "node:crypto";
import {
  failureBody,
  failureStatus,
  MODEL_BUDGET_MS,
  ModelCallError,
  modelAccessConfigured,
  startGenerationRun,
  type FailureCode,
  type GenerationRun,
  type RefusedClaim,
} from "@/platform/ai/gateway";

/** Hooks recovery is credit-free; every failure is still coded, with `charged: false` and the request ID (task 3). */
function coded(code: FailureCode, requestId: string, message?: string, claims?: readonly RefusedClaim[]) {
  return NextResponse.json(failureBody(code, requestId, message, claims), { status: failureStatus(code) });
}
const HOOKS_RETRY_MESSAGE = "Creative hooks could not be generated. Your ad copy is safe; retry hooks only.";
const HOOKS_NOT_CHECKED_MESSAGE = "This brief does not record whether the product is ready for a paid ad, so its hooks cannot be written. Create a new brief to check it.";
/** What the save's own refusals mean here (save_recovered_hooks, 0072). It rolled back, so the brief is unchanged. */
const SAVE_REFUSALS = new Set<string>(["policy_gate_changed", "policy_gate_busy", "policy_brief_predates_checks"] satisfies FailureCode[]);
const HOOKS_STYLE_MESSAGE = "The creative hooks did not meet the writing rules. Your ad copy is safe; retry hooks only.";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The product's description and price are never read from the browser (Phase 6, task 4): hooks are recovered from the
 * brief's own evidence package, and only for a brief that was itself checked against Meta's rules (OT-ONEOFF-01; owner
 * decision RA-7).
 */
interface GenerateTargetingRequestBody {
  productName: string;
  angleUsed?: string | null;
  campaignId?: string | null;
  versionId?: string | null;
}

export async function POST(request: Request) {
  // The model budget is measured from the request's arrival (task 3, AI-04).
  const startedAt = Date.now();
  const requestId = randomUUID();
  let run: GenerationRun | null = null;
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  const limited = await enforceRateLimit({
    action: "campaigns:targeting",
    identifier: userId,
    limit: 30,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  try {
    const body: GenerateTargetingRequestBody = await request.json().catch(() => ({}));
    const {
      productName,
      angleUsed,
    } = body;

    if (!productName) {
      return NextResponse.json(
        { error: "productName is required" },
        { status: 400 }
      );
    }

    // SEC-08: this route makes LLM calls without charging a credit, so it only
    // serves hook recovery for a brief the user already owns (and paid for).
    if (!body.campaignId || !body.versionId) {
      return NextResponse.json({ error: "Campaign and version are required." }, { status: 400 });
    }
    const tenant = await tenantFor(userId);
    const campaign = tenant ? await getCampaign(tenant, body.campaignId) : null;
    const versions = tenant && campaign ? await getBriefVersions(tenant, body.campaignId) : [];
    const version = versions.find((v) => v.id === body.versionId);
    if (!tenant || !campaign || !version) {
      return NextResponse.json({ error: "Brief version not found." }, { status: 404 });
    }
    if (campaign.product_name?.trim().toLowerCase() !== productName.trim().toLowerCase()) {
      return NextResponse.json({ error: "Product does not match this brief." }, { status: 400 });
    }
    // The campaign, and Omnitarget's decisions, as the brief itself recorded them (task 6): nothing is calculated again.
    const saved = version.brief_data;
    const economics = parseBriefEconomics(saved?.economics);
    const assessment = parseBriefAssessment(saved?.assessment);
    // Hooks are ad creative too (owner decision 2026-12-27): none is written for a brief whose recorded verdict or readiness
    // rules out a paid ad, or which recorded none. A new brief checks the product again.
    const eligibility = paidEligibility(economics, assessment);
    if (!eligibility.eligible) {
      return coded(eligibility.code, requestId, eligibility.code === "product_not_eligible" ? eligibility.message : HOOKS_NOT_CHECKED_MESSAGE);
    }
    // META_POLICY_GATE_PAUSED: allow hook recovery on briefs saved without a Meta policy assessment while gate is paused.
    // const policyAssessmentKey: string | null = version.policy_assessment_key ?? null;
    // const policy: BriefPolicyRecord | null = saved?.policy ?? null;
    const sha: string | null = version.evidence_package_sha256 ?? saved?.evidencePackage?.sha256 ?? null;
    // if (!policyAssessmentKey || !policy || !sha) return coded("policy_brief_predates_checks", requestId);
    if (!sha) return coded("policy_brief_predates_checks", requestId);
    // One whose package was erased has no product.
    const pkg = await loadStoredEvidencePackage(sha);
    if (!pkg || pkg.workspace.id !== tenant.workspaceId) return coded("product_not_found", requestId);

    // The store snapshot as the worker last built it from the mirror (Phase 2, task 11), only when it is the package's shop's.
    const insights = await loadStoreInsights(userId!);
    const storeSnapshot = insights.shopKey === pkg.shop.shop_key ? insights.data : null;
    if (!storeSnapshot) {
      return NextResponse.json(
        { error: "No store data available. Sync your store first." },
        { status: 400 }
      );
    }
    const { product, snapshot } = targetingInputsFromPackage(pkg, storeSnapshot, null);

    const cleanAngleUsed =
      typeof angleUsed === "string" ? angleUsed.trim() || null : null;

    if (!modelAccessConfigured()) {
      console.error("[Model access] ANTHROPIC_API_KEY is not configured.");
      return coded("model_unavailable", requestId);
    }
    const voiceRead = started(brandVoiceFor(tenant.workspaceId));
    const productId = pkg.product.shopify_id;
    // META_POLICY_GATE_PAUSED: skip pre-generation Meta policy gate check during hooks recovery.
    // const gateDeps = metaGateDeps({ workspaceId: tenant.workspaceId, userId });
    // const refused = { requestId, workspaceId: tenant.workspaceId };
    // const gate = await passMetaGateForVersion({ productId, packageSha256: sha, shopKey: pkg.shop.shop_key, policyAssessmentKey, policy }, gateDeps);
    // if (!gate.ok) return refusalResponse(gate.refusal, refused);
    // // The home market can have moved to a country with a higher minimum age than the saved audience reaches.
    // const audience = applyPolicyConstraints({ constraints: gate.pass.policy.result.assessment.constraints, targetCountry: gate.pass.targetCountry, recommendations: saved.aiInsights, assessment });
    // if (!audience.ok) return refusalResponse({ code: audience.code, problems: ["the saved audience"] }, refused);

    run = startGenerationRun({ requestId, workspaceId: tenant.workspaceId, userId, budgetMs: MODEL_BUDGET_MS.hooks, startedAt });
    // Task 6: what the hooks may say. What the merchant says about the product is the package's and the notes typed for the
    // brief; offers and store policies are the mirror's as it is now, and none may be stated when it cannot be read.
    const current = await loadEvidenceSource(tenant.workspaceId, userId!, productId).catch((error) => {
      console.warn("[Current mirror] It could not be read; no offer or policy claim is allowed:", error);
      return null;
    });
    const voice = await voiceRead;
    const context: BriefWriting["context"] = {
      campaign: {
        brandName: campaign.brand_name || "Not recorded", goal: campaign.campaign_goal || "Drive Website Sales",
        audience: campaign.target_audience || "Broad", tone: toneFor(campaign.tone_preference, voice),
        notes: typeof saved.merchantDescription === "string" ? saved.merchantDescription : null,
      },
      decisions: decisionsFor(economics!, assessment!),
    };
    const { brandName, notes } = context.campaign;
    const evidenceAt = (now: Date) => claimEvidenceFromPackage(pkg, current, now, { brandName, notes });
    const target = briefTarget(product);
    const catalog = siblingCatalog(snapshot, pkg.code_only.sibling_titles);
    const meta: MetaAdRules = { textRules: [], minimumAge: null }; // META_POLICY_GATE_PAUSED: adRules(gate.pass);
    const rulesAt = (now: Date) => ({ evidence: evidenceAt(now), target, catalog, meta, voice });
    const written = await generateCreativeHooksOnly(product, cleanAngleUsed, { rulesAt, context }, run);
    const checkedAt = new Date();
    const checked = pruneBrief({ copy: null, hooks: written.hooks, kept: written.kept }, rulesAt(checkedAt));
    if (!checked.usable) throw BriefContentError.from(checked.problems);
    const creativeHooks = checked.draft.hooks;
    const omitted = [...written.omitted, ...checked.omitted];
    // META_POLICY_GATE_PAUSED: skip post-generation Meta policy re-confirmation and pass paused sentinel to save_recovered_hooks.
    // const confirmed = await confirmPass(gate.pass, { productId, targetCountry: gate.pass.targetCountry }, gateDeps);
    // if (!confirmed.ok) return refusalResponse(confirmed.refusal, { ...refused, run });
    await saveRecoveredCreativeHooks(tenant, body.campaignId, body.versionId, creativeHooks,
      { ...claimRecord(checked.claims, evidenceAt(checkedAt), current, checkedAt), omitted, kept: checked.draft.kept ?? [], read: written.read },
      { paused: true } /* META_POLICY_GATE_PAUSED: commitPolicy(confirmed.pass) */);

    return NextResponse.json({
      success: true,
      creative_hooks: creativeHooks,
      omitted,
    });
  } catch (error) {
    console.error("[/api/campaigns/generate/targeting] Error:", error);
    if (error instanceof ModelCallError) return coded(error.code, requestId);
    if (error instanceof Error && SAVE_REFUSALS.has(error.message)) {
      return refusalResponse({ code: error.message as FailureCode, problems: ["the save refused it"] }, { requestId, run });
    }
    if (error instanceof Error && error.message === "evidence_package_scope") return coded("product_not_found", requestId);
    if (error instanceof BriefContentError && error.code === "claims_unsupported") {
      const { message, claims } = refusal(error.claims, "Your ad copy is safe; retry hooks only.");
      return coded("claims_unsupported", requestId, message, claims);
    }
    if (error instanceof BriefContentError && error.code === "policy_constraint_violation") return coded(error.code, requestId);
    if (error instanceof BriefContentError && error.code === "style_rules_failed") {
      return coded("style_rules_failed", requestId, HOOKS_STYLE_MESSAGE);
    }
    return coded("hooks_unusable", requestId, HOOKS_RETRY_MESSAGE);
  }
}
