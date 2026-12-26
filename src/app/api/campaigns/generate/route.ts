import { fetchSafeImage } from "@/lib/safe-image-fetch";
import { createHash, randomUUID } from "node:crypto";
import { buildGenerationContext } from "@/lib/campaigns/insights";
import { copyWordingErrors, normalizeCopyPunctuation } from "@/lib/campaigns/validate-copy";
import { buildCopyValidationEvidence } from "@/lib/campaigns/copy-evidence";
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
  type ModelContentBlockParam,
  type RefusedClaim,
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
  generateCreativeHooksOnly,
  generateRecommendations,
} from "@/lib/insights-engine";
import type { MetaRecommendations } from "@/lib/insights-engine";
import { TargetingGenerationError, assertUsableRecommendations } from "@/lib/campaigns/generation-guard";
import { assessmentForBrief } from "@/modules/intelligence/assessment-service";
import { checkReusedHooks, reusableRecommendationsFromVersions } from "@/lib/campaigns/reuse-insights";
import { canonicalRegenerationProduct } from "@/lib/campaigns/regeneration-product";
import type { StoreData, StoreProduct, TargetProduct } from "@/lib/store-data";

import { creditStatusFor } from "@/modules/credits/ledger";
import {
  buildEvidencePackage,
  lowestPrice,
  merchantDescriptionFor,
  redraftEvidencePackage,
  sealEvidencePackage,
  type EvidenceSource,
} from "@/modules/briefs/evidence-package/build";
import { canonicalString, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import {
  legacyPerformanceMetrics,
  packagePerformanceMetrics,
  type PackagePerformanceMetrics,
  type PerformanceMetrics,
} from "@/modules/briefs/evidence-package/performance-metrics";
import {
  copyPromptInputFromLegacyBrief,
  copyPromptInputFromPackage,
  renderCopyPrompt,
  type CopyPromptInput,
} from "@/modules/briefs/evidence-package/prompt";
import { parseGenerateRequest } from "@/modules/briefs/evidence-package/request";
import { loadEvidenceSource, loadStoredEvidencePackage } from "@/modules/briefs/evidence-package/repository";
import { claimEvidenceFromPackage, claimEvidenceFromSnapshot, claimRecord } from "@/modules/briefs/evidence-package/claim-evidence";
import { validatorInputs } from "@/modules/briefs/evidence-package/revalidate";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { EVIDENCE_RULES_VERSION, type EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { eligibleCtas, LEGACY_CTAS } from "@/modules/briefs/evidence-package/cta-eligibility";
import { TEXT_COUNT_RULES_VERSION } from "@/modules/creative/counting";
import { CTA_MAP_VERSION } from "@/modules/creative/cta";
import { copyContract, type CopyOutput } from "@/modules/creative/output-schema";
import { copyLimitErrors, ruleIds } from "@/modules/creative/structure";
import {
  checkClaims, claimMessage, claimRuleIds, copyClaimTexts, hookClaimTexts, refusal, type ClaimEvidence, type UnsupportedClaim,
} from "@/modules/creative/claims";
import { META_API_VERSION } from "@/lib/meta-api";
import { TIMING_TEMPLATE_VERSION, timingFromOrders } from "@/lib/recommendation-evidence";

// Credit-gating: check balance before generation

export const runtime = "nodejs";
export const maxDuration = 180;

/**
 * What a brief is generated from (Phase 6, task 4). A new brief, and a variation of one, is built from its evidence
 * package: the product the server found in the actor's own workspace by its Shopify ID, never what the browser says
 * about it. A variation of a brief saved before packages keeps the name-based path it was made with, from the saved
 * brief and the server's snapshot.
 */
type GenerationPlan =
  | { kind: "package"; draft: EvidencePackage; merchantDescription: string | null }
  | { kind: "legacy"; productName: string; productDescription: string; productPrice: string | null; isNewLaunch: boolean };

/** A variation's saved product fields, committed exactly as saved (the commit compares them with the campaign's). */
interface SavedProduct {
  product_name: string;
  product_description: string | null;
  product_price: string | null;
  campaign_goal: string | null;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SAME_PRODUCT_REQUIRED = "Voice variations require the same saved product details. Start a new brief if the product changed.";

const HOOKS_STYLE_MESSAGE = "The creative hooks did not meet the writing rules. Please retry. No credit was charged.";

/** A coded failure before the commit: nothing was saved or charged, so the browser stops waiting (task 3). */
function coded(code: FailureCode, requestId: string | null, message?: string, claims?: readonly RefusedClaim[]) {
  return NextResponse.json(failureBody(code, requestId, message, claims), { status: failureStatus(code) });
}

/** The brief says something the store's data does not support (task 6): which claims, and what would support them. */
function claimsRefused(unsupported: readonly UnsupportedClaim[], requestId: string | null) {
  const { message, claims } = refusal(unsupported, "Please retry, or add the fact to the product in Shopify. No credit was charged.");
  return coded("claims_unsupported", requestId, message, claims);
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
    const requestInput: Partial<typeof body> = { ...body };
    delete requestInput.requestId;
    const requestHash = createHash("sha256").update(JSON.stringify(requestInput)).digest("hex");
    const receipt = await getGenerationReceipt(tenant, requestId, requestHash);
    if (receipt) return NextResponse.json(receipt);

    const isRegeneration = body.isRegeneration === true;
    const brandName = body.brandName;
    const targetAudience = body.targetAudience ?? "Broad";
    const tonePreference = body.tonePreference ?? "Let AI decide";
    const platform = body.platform ?? null;
    const imageUrl = body.imageUrl ?? null;
    let campaignGoal = body.campaignGoal ?? "Drive Website Sales";
    const versionInputs = { copySystemPrompt: promptVersion(COPY_SYSTEM), modelRouting: MODEL_ROUTING_VERSION };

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
      if (packageSha) {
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
        regenerationPlan = { kind: "package", draft: redraftEvidencePackage(stored, versionInputs), merchantDescription: notes };
      } else {
        regenerationPlan = {
          kind: "legacy",
          productName: campaign.product_name,
          productDescription: campaign.product_description ?? "",
          productPrice: campaign.product_price ?? null,
          isNewLaunch: originalBrief.isNewLaunch === true,
        };
      }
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
    const run = startGenerationRun({ requestId, workspaceId, userId: userId ?? null, budgetMs: MODEL_BUDGET_MS.brief, startedAt });

    // The snapshot is used only when it is of the package's shop: calculated values never mix two shops.
    const packageShop = source ? Number(source.shop.shop_key) : regenerationPlan?.kind === "package" ? regenerationPlan.draft.shop.shop_key : insights.shopKey;
    const snapshotShopKey = insights.shopKey !== null && insights.shopKey === packageShop ? insights.shopKey : null;
    const snapshot: StoreData | null = snapshotShopKey !== null ? insights.data : null;
    if (snapshotShopKey === null || !snapshot) {
      return NextResponse.json({ error: "Sync your Shopify store before generating a brief.", charged: false, requestId }, { status: 409 });
    }

    let plan: GenerationPlan;
    if (regenerationPlan) {
      plan = regenerationPlan;
    } else if (source) {
      const merchantDescription = merchantDescriptionFor(body.merchantDescription, source);
      plan = {
        kind: "package",
        draft: buildEvidencePackage({ source, snapshot, capturedAt: new Date().toISOString(), merchantDescription, versions: versionInputs }),
        merchantDescription,
      };
    } else {
      return coded("product_not_found", requestId);
    }

    // Task 5 (I4): the buttons this product qualifies for now, decided before the model is called. The model can answer
    // with no other. A variation keeps its package's facts, so the mirror is read again for this alone: what was on sale,
    // published or discounted when the package was captured says nothing about today.
    // Offers and store policies are checked against the same reading (task 6): without it, the brief may state neither.
    let ctas = LEGACY_CTAS;
    let current: EvidenceSource | null = source;
    if (plan.kind === "package") {
      current ??= await loadEvidenceSource(workspaceId, userId!, plan.draft.product.shopify_id).catch((error) => {
        console.warn("[Current mirror] It could not be read; offering Learn More only, and no offer or policy claim:", error);
        return null;
      });
      ctas = eligibleCtas({ pkg: plan.draft, source: current, now: new Date() });
    }
    const copyOutput = copyContract(ctas);
    if (plan.kind === "package") {
      // The package names the prompt as the gateway records it: the system prompt with this request's response schema.
      plan = { ...plan, draft: redraftEvidencePackage(plan.draft, { ...versionInputs, copySystemPrompt: promptVersion(COPY_SYSTEM, copyOutput.schema) }) };
    }
    console.log("Selected platform:", platform);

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

    // Task 4 (G): the catalogue facts in the prompt are the package's, as captured (a legacy variation's: the saved
    // brief's and the server snapshot's). The merchant's own notes are shown apart, as context. Sibling products stay in code.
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
    let packageMetrics: PackagePerformanceMetrics | null = null;
    let copyInput: CopyPromptInput;
    if (plan.kind === "package") {
      packageMetrics = packagePerformanceMetrics({ pkg: plan.draft, snapshot, reference, targeting });
      copyInput = copyPromptInputFromPackage(plan.draft, settings, plan.merchantDescription, packageMetrics);
    } else {
      copyInput = copyPromptInputFromLegacyBrief({ snapshot, saved: plan, settings });
    }
    const performanceMetrics: PerformanceMetrics = packageMetrics ?? legacyPerformanceMetrics({ snapshot, reference, targeting });
    const textContent = renderCopyPrompt(copyInput);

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

    // The product the targeting step writes for, and what the brief's claims are checked against (task 6), judged anew at
    // each check because an offer can end while the brief is being written. A package-backed brief: the package's product,
    // facts and siblings, with offers and policies from the mirror as read above. A legacy variation: the saved product,
    // matched by name in the snapshot; its claims rest on the snapshot's own description and catalogue claims.
    const productName = plan.kind === "package" ? plan.draft.product.title : plan.productName;
    let targetProductOverride: TargetProduct;
    let targetingSnapshot: StoreData;
    let productShopifyId: string | null;
    let evidenceAt: (now: Date) => ClaimEvidence;
    let forbiddenProductNames: string[];
    if (plan.kind === "package") {
      const draft = plan.draft;
      const inputs = targetingInputsFromPackage(draft, snapshot, imageUrl);
      targetProductOverride = inputs.product;
      targetingSnapshot = inputs.snapshot;
      productShopifyId = String(draft.product.shopify_id);
      forbiddenProductNames = validatorInputs(draft).forbiddenProductNames;
      evidenceAt = (now) => claimEvidenceFromPackage(draft, current, now);
    } else {
      const storeProducts = (snapshot.products || []) as StoreProduct[];
      const matchedProduct = storeProducts.find(
        (p) =>
          p.name.trim().toLowerCase() === productName.trim().toLowerCase() ||
          (p.id && String(p.id) === String(productName))
      );
      const parsedPrice =
        parseFloat(String(plan.productPrice || "0").replace(/[^0-9.]/g, "")) ||
        matchedProduct?.price ||
        Math.round(snapshot.orders?.average_order_value || 50);
      targetProductOverride = {
        ...(matchedProduct || {}),
        id: matchedProduct?.id || "selected-product",
        name: productName,
        description: plan.productDescription || matchedProduct?.description || "",
        price: parsedPrice,
        units_sold: matchedProduct?.units_sold || 0,
        revenue: matchedProduct?.revenue || 0,
        in_stock: matchedProduct?.in_stock ?? true,
        collection: matchedProduct?.collection || matchedProduct?.product_type || "",
        image_url: imageUrl || matchedProduct?.image_url || "",
        should_advertise: true,
        tags: matchedProduct?.tags && matchedProduct.tags.length > 0 ? matchedProduct.tags : [],
        product_type: matchedProduct?.product_type || matchedProduct?.collection || "",
        has_partial_stock: matchedProduct?.has_partial_stock ?? false,
        in_stock_variant_count: matchedProduct?.in_stock_variant_count || 1,
        total_variant_count: matchedProduct?.total_variant_count || 1,
      };
      targetingSnapshot = snapshot;
      productShopifyId = matchedProduct?.id ?? null;
      ({ forbiddenProductNames } = buildCopyValidationEvidence(
        {
          id: String(targetProductOverride.id),
          name: productName,
          description: plan.productDescription || matchedProduct?.description || "",
          tags: matchedProduct?.tags || [],
          product_type: matchedProduct?.product_type || "",
        },
        storeProducts.map((product) => ({ id: String(product.id), name: product.name })),
      ));
      const evidence = claimEvidenceFromSnapshot({
        title: productName,
        description: matchedProduct?.description,
        catalogClaims: matchedProduct?.catalog_claims,
        siblingTitles: storeProducts.filter((product) => product !== matchedProduct).map((product) => product.name),
      });
      evidenceAt = () => evidence;
    }

    // ── Step 1: Generate ad copy first ──────────────────────────────────────
    // The copywriter runs alone. Its output includes `angleUsed` — a one-sentence
    // summary of the primary psychological claim the copy leads on. That field
    // is then passed to the hooks engine so the brief's 3 hooks cover genuinely
    // different territory rather than converging on the same gateway angle.
    const copyCall = await callModel("copy", {
      system: COPY_SYSTEM,
      messages: [{ role: "user", content: messageContent }],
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

    // ─── Code-Side Copy Validator ────────────────────────────────────────────
    // The gateway has checked the answer's shape. Code checks what the copy and the writer's note claim (task 6), the banned
    // wording, then the approved text limits (task 5, I3). On failure one retry names every problem; if the copy still
    // fails, the request ends before the credit is deducted, so a failed generation never costs the founder a credit. Text
    // is never cut to fit, and a missing note stays missing.
    const review = (answer: CopyOutput) => {
      const copy = normalizeCopyPunctuation(answer);
      const claims = checkClaims(copyClaimTexts(copy), evidenceAt(new Date()));
      const wording = copyWordingErrors(copy, forbiddenProductNames);
      const limits = copyLimitErrors(copy);
      const failedRuleIds = [...claimRuleIds(claims), ...(wording.length ? ["copy_wording"] : []), ...ruleIds(limits)];
      return {
        copy,
        unsupported: claims.unsupported,
        errors: [...claims.unsupported.map(claimMessage), ...wording, ...limits.map((rule) => rule.message)],
        outcome: claims.unsupported.length ? "claims_unsupported" as const : failedRuleIds.length ? "style_rules_failed" as const : null,
        failedRuleIds: failedRuleIds.length ? failedRuleIds : null,
      };
    };
    let reviewed = review(copyCall.output);

    if (reviewed.outcome) {
      console.warn("[Copy Validator] Initial copy failed validation:", reviewed.errors);
      await settleModelAttempt(run, copyCall, reviewed.outcome, reviewed.failedRuleIds);

      // A model failure on the retry (timeout, unavailable, refusal, truncation, unusable answer) propagates and ends the
      // request with its own code, below (task 3).
      const retryCall = await callModel("copy_retry", {
        system: COPY_SYSTEM,
        messages: [
          { role: "user", content: messageContent },
          { role: "assistant", content: JSON.stringify(copyCall.output) },
          {
            role: "user",
            content: `The generated copy failed quality validation with the following issues:\n${reviewed.errors.map((e) => `- ${e}`).join("\n")}\n\nPlease regenerate the copy strictly fixing each issue. Maintain the same product, same strategic angle — only correct the specific violations listed above.`,
          },
        ],
        output: copyOutput,
      }, run);

      reviewed = review(retryCall.output);
      if (reviewed.outcome) {
        // Reject; never deliver copy known to be unsupported or over a limit.
        console.error("[Copy Validator Alert] Copy still failed after retry:", reviewed.errors);
        await settleModelAttempt(run, retryCall, reviewed.outcome, reviewed.failedRuleIds);
        return reviewed.unsupported.length ? claimsRefused(reviewed.unsupported, requestId) : coded(reviewed.outcome, requestId);
      }
      console.log("[Copy Validator] Retry passed validation.");
    }
    const finalCopy = reviewed.copy;

    // ── Step 2: Generate targeting profile with copy angle as exclusion ──────
    // angleUsed is extracted from the now-validated copy. The hooks engine
    // receives it as an explicit exclusion so its 3 hooks are forced to cover
    // psychological territory the copy has not already claimed.
    const angleUsed = finalCopy.angleUsed.trim();

    // A voice change keeps the product and campaign settings. Reuse the saved
    // audience, budget and usable hooks instead of regenerating the full profile.
    // A package-backed brief checks targeting and hooks against the package's sibling titles (task 4).
    // Launch timing is code's (task 5), so a reused profile gets today's, from the version recorded with this brief.
    const siblingTitles = plan.kind === "package" ? plan.draft.code_only.sibling_titles : undefined;
    let recommendations: MetaRecommendations;
    if (reusableRecommendations) {
      recommendations = { ...reusableRecommendations, timing: timingFromOrders(targetingSnapshot) };
      // Saved hooks may be older than the rules this version records, so they are held to them first (task 5), and to the
      // evidence as it is now (task 6). Hooks that break one get the one hooks recovery a new brief gets, and the audience
      // and budget stay as saved. If that fails too it throws, and the request ends before the commit. The saved version
      // itself is never changed.
      const reused = checkReusedHooks(reusableRecommendations.creative_hooks, evidenceAt(new Date()));
      if (reused.hooks) {
        recommendations.creative_hooks = reused.hooks;
      } else {
        console.warn("[Creative Hooks] Saved hooks do not meet the current rules; generating them once:", reused.broken);
        recommendations.creative_hooks = await generateCreativeHooksOnly(
          targetingSnapshot, targetProductOverride, angleUsed, userId, run, siblingTitles, evidenceAt(new Date()),
        );
        recommendations.creative_hooks_status = "generated";
      }
    } else {
      recommendations = await generateRecommendations(
        targetingSnapshot, undefined, userId, targetProductOverride, angleUsed, run, siblingTitles, evidenceAt(new Date()),
      );
    }
    // AI-03: never charge for a brief whose AI targeting or hooks fell back to
    // generic defaults. Throws before the commit (the only credit debit).
    if (!reusableRecommendations) assertUsableRecommendations(recommendations);
    // Task 6: the last check, on everything the brief will show, against the evidence as it is now. An offer may have ended
    // since the copy passed. What it returns is what the brief records: each claim, and the facts it rests on.
    const checkedAt = new Date();
    const claimEvidence = evidenceAt(checkedAt);
    const claims = checkClaims([...copyClaimTexts(finalCopy), ...hookClaimTexts(recommendations.creative_hooks)], claimEvidence);
    if (claims.unsupported.length) {
      console.warn("[Claims] The finished brief no longer passes:", claimRuleIds(claims));
      return claimsRefused(claims.unsupported, requestId);
    }
    // Phase 4: the product's economics and budget, from the deterministic engine, run and recorded after every AI call
    // above, so no model ever sees or writes a financial figure. Phase 5: then the product's recorded assessment
    // (readiness; for GO and PILOT, where buyers are, which channels sell it and the Meta interests Meta confirmed), so
    // no model chooses a location, a channel or an interest. Neither blocks the brief: when they cannot be made, the
    // snapshot says why and carries no amounts or guidance.
    const economics = await economicsForBrief({ userId: userId!, productId: productShopifyId, testDays: 14 });
    const assessment = await assessmentForBrief({ userId: userId!, productId: productShopifyId, economics });
    // Task 4 (E): the package is sealed with the runs just recorded (by ID, never their amounts), after every model call.
    const sealed = plan.kind === "package" ? sealEvidencePackage(plan.draft, { economics, assessment }) : null;
    const packageProductId = plan.kind === "package" ? plan.draft.product.shopify_id : null;
    const generatedAt = new Date().toISOString();
    const context = {
      schemaVersion: 2,
      // When this version was generated. The snapshot's own times are in performanceMetrics.snapshot, never here.
      generatedAt,
      ruleVersion: "prespend-v1",
      // The model that served the copy, and a summary of every step's attempts (task 3; per-attempt rows are in
      // api_usage_log). No copy or product text is in the summary.
      model: message.model,
      generation: generationSummary(run, MODEL_ROUTING_VERSION, PRICE_VERSION),
      brandName, productName, productPrice: targetProductOverride.price ?? undefined, goal: campaignGoal,
      generatedCopy: finalCopy, selectedCta: finalCopy.cta,
      aiInsights: recommendations,
      // Bounded evidence (task 9), never the whole store snapshot. A package brief's product is the package's (its
      // captured price, and the margin from it); a legacy brief's targeting snapshot is the snapshot itself.
      storeInsights: boundBriefEvidence(targetingSnapshot, productName, packageProductId),
      gatewayInsight: buildGenerationContext(snapshot, productName, packageProductId).gatewayInsight,
      // New-launch status is the current snapshot's for a package brief; a legacy variation keeps what the brief recorded.
      isNewLaunch: plan.kind === "package" ? packageMetrics?.new_launch.value === true : plan.isNewLaunch,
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
      // Task 6: the claim rules this version was checked under, and what each claim rests on.
      evidence: { ...(plan.kind === "package" ? { rulesVersion: EVIDENCE_RULES_VERSION } : {}), ...claimRecord(claims, claimEvidence, current, checkedAt) },
      // Task 4: the package this brief was made from, and the merchant's own notes (kept with the brief, not in the
      // package, which records only their fingerprint).
      ...(sealed && plan.kind === "package" ? {
        evidencePackage: { sha256: sealed.sha256, schemaVersion: sealed.pkg.schema_version, capturedAt: sealed.pkg.captured_at },
        merchantDescription: plan.merchantDescription,
      } : {}),
    };
    const result = await commitBriefGeneration({
      p_workspace: workspaceId, p_user_id: userId!, p_request_id: requestId, p_request_hash: requestHash,
      p_campaign_id: isRegeneration ? body.campaignId! : null,
      p_campaign: {
        brand_name: brandName,
        product_name: saved ? saved.product_name : productName,
        product_description: saved
          ? saved.product_description
          : plan.kind === "package" ? plan.draft.facts.find((f) => f.kind === "description")?.text ?? "" : plan.productDescription,
        target_audience: targetAudience,
        campaign_goal: saved ? saved.campaign_goal : campaignGoal,
        tone_preference: tonePreference,
        platform, media_url: body.mediaUrl ?? imageUrl ?? null,
        product_price: saved ? saved.product_price : plan.kind === "package" ? lowestPrice(plan.draft) : plan.productPrice,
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
      p_evidence: sealed ? { sha256: sealed.sha256, canonical: sealed.canonical } : null,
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

    // The commit could not get a lock in time: a sync or a deletion holds the shop's data (OT-ONEOFF-01, migration 0071).
    // It rolled back, so nothing was saved or charged. The model calls it wasted are in api_usage_log under this request.
    if (error instanceof Error && error.message === "policy_gate_busy") {
      console.warn("[policy_gate_busy] brief not saved after generation", { requestId: failureRequestId });
      const busy = coded("policy_gate_busy", failureRequestId);
      busy.headers.set("Retry-After", "5");
      return busy;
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
      if (error.claims.length) return claimsRefused(error.claims, failureRequestId);
      return coded(error.code, failureRequestId, error.code === "style_rules_failed" ? HOOKS_STYLE_MESSAGE : undefined);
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
