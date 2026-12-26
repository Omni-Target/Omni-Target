import type { StoreCatalogClaim } from "@/lib/store-data";
import { withoutSiblingTitles } from "@/lib/validate-brief";
import { OFFER_MAX_AGE_HOURS, POLICY_MAX_AGE_DAYS } from "@/modules/creative/claim-rules";
import type { CatalogueFact, ClaimEvidence, ClaimReview, OfferFact, PolicyFact } from "@/modules/creative/claims";
import type { EvidenceSource } from "./build";
import { canonicalString, sha256Hex } from "./canonical";
import { discountFacts, iso } from "./discounts";
import type { DiscountFactData, EvidencePackage, Fact } from "./types";

/**
 * The evidence a brief's claims are checked against (Phase 6, task 6), taken from its package and the store's mirror.
 *
 *  - Catalogue claims rest on the package: the Shopify description and catalogue claims as they were captured, for a
 *    variation too. The title, variants, tags, product type and the merchant's notes are never evidence.
 *  - Offers and store policies change without the product, so they are read from the mirror as it is now, never from the
 *    package, and only while that reading is recent enough. A mirror that could not be read, or is of another product or
 *    shop, supports neither.
 */
export function claimEvidenceFromPackage(pkg: EvidencePackage, current: EvidenceSource | null, now: Date): ClaimEvidence {
  const source = current && isSameProduct(current, pkg) ? current : null;
  return {
    title: pkg.product.title,
    category: pkg.context.category.value,
    catalogue: pkg.facts.filter((fact) => fact.kind === "description" || fact.kind === "catalogue_claim").map((fact): CatalogueFact => (
      fact.kind === "description"
        ? { id: fact.id, key: null, text: withoutSiblingTitles(fact.text, pkg.product.title, pkg.code_only.sibling_titles) }
        : { id: fact.id, key: fact.key ?? null, text: fact.text })),
    offers: offersNow(source, now),
    policies: policiesNow(source, now),
  };
}

/**
 * The evidence for a brief saved before packages: the server's snapshot of the product. The saved description is not used,
 * because the merchant may have typed it. No current offer or policy can be tied to such a brief, so it may state none.
 */
export function claimEvidenceFromSnapshot(product: {
  title: string; description?: string | null; catalogClaims?: readonly StoreCatalogClaim[]; siblingTitles: readonly string[];
}): ClaimEvidence {
  return {
    title: product.title,
    category: null,
    catalogue: [
      ...(product.description ? [{ id: "snapshot.description", key: null, text: withoutSiblingTitles(product.description, product.title, product.siblingTitles) }] : []),
      ...(product.catalogClaims ?? []).map((claim, index) => ({ id: `snapshot.claim:${index}:${claim.key}`, key: claim.key, text: claim.value })),
    ],
    offers: { facts: [], unavailable: "source_unavailable" },
    policies: { facts: [], unavailable: "source_unavailable" },
  };
}

export function isSameProduct(source: EvidenceSource, pkg: EvidencePackage): boolean {
  return source.workspace_id === pkg.workspace.id
    && Number(source.shop.shop_key) === pkg.shop.shop_key
    && Number(source.product.shopify_id) === pkg.product.shopify_id;
}

const HOUR_MS = 3_600_000;
function unavailable(syncedAt: string | null | undefined, maxAgeMs: number, now: Date): "source_unavailable" | "source_stale" | null {
  const at = iso(syncedAt);
  if (!at) return "source_unavailable";
  const age = now.getTime() - Date.parse(at);
  return age >= 0 && age < maxAgeMs ? null : "source_stale";
}

/** The discounts the shop context lists for this product, as facts, judged at `now`. */
export function currentDiscounts(source: EvidenceSource, now: Date): Fact[] {
  return discountFacts({
    discounts: Array.isArray(source.context?.discounts) ? source.context.discounts : [],
    contextFieldsVersion: source.context?.fields_version ?? null,
    syncedAt: iso(source.context?.synced_at),
    productId: Number(source.product.shopify_id),
    variantIds: source.variants.map((variant) => Number(variant.shopify_id)),
    capturedAt: now.toISOString(),
  });
}

/** Active now, automatic, for every buyer, with no minimum, on the whole product. A code is not held, so none is claimed. */
export function isOpenOffer(fact: Fact): boolean {
  if (fact.kind !== "discount" || fact.status !== "active") return false;
  const data = fact.data as unknown as DiscountFactData;
  return data.method === "automatic" && data.buyers === "all" && data.minimum === "none"
    && (data.applicability.applies === "all_products" || data.applicability.applies === "product");
}

function offersNow(source: EvidenceSource | null, now: Date): ClaimEvidence["offers"] {
  const problem = unavailable(source?.context?.synced_at, OFFER_MAX_AGE_HOURS * HOUR_MS, now);
  if (!source || problem) return { facts: [], unavailable: problem ?? "source_unavailable" };
  // The brief must say until when an offer is valid, so one with no end date is not claimed.
  return { unavailable: null, facts: currentDiscounts(source, now).filter(isOpenOffer).flatMap((fact): OfferFact[] => {
    const value = offerValue((fact.data as unknown as DiscountFactData).value);
    return value && fact.valid_until ? [{ id: fact.id, value, valid_until: fact.valid_until }] : [];
  }) };
}

function offerValue(value: DiscountFactData["value"]): OfferFact["value"] | null {
  if (value.kind === "percentage") {
    // Shopify returns a fraction: 0.2 is 20%. Rounded only to undo the arithmetic, never to a nearer figure.
    const percent = Math.round(value.percentage * 1e6) / 1e4;
    return value.percentage > 0 && value.percentage <= 1 ? { kind: "percentage", percent } : null;
  }
  if (value.kind !== "amount" || value.applies_on_each_item === null) return null;
  const amount = Number(value.amount);
  return Number.isFinite(amount) && amount > 0 && value.currency ? { kind: "amount", amount, currency: value.currency } : null;
}

function policiesNow(source: EvidenceSource | null, now: Date): ClaimEvidence["policies"] {
  const problem = unavailable(source?.settings?.synced_at, POLICY_MAX_AGE_DAYS * 24 * HOUR_MS, now);
  if (!source || problem) return { facts: [], unavailable: problem ?? "source_unavailable" };
  const items = (source.settings?.policies as { items?: unknown } | null | undefined)?.items;
  return { unavailable: null, facts: (Array.isArray(items) ? items : []).flatMap((item: { type?: unknown; body?: unknown; truncated?: unknown } | null): PolicyFact[] => (
    item && typeof item.type === "string" && typeof item.body === "string"
      ? [{ id: `policy:${item.type}`, type: item.type, text: item.body, ...(item.truncated === true ? { truncated: true } : {}) }] : [])) };
}

/**
 * What a brief keeps about its claims: the rules' version, each claim with the facts it rests on, and until when every
 * offer it states is still on (the earliest end). Catalogue facts are in its package. Offers and policies are the
 * mirror's of the moment they were checked, so what they said then is kept here, a policy by its fingerprint.
 */
export function claimRecord(review: ClaimReview, evidence: ClaimEvidence, source: EvidenceSource | null, checkedAt: Date) {
  return {
    claimRulesVersion: review.rules_version,
    mapping: review.supported,
    currentSources: currentSourcesUsed(review, evidence, source, checkedAt),
    offerValidUntil: review.supported.flatMap((claim) => (claim.valid_until ? [claim.valid_until] : [])).sort()[0] ?? null,
  };
}

function currentSourcesUsed(review: ClaimReview, evidence: ClaimEvidence, source: EvidenceSource | null, checkedAt: Date) {
  const used = new Set(review.supported.filter((claim) => claim.route !== "catalogue").flatMap((claim) => claim.fact_ids));
  if (!used.size) return null;
  return {
    checked_at: checkedAt.toISOString(),
    offers: evidence.offers.facts.filter((offer) => used.has(offer.id)).map((offer) => ({ ...offer, synced_at: iso(source?.context?.synced_at) })),
    policies: evidence.policies.facts.filter((policy) => used.has(policy.id))
      .map((policy) => ({ id: policy.id, type: policy.type, body_sha256: sha256Hex(canonicalString(policy.text)), synced_at: iso(source?.settings?.synced_at) })),
  };
}
