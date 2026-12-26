import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { loadStoreInsights } from "@/modules/insights/read";
import { getBriefVersions, getCampaign, saveRecoveredCreativeHooks, tenantFor } from "@/modules/campaigns/repository";
import { generateCreativeHooksOnly } from "@/lib/insights-engine";
import { parseBriefAssessment } from "@/lib/brief-assessment";
import { loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { applyPolicyConstraints, type BriefPolicyRecord } from "@/modules/meta-gate/constraints";
import { commitPolicy, metaGateDeps, passMetaGateForVersion } from "@/modules/meta-gate/gate";
import { refusalResponse } from "@/modules/meta-gate/response";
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
} from "@/platform/ai/gateway";

/** Hooks recovery is credit-free; every failure is still coded, with `charged: false` and the request ID (task 3). */
function coded(code: FailureCode, requestId: string, message?: string) {
  return NextResponse.json(failureBody(code, requestId, message), { status: failureStatus(code) });
}
/** What the save's own refusals mean here (save_recovered_hooks, 0072); it rolled back, so the brief is unchanged. */
const SAVE_REFUSALS = new Set<string>(["policy_gate_changed", "policy_gate_busy", "policy_brief_predates_checks"] satisfies FailureCode[]);
const HOOKS_RETRY_MESSAGE = "Creative hooks could not be generated. Your ad copy is safe; retry hooks only.";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * The product's description and price are never read from the browser (Phase 6, task 4): hooks are recovered from the
 * brief's own evidence package, and only for a brief the advertising policy gate has assessed (OT-ONEOFF-01, PR F).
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
    const policyAssessmentKey: string | null = version.policy_assessment_key ?? null;
    const policy: BriefPolicyRecord | null = version.brief_data?.policy ?? null;
    const sha: string | null = version.evidence_package_sha256 ?? version.brief_data?.evidencePackage?.sha256 ?? null;
    if (!policyAssessmentKey || !policy || !sha) return coded("policy_brief_predates_checks", requestId);
    // One whose package was erased has no product.
    const evidencePackage = await loadStoredEvidencePackage(sha);
    if (!evidencePackage || evidencePackage.workspace.id !== tenant.workspaceId) return coded("product_not_found", requestId);

    // The store snapshot as the worker last built it from the mirror (Phase 2, task 11), only when it is the package's shop's.
    const insights = await loadStoreInsights(userId!);
    const storeSnapshot = insights.shopKey === evidencePackage.shop.shop_key ? insights.data : null;
    if (!storeSnapshot) {
      return NextResponse.json(
        { error: "No store data available. Sync your store first." },
        { status: 400 }
      );
    }
    const packageInputs = targetingInputsFromPackage(evidencePackage, storeSnapshot, null);

    const cleanAngleUsed =
      typeof angleUsed === "string" ? angleUsed.trim() || null : null;

    if (!modelAccessConfigured()) {
      console.error("[Model access] ANTHROPIC_API_KEY is not configured.");
      return coded("model_unavailable", requestId);
    }

    // The gate: the brief's own package must pass now, under the limits the brief was written with.
    const gate = await passMetaGateForVersion({
      productId: evidencePackage.product.shopify_id, packageSha256: sha, shopKey: evidencePackage.shop.shop_key, policyAssessmentKey, policy,
    }, metaGateDeps({ workspaceId: tenant.workspaceId, userId }));
    if (!gate.ok) return refusalResponse(gate.refusal, { requestId, workspaceId: tenant.workspaceId });
    // The home market can have moved to a country with a higher minimum age than the saved audience reaches.
    const audience = applyPolicyConstraints({
      constraints: gate.pass.policy.result.assessment.constraints, targetCountry: gate.pass.targetCountry,
      recommendations: version.brief_data.aiInsights, assessment: parseBriefAssessment(version.brief_data.assessment),
    });
    if (!audience.ok) return refusalResponse({ code: audience.code, problems: ["the saved audience"] }, { requestId, workspaceId: tenant.workspaceId });

    run = startGenerationRun({ requestId, workspaceId: tenant.workspaceId, userId, budgetMs: MODEL_BUDGET_MS.hooks, startedAt });
    const creativeHooks = await generateCreativeHooksOnly(
      packageInputs.snapshot, packageInputs.product, cleanAngleUsed, userId, run, evidencePackage.code_only.sibling_titles,
    );
    await saveRecoveredCreativeHooks(tenant, body.campaignId, body.versionId, creativeHooks, commitPolicy(gate.pass));

    return NextResponse.json({
      success: true,
      creative_hooks: creativeHooks,
    });
  } catch (error) {
    console.error("[/api/campaigns/generate/targeting] Error:", error);
    if (error instanceof ModelCallError) return coded(error.code, requestId);
    if (error instanceof Error && SAVE_REFUSALS.has(error.message)) {
      return refusalResponse({ code: error.message as FailureCode, problems: ["the save refused it"] }, { requestId, run });
    }
    if (error instanceof Error && error.message === "evidence_package_scope") return coded("product_not_found", requestId);
    return coded("hooks_unusable", requestId, HOOKS_RETRY_MESSAGE);
  }
}
