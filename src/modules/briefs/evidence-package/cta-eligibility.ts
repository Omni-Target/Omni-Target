import { confirmedCtas, type CtaLabel } from "@/modules/creative/cta";
import type { EvidenceSource } from "./build";
import { discountFacts, iso } from "./discounts";
import type { DiscountFactData, EvidencePackage, Fact } from "./types";

/**
 * Which buttons suit one product now (Phase 6, task 5; I4), decided by code before the model is called. The model can
 * only answer with one of these. Whatever the evidence does not confirm is left out:
 *  - Learn More: always;
 *  - Shop Now, Order Now: the product can be bought in the online store now;
 *  - Get Offer: it can be bought, and an automatic discount, open to every buyer, with no minimum and covering the whole
 *    product, is active both in the package and in the shop context as mirrored now, read within the last 24 hours;
 *  - Book Now: the package and the mirror both place it under Shopify's "Services" category;
 *  - Contact Us: the store's published contact information holds a usable email address or phone number;
 *  - Sign Up: never. The mirror records no subscription.
 * A button is an instruction to Meta, not copy: Get Offer lets no copy mention an offer (task 6).
 */
export const OFFER_CONTEXT_MAX_AGE_MS = 24 * 3_600_000;

/** A brief saved before evidence packages has no evidence to decide from. */
export const LEGACY_CTAS: readonly CtaLabel[] = Object.freeze(confirmedCtas(new Set<CtaLabel>(["Learn More"])));

export function eligibleCtas(params: {
  pkg: EvidencePackage;
  /** The mirror as it is now, for a variation too. Null when it could not be read. */
  source: EvidenceSource | null;
  now: Date;
}): CtaLabel[] {
  const { pkg, now } = params;
  const suitable = new Set<CtaLabel>(["Learn More"]);
  const source = params.source && isSameProduct(params.source, pkg) ? params.source : null;
  if (source) {
    if (isPurchasable(source, now)) {
      suitable.add("Shop Now").add("Order Now");
      if (hasCurrentOffer(pkg, source, now)) suitable.add("Get Offer");
    }
    if (isService(pkg, source)) suitable.add("Book Now");
    if (hasPublishedContact(source)) suitable.add("Contact Us");
  }
  return confirmedCtas(suitable);
}

function isSameProduct(source: EvidenceSource, pkg: EvidencePackage): boolean {
  return source.workspace_id === pkg.workspace.id
    && Number(source.shop.shop_key) === pkg.shop.shop_key
    && Number(source.product.shopify_id) === pkg.product.shopify_id;
}

/** Active, published to the online store (Shopify gives such a product a store URL), sellable, and not a gift card. */
function isPurchasable({ product, variants }: EvidenceSource, now: Date): boolean {
  const publishedAt = iso(product.published_at);
  return String(product.status).toUpperCase() === "ACTIVE"
    && publishedAt !== null && Date.parse(publishedAt) <= now.getTime()
    && isHttps(product.online_store_url)
    && product.is_gift_card === false
    && variants.some((variant) => variant.available_for_sale === true);
}

function hasCurrentOffer(pkg: EvidencePackage, source: EvidenceSource, now: Date): boolean {
  const context = source.context;
  const age = now.getTime() - Date.parse(context?.synced_at ?? "");
  if (!context || !(age >= 0 && age <= OFFER_CONTEXT_MAX_AGE_MS)) return false;
  const current = openOffers(discountFacts({
    discounts: Array.isArray(context.discounts) ? context.discounts : [],
    contextFieldsVersion: context.fields_version,
    syncedAt: iso(context.synced_at),
    productId: pkg.product.shopify_id,
    variantIds: source.variants.map((variant) => Number(variant.shopify_id)),
    capturedAt: now.toISOString(),
  }));
  return openOffers(pkg.facts).some((id) => current.includes(id));
}

/** The active discounts any buyer of the product gets without doing anything. */
function openOffers(facts: readonly Fact[]): string[] {
  return facts.filter((fact) => {
    if (fact.kind !== "discount" || fact.status !== "active") return false;
    const data = fact.data as unknown as DiscountFactData;
    return data.method === "automatic" && data.buyers === "all" && data.minimum === "none"
      && (data.applicability.applies === "all_products" || data.applicability.applies === "product");
  }).map((fact) => fact.id);
}

/** Shopify's own taxonomy, never the merchant's product type: the package's category path, and the mirror's category ID. */
function isService(pkg: EvidencePackage, source: EvidenceSource): boolean {
  return pkg.context.category.value?.split(">")[0].trim() === "Services" && /^se(?:-|$)/.test(source.product.category_id ?? "");
}

const EMAIL = /[a-z0-9._%+-]+@((?:[a-z0-9-]+\.)+[a-z]{2,})/giu;
const PLACEHOLDER_DOMAIN = /(?:^|\.)(?:example\.(?:com|org|net)|(?:your|my)-?(?:store|shop|domain|company|email)\.[a-z.]+|example|invalid|test|localhost)$/iu;
/** A number is a phone number only where the page calls it one: it also lists registration and VAT numbers. */
const PHONE = /\b(?:phone|telephone|tel|mobile|call(?: us)?|whatsapp)\b[^\d+]{0,20}(\+?\d[\d\s().-]{5,20}\d)/giu;

function hasPublishedContact(source: EvidenceSource): boolean {
  const items = (source.settings?.policies as { items?: unknown } | null | undefined)?.items;
  if (!Array.isArray(items)) return false;
  return items.some((item: { type?: unknown; url?: unknown; body?: unknown } | null) => {
    if (item?.type !== "CONTACT_INFORMATION" || !isHttps(item.url) || typeof item.body !== "string") return false;
    const email = [...item.body.matchAll(EMAIL)].some((match) => !PLACEHOLDER_DOMAIN.test(match[1]));
    return email || [...item.body.matchAll(PHONE)].some((match) => {
      const digits = match[1].replace(/\D/g, "");
      return digits.length >= 7 && digits.length <= 15 && new Set(digits).size > 2;
    });
  });
}

function isHttps(value: unknown): boolean {
  return typeof value === "string" && value.startsWith("https://");
}
