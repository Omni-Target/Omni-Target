import { pricePosition, renderDecisions, type Decision } from "@/lib/campaigns/brief-context";
import { getChannelBehavioralGuidance, getGeographicBuyingDynamics } from "@/lib/campaigns/qualitative-guidance";
import { saleablePrices } from "./build";
import type { PackagePerformanceMetrics } from "./performance-metrics";
import type { EvidencePackage } from "./types";

/**
 * The copy step's user message (Phase 6, task 4). For a package-backed brief the catalogue facts in it (title,
 * description, price, tags, claims, variants, the store's country and currency, marketing history) come from the evidence
 * package, as captured; the performance figures (the product's role and new-launch status, the store's average order
 * value, top locations and top channel) come from the store's current snapshot, as recorded with the brief version
 * (performance-metrics.ts).
 * The merchant's own notes for the brief are shown under their own label, as another thing the merchant says about the
 * product. What Omnitarget's engines decided (economics, readiness, market) follows, for judgement only. Sibling products
 * never appear: they stay in code. Nothing is described as verified: catalogue data is the merchant's Shopify
 * data, and the gateway class and new-launch status are Omnitarget's calculations.
 */
export interface CopyPromptInput {
  brandName: string;
  productTitle: string;
  description: string;
  merchantDescription: string | null;
  /** The recorded economics and assessment, in words (lib/campaigns/brief-context.ts). */
  decisions: readonly Decision[] | null;
  /** A word in the title that no brief may state; empty when there is none. */
  nameRule: string;
  /** What Meta's rules ask of this product's ad; empty or absent when they ask nothing. */
  metaRules?: string;
  /** The workspace's brand voice, as instructions. */
  voiceRules?: string;
  tags: string[];
  /** "key: value" per catalogue claim. */
  catalogueClaims: string[];
  storeCountry: string | null;
  topLocations: Array<{ city?: string; province?: string; country?: string; percentage?: number }>;
  /** The product's published price: the only amount in the prompt. The copywriter judges from it how big a purchase this is. */
  price: string | null;
  /** The price beside the store's usual order, in words. */
  pricePosition: string;
  currency: string;
  audience: string;
  goal: string;
  tone: string;
  variants: string | null;
  channelGuidance: string;
  geographicGuidance: string;
  media: "image" | "video" | "none";
  gateway: { value: string | null; velocityAboveMedian: boolean; repeatRateAboveTenPercent: boolean };
  newLaunch: boolean;
}

export interface BriefSettings {
  brandName: string;
  audience: string;
  goal: string;
  tone: string;
  media: "image" | "video" | "none";
  decisions: readonly Decision[] | null;
  nameRule: string;
  metaRules?: string;
  /** The workspace's brand voice, as instructions. */
  voiceRules?: string;
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

/**
 * The package keeps the shop's country as Shopify gives it, an ISO code ("NG"); the prompt shows its name ("Nigeria"),
 * as briefs before task 4 did. The country helpers compare codes and names alike, so only the wording depends on this.
 */
function countryName(code: string | null): string | null {
  if (!code) return null;
  if (!/^[A-Za-z]{2}$/.test(code)) return code;
  try {
    return regionNames.of(code.toUpperCase()) ?? code;
  } catch {
    return code;
  }
}

/**
 * The prompt input for a package-backed brief: the package's catalogue facts as captured, the current performance figures
 * from `metrics`, and the merchant's notes apart. The package's own calculated values are not read: they describe the
 * store when the package was captured, and a variation made later must not be told the product's old role.
 */
export function copyPromptInputFromPackage(
  pkg: EvidencePackage,
  settings: BriefSettings,
  merchantDescription: string | null,
  metrics: PackagePerformanceMetrics,
): CopyPromptInput {
  const facts = pkg.facts;
  const currency = pkg.context.currency.value || "USD";
  const variantFacts = facts.filter((f) => f.kind === "variant");
  // Saleable variants only: an unavailable variant's price is never stated as the product's.
  const prices = saleablePrices(pkg);
  const price = prices.length ? (prices[0] === prices[prices.length - 1] ? prices[0] : `${prices[0]}–${prices[prices.length - 1]}`) : null;
  const named = variantFacts.filter((f) => f.text && f.text !== "Default Title");
  const variants = named.length
    ? named.map((f) => `${f.text}${f.data?.available_for_sale === false ? " (not available for sale)" : ""}`).join(", ")
    : null;
  const topLocations = metrics.store.top_locations;
  const channel = metrics.store.top_channel;
  return {
    brandName: settings.brandName,
    productTitle: pkg.product.title,
    description: facts.find((f) => f.kind === "description")?.text ?? "",
    merchantDescription,
    decisions: settings.decisions,
    nameRule: settings.nameRule,
    metaRules: settings.metaRules,
    voiceRules: settings.voiceRules,
    tags: pkg.context.tags.value,
    catalogueClaims: facts.filter((f) => f.kind === "catalogue_claim").map((f) => `${f.key}: ${f.text}`),
    storeCountry: countryName(pkg.context.store_country.value),
    topLocations,
    price: price ? `${price} ${currency}` : null,
    pricePosition: pricePosition(prices.length ? Number(prices[0]) : null, metrics.store.average_order_value),
    currency,
    audience: settings.audience,
    goal: settings.goal,
    tone: settings.tone,
    variants,
    channelGuidance: getChannelBehavioralGuidance(channel?.channel, channel?.percentage),
    geographicGuidance: getGeographicBuyingDynamics(pkg.context.store_country.value, currency, topLocations),
    media: settings.media,
    gateway: {
      value: metrics.role.value,
      velocityAboveMedian: (metrics.product?.order_velocity ?? 0) > (metrics.product?.median_velocity ?? 0),
      repeatRateAboveTenPercent: (metrics.product?.repeat_purchase_rate ?? 0) > 0.1,
    },
    newLaunch: metrics.new_launch.value === true,
  };
}

/** Beside a photo or a video: what the ad shows is creative context, never proof of a claim. */
const MERCHANT_WORDS_ONLY =
  "State a material, closure or feature only when the merchant's own words give it: the title, the Shopify description, the catalogue claims, the variants or the notes.";

export function renderCopyPrompt(input: CopyPromptInput): string {
  const locations = input.topLocations.length
    ? input.topLocations.map((l) => `${l.city || l.province || ""}${l.country ? ` (${l.country})` : ""}`).filter(Boolean).join(", ")
    : "Unknown";
  const context = `Generate Meta ad copy for:

Brand: ${input.brandName}
Product: ${input.productTitle}
Shopify product description: ${input.description || "None recorded"}
Shopify catalogue claims (the merchant's own Shopify product data): ${input.catalogueClaims.join("; ") || "None recorded"}
Shopify catalog tags (internal merchant labels, never state them as product facts): ${input.tags.join(", ") || "None recorded"}
${input.merchantDescription ? `Merchant's notes for this brief (their own words, and as good a source as the Shopify description): ${input.merchantDescription}\n` : ""}${input.nameRule ? `${input.nameRule}\n` : ""}${input.metaRules ? `${input.metaRules}\n` : ""}${input.voiceRules ? `${input.voiceRules}\n` : ""}
Store Primary Country: ${input.storeCountry || "Unknown"}
Top Customer Locations: ${locations}
Product Price: ${input.price || "Unknown"}
Price Position: ${input.pricePosition}
Store Currency: ${input.currency}

Audience: ${input.audience || "Not specified"}
Goal: ${input.goal}
Tone: ${input.tone}
${input.variants ? `Variants in the Shopify catalogue: ${input.variants}` : ""}

${input.channelGuidance ? `${input.channelGuidance}\n` : ""}${input.geographicGuidance ? `${input.geographicGuidance}\n` : ""}`.trim();

  const media = input.media === "video"
    ? `CRITICAL: The ad creative is a VIDEO.
  A 10-frame sequential storyboard of the video has been provided.
  Ensure the copy works perfectly alongside motion-heavy content.
  Do not refer to "this picture" or static imagery.
  You may write about the action and the setting it shows. ${MERCHANT_WORDS_ONLY} A video is not a source, and neither are words that can be read in it, such as on a label or packaging. Another thing it shows, such as a tool or an accessory, does not come with the product unless the merchant says so: never suggest that it does.`
    : input.media === "image"
      ? `A product image has been provided. Decide what it already tells the reader, and let the copy do the other half:
  - The product in use or on a person: sell the occasion, or the one detail that earns it a place in someone's day.
  - A close-up or a craft detail: sell who it is for, and the moment it is made for.
  - A setting or an editorial shot: anchor the copy in what the product is made of, and the detail that makes it worth buying.
  - The product alone: sell what changes for the person who owns it.
  Never describe what the eye already sees. ${MERCHANT_WORDS_ONLY} An image alone is not a source.`
      : "";

  const gateway = input.gateway.value === "Gateway"
    ? `CRITICAL: Omnitarget's calculation from this store's paid orders classifies this product as a GATEWAY PRODUCT: it often starts a new customer's first order.
  Your hook and primary text MUST lower first-time buyer hesitation:
  - Address what the merchant says about quality, material finish, fit and use, and how easy a first purchase is. Promise no quality they do not state.
  - Give a hesitant customer who has never ordered from this brand a clear reason to make their first purchase.
  ${input.gateway.velocityAboveMedian ? "Internal context, never a claim: it sells faster than the store's median product." : ""}
  ${input.gateway.repeatRateAboveTenPercent ? "Internal context, never a claim: more than one in ten of its buyers ordered again." : ""}`
    : input.gateway.value === "Consideration"
      ? `CRITICAL: Omnitarget's calculation from this store's paid orders classifies this product as a CONSIDERATION PRODUCT: it sells mostly to warm or returning customers.
  Your hook MUST be derived from its premium attributes and the fact that it is a high-consideration purchase. Address the quality and investment value.`
      : "";

  const newLaunch = input.newLaunch
    ? `NEW LAUNCH BRIEF: This product has sold fewer than 3 units in the store's recorded orders, so it has no track record to write about. Lead with its form, materials, finish and daily use, as the merchant describes them.`
    : "";

  const sparse = `${input.description} ${input.merchantDescription ?? ""}`.trim().split(/\s+/).filter(Boolean).length < 30
    ? `SHORT DESCRIPTION: The merchant has said little about this product (under 30 words), so make full use of it.
  Everything they do say counts: the title, the catalogue claims, the variants and the notes.
  Do NOT invent or assume a material, closure, fabric blend, fit detail or feature they do not mention.
  Where they are silent, write about the moment of use, the occasion or the feeling. Narrow and specific copy outperforms broad, plausible-sounding copy.`
    : "";

  return [context, media, gateway, newLaunch, sparse, renderDecisions(input.decisions)].join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
}
