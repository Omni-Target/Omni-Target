import { createHash, randomUUID } from "node:crypto";
import { buildGenerationContext } from "@/lib/campaigns/insights";
import { normalizeCopyPunctuation } from "@/lib/campaigns/validate-copy";
import { pruneBrief, type BriefRules } from "@/lib/campaigns/brief-repair";
import { decisionsFor, renderMetaRules, renderNameRule, type BriefContext } from "@/lib/campaigns/brief-context";
import { paidEligibility } from "@/lib/campaigns/paid-eligibility";
import { generationOutcome, startTimings, type GenerationTimings } from "@/lib/campaigns/generation-timings";
import type { GenerationProgress } from "@/lib/campaigns/generation-events";
import { streamGeneration, wantsEvents } from "@/lib/campaigns/generation-stream";
import { loadBriefVisuals, photoToRead, UnreadableMediaError } from "@/lib/campaigns/brief-media";
import { startProductReads, startStoreReads } from "@/lib/campaigns/brief-reads";
import { fetchExchangeRateSnapshot } from "@/lib/exchange-rates";
import { withDatabaseLimit } from "@/platform/database-limit";
import { recordingOperations } from "@/platform/spans";
import { started } from "@/platform/started";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import type { BriefAssessment } from "@/lib/brief-assessment";
import { lossNotice } from "@/lib/brief-economics";
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/api/require-user";
import { enforceRateLimit } from "@/lib/api/rate-limit";
import { isBriefRegenerationCommitReady, commitBriefGeneration } from "@/lib/db";
import {
  callModel,
  failureBody,
  failureStatus,
  generationSummary,
  MODEL_BUDGET_MS,
  MODEL_ROUTING_VERSION,
  ModelCallError,
  modelAccessConfigured,
  PRICE_VERSION,
  recordsWritten,
  startGenerationRun,
  type FailureCode,
  type GenerationRun,
  type RefusedClaim,
} from "@/platform/ai/gateway";
import { promptVersion } from "@/platform/ai/attempts";
import { COPY_SYSTEM } from "@/lib/campaigns/copy-prompt";
import { economicsForBrief } from "@/modules/economics/brief-run";
import { getBriefVersions, getCampaign, getGenerationReceipt, isGenerationCancelled } from "@/modules/campaigns/repository";
import { boundBriefEvidence } from "@/modules/briefs/evidence";
import {
  BriefContentError,
  briefTarget,
  finishBrief,
  generateRecommendations,
  recordReview,
  siblingCatalog,
} from "@/lib/insights-engine";
import type { BriefWriting, MetaRecommendations } from "@/lib/insights-engine";
import { TargetingGenerationError, assertUsableTargeting } from "@/lib/campaigns/generation-guard";
import { assessmentForBrief, type InterestResearchTiming } from "@/modules/intelligence/assessment-service";
import { createLogger } from "@/platform/logger";
import { reusableRecommendationsFromVersions, wellFormedHooks } from "@/lib/campaigns/reuse-insights";
import { canonicalRegenerationProduct } from "@/lib/campaigns/regeneration-product";
import type { StoreData } from "@/lib/store-data";

import {
  buildEvidencePackage,
  lowestPrice,
  merchantDescriptionFor,
  redraftEvidencePackage,
  sealEvidencePackage,
  type EvidenceSource,
} from "@/modules/briefs/evidence-package/build";
import { canonicalString, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { packagePerformanceMetrics } from "@/modules/briefs/evidence-package/performance-metrics";
import { copyPromptInputFromPackage, renderCopyPrompt } from "@/modules/briefs/evidence-package/prompt";
import { parseGenerateRequest, type GenerateBriefRequest } from "@/modules/briefs/evidence-package/request";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { claimEvidenceFromPackage, claimRecord } from "@/modules/briefs/evidence-package/claim-evidence";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { EVIDENCE_RULES_VERSION, type EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { BRAND_VOICE_VERSION, renderBrandVoice, toneFor } from "@/modules/creative/brand-voice";
import { brandVoiceFor } from "@/modules/workspaces/brand-voice";
import { eligibleCtas } from "@/modules/briefs/evidence-package/cta-eligibility";
import { TEXT_COUNT_RULES_VERSION } from "@/modules/creative/counting";
import { CTA_MAP_VERSION } from "@/modules/creative/cta";
import { copyContract } from "@/modules/creative/output-schema";
import { refusal, restrictedTitleClaims, type UnsupportedClaim } from "@/modules/creative/claims";
import { generationChannel } from "@/modules/meta-gate/channels";
import { /* META_POLICY_GATE_PAUSED: applyPolicyConstraints, */ constrainAssessment /* , validatePolicyConstraints */ } from "@/modules/meta-gate/constraints";
// META_POLICY_GATE_PAUSED: import { adRules, commitPolicy, confirmPass, metaGateDeps, passMetaGate, policyRecord } from "@/modules/meta-gate/gate";
import type { MetaAdRules } from "@/modules/creative/meta-wording";
import type { PolicyConstraint } from "@/modules/meta-gate/limits";
import { refusalResponse } from "@/modules/meta-gate/response";
import { META_API_VERSION } from "@/lib/meta-api";
import { TIMING_TEMPLATE_VERSION, timingFromOrders } from "@/lib/recommendation-evidence";

const log = createLogger({ module: "brief-generation" });

// Credit-gating: check balance before generation

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * What a brief is generated from (Phase 6, task 4): the evidence package of the product the server found in the actor's own
 * workspace by its Shopify ID, never what the browser says about it. A variation is of the original's package. A brief saved
 * before packages can be read but not varied: the Meta gate has nothing to check (OT-ONEOFF-01; owner decision RA-7).
 */
interface GenerationPlan { draft: EvidencePackage; merchantDescription: string | null }

/** A variation's saved product fields, committed exactly as saved (the commit compares them with the campaign's). */
interface SavedProduct {
  product_name: string;
  product_description: string | null;
  product_price: string | null;
  campaign_goal: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SAME_PRODUCT_REQUIRED = "Voice variations require the same saved product details. Start a new brief if the product changed.";

/**
 * How long the brief waits for the product's verdict and readiness, which are database reads. They decide whether it may be
 * written at all, so a brief never goes on without them: past this, the request ends uncharged.
 */
const ELIGIBILITY_WAIT_MS = 20_000;
/**
 * How long the first model call waits for the guidance (places, channels, interests), from the same start. Meta confirms the
 * interests one request at a time, so it can be slow. A brief is then written without it, and still saved with it.
 */
const GUIDANCE_WAIT_MS = 15_000;
/** How long a refusal waits for the assessment it rests on to be recorded. */
const REFUSAL_RECORD_WAIT_MS = 3_000;

/** How many of a brief's database requests are under way at once. On staging's small database three were the fastest, and all at once overloaded it. */
const DATABASE_REQUESTS_AT_ONCE = 3;

/** The result, or null when it takes longer than this. The work itself goes on. */
async function within<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), ms); });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** What was asked for, without the request's own ID or the merchant's go-ahead: the same ID with another request is not a repeat of it. */
function requestHash(request: GenerateBriefRequest): string {
  const asked: Partial<GenerateBriefRequest> = { ...request };
  delete asked.requestId;
  delete asked.expectedLossAccepted;
  return createHash("sha256").update(JSON.stringify(asked)).digest("hex");
}

/** A coded failure before the commit: nothing was saved or charged, so the browser stops waiting (task 3). */
function coded(code: FailureCode, requestId: string | null, message?: string, claims?: readonly RefusedClaim[]) {
  return NextResponse.json(failureBody(code, requestId, message, claims), { status: failureStatus(code) });
}

/** Nothing usable was left without wording the brief may not use (task 6): which wording, and what it would need. */
function claimsRefused(unsupported: readonly UnsupportedClaim[], requestId: string | null) {
  const { message, claims } = refusal(unsupported, "Please retry, or add the missing detail to the product. No credit was charged.");
  return coded("claims_unsupported", requestId, message, claims);
}

/** The merchant stopped this brief: its one receipt is the stop's (`cancelGeneration`), so no save of it can succeed. */
class GenerationCancelledError extends Error {}

/** What a request's timing line says, filled in as it becomes known. Measured only: no decision reads it. */
interface GenerationTrace {
  readonly timings: GenerationTimings;
  requestId?: string;
  workspaceId?: string;
  replayed: boolean;
  cancelled?: boolean;
  run?: GenerationRun;
  interestResearch?: InterestResearchTiming;
  /** How many images the copy call really got. */
  visuals?: { kind: "image" | "video" | "none"; sent: number };
}

/** One line for every request that reaches the route, however it ended. It never changes the answer: a log that fails is let go. */
function logTimings({ timings, replayed, cancelled, requestId, workspaceId, interestResearch, visuals }: GenerationTrace, status: number | undefined) {
  try {
    const report = timings.report();
    log.info("Brief generation timings", { outcome: generationOutcome(report, { status, replayed, cancelled }), status, requestId, workspaceId, interestResearch, visuals, ...report });
  } catch {
    // Nothing to do: the request has its answer.
  }
}

/**
 * POST handler for generating ad copy via Claude
 * @param request The incoming HTTP request: the product's Shopify ID and the merchant's own choices (task 4, I1)
 * @returns JSON response with AI-generated ad creatives or an error object. With `Accept: text/event-stream`, the same brief
 * made the same way, told as it is made (architecture/generation-stream.md)
 */
export async function POST(request: Request) {
  // Every model call shares one deadline, measured from the request's arrival (task 3, AI-04).
  const startedAt = Date.now();
  const trace: GenerationTrace = { timings: startTimings(startedAt), replayed: false };
  if (!wantsEvents(request)) return answer(request, startedAt, trace, null);
  return streamGeneration((progress) => answer(request, startedAt, trace, progress), () => trace.requestId);
}

/** The timings, telling whoever watches which stage begins. */
const announcing = (timings: GenerationTimings, progress: GenerationProgress): GenerationTimings => ({
  ...timings,
  enter(stage) {
    timings.enter(stage);
    progress.entered(stage);
  },
});

async function answer(request: Request, startedAt: number, trace: GenerationTrace, progress: GenerationProgress | null) {
  let status: number | undefined;
  try {
    const response = await recordingOperations(trace.timings, () => withDatabaseLimit(DATABASE_REQUESTS_AT_ONCE, () => generateBrief(request, startedAt, trace, progress)));
    status = response.status;
    return response;
  } finally {
    // However the request ended, what its model calls cost is on record before it answers.
    if (trace.run) await recordsWritten(trace.run);
    logTimings(trace, status);
  }
}

async function generateBrief(request: Request, startedAt: number, trace: GenerationTrace, progress: GenerationProgress | null) {
  const timings = progress ? announcing(trace.timings, progress) : trace.timings;
  let failureRequestId: string | null = null;
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  // Begun beside the limit, and used only when it lets the request through.
  const arriving: Promise<unknown> = request.json().catch(() => null);
  const workspaceRead = started(currentWorkspaceFor(userId));

  // AI generation is the most expensive endpoint (Anthropic + image processing).
  const limited = await enforceRateLimit({
    action: "campaigns:generate",
    identifier: userId,
    limit: 20,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  // Everything this brief reads is begun here, as soon as it is known whose it is and what it is for. The questions below are
  // asked in the same order as ever, and each waits only for its own answer.
  const workspace = await workspaceRead;
  // Task 4 (I1): a strict contract. Product details and store context from the browser are refused, by name.
  const raw = await arriving;
  const parsed = parseGenerateRequest(raw);
  const store = startStoreReads(userId, workspace);
  const asked = parsed.ok ? { requestId: parsed.request.requestId ?? randomUUID(), hash: requestHash(parsed.request) } : null;
  const receiptRead = workspace && asked ? started(getGenerationReceipt({ userId, workspaceId: workspace.workspace_id }, asked.requestId, asked.hash)) : null;
  const newProductId = parsed.ok && !parsed.request.isRegeneration ? parsed.request.productId! : null;
  const visualsRead = started(loadBriefVisuals((parsed.ok && parsed.request.imageUrl) || null, userId));
  // Tried once more when it fails: the first after a pause can come close to the database's time limit, the next is quick.
  const readNewSource = (workspaceId: string, productId: number) => loadEvidenceSource(workspaceId, userId, productId);
  const newSourceRead = workspace && newProductId !== null
    ? started(readNewSource(workspace.workspace_id, newProductId).catch(() => readNewSource(workspace.workspace_id, newProductId))) : null;
  // Its economics and assessment come after it: the evidence is the one large read no brief can do without, so nothing heavy
  // runs beside it, and an unknown product needs none of them.
  const newProductReads = newSourceRead ? started(newSourceRead.then((source) => (source ? startProductReads(store, newProductId!) : null))) : null;
  const readRates = () => started(fetchExchangeRateSnapshot().then(({ rates }) => rates));
  const newRatesRead = newProductId !== null ? readRates() : null;

  // The store snapshot as the worker last built it from the mirror (Phase 2, task 11), and the shop it is of.
  const insights = await store.insights;

  // Credit gate: the current workspace's balance and unlimited access, from the
  // ledger. The commit below re-checks both under the account lock.
  const credits = await store.credits;
  if (!credits.workspaceId) {
    return NextResponse.json(
      { error: "no_workspace", message: "Connect your Shopify store before creating a brief.", charged: false },
      { status: 409 },
    );
  }
  const workspaceId = credits.workspaceId;
  trace.workspaceId = workspaceId;
  // Campaigns stay creator-only inside the workspace the user is working in.
  const tenant = { userId: userId!, workspaceId };
  /** Whether the merchant stopped it. A check that fails stops nothing: the commit decides (`cancelGeneration`). */
  const stopped = async () => (trace.requestId ? isGenerationCancelled(tenant, trace.requestId).catch(() => false) : false);
  /** Asked before the model calls a stop can still spare. A brief nobody watches makes no extra read: the commit meets its stop. */
  const goOn = async () => {
    if (progress && await stopped()) throw new GenerationCancelledError();
  };
  const hasUnlimited = credits.isUnlimited;
  const hasCredits = credits.balance > 0;

  try {
    if (!parsed.ok) return NextResponse.json(parsed.body, { status: 400 });
    const body = parsed.request;

    const { requestId, hash } = asked!;
    failureRequestId = requestId;
    trace.requestId = requestId;
    const receipt = await receiptRead;
    if (receipt) {
      trace.replayed = true;
      return NextResponse.json(receipt);
    }

    const channel = generationChannel(body.platform);
    if (!channel) return coded("channel_generation_unsupported", requestId);

    const isRegeneration = body.isRegeneration === true;
    const brandName = body.brandName;
    const targetAudience = body.targetAudience ?? "Broad";
    const imageUrl = body.imageUrl ?? null;
    let campaignGoal = body.campaignGoal ?? "Drive Website Sales";
    const versionInputs = { copySystemPrompt: promptVersion(COPY_SYSTEM), modelRouting: MODEL_ROUTING_VERSION };

    let regenerationPlan: GenerationPlan | null = null;
    let saved: SavedProduct | null = null;
    let reusableRecommendations: MetaRecommendations | null = null;
    if (isRegeneration) {
      const readyRead = started(isBriefRegenerationCommitReady());
      const [campaign, versions] = await Promise.all([getCampaign(tenant, body.campaignId!), getBriefVersions(tenant, body.campaignId!)]);
      if (!campaign || !versions.length) {
        return NextResponse.json({ error: "Original brief session not found. Please create a brief first." }, { status: 404 });
      }
      if (versions.length >= 4) {
        return NextResponse.json({ error: "Free variations are limited to three alternatives per brief." }, { status: 409 });
      }
      const canonicalProduct = canonicalRegenerationProduct(campaign, { campaignGoal: body.campaignGoal });
      if (!canonicalProduct) {
        return NextResponse.json({ error: SAME_PRODUCT_REQUIRED }, { status: 409 });
      }
      if (!await readyRead) {
        return NextResponse.json({
          error: "Voice variations are temporarily unavailable while the brief save is being updated. No AI call was made. Please try again later.",
        }, { status: 503 });
      }
      saved = {
        product_name: campaign.product_name,
        product_description: campaign.product_description ?? null,
        product_price: campaign.product_price ?? null,
        campaign_goal: campaign.campaign_goal ?? null,
      };
      campaignGoal = canonicalProduct.campaignGoal || "Drive Website Sales";

      // A brief made from a package is varied from the same package: the catalogue facts as they were captured, never
      // re-read. The performance figures are not catalogue facts: they are the current snapshot's (decided 2026-12-06).
      const original = versions[0];
      const originalBrief = isObject(original.brief_data) ? original.brief_data : {};
      const marker = isObject(originalBrief.evidencePackage) ? originalBrief.evidencePackage : null;
      const packageSha = typeof original.evidence_package_sha256 === "string"
        ? original.evidence_package_sha256
        : typeof marker?.sha256 === "string" ? marker.sha256 : null;
      if (!packageSha) return coded("policy_brief_predates_checks", requestId);
      const stored = await loadStoredEvidencePackage(packageSha);
      // Erased with the shop's data, or not this workspace's: the product is no longer here to vary.
      if (!stored || stored.workspace.id !== workspaceId) return coded("product_not_found", requestId);
      if (body.productId !== undefined && body.productId !== stored.product.shopify_id) {
        return NextResponse.json({ error: SAME_PRODUCT_REQUIRED, charged: false }, { status: 409 });
      }
      const notes = typeof originalBrief.merchantDescription === "string" ? originalBrief.merchantDescription : null;
      const recorded = stored.context.merchant_description;
      if ((recorded?.sha256 ?? null) !== (notes === null ? null : sha256Hex(canonicalString(notes)))) {
        return NextResponse.json({ error: SAME_PRODUCT_REQUIRED, charged: false }, { status: 409 });
      }
      regenerationPlan = { draft: redraftEvidencePackage(stored, versionInputs), merchantDescription: notes };
      reusableRecommendations = reusableRecommendationsFromVersions(versions, campaign.product_name, campaignGoal);
    }

    // Task 4 (I1): the product is the one with this Shopify ID in the actor's own workspace and its bound shop. An
    // unknown product and another workspace's look the same; neither reaches a model, a save or a debit.
    const source = regenerationPlan ? null : await newSourceRead;
    if (!regenerationPlan && !source) return coded("product_not_found", requestId);

    // Credit gate: block only if user has no credits AND it's not a free regeneration
    if (!hasUnlimited && !hasCredits && !isRegeneration) {
      return NextResponse.json({
        error: "no_credits",
        message: "You have no briefs remaining. Purchase a pack to continue.",
        redirect: "/pricing"
      }, { status: 402 });
    }

    if (!modelAccessConfigured()) {
      console.error("[Model access] ANTHROPIC_API_KEY is not configured.");
      return coded("model_unavailable", requestId);
    }
    const run = startGenerationRun({ requestId, workspaceId, userId: userId ?? null, budgetMs: MODEL_BUDGET_MS.brief, startedAt, deferRecords: true, draft: progress?.draft });
    trace.run = run;

    // The snapshot is used only when it is of the package's shop: calculated values never mix two shops.
    const packageShop = source ? Number(source.shop.shop_key) : regenerationPlan?.draft.shop.shop_key;
    const snapshotShopKey = insights.shopKey !== null && insights.shopKey === packageShop ? insights.shopKey : null;
    const snapshot: StoreData | null = snapshotShopKey !== null ? insights.data : null;
    if (snapshotShopKey === null || !snapshot) {
      return NextResponse.json({ error: "Your shop’s products aren’t ready yet. We can write this brief as soon as they are.", charged: false, requestId }, { status: 409 });
    }

    const productReads = regenerationPlan ? started(startProductReads(store, regenerationPlan.draft.product.shopify_id)) : newProductReads;
    const planFrom = (from: EvidenceSource): GenerationPlan => {
      const merchantDescription = merchantDescriptionFor(body.merchantDescription, from);
      return { draft: buildEvidencePackage({ source: from, snapshot, capturedAt: new Date().toISOString(), merchantDescription, versions: versionInputs }), merchantDescription };
    };
    // Task 5 (I4): the buttons this product qualifies for now, decided before the model is called. The model can answer
    // with no other. The package names the prompt as the gateway records it: the system prompt with this request's response
    // schema.
    const prepare = (plan: GenerationPlan, current: EvidenceSource | null) => {
      const ctas = eligibleCtas({ pkg: plan.draft, source: current, now: new Date() });
      const copyOutput = copyContract(ctas);
      return { ctas, copyOutput, current, merchantDescription: plan.merchantDescription, draft: redraftEvidencePackage(plan.draft, { ...versionInputs, copySystemPrompt: promptVersion(COPY_SYSTEM, copyOutput.schema) }) };
    };
    // A variation keeps its package's facts, so the mirror is read again for its buttons alone: what was on sale, published
    // or discounted when the package was captured says nothing about today. Offers and store policies are checked against the
    // same reading (task 6): without it, the brief may state neither.
    const prepared = regenerationPlan /* META_POLICY_GATE_PAUSED: use `let prepared` when `passMetaGate`'s `rebuild` callback is re-enabled */
      ? prepare(regenerationPlan, await loadEvidenceSource(workspaceId, userId!, regenerationPlan.draft.product.shopify_id).catch((error) => {
        console.warn("[Current mirror] It could not be read; offering Learn More only, and no offer or policy claim:", error);
        return null;
      }))
      : prepare(planFrom(source!), source!);

    // The Meta gate (OT-ONEOFF-01; owner decision RA-2) — META_POLICY_GATE_PAUSED: temporarily disabled so brief generation can be tested without Meta policy checks.
    timings.enter("eligibility");
    // The workspace's brand voice (task 9), read beside the gate. It is about wording only: nothing in it can loosen a rule.
    const voiceRead = started(brandVoiceFor(workspaceId));
    // const gateDeps = metaGateDeps({ workspaceId, userId: userId! });
    // const gate = await passMetaGate({
    //   draft: prepared.draft,
    //   rebuild: regenerationPlan ? null : async () => {
    //     const again = await loadEvidenceSource(workspaceId, userId!, body.productId!);
    //     if (!again || Number(again.shop.shop_key) !== snapshotShopKey) return null;
    //     prepared = prepare(planFrom(again), again);
    //     return prepared.draft;
    //   },
    // }, gateDeps);
    // if (!gate.ok) return refusalResponse(gate.refusal, { requestId, workspaceId });
    // const { pass, draft } = gate;
    const { draft, ctas, copyOutput, current, merchantDescription } = prepared;
    const constraints: readonly PolicyConstraint[] = []; // META_POLICY_GATE_PAUSED: pass.policy.result.assessment.constraints;
    // A variation reuses the original's audience, which this assessment's limits can rule out: known before any model call.
    // if (reusableRecommendations) {
    //   const reused = applyPolicyConstraints({ constraints, targetCountry: pass.targetCountry, recommendations: reusableRecommendations, assessment: null });
    //   if (!reused.ok) return refusalResponse({ code: reused.code, problems: ["the reused audience"] }, { requestId, workspaceId });
    // }

    // The product the brief is written for, and what its text is held to (task 6): what the merchant says about the product
    // (the package's product, facts and siblings, and the merchant's notes and brand), with offers and policies from the
    // mirror as read above. It is judged anew at each check, because an offer can end while the brief is being written.
    const productName = draft.product.title;
    const { product: targetProductOverride, snapshot: targetingSnapshot } = targetingInputsFromPackage(draft, snapshot, imageUrl);
    const productShopifyId = String(draft.product.shopify_id);
    const evidenceAt = (now: Date) => claimEvidenceFromPackage(draft, current, now, { brandName, notes: merchantDescription });
    // The other products' names stay in code: no brief may use one, and no prompt carries one (task 4).
    const target = briefTarget(targetProductOverride);
    const siblings = siblingCatalog(targetingSnapshot, draft.code_only.sibling_titles);
    const meta: MetaAdRules = { textRules: [], minimumAge: null }; // META_POLICY_GATE_PAUSED: adRules(pass);
    const voice = await voiceRead;
    const tonePreference = toneFor(body.tonePreference, voice);
    const rulesAt = (now: Date): BriefRules => ({ evidence: evidenceAt(now), target, catalog: siblings, meta, voice });

    const ratesRead = reusableRecommendations ? null : newRatesRead ?? readRates();

    // Phase 4: the product's economics and budget, from the deterministic engine. Phase 5: then its recorded assessment
    // (readiness; for a product that may be advertised, where buyers are, which channels sell it and the interests Meta confirmed). Both are
    // decided and recorded here, once, before any model is called.
    const decidedFrom = Date.now();
    let decidedAfterMs = 0;
    let settle: (assessment: BriefAssessment) => void = () => undefined;
    const readiness = new Promise<BriefAssessment>((resolve) => { settle = resolve; });
    const reads = (await productReads) ?? undefined;
    const economicsRun = economicsForBrief({ userId: userId!, productId: productShopifyId, testDays: 14, started: reads });
    const decided = economicsRun.then(async (economics) => {
      const assessment = await assessmentForBrief({ userId: userId!, productId: productShopifyId, economics, onReadiness: settle, onInterestResearch: (timing) => { trace.interestResearch = timing; }, started: reads });
      decidedAfterMs = Date.now() - decidedFrom;
      return { economics, assessment };
    });
    const settled = Promise.all([economicsRun, Promise.race([readiness, decided.then(({ assessment }) => assessment)])]);
    const decidedInTime = within(decided, GUIDANCE_WAIT_MS);
    for (const work of [decided, settled, decidedInTime]) work.catch(() => undefined); // each is awaited below

    // Every brief is for a paid ad, so the product must be one Phases 4 and 5 allow to be advertised (owner decision
    // 2026-12-27). It is checked here, before any model, image or debit, and a verdict that is missing allows nothing.
    const [economicsNow, readinessNow] = (await within(settled, ELIGIBILITY_WAIT_MS).catch((error) => {
      console.error("[Eligibility] The product's economics or readiness could not be read:", error);
      return null;
    })) ?? [null, null];
    const eligibility = paidEligibility(economicsNow, readinessNow);
    if (!eligibility.eligible) {
      console.warn("[Eligibility] No brief written", { requestId, code: eligibility.code, verdict: economicsNow?.verdict ?? null, readiness: readinessNow?.readiness?.status ?? null });
      await within(decided, REFUSAL_RECORD_WAIT_MS).catch(() => undefined);
      return coded(eligibility.code, requestId, eligibility.message);
    }
    // An expected loss refuses nothing, but the merchant is told before a credit is used, and decides (owner decision
    // 2026-12-28). A variation is free, and its budget section carries the warning.
    const notice = isRegeneration || body.expectedLossAccepted ? null : lossNotice(economicsNow!);
    if (notice) return coded("expected_loss", requestId, notice);

    // The merchant's photo, or the frames of their video, fetched while the product was checked. One that cannot be read ends
    // the request here: no brief is written as if it had been seen.
    if (imageUrl) timings.enter("media");
    const visuals = await visualsRead;
    trace.visuals = { kind: visuals.kind, sent: visuals.blocks.length };

    // Task 4 (G): the catalogue facts in the prompt are the package's, as captured. The merchant's own notes are shown under
    // their own label.
    // The models read the decisions as finished, in words, to judge what to write about (task 6, owner decisions 2026-12-26
    // and 2026-12-27). No model calculates or changes one. Without the guidance they are told that it is missing. A place where
    // this product may not be advertised is not among them.
    timings.enter("guidance_wait");
    const inTime = await decidedInTime;
    timings.enter("prompt");
    const complete = inTime?.assessment.status === "assessed" && !inTime.assessment.failed_steps?.includes("guidance");
    const decisions = decisionsFor(economicsNow!, constrainAssessment(complete ? inTime!.assessment : readinessNow!, constraints), complete);
    const writing: BriefWriting = {
      rulesAt,
      context: {
        campaign: { brandName, goal: campaignGoal, audience: targetAudience, tone: tonePreference, notes: merchantDescription },
        decisions,
      } satisfies BriefContext,
    };
    const settings = {
      brandName,
      audience: targetAudience,
      goal: campaignGoal,
      tone: tonePreference,
      decisions,
      nameRule: renderNameRule(evidenceAt(new Date())),
      metaRules: renderMetaRules(meta),
      voiceRules: renderBrandVoice(voice),
      media: visuals.kind,
    };
    // Task 4, the 2026-12-06 decision: catalogue facts stay as the package captured them, while the product's and the
    // store's performance figures (role, new-launch status, order value, top locations and channel, unit cost) are this
    // snapshot's. They are recorded with the version, with the snapshot's identity and time, because shop_insights is
    // overwritten on each recompute. They are never written into the package or its hash.
    const reference = { shopKey: snapshotShopKey, computedAt: insights.computedAt };
    const targeting = reusableRecommendations ? "reused" : "generated";
    const performanceMetrics = packagePerformanceMetrics({ pkg: draft, snapshot, reference, targeting });
    const textContent = renderCopyPrompt(copyPromptInputFromPackage(draft, settings, merchantDescription, performanceMetrics));

    // ── Step 1: Generate ad copy first ──────────────────────────────────────
    // The copywriter runs alone. Its output includes `angleUsed` — a one-sentence
    // summary of the primary psychological claim the copy leads on. That field
    // is then passed to the hooks engine so the brief's 3 hooks cover genuinely
    // different territory rather than converging on the same gateway angle.
    timings.enter("copy");
    const copyCall = await callModel("copy", {
      system: COPY_SYSTEM,
      messages: [{ role: "user", content: [...visuals.blocks, { type: "text", text: textContent }] }],
      output: copyOutput,
    }, run);
    const message = copyCall.message;

    console.log("[Anthropic Prompt Caching - Copy Generation]", {
      input_tokens: message.usage.input_tokens,
      output_tokens: message.usage.output_tokens,
      stop_reason: message.stop_reason,
      content_blocks: message.content.map((b) => b.type),
      cache_creation_input_tokens:
        (message.usage as unknown as { cache_creation_input_tokens?: number })
          .cache_creation_input_tokens ?? 0,
      cache_read_input_tokens:
        (message.usage as unknown as { cache_read_input_tokens?: number })
          .cache_read_input_tokens ?? 0,
    });

    // The gateway has checked the answer's shape. What the rules find in it is recorded now, so first-pass acceptance stays
    // measurable; it is corrected below, together with the hooks.
    await recordReview(run, copyCall, { copy: normalizeCopyPunctuation(copyCall.output), hooks: [] }, rulesAt(new Date()));

    // ── Step 2: Generate targeting profile with copy angle as exclusion ──────
    // The hooks engine receives the copy's angle as an explicit exclusion so its 3 hooks are forced to cover
    // psychological territory the copy has not already claimed.
    const angleUsed = copyCall.output.angleUsed.trim();

    // A voice change keeps the product and campaign settings. Reuse the saved audience, budget and hooks instead of
    // regenerating the full profile. Launch timing is code's (task 5), so a reused profile gets today's, from the version
    // recorded with this brief. The saved hooks are held to today's rules like new ones; the saved version never changes.
    let recommendations: MetaRecommendations;
    if (reusableRecommendations) {
      recommendations = { ...reusableRecommendations, timing: timingFromOrders(targetingSnapshot) };
    } else {
      await goOn();
      timings.enter("targeting");
      recommendations = await generateRecommendations(targetingSnapshot, ratesRead ?? undefined, userId, targetProductOverride, angleUsed, run, writing);
      // AI-03: never charge for a brief whose AI targeting fell back to generic defaults. Throws before the commit (the
      // only credit debit).
      assertUsableTargeting(recommendations);
    }

    // ── Step 3: Correct what breaks a rule, and only that (task 6) ───────────
    // One call at most, for the copy and the hooks together. What is still wrong after it is left out; without a usable
    // headline, primary text or hook it throws, and the request ends before the commit. Text is never cut inside a sentence.
    await goOn();
    timings.enter("correction");
    const drafted = { copy: copyCall.output, hooks: wellFormedHooks(recommendations.creative_hooks) };
    progress?.reviewing(drafted, reusableRecommendations !== null);
    const finished = await finishBrief(drafted, writing, run, photoToRead(visuals));

    // The assessment this brief rests on, and the record of every model call, are written before it is saved. Beside them the
    // same package is assessed again: a product, answer, authorisation or ruleset can change while the models write. The
    // commit checks once more, under its locks (0071, 0072).
    timings.enter("record_wait");
    // META_POLICY_GATE_PAUSED: skip post-generation Meta gate re-confirmation and policy constraint filtering.
    // const marketOf = (assessment: BriefAssessment) => assessment.market?.target_country ?? pass.targetCountry;
    // const [{ economics, assessment: recommended }, confirmed] = await Promise.all([
    //   decided,
    //   decided.then(({ assessment }) => confirmPass(pass, { productId: draft.product.shopify_id, targetCountry: marketOf(assessment) }, gateDeps)),
    //   recordsWritten(run),
    // ]);
    // // A refusal from here on follows the model calls: nothing is saved or charged, and the usage it wasted is logged.
    // if (!confirmed.ok) return refusalResponse(confirmed.refusal, { requestId, workspaceId, run });
    const [{ economics, assessment: recommended }] = await Promise.all([
      decided,
      recordsWritten(run),
    ]);
    timings.enter("final_check");
    // The last check, on everything the brief will show, against the evidence as it is now: an offer may have ended since.
    // What it returns is what the brief records: each claim, and the facts it rests on.
    const checkedAt = new Date();
    const final = pruneBrief(finished.draft, rulesAt(checkedAt));
    if (!final.usable) throw BriefContentError.from(final.problems);
    const finalCopy = final.draft.copy!;
    const written: MetaRecommendations = { ...recommendations, creative_hooks: final.draft.hooks, creative_hooks_status: "generated" };
    // META_POLICY_GATE_PAUSED: keep recommendations and assessment unfiltered by Meta policy constraints while gate is paused.
    // const targetCountry = marketOf(recommended);
    // const applied = applyPolicyConstraints({ constraints, targetCountry, recommendations: written, assessment: recommended });
    // if (!applied.ok) return refusalResponse({ code: applied.code, problems: ["the generated audience"] }, { requestId, workspaceId, run });
    // recommendations = applied.recommendations;
    // const assessment = applied.assessment ?? recommended;
    recommendations = written;
    const assessment = recommended;
    // Task 4 (E): the package is sealed with the runs just recorded (by ID, never their amounts), after every model call.
    const sealed = sealEvidencePackage(draft, { economics, assessment });
    const generatedAt = new Date().toISOString();
    const { version: timingsVersion, elapsedMs: beforeSaveMs, stages, busy, outsideModelMs, ownWorkMs } = timings.report();
    const context = {
      schemaVersion: 2,
      // When this version was generated. The snapshot's own times are in performanceMetrics.snapshot, never here.
      generatedAt,
      ruleVersion: "prespend-v1",
      // The model that served the copy, and a summary of every step's attempts (task 3; per-attempt rows are in
      // api_usage_log). No copy or product text is in the summary.
      model: message.model,
      generation: generationSummary(run, MODEL_ROUTING_VERSION, PRICE_VERSION),
      // Where the time went up to the save. The save, the whole time and each operation are in the request's log line.
      timings: { version: timingsVersion, beforeSaveMs, stages, busy, outsideModelMs, ownWorkMs, interestResearch: trace.interestResearch ?? null, visuals: trace.visuals },
      brandName, productName, productPrice: targetProductOverride.price ?? undefined, goal: campaignGoal,
      generatedCopy: finalCopy, selectedCta: finalCopy.cta,
      aiInsights: recommendations,
      // Bounded evidence (task 9), never the whole store snapshot. The product is the package's: its captured price, and
      // the margin from it.
      storeInsights: boundBriefEvidence(targetingSnapshot, productName, draft.product.shopify_id),
      gatewayInsight: buildGenerationContext(snapshot, productName, draft.product.shopify_id).gatewayInsight,
      // The current snapshot's, like the other performance figures.
      isNewLaunch: performanceMetrics.new_launch.value === true,
      // Task 4: the current performance figures this version was written with, and the snapshot they came from.
      performanceMetrics,
      // Task 5: the rules this version was written under, and the buttons the model could choose from.
      creativeRules: {
        textCounting: TEXT_COUNT_RULES_VERSION, ctaMap: CTA_MAP_VERSION, timingTemplate: TIMING_TEMPLATE_VERSION,
        metaApi: META_API_VERSION, eligibleCtas: ctas,
      },
      selectedDuration: 14, selectedIntlDuration: 14, selectedStrategyIndex: 1, selectedIntlStrategyIndex: 1,
      productShopifyId,
      economics,
      assessment,
      // Task 9: the brand voice it was written in.
      brandVoice: { version: BRAND_VOICE_VERSION, ...voice, tone: tonePreference },
      // Task 6: the claim rules this version was checked under, and what each claim rests on.
      evidence: { rulesVersion: EVIDENCE_RULES_VERSION, ...claimRecord(final.claims, evidenceAt(checkedAt), current, checkedAt) },
      // Task 6: the fields the one correction was asked for, what had to be left out and why, the lines it kept with the reason
      // code accepted (performance step 3), and the words of the product's own title that no ad states. The brief shows what
      // was left out, and those words, in plain language (lib/brief-omissions.ts). `read` is the final read (D21, D25):
      // the lines it put right, what was left out for it, and what it reported that is still in the ad.
      corrections: { corrected: finished.corrected, omitted: [...finished.omitted, ...final.omitted], kept: final.draft.kept ?? [], read: finished.read, titleWords: restrictedTitleClaims(evidenceAt(checkedAt)).map(({ claim, category }) => ({ claim, category })) },
      // Task 6: which of the decisions above the models were given, by topic, and which this brief shows although they came
      // too late for the models. A reused audience and its hooks were written earlier, without them.
      decisionContext: {
        status: complete ? "complete" : "partial",
        given: decisions.filter(({ topic }) => topic !== "Not available").map(({ topic }) => topic),
        arrivedLater: complete ? [] : decisionsFor(economics, assessment).map(({ topic }) => topic).filter((topic) => !decisions.some((given) => given.topic === topic)),
        steps: ["copy", ...(targeting === "generated" ? ["targeting"] : [])],
        waitLimitMs: GUIDANCE_WAIT_MS, decidedAfterMs,
      },
      // Task 4: the package this brief was made from, and the merchant's own notes (kept with the brief, not in the
      // package, which records only their fingerprint).
      evidencePackage: { sha256: sealed.sha256, schemaVersion: sealed.pkg.schema_version, capturedAt: sealed.pkg.captured_at },
      merchantDescription,
      // META_POLICY_GATE_PAUSED: omit brief_data.policy and skip validatePolicyConstraints while Meta gate is paused.
      // policy: policyRecord(confirmed.pass, applied.changes),
    };
    // const violations = validatePolicyConstraints({ constraints, targetCountry, original: written, saved: context });
    // if (violations.length > 0) return refusalResponse({ code: "policy_constraint_violation", problems: violations }, { requestId, workspaceId, run });
    // The text is now what will be saved, if the commit takes it.
    progress?.reviewed({ copy: finalCopy, hooks: final.draft.hooks });
    timings.enter("save");
    const result = await commitBriefGeneration({
      p_workspace: workspaceId, p_user_id: userId!, p_request_id: requestId, p_request_hash: hash,
      p_campaign_id: isRegeneration ? body.campaignId! : null,
      p_campaign: {
        brand_name: brandName,
        product_name: saved ? saved.product_name : productName,
        product_description: saved
          ? saved.product_description
          : draft.facts.find((f) => f.kind === "description")?.text ?? "",
        target_audience: targetAudience,
        campaign_goal: saved ? saved.campaign_goal : campaignGoal,
        tone_preference: tonePreference,
        platform: channel, media_url: body.mediaUrl ?? imageUrl ?? null,
        product_price: saved ? saved.product_price : lowestPrice(draft),
      },
      p_copy: {
        headline: finalCopy.headline, primary_text: finalCopy.primaryText,
        description: finalCopy.description, cta: finalCopy.cta, copywriter_note: finalCopy.copywriterNote,
      },
      p_context: context,
      p_response: {
        ...finalCopy, angleUsed, aiInsights: recommendations, briefData: context,
        creative_hooks: recommendations.creative_hooks,
        advantage_plus_guidance: recommendations.advantage_plus_guidance,
      },
      p_evidence: { sha256: sealed.sha256, canonical: sealed.canonical },
      p_policy: { paused: true }, // META_POLICY_GATE_PAUSED: commitPolicy(confirmed.pass),
    });
    timings.finish();
    return NextResponse.json(result);
  } catch (error) {
    // A stop holds the request's one receipt, so a commit that met it, now or while it was saving, has rolled back.
    const meetsAStop = error instanceof Error && (error.message === "idempotency_conflict" || error.message === "Could not confirm the brief was saved. Please retry.");
    if (error instanceof GenerationCancelledError || (meetsAStop && await stopped())) {
      trace.cancelled = true;
      return coded("generation_cancelled", failureRequestId);
    }
    console.error("Campaign API Generation Error:", error);

    if (error instanceof Error && error.message === "no_credits") {
      return NextResponse.json({
        error: "no_credits",
        message: "You have no briefs remaining. Purchase a pack to continue.",
        redirect: "/pricing",
      }, { status: 402 });
    }

    if (error instanceof Error && (error.message === "workspace_inactive" || error.message === "workspace_access_denied")) {
      return NextResponse.json({
        error: "workspace_inactive",
        message: "Reconnect your Shopify store to create briefs. No credit was charged.",
        charged: false,
      }, { status: 409 });
    }

    // Task 4: the shop's binding changed during the generation, so the package is no longer this workspace's shop's.
    // The commit refused it before any write.
    if (error instanceof Error && error.message === "evidence_package_scope") {
      return coded("product_not_found", failureRequestId);
    }

    // The commit refused the brief under its locks: the assessment no longer held, or a lock could not be had in time because
    // a sync or a deletion holds the shop's data (0071, 0072). It rolled back, so nothing was saved or charged.
    if (error instanceof Error && (error.message === "policy_gate_changed" || error.message === "policy_gate_busy")) {
      return refusalResponse({ code: error.message, problems: ["the commit refused it"] }, { requestId: failureRequestId, workspaceId, run: trace.run });
    }

    if (error instanceof Error && error.message === "regeneration_product_changed") {
      return NextResponse.json({ error: SAME_PRODUCT_REQUIRED, charged: false }, { status: 409 });
    }

    if (error instanceof Error && error.message === "Could not confirm the brief was saved. Please retry.") {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }

    // Definitive pre-commit failures, each with its code (task 3): nothing was saved or charged, so the client must
    // not poll for a receipt (`charged: false`).
    if (error instanceof ModelCallError) {
      const imageMessage = error.detail === "image rejected"
        ? "Product image could not be processed. Try a different image or generate without one. No credit was charged."
        : undefined;
      return coded(error.code, failureRequestId, imageMessage);
    }

    if (error instanceof UnreadableMediaError) return coded("media_unreadable", failureRequestId, error.notice);

    if (error instanceof BriefContentError) {
      return error.claims.length ? claimsRefused(error.claims, failureRequestId) : coded(error.code, failureRequestId);
    }

    if (error instanceof TargetingGenerationError) {
      return coded("targeting_unusable", failureRequestId);
    }

    // Anything else is unexpected and may have happened after the commit, so it is not declared uncharged; the
    // browser confirms through the receipt. This is the only ambiguous outcome left.
    return NextResponse.json(
      { error: "Something went wrong generating your brief. Please try again." },
      { status: 500 }
    );
  }
}
