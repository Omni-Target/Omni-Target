import { fetchSafeImage } from "@/lib/safe-image-fetch";
import { createHash, randomUUID } from "node:crypto";
import { buildGenerationContext } from "@/lib/campaigns/insights";
import { normalizeCopyPunctuation } from "@/lib/campaigns/validate-copy";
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
  settleModelAttempt,
  startGenerationRun,
  type FailureCode,
  type GenerationRun,
  type ModelContentBlockParam,
} from "@/platform/ai/gateway";
import { promptVersion } from "@/platform/ai/attempts";
import { COPY_SYSTEM } from "@/lib/campaigns/copy-prompt";
import { economicsForBrief } from "@/modules/economics/brief-run";
import { loadStoreInsights } from "@/modules/insights/read";
import { getBriefVersions, getCampaign, getGenerationReceipt } from "@/modules/campaigns/repository";
import { boundBriefEvidence } from "@/modules/briefs/evidence";
import sharp from "sharp";
import {
  CreativeHookGenerationError,
  generateRecommendations,
} from "@/lib/insights-engine";
import type { MetaRecommendations } from "@/lib/insights-engine";
import { TargetingGenerationError, assertUsableRecommendations } from "@/lib/campaigns/generation-guard";
import { assessmentForBrief } from "@/modules/intelligence/assessment-service";
import { reusableRecommendationsFromVersions } from "@/lib/campaigns/reuse-insights";
import { canonicalRegenerationProduct } from "@/lib/campaigns/regeneration-product";
import type { StoreData } from "@/lib/store-data";

import { creditStatusFor } from "@/modules/credits/ledger";
import {
  buildEvidencePackage,
  lowestPrice,
  merchantDescriptionFor,
  redraftEvidencePackage,
  sealEvidencePackage,
} from "@/modules/briefs/evidence-package/build";
import { canonicalString, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { packagePerformanceMetrics } from "@/modules/briefs/evidence-package/performance-metrics";
import { copyPromptInputFromPackage, renderCopyPrompt } from "@/modules/briefs/evidence-package/prompt";
import { parseGenerateRequest } from "@/modules/briefs/evidence-package/request";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { revalidate } from "@/modules/briefs/evidence-package/revalidate";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { EVIDENCE_RULES_VERSION, type EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { generationChannel } from "@/modules/meta-gate/channels";
import { applyPolicyConstraints, validatePolicyConstraints } from "@/modules/meta-gate/constraints";
import { commitPolicy, confirmPass, metaGateDeps, passMetaGate, policyRecord } from "@/modules/meta-gate/gate";
import { refusalResponse } from "@/modules/meta-gate/response";

// Credit-gating: check balance before generation

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * What a brief is generated from (Phase 6, task 4): its evidence package, of the product the server found in the actor's
 * own workspace by its Shopify ID, never what the browser says about it. A variation is of the original's package; a
 * brief saved before packages cannot be varied, because the policy gate has nothing to assess (OT-ONEOFF-01, PR F).
 */
interface GenerationPlan { draft: EvidencePackage; merchantDescription: string | null }

/** A variation's saved product fields, committed exactly as saved (the commit compares them with the campaign's). */
interface SavedProduct {
  product_name: string;
  product_description: string | null;
  product_price: string | null;
  campaign_goal: string | null;
}

interface CopyFields {
  headline?: string;
  primaryText?: string;
  description?: string;
  cta?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SAME_PRODUCT_REQUIRED = "Voice variations require the same saved product details. Start a new brief if the product changed.";

/** A coded failure before the commit: nothing was saved or charged, so the browser stops waiting (task 3). */
function coded(code: FailureCode, requestId: string | null, message?: string) {
  return NextResponse.json(failureBody(code, requestId, message), { status: failureStatus(code) });
}

/**
 * POST handler for generating ad copy via Claude
 * @param request The incoming HTTP request: the product's Shopify ID and the merchant's own choices (task 4, I1)
 * @returns JSON response with AI-generated ad creatives or an error object
 */
export async function POST(request: Request) {
  // Every model call shares one deadline, measured from the request's arrival (task 3, AI-04).
  const startedAt = Date.now();
  let failureRequestId: string | null = null;
  // Outside the try, so a refusal by the commit can log the model usage it wasted.
  let run: GenerationRun | null = null;
  const authResult = await requireUser();
  if (!authResult.ok) return authResult.response;
  const { userId } = authResult;

  // AI generation is the most expensive endpoint (Anthropic + image processing).
  const limited = await enforceRateLimit({
    action: "campaigns:generate",
    identifier: userId,
    limit: 20,
    windowSeconds: 3600,
  });
  if (!limited.ok) return limited.response;

  // The store snapshot as the worker last built it from the mirror (Phase 2, task 11), and the shop it is of.
  const insights = await loadStoreInsights(userId!);

  // Credit gate: the current workspace's balance and unlimited access, from the
  // ledger. The commit below re-checks both under the account lock.
  const credits = await creditStatusFor(userId!);
  if (!credits.workspaceId) {
    return NextResponse.json(
      { error: "no_workspace", message: "Connect your Shopify store before creating a brief.", charged: false },
      { status: 409 },
    );
  }
  const workspaceId = credits.workspaceId;
  // Campaigns stay creator-only inside the workspace the user is working in.
  const tenant = { userId: userId!, workspaceId };
  const hasUnlimited = credits.isUnlimited;
  const hasCredits = credits.balance > 0;

  try {
    // Task 4 (I1): a strict contract. Product details and store context from the browser are refused, by name.
    let raw: unknown = null;
    try {
      raw = await request.json();
    } catch {
      raw = null;
    }
    const parsed = parseGenerateRequest(raw);
    if (!parsed.ok) return NextResponse.json(parsed.body, { status: 400 });
    const body = parsed.request;

    const requestId = body.requestId ?? randomUUID();
    failureRequestId = requestId;
    const channel = generationChannel(body.platform);
    if (!channel) return coded("channel_generation_unsupported", requestId);
    const requestInput: Partial<typeof body> = { ...body };
    delete requestInput.requestId;
    const requestHash = createHash("sha256").update(JSON.stringify(requestInput)).digest("hex");
    const receipt = await getGenerationReceipt(tenant, requestId, requestHash);
    if (receipt) return NextResponse.json(receipt);

    const isRegeneration = body.isRegeneration === true;
    const brandName = body.brandName;
    const targetAudience = body.targetAudience ?? "Broad";
    const tonePreference = body.tonePreference ?? "Let AI decide";
    const imageUrl = body.imageUrl ?? null;
    let campaignGoal = body.campaignGoal ?? "Drive Website Sales";
    const versionInputs = { copySystemPrompt: promptVersion(COPY_SYSTEM, undefined), modelRouting: MODEL_ROUTING_VERSION };

    let regenerationPlan: GenerationPlan | null = null;
    let saved: SavedProduct | null = null;
    let reusableRecommendations: MetaRecommendations | null = null;
    if (isRegeneration) {
      const campaign = await getCampaign(tenant, body.campaignId!);
      const versions = campaign ? await getBriefVersions(tenant, campaign.id) : [];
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
      if (!await isBriefRegenerationCommitReady()) {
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
    const source = regenerationPlan ? null : await loadEvidenceSource(workspaceId, userId!, body.productId!);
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
    const modelRun = startGenerationRun({ requestId, workspaceId, userId: userId ?? null, budgetMs: MODEL_BUDGET_MS.brief, startedAt });
    run = modelRun;

    // The snapshot is used only when it is of the package's shop: calculated values never mix two shops.
    const packageShop = source ? Number(source.shop.shop_key) : regenerationPlan?.draft.shop.shop_key;
    const snapshotShopKey = insights.shopKey !== null && insights.shopKey === packageShop ? insights.shopKey : null;
    const snapshot: StoreData | null = snapshotShopKey !== null ? insights.data : null;
    if (snapshotShopKey === null || !snapshot) {
      return NextResponse.json({ error: "Sync your Shopify store before generating a brief.", charged: false, requestId }, { status: 409 });
    }

    const planFrom = (from: NonNullable<typeof source>): GenerationPlan => {
      const merchantDescription = merchantDescriptionFor(body.merchantDescription, from);
      return {
        draft: buildEvidencePackage({ source: from, snapshot, capturedAt: new Date().toISOString(), merchantDescription, versions: versionInputs }),
        merchantDescription,
      };
    };
    let plan = regenerationPlan ?? (source && planFrom(source));
    if (!plan) return coded("product_not_found", requestId);

    // The advertising policy gate (OT-ONEOFF-01, PR F): nothing below reaches a model unless the product's recorded
    // assessment, of this exact package, allows a Meta brief within limits that can be applied.
    const gateDeps = metaGateDeps({ workspaceId, userId: userId! });
    const gate = await passMetaGate({
      draft: plan.draft,
      rebuild: regenerationPlan ? null : async () => {
        const again = await loadEvidenceSource(workspaceId, userId!, body.productId!);
        if (!again || Number(again.shop.shop_key) !== snapshotShopKey) return null;
        plan = planFrom(again);
        return plan.draft;
      },
    }, gateDeps);
    if (!gate.ok) return refusalResponse(gate.refusal, { requestId, workspaceId });
    const { pass, draft } = gate;
    const { merchantDescription } = plan;
    const productId = draft.product.shopify_id;
    const { constraints } = pass.policy.result.assessment;
    // A variation reuses the original's audience, which this assessment's limits can rule out: known before any model call.
    if (reusableRecommendations) {
      const reused = applyPolicyConstraints({ constraints, targetCountry: pass.targetCountry, recommendations: reusableRecommendations, assessment: null });
      if (!reused.ok) return refusalResponse({ code: reused.code, problems: ["the reused audience"] }, { requestId, workspaceId });
    }

    // Detect if the media is a video:
    // 1. Check Cloudinary URL path for /video/upload/
    // 2. Fallback to file extension check
    const isVideo = imageUrl
      ? (imageUrl.includes("/video/upload/") || /\.(mp4|mov|webm)(\?|$)/i.test(imageUrl))
      : false;

    console.log("Media analysis:", {
      imageUrl: imageUrl?.slice(0, 80),
      isVideo,
      hasUploadPath: imageUrl?.includes("/upload/")
    });

    // Task 4 (G): the catalogue facts in the prompt are the package's, as captured. The merchant's own notes are shown
    // apart, as context. Sibling products stay in code.
    const settings = {
      brandName,
      audience: targetAudience,
      goal: campaignGoal,
      tone: tonePreference,
      media: isVideo ? "video" as const : imageUrl ? "image" as const : "none" as const,
    };
    // Task 4, the 2026-12-06 decision: catalogue facts stay as the package captured them, while the product's and the
    // store's performance figures (role, new-launch status, order value, top locations and channel, unit cost) are this
    // snapshot's. They are recorded with the version, with the snapshot's identity and time, because shop_insights is
    // overwritten on each recompute. They are never written into the package or its hash.
    const reference = { shopKey: snapshotShopKey, computedAt: insights.computedAt };
    const targeting = reusableRecommendations ? "reused" : "generated";
    const performanceMetrics = packagePerformanceMetrics({ pkg: draft, snapshot, reference, targeting });
    const textContent = renderCopyPrompt(copyPromptInputFromPackage(draft, settings, merchantDescription, performanceMetrics));

    const messageContent: ModelContentBlockParam[] = [];

    // Max base64 size we'll send to Anthropic (4.5 MB leaves headroom under the 5 MB API limit)
    const MAX_BASE64_BYTES = 4_500_000;

    // Helper to fetch an image URL and convert to base64 with automatic resizing
    const fetchImageBase64 = async (url: string) => {
      try {
        let fetchUrl = url;

        // --- Shopify CDN: resize to 1200px wide + force JPEG via query params without breaking file hashes ---
        if (fetchUrl.includes("cdn.shopify.com")) {
          try {
            const parsed = new URL(fetchUrl);
            parsed.searchParams.set("width", "1200");
            parsed.searchParams.set("format", "jpg");
            fetchUrl = parsed.toString();
          } catch {
            fetchUrl = url;
          }
        }

        // --- Cloudinary: add quality + resize transforms ---
        if (fetchUrl.includes("res.cloudinary.com") && fetchUrl.includes("/upload/")) {
          const uploadIdx = fetchUrl.indexOf("/upload/");
          const base = fetchUrl.slice(0, uploadIdx + 8); // includes "/upload/"
          const rest = fetchUrl.slice(uploadIdx + 8);
          // Prepend resize + quality transforms (won't clash with existing transforms)
          fetchUrl = `${base}w_1200,c_limit,q_auto:good,f_jpg/${rest}`;
        }

        console.log("Fetching image for AI (URL):", fetchUrl.slice(0, 120));

        let res = await fetchSafeImage(fetchUrl);
        // If resized CDN URL failed (e.g. 404 or CDN rejection), fallback to the original raw URL
        if (!res.ok && fetchUrl !== url) {
          console.warn(`Resized image URL returned ${res.status} ${res.statusText}, retrying with original URL: ${url}`);
          res = await fetchSafeImage(url);
        }
        if (!res.ok) throw new Error(`Failed to fetch image: ${res.status} ${res.statusText}`);

        const buffer = await res.arrayBuffer();
        let contentType = (res.headers.get("content-type") || "image/jpeg")
          .split(";")[0]
          .trim()
          .toLowerCase();

        // Map common variations
        if (contentType === "image/jpg") contentType = "image/jpeg";

        const supported = ["image/jpeg", "image/png", "image/gif", "image/webp"];

        let imgBuffer: Uint8Array = Buffer.from(buffer);

        // If the CDN returned an unsupported type (like avif, tiff, heic), convert to jpeg with sharp
        if (!supported.includes(contentType)) {
          try {
            console.info(`Converting image from ${contentType} to image/jpeg using sharp...`);
            imgBuffer = await sharp(imgBuffer)
              .resize({ width: 1200, withoutEnlargement: true })
              .jpeg({ quality: 80, mozjpeg: true })
              .toBuffer();
            contentType = "image/jpeg";
          } catch (convErr) {
            console.warn(`Failed to convert image type ${contentType} with sharp:`, convErr);
            return null;
          }
        }

        // Progressive compression: if still over limit, use sharp to shrink until it fits.
        // This guarantees visual analysis always works — we never skip the image.
        const compressionSteps = [
          { width: 1200, quality: 80 },
          { width: 1200, quality: 60 },
          { width: 1000, quality: 50 },
          { width: 800,  quality: 40 },
        ];

        let base64 = Buffer.from(imgBuffer).toString("base64");

        if (base64.length > MAX_BASE64_BYTES) {
          console.info(
            `Image too large (${(base64.length / 1_000_000).toFixed(1)} MB base64). Compressing with sharp...`
          );

          for (const step of compressionSteps) {
            imgBuffer = await sharp(imgBuffer)
              .resize({ width: step.width, withoutEnlargement: true })
              .jpeg({ quality: step.quality, mozjpeg: true })
              .toBuffer();

            base64 = Buffer.from(imgBuffer).toString("base64");
            contentType = "image/jpeg";

            console.info(
              `  → ${step.width}px @ q${step.quality}: ${(base64.length / 1_000_000).toFixed(2)} MB`
            );

            if (base64.length <= MAX_BASE64_BYTES) break;
          }
        }

        return {
          base64,
          mediaType: contentType as "image/jpeg" | "image/png" | "image/gif" | "image/webp"
        };
      } catch (err) {
        console.error("Error fetching image for AI:", err);
        return null;
      }
    };

    // Anthropic API only accepts base64 image blocks, not raw URLs
    if (imageUrl && !isVideo) {
      const imgData = await fetchImageBase64(imageUrl);
      if (imgData) {
        messageContent.push({
          type: "image",
          source: {
            type: "base64",
            media_type: imgData.mediaType as
              | "image/jpeg"
              | "image/png"
              | "image/gif"
              | "image/webp",
            data: imgData.base64,
          }
        });
      }
    } else if (imageUrl && isVideo) {
      // It's a video on Cloudinary. Generate a 10-frame storyboard.
      const storyboardFrames = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90];
      
      const framePromises = storyboardFrames.map(async (percent) => {
        const uploadIdx = imageUrl.indexOf("/upload/");
        if (uploadIdx !== -1) {
          const base = imageUrl.slice(0, uploadIdx + 8); // includes "/upload/"
          const rest = imageUrl.slice(uploadIdx + 8);
          // Replace video extension with .jpg for image output
          const restAsJpg = rest.replace(/\.(mp4|mov|webm|avi)$/i, ".jpg");
          // Insert Cloudinary transformation: start offset percent
          const frameUrl = `${base}so_${percent}p/${restAsJpg}`;
          
          console.log(`Fetching storyboard frame ${percent}%:`, frameUrl);
          
          const imgData = await fetchImageBase64(frameUrl);
          if (imgData) {
            return {
              type: "image" as const,
              source: {
                type: "base64" as const,
                media_type: imgData.mediaType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
                data: imgData.base64,
              }
            };
          }
        }
        return null;
      });

      const resolvedFrames = (await Promise.all(framePromises)).filter(
        (f): f is NonNullable<typeof f> => f !== null
      );
      messageContent.push(...resolvedFrames);
    }

    // The media stays identical across voice variations. Cache it separately
    // from the tone-specific text so later variations can reuse image tokens.
    const lastVisualBlock = messageContent[messageContent.length - 1];
    if (lastVisualBlock?.type === "image") {
      lastVisualBlock.cache_control = { type: "ephemeral" };
    }

    messageContent.push({
      type: "text",
      text: textContent,
      // Write the image/storyboard and prompt prefix on the first request so a
      // validator retry can read it from cache rather than paying to reprocess it.
      cache_control: { type: "ephemeral" },
    });

    // The product the targeting step writes for, and how the copy is checked: the package's product, facts and siblings,
    // and the discounts it confirms apply.
    const productName = draft.product.title;
    const { product: targetProductOverride, snapshot: targetingSnapshot } = targetingInputsFromPackage(draft, snapshot, imageUrl);
    const productShopifyId = String(productId);
    const checkCopy = (copy: CopyFields) => {
      const { errors, mapping } = revalidate(draft, copy);
      return { errors, mapping };
    };

    // ── Step 1: Generate ad copy first ──────────────────────────────────────
    // The copywriter runs alone. Its output includes `angleUsed` — a one-sentence
    // summary of the primary psychological claim the copy leads on. That field
    // is then passed to the hooks engine so the brief's 3 hooks cover genuinely
    // different territory rather than converging on the same gateway angle.
    const copyCall = await callModel("copy", {
      system: COPY_SYSTEM,
      messages: [{ role: "user", content: messageContent }],
    }, modelRun);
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

    // Check if we received text content
    const responseBlock = message.content.find((block) => block.type === "text");
    if (!responseBlock || responseBlock.type !== "text") {
      console.error("Claude returned non-text blocks:", message.content.map((block) => block.type));
      await settleModelAttempt(modelRun, copyCall, "output_invalid");
      return coded("output_invalid", requestId);
    }

    let parsedResponse;
    try {
      let cleaned = responseBlock.text.trim();
      const jsonMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
      if (jsonMatch) {
        cleaned = jsonMatch[1].trim();
      } else {
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        if (start !== -1 && end !== -1 && end > start) {
          cleaned = cleaned.substring(start, end + 1);
        }
      }
      parsedResponse = JSON.parse(cleaned);
    } catch (parseError) {
      // F6: an unparseable answer is definitive. Nothing was saved or charged, so the browser must not poll.
      console.error("JSON Parsing Error:", parseError);
      await settleModelAttempt(modelRun, copyCall, "output_invalid");
      return coded("output_invalid", requestId);
    }

    // Normalize snake_case or variant keys and guarantee a high-converting copywriterNote
    if (parsedResponse.primary_text && !parsedResponse.primaryText) {
      parsedResponse.primaryText = parsedResponse.primary_text;
    }
    const rawNote =
      parsedResponse.copywriterNote ??
      parsedResponse.copywriter_note ??
      parsedResponse.copywriterNotes ??
      parsedResponse.copywriter_notes ??
      "";
    const cleanNote = typeof rawNote === "string" ? rawNote.trim() : "";
    const copywriterNote =
      cleanNote ||
      `Written to catch feed attention, highlight the genuine craftsmanship of ${productName}, and encourage shoppers to visit your store and buy.`;

    parsedResponse.copywriterNote = copywriterNote;
    parsedResponse = normalizeCopyPunctuation(parsedResponse);

    // ─── Code-Side Copy Validator ────────────────────────────────────────────
    // Runs banned-string scan + hallucination check. On failure, fires one
    // targeted retry at temp 0.2 with a specific error message before the
    // credit is deducted — so a failed generation never costs the founder a credit.
    // A package-backed brief is checked against its package (task 4), and each claim is mapped to its facts.
    let copyCheck = checkCopy(parsedResponse);
    let copyValidationErrors = copyCheck.errors;

    if (copyValidationErrors.length > 0) {
      console.warn("[Copy Validator] Initial copy failed validation:", copyValidationErrors);
      await settleModelAttempt(modelRun, copyCall, "claims_unsupported");

      // A model failure on the retry (timeout, unavailable, refusal, truncation) propagates and ends the request with
      // its own code, below (task 3).
      const retryCall = await callModel("copy_retry", {
        system: COPY_SYSTEM,
        messages: [
          { role: "user", content: messageContent },
          {
            role: "assistant",
            content: responseBlock.text,
          },
          {
            role: "user",
            content: `The generated copy failed quality validation with the following issues:\n${copyValidationErrors.map((e) => `- ${e}`).join("\n")}\n\nPlease regenerate the copy strictly fixing each issue. Maintain the same product, same strategic angle — only correct the specific violations listed above.`,
          },
        ],
      }, modelRun);

      const retryBlock = retryCall.message.content.find((b) => b.type === "text");
      if (!retryBlock || retryBlock.type !== "text") {
        await settleModelAttempt(modelRun, retryCall, "output_invalid");
        return coded("output_invalid", requestId);
      }
      let retryParsed;
      try {
        let retryCleaned = retryBlock.text.trim();
        const retryJsonMatch = retryCleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
        if (retryJsonMatch) {
          retryCleaned = retryJsonMatch[1].trim();
        } else {
          const s = retryCleaned.indexOf("{");
          const e = retryCleaned.lastIndexOf("}");
          if (s !== -1 && e !== -1 && e > s) retryCleaned = retryCleaned.substring(s, e + 1);
        }
        retryParsed = JSON.parse(retryCleaned);
      } catch (retryParseErr) {
        console.error("[Copy Validator] Retry JSON parse failed:", retryParseErr);
        await settleModelAttempt(modelRun, retryCall, "output_invalid");
        return coded("output_invalid", requestId);
      }
      if (retryParsed.primary_text && !retryParsed.primaryText) {
        retryParsed.primaryText = retryParsed.primary_text;
      }
      retryParsed.copywriterNote = retryParsed.copywriterNote || copywriterNote;
      retryParsed = normalizeCopyPunctuation(retryParsed);

      copyCheck = checkCopy(retryParsed);
      copyValidationErrors = copyCheck.errors;
      if (copyValidationErrors.length === 0) {
        parsedResponse = retryParsed;
        console.log("[Copy Validator] Retry passed validation.");
      } else {
        // Reject; never deliver known-invalid facts.
        console.error("[Copy Validator Alert] Copy still failed after retry:", copyValidationErrors);
        await settleModelAttempt(modelRun, retryCall, "claims_unsupported");
        return coded("claims_unsupported", requestId);
      }
    }

    // ── Step 2: Generate targeting profile with copy angle as exclusion ──────
    // angleUsed is extracted from the now-validated copy. The hooks engine
    // receives it as an explicit exclusion so its 3 hooks are forced to cover
    // psychological territory the copy has not already claimed.
    const angleUsed: string | null =
      typeof parsedResponse?.angleUsed === "string"
        ? parsedResponse.angleUsed.trim() || null
        : null;

    // A voice change keeps the product and campaign settings. Reuse the saved
    // audience, budget and hooks instead of regenerating the full profile.
    // A package-backed brief checks targeting and hooks against the package's sibling titles (task 4).
    const generated = reusableRecommendations ?? await generateRecommendations(
      targetingSnapshot, undefined, userId, targetProductOverride, angleUsed, modelRun, draft.code_only.sibling_titles,
    );
    // AI-03: never charge for a brief whose AI targeting or hooks fell back to
    // generic defaults. Throws before the commit (the only credit debit).
    if (!reusableRecommendations) assertUsableRecommendations(generated);
    // Phase 4: the product's economics and budget, from the deterministic engine, run and recorded after every AI call
    // above, so no model ever sees or writes a financial figure. Phase 5: then the product's recorded assessment
    // (readiness; for GO and PILOT, where buyers are, which channels sell it and the Meta interests Meta confirmed), so
    // no model chooses a location, a channel or an interest. Neither blocks the brief: when they cannot be made, the
    // snapshot says why and carries no amounts or guidance.
    const economics = await economicsForBrief({ userId: userId!, productId: productShopifyId, testDays: 14 });
    const recommended = await assessmentForBrief({ userId: userId!, productId: productShopifyId, economics });

    // The policy limits, applied to the objects that are saved. A refusal from here on follows the model calls: nothing
    // is saved or charged, and the usage it wasted is logged with its code.
    const targetCountry = recommended.market?.target_country ?? pass.targetCountry;
    const applied = applyPolicyConstraints({ constraints, targetCountry, recommendations: generated, assessment: recommended });
    if (!applied.ok) return refusalResponse({ code: applied.code, problems: ["the generated audience"] }, { requestId, workspaceId, run });
    const { recommendations } = applied;
    const assessment = applied.assessment ?? recommended;
    // The same package, assessed again: a product, answer, authorisation or ruleset can change while the models write.
    // The commit checks once more, under its locks (0071, 0072).
    const confirmed = await confirmPass(pass, { productId, targetCountry }, gateDeps);
    if (!confirmed.ok) return refusalResponse(confirmed.refusal, { requestId, workspaceId, run });

    // Task 4 (E): the package is sealed with the runs just recorded (by ID, never their amounts), after every model call.
    const sealed = sealEvidencePackage(draft, { economics, assessment });
    const generatedAt = new Date().toISOString();
    const context = {
      schemaVersion: 2,
      // When this version was generated. The snapshot's own times are in performanceMetrics.snapshot, never here.
      generatedAt,
      ruleVersion: "prespend-v1",
      // The model that served the copy, and a summary of every step's attempts (task 3; per-attempt rows are in
      // api_usage_log). No copy or product text is in the summary.
      model: message.model,
      generation: generationSummary(modelRun, MODEL_ROUTING_VERSION, PRICE_VERSION),
      brandName, productName, productPrice: targetProductOverride.price ?? undefined, goal: campaignGoal,
      generatedCopy: parsedResponse, selectedCta: parsedResponse.cta,
      aiInsights: recommendations,
      // Bounded evidence (task 9), never the whole store snapshot. The product is the package's: its captured price, and
      // the margin from it.
      storeInsights: boundBriefEvidence(targetingSnapshot, productName, productId),
      gatewayInsight: buildGenerationContext(snapshot, productName, productId).gatewayInsight,
      // The current snapshot's, like the other performance figures.
      isNewLaunch: performanceMetrics.new_launch.value === true,
      // Task 4: the current performance figures this version was written with, and the snapshot they came from.
      performanceMetrics,
      selectedDuration: 14, selectedIntlDuration: 14, selectedStrategyIndex: 1, selectedIntlStrategyIndex: 1,
      productShopifyId,
      economics,
      assessment,
      // Task 4: the package this brief was made from, the facts each claim rests on, and the merchant's own notes
      // (kept with the brief, not in the package, which records only their fingerprint).
      evidencePackage: { sha256: sealed.sha256, schemaVersion: sealed.pkg.schema_version, capturedAt: sealed.pkg.captured_at },
      evidence: { rulesVersion: EVIDENCE_RULES_VERSION, mapping: copyCheck.mapping ?? [] },
      merchantDescription,
      // The policy assessment this brief was written under, its limits and what they changed. Fixed once saved (0072).
      policy: policyRecord(confirmed.pass, applied.changes),
    };
    const violations = validatePolicyConstraints({ constraints, targetCountry, original: generated, saved: context });
    if (violations.length > 0) return refusalResponse({ code: "policy_constraint_violation", problems: violations }, { requestId, workspaceId, run });
    const result = await commitBriefGeneration({
      p_workspace: workspaceId, p_user_id: userId!, p_request_id: requestId, p_request_hash: requestHash,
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
        headline: parsedResponse.headline, primary_text: parsedResponse.primaryText,
        description: parsedResponse.description, cta: parsedResponse.cta, copywriter_note: parsedResponse.copywriterNote,
      },
      p_context: context,
      p_response: {
        ...parsedResponse, angleUsed, aiInsights: recommendations, briefData: context,
        creative_hooks: recommendations.creative_hooks,
        advantage_plus_guidance: recommendations.advantage_plus_guidance,
      },
      p_evidence: { sha256: sealed.sha256, canonical: sealed.canonical },
      p_policy: commitPolicy(confirmed.pass),
    });
    return NextResponse.json(result);
  } catch (error) {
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

    // The commit refused the brief under its locks: the assessment no longer held, or a lock could not be had in time
    // because a sync or a deletion holds the shop's data (0071, 0072). It rolled back: nothing was saved or charged.
    if (error instanceof Error && (error.message === "policy_gate_changed" || error.message === "policy_gate_busy")) {
      return refusalResponse({ code: error.message, problems: ["the commit refused it"] }, { requestId: failureRequestId, workspaceId, run });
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

    if (error instanceof CreativeHookGenerationError) {
      return coded("hooks_unusable", failureRequestId);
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
