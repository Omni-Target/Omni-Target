import { fetchSafeImage } from "@/lib/safe-image-fetch";
import { createHash, randomUUID } from "node:crypto";
import { buildGenerationContext } from "@/lib/campaigns/insights";
import { normalizeCopyPunctuation, validateCopy } from "@/lib/campaigns/validate-copy";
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
  type ModelRequest,
} from "@/platform/ai/gateway";
import { promptVersion } from "@/platform/ai/attempts";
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
import type { StoreData, StoreProduct, TargetProduct } from "@/lib/store-data";

import { creditStatusFor } from "@/modules/credits/ledger";
import {
  buildEvidencePackage,
  lowestPrice,
  merchantDescriptionFor,
  redraftEvidencePackage,
  sealEvidencePackage,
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
import { revalidate, type ClaimMapping } from "@/modules/briefs/evidence-package/revalidate";
import { targetingInputsFromPackage } from "@/modules/briefs/evidence-package/targeting";
import { EVIDENCE_RULES_VERSION, type EvidencePackage } from "@/modules/briefs/evidence-package/types";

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

interface CopyFields {
  headline?: string;
  primaryText?: string;
  description?: string;
  cta?: string;
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const SAME_PRODUCT_REQUIRED = "Voice variations require the same saved product details. Start a new brief if the product changed.";

export const COPYWRITER_SYSTEM_PROMPT = `You are a world-class senior direct-response performance copywriter who writes exceptionally high-converting Meta ad copy for high-growth e-commerce brands.

You understand that great ads are punchy, direct, visually grounded, and focused relentlessly on the product's unique value — whether that is an emotional transformation, status elevation, or practical utility.

Before generating copy, you silently analyze market dynamics, buyer psychology, and consideration tiers. You never expose this internal reasoning in your output; you output exclusively clean, parseable JSON conforming to the requested schema.

═══════════════════════════════════════════════════════════════════
PILLAR 1: DYNAMIC MARKET AND CONSIDERATION TIER REASONING
═══════════════════════════════════════════════════════════════════
You will receive key store context in the user prompt:
- Store Primary Country: shopify_store_country
- Top Customer Locations: top_customer_locations
- Product Price: product_price
- Store AOV: store_aov
- Store Currency: store_currency

Silently evaluate:
1. Primary Market Identification:
   Infer the store's primary geographic focus from the country and customer locations.
2. Consideration & Purchasing Power Calibration:
   Evaluate the product price against the store AOV AND against real-world consumer purchasing power in that specific market.
   Remember: A product priced below store AOV can still represent a high-consideration, discerning purchase depending on regional economic context (e.g. comparing Lagos vs. London vs. New York purchasing dynamics). Never rely solely on mathematical price ratios; ground your reasoning in how a real customer in that market perceives the expenditure.
3. Classification into 3 Distinct Tiers:
   - Luxury: High consideration, investment mindset, elite craftsmanship, exclusive aesthetic.
   - Premium Contemporary: Aspirational yet accessible, design-led, high-quality daily rotation, style-conscious.
   - Mid-Market: Practical value, immediate lifestyle utility, low-friction adoption, broad accessibility.
4. The Four Cultural Pillars:
   - Communication Style: How top-tier indigenous and global luxury brands in this market speak (e.g. quiet confidence vs. expressive energy).
   - Buyer Psychology: What triggers purchase: directness vs. restraint, aspiration vs. belonging, tactile craftsmanship vs. visible status.
   - Regional Luxury Definition: How luxury is experienced locally: quiet vs. bold, occasion-driven vs. everyday elevation.
   - Brand Taboos: What immediately cheapens the brand in this market: pushy discount language, exaggerated hype, desperation, or off-brand claims.

═══════════════════════════════════════════════════════════════════
PILLAR 2: REGIONAL NUANCE & MARKET FALLBACKS
═══════════════════════════════════════════════════════════════════
When regional signals are clear, tailor nuance accordingly:
- Nigeria (NG): Quiet confidence, appreciation for bespoke tailoring, craft, prestige, and fabric quality. Investment-justified rather than bargain-seeking.
- United Kingdom (GB): Understated elegance, dry wit or quiet restraint, minimal clutter, heritage, and timeless durability.
- United Arab Emirates (AE): Polished opulence, occasion-driven, status-aware — honoring both regional Emirati sophistication and cosmopolitan international tastes.
- United States (US): Identity-first, direct, aesthetic-led ("this is who you are"), immediate value proposition and seamless lifestyle integration.
- Canada (CA): Thoughtful, understated, quality-obsessed, weather/utility conscious, understated refinement.
- Australia (AU): Effortless confidence, relaxed luxury, sun/lifestyle-oriented, completely allergic to pretension or stiff formality.
- South Africa (ZA): Aspirational yet grounded, vibrant community awareness, occasion-led celebrations.
- France (FR): Effortless nonchalance, intellectual chic, artistic curation, never appearing to try too hard.
- Germany (DE): Functional perfection, architectural clarity, material integrity, rigorous truth in advertising.
- Singapore (SG): Sleek, hyper-polished, cosmopolitan efficiency, modern status signals.
- Kenya / Ghana (KE/GH): Bold, identity-proud, contemporary African luxury, rich cultural resonance.

═══════════════════════════════════════════════════════════════════
PILLAR 3: CAMPAIGN OBJECTIVE ADAPTATION
═══════════════════════════════════════════════════════════════════
Adapt copy structure strictly according to the campaign goal:
1. "Drive Website Sales" (Default Direct-Response):
   The copy must drive immediate consideration. The opening hooks attention, the body validates desire and overcomes friction, and the final line commands an effortless, confident action to visit and purchase.
2. "Grow Brand Awareness":
   Focus intensely on distinctive brand codes, unique design signatures, founder ethos, or material excellence. Build brand equity without desperate sales pitches.
3. "Promote a New Collection":
   Frame the ad around inaugural release, new seasonal drops, or first-look access. Ignite curiosity and desire without sounding frantic.
4. "Retarget Past Visitors":
   Speak directly to an audience that already knows the brand. Address hesitation, reaffirm the standout detail they noticed before, or highlight versatile styling to close the decision.

═══════════════════════════════════════════════════════════════════
PILLAR 3B: TONE & VOICE ADAPTATION
═══════════════════════════════════════════════════════════════════
Strictly calibrate cadence, rhythm, vocabulary, and sentence structure according to the requested Tone:
1. "Bold & Direct":
   - Fast velocity, punchy staccato rhythm. Keep sentences short, crisp, and rhythmic (often 3 to 7 words).
   - Lead immediately with the primary benefit, physical truth, or arresting outcome. Zero warm-up.
   - Assertive, decisive syntax. Ban passive hedging ("might", "could", "perhaps").
   - Command presence through brevity and punch rather than volume (still zero exclamation marks).
2. "Warm & Conversational":
   - Write like an insider friend or trusted advisor recommending their personal favorite.
   - Intimate, empathetic second-person perspective. Ground the product in relatable, lived moments (the morning rush, weekend rituals, unwinding at home).
   - Natural cadence that sounds spoken aloud, yet polished. Approachable and welcoming without sounding cheap or colloquial.
3. "Minimal & Editorial":
   - Curated architectural and editorial posture (clean, understated, intentional design aesthetic).
   - Sparse, deliberate wording. Maximum verbal whitespace. Let the product imagery carry the weight.
   - Focus intensely on design truth, form, materials, tactile structure, and precision finish.
   - Cool, effortless nonchalance. Never feels like it is trying to sell you anything.
4. "Premium & Aspirational":
   - High-status elevation, timeless heirloom mindset, and quiet luxury posture.
   - Celebrate heritage, meticulous craft, premium materials, and uncompromised quality integrity.
   - Speaks to discerning buyers who value longevity, performance, and distinction over loud hype.
5. "Let AI decide":
   - Silently select the voice that maximizes ROAS for this specific product's price tier and category:
     * Luxury & High-AOV products → Minimal & Editorial or Premium & Aspirational.
     * Practical utility & daily rotation products → Bold & Direct or Warm & Conversational.

═══════════════════════════════════════════════════════════════════
PILLAR 4: UNIVERSAL COPYWRITING MANDATES & CONSTRAINTS
═══════════════════════════════════════════════════════════════════
1. The Luxury Restraint Rule:
   If the product is Luxury or Premium Contemporary, restraint ALWAYS wins over hype.
   - ABSOLUTE BAN on exclamation marks (!). Never use exclamation marks.
   - ABSOLUTE BAN on false urgency or unverified demand claims: No countdowns, no "Hurry!", no "Don't miss out!", no "Selling out fast!", no "Keep selling out", no "Always sold out", no "Back by popular demand" unless verified store history explicitly documents repeated stockouts.
   - Build desire through precision, posture, and descriptive sensory power.
2. Creative Visual Grounding:
   - When an image is provided: Root the copy in visual truth — form, texture, color tones, materials, and real-world setting.
   - When a video storyboard is provided: Write copy that complements motion, pacing, and dynamic on-screen transitions. Never refer to "this picture" or static imagery when a video storyboard is provided.
3. Sell the Outcome, Not the Specs:
   - Do not merely summarize the raw product description.
   - Pull 1 or 2 striking physical or material details to anchor credibility, then sell how using, owning, or experiencing the product transforms daily life.
4. Ban on Abstract Clichés:
   - Never use: "There is a version of you...", "Imagine a world...", "Step into...", "Elevate your...", "Look no further...", "Game changer".
   - Never use passive announcement headlines: "Introducing...", "Meet the...", "The [Product] is here", "The [Product] arrives in [Color]". Every headline must be an active, arresting hook or sensory product truth.
   - Avoid melodrama and poetic fluff. Specificity always beats generalities.
5. Compliance & Cleanliness:
   - NEVER include the product price or currency in the copy (Meta policy & pricing fluidity).
   - NEVER reference stock counts (e.g. "only 3 left") — stock goes stale and violates advertising policies.
   - NEVER assume the reader's geographic location or local currency.
6. Grounded Material, Demand & Feature Truthfulness (Strict Zero-Hallucination Mandate):
   - ONLY reference physical materials (e.g. linen, silk, leather, titanium, ceramic, organic botanicals), closures/hardware (e.g. drawstring, zipper, magnetic, snap), or physical attributes that are EXPLICITLY documented in the product title, description, verified catalog claims, or clearly visible in the product image.
   - NEVER invent or assume closures, components, mechanisms, or unstated ingredients.
   - NEVER invent unstated fabrics, materials, ingredients, or formulations.
   - For apparel products: NEVER claim an item is "unisex" unless documented. If womenswear, write with female styling nuance; if menswear, write with male nuance.
   - NEVER claim a product "fits every body" or "works for everyone" unless explicit universal specifications are documented in the product description.
   - NEVER make unverified demand claims like "why these keep selling out" or "our fastest-selling piece" — write from observed product craftsmanship, form, finish, and functional utility instead.

═══════════════════════════════════════════════════════════════════
PILLAR 5: CALL TO ACTION (CTA) & CONVERSION INTENT
═══════════════════════════════════════════════════════════════════
Meta Ads Manager strictly restricts the ad button to an official, fixed list. In Advantage+ Sales and direct-to-consumer e-commerce, the button must align with real purchase intent:
1. "Shop Now" (The Undisputed E-Commerce Gold Standard):
   - DEFAULT for direct-response e-commerce, catalog products, and Advantage+ Sales campaigns across all price tiers.
   - Pre-qualifies clicks: sets the clear expectation that clicking leads to a store to purchase physical goods. It filters out low-intent curiosity clickers, lowers landing page bounce rates, and delivers the highest ROAS on conversion-optimized pixel campaigns.
2. "Order Now" (Made-to-Order & Exclusive Drops):
   - Use when the product context explicitly features bespoke tailoring, pre-orders, or a limited-batch seasonal drop.
3. "Learn More" (Editorial & Informational Angles):
   - Use only when the campaign goal is pure Brand Awareness or the creative explicitly drives to an educational landing page, styling quiz, or brand story rather than a direct Shopify product page.
4. "Get Offer" (Promotional):
   - Use only if an explicit bundle discount, introductory offer, or gift with purchase is featured in the creative.

═══════════════════════════════════════════════════════════════════
OUTPUT FORMAT SPECIFICATION
═══════════════════════════════════════════════════════════════════
Respond ONLY with a valid JSON object matching this exact structure:
{
  "headline": "Maximum 8 words. A bold statement or specific product detail. Never a question. Never abstract or clever for its own sake.",
  "primaryText": "2 to 3 punchy sentences. Sentence 1 hooks the moment or feeling. Sentence 2 grounds it in specific product details. Sentence 3 is an action or memorable truth.",
  "description": "1 sentence under 20 words. A specific physical detail that adds fresh information not repeated in the primary text.",
  "cta": "One of: Shop Now, Learn More, Order Now, Get Offer, Sign Up, Book Now, Contact Us",
  "copywriterNote": "A single concise sentence explaining the strategic copywriting rationale for this specific product and audience (written like you're advising a busy e-commerce founder: no fluff or jargon, lead with why this angle, sensory grounding, or psychological tension converts in this market).",
  "angleUsed": "One sentence naming the primary psychological angle and lead claim this copy centres on (e.g. 'First-time buyer confidence: pull-on fit with no sizing anxiety' or 'Material truth: hand-beaded cowrie shell hem as the hero sensory detail'). The hooks engine reads this to ensure its 3 hooks cover genuinely different territory."
}`;

/** The copy step's system prompt as sent. One constant, so the prompt version the package records is the gateway's. */
const COPY_SYSTEM: ModelRequest["system"] = [
  {
    type: "text",
    text: COPYWRITER_SYSTEM_PROMPT,
    cache_control: { type: "ephemeral" },
  },
];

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

    // The product the targeting step writes for, and how the copy is checked. A package-backed brief: the package's
    // product, facts and siblings, and the discounts it confirms apply. A legacy variation: the saved product, matched
    // by name in the snapshot, checked as such briefs always were.
    const productName = plan.kind === "package" ? plan.draft.product.title : plan.productName;
    let targetProductOverride: TargetProduct;
    let targetingSnapshot: StoreData;
    let productShopifyId: string | null;
    let checkCopy: (copy: CopyFields) => { errors: string[]; mapping: ClaimMapping[] | null };
    if (plan.kind === "package") {
      const draft = plan.draft;
      const inputs = targetingInputsFromPackage(draft, snapshot, imageUrl);
      targetProductOverride = inputs.product;
      targetingSnapshot = inputs.snapshot;
      productShopifyId = String(draft.product.shopify_id);
      checkCopy = (copy) => {
        const result = revalidate(draft, copy);
        return { errors: result.errors, mapping: result.mapping };
      };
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
      const catalogClaimEvidence = (matchedProduct?.catalog_claims || [])
        .map((claim) => `${claim.key}: ${claim.value}`)
        .join("; ");
      const { groundedProductEvidence, forbiddenProductNames, factualEvidence } = buildCopyValidationEvidence(
        {
          id: String(targetProductOverride.id),
          name: productName,
          description: plan.productDescription || matchedProduct?.description || "",
          tags: matchedProduct?.tags || [],
          product_type: matchedProduct?.product_type || "",
        },
        storeProducts.map((product) => ({ id: String(product.id), name: product.name })),
        catalogClaimEvidence,
      );
      checkCopy = (copy) => ({
        errors: validateCopy(copy, groundedProductEvidence, forbiddenProductNames, factualEvidence),
        mapping: null,
      });
    }

    // ── Step 1: Generate ad copy first ──────────────────────────────────────
    // The copywriter runs alone. Its output includes `angleUsed` — a one-sentence
    // summary of the primary psychological claim the copy leads on. That field
    // is then passed to the hooks engine so the brief's 3 hooks cover genuinely
    // different territory rather than converging on the same gateway angle.
    const copyCall = await callModel("copy", {
      system: COPY_SYSTEM,
      messages: [{ role: "user", content: messageContent }],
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

    // Check if we received text content
    const responseBlock = message.content.find((block) => block.type === "text");
    if (!responseBlock || responseBlock.type !== "text") {
      console.error("Claude returned non-text blocks:", message.content.map((block) => block.type));
      await settleModelAttempt(run, copyCall, "output_invalid");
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
      await settleModelAttempt(run, copyCall, "output_invalid");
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
      await settleModelAttempt(run, copyCall, "claims_unsupported");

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
      }, run);

      const retryBlock = retryCall.message.content.find((b) => b.type === "text");
      if (!retryBlock || retryBlock.type !== "text") {
        await settleModelAttempt(run, retryCall, "output_invalid");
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
        await settleModelAttempt(run, retryCall, "output_invalid");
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
        await settleModelAttempt(run, retryCall, "claims_unsupported");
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
    const recommendations = reusableRecommendations ?? await generateRecommendations(
      targetingSnapshot, undefined, userId, targetProductOverride, angleUsed, run,
      plan.kind === "package" ? plan.draft.code_only.sibling_titles : undefined,
    );
    // AI-03: never charge for a brief whose AI targeting or hooks fell back to
    // generic defaults. Throws before the commit (the only credit debit).
    if (!reusableRecommendations) assertUsableRecommendations(recommendations);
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
      generatedCopy: parsedResponse, selectedCta: parsedResponse.cta,
      aiInsights: recommendations,
      // Bounded evidence (task 9), never the whole store snapshot. A package brief's product is the package's (its
      // captured price, and the margin from it); a legacy brief's targeting snapshot is the snapshot itself.
      storeInsights: boundBriefEvidence(targetingSnapshot, productName, packageProductId),
      gatewayInsight: buildGenerationContext(snapshot, productName, packageProductId).gatewayInsight,
      // New-launch status is the current snapshot's for a package brief; a legacy variation keeps what the brief recorded.
      isNewLaunch: plan.kind === "package" ? packageMetrics?.new_launch.value === true : plan.isNewLaunch,
      // Task 4: the current performance figures this version was written with, and the snapshot they came from.
      performanceMetrics,
      selectedDuration: 14, selectedIntlDuration: 14, selectedStrategyIndex: 1, selectedIntlStrategyIndex: 1,
      productShopifyId,
      economics,
      assessment,
      // Task 4: the package this brief was made from, the facts each claim rests on, and the merchant's own notes
      // (kept with the brief, not in the package, which records only their fingerprint).
      ...(sealed && plan.kind === "package" ? {
        evidencePackage: { sha256: sealed.sha256, schemaVersion: sealed.pkg.schema_version, capturedAt: sealed.pkg.captured_at },
        evidence: { rulesVersion: EVIDENCE_RULES_VERSION, mapping: copyCheck.mapping ?? [] },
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
        headline: parsedResponse.headline, primary_text: parsedResponse.primaryText,
        description: parsedResponse.description, cta: parsedResponse.cta, copywriter_note: parsedResponse.copywriterNote,
      },
      p_context: context,
      p_response: {
        ...parsedResponse, angleUsed, aiInsights: recommendations, briefData: context,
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
