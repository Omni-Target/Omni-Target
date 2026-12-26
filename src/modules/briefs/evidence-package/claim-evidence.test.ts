// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { StoreDiscountEvidence } from "@/lib/store-data";
import { checkClaims, type ClaimEvidence } from "@/modules/creative/claims";
import { buildEvidencePackage, type EvidenceSource } from "./build";
import { claimEvidenceFromPackage, claimEvidenceFromSnapshot, claimRecord } from "./claim-evidence";

// What a brief's claims are checked against, taken from its package and the store's mirror (Phase 6, task 6).

const NOW = new Date("2026-10-01T12:00:00.000Z");
const ago = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000).toISOString();
const ENDS = "2026-10-31T23:00:00.000Z";

const OFFER: StoreDiscountEvidence = {
  id: "gid://shopify/DiscountAutomaticNode/1", title: "Autumn 20%", summary: "20% off everything", status: "ACTIVE", type: "DiscountAutomaticBasic",
  starts_at: "2026-09-01T00:00:00Z", ends_at: ENDS, value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
};
const RETURNS = { type: "REFUND_POLICY", url: "https://kasa.example/policies/refund-policy", body: "You may return any item within 30 days of delivery." };

type Changes = {
  product?: Partial<EvidenceSource["product"]>;
  discounts?: Partial<StoreDiscountEvidence>[];
  policies?: unknown[];
  contextSynced?: string | null;
  settingsSynced?: string | null;
  over?: Partial<EvidenceSource>;
};
function mirror({ product = {}, discounts = [], policies = [], contextSynced = ago(1), settingsSynced = ago(1), over = {} }: Changes = {}): EvidenceSource {
  return {
    workspace_id: "ws-1",
    shop: { shop_key: 7, shopify_shop_id: "555", myshopify_domain: "kasa.myshopify.com" },
    product: {
      shopify_id: 1001, title: "Oak Ridge Organic Table", handle: "table", status: "ACTIVE", product_type: "Solid oak tables", vendor: "KASA",
      category: "Furniture > Tables", category_id: "fr-24", tags: ["recyclable", "stainless steel"], description_excerpt: "A round table that seats four. Pair it with the Silk Runner.",
      description_truncated: false, is_gift_card: false, published_at: "2026-01-01T00:00:00Z", shopify_created_at: "2026-01-01T00:00:00Z",
      shopify_updated_at: ago(48), synced_at: ago(48), fields_version: 3, online_store_url: "https://kasa.example/products/table", ...product,
    },
    variants: [], metafields: [], metaobjects: [],
    settings: settingsSynced === null ? null : { country_code: "US", currency: "USD", shopify_updated_at: null, synced_at: settingsSynced, policies: { items: policies } },
    context: contextSynced === null ? null : { fields_version: 2, discounts: discounts.map((change) => ({ ...OFFER, ...change })), marketing: [], synced_at: contextSynced },
    sibling_titles: ["Silk Runner"],
    ...over,
  } as unknown as EvidenceSource;
}
const packageOf = (source: EvidenceSource) => buildEvidencePackage({
  source, snapshot: null as never, capturedAt: ago(200), merchantDescription: "Hand-carved from solid oak, and patented.",
  versions: { copySystemPrompt: "sha256:0", modelRouting: "routing" },
});
const PKG = packageOf(mirror());
const TYPED = { brandName: "Kasa", notes: "Hand-carved, and patented." };
const now = (changes: Changes, typed = TYPED) => claimEvidenceFromPackage(PKG, mirror(changes), NOW, typed);
/** Which of these texts the evidence refuses. */
const refused = (evidence: ClaimEvidence, ...texts: string[]) => texts.filter((text) => checkClaims([{ surface: "primary_text", text }], evidence).unsupported.length);

describe("what the merchant said", () => {
  it("is the description, the catalogue claims, the title, the options and the notes, each with where it came from", () => {
    const variants = [
      { shopify_id: 11, title: "Walnut stain", available_for_sale: true }, { shopify_id: 12, title: "Teak", available_for_sale: false }, { shopify_id: 13, title: "Default Title", available_for_sale: true },
    ];
    const pkg = packageOf(mirror({ over: { variants, metafields: [{ owner_type: "product", owner_shopify_id: 1001, namespace: "custom", key: "finish", type: "single_line_text_field", value: "Oiled by hand" }] } as never }));
    const evidence = claimEvidenceFromPackage(pkg, null, NOW, TYPED);
    expect(evidence.merchant.map(({ id, source }) => [id, source]).sort()).toEqual([
      ["merchant_notes", "notes"], ["metafield:product:custom.finish", "catalogue"], ["product.description", "catalogue"], ["product.title", "title"], ["variant:11", "title"],
    ]);
    expect(evidence).toMatchObject({ title: "Oak Ridge Organic Table", brand: "Kasa" });
    expect(refused(evidence, "Made of oak.", "Seats four.", "Hand-carved.", "Finished in walnut.")).toEqual([]);
  });

  it("is never the type, the tags or another product's name, and restricted claims stay restricted", () => {
    const evidence = now({});
    expect(JSON.stringify(evidence.merchant)).not.toMatch(/silk/i);
    const claims = ["Made of solid oak.", "An organic table.", "A recyclable table.", "Stainless steel legs.", "A patented joint.", "A silk finish, in real silk."];
    expect(refused(evidence, ...claims)).toEqual(claims);
  });

  it("without notes or a brand is the store's data alone", () => {
    expect(now({}, { brandName: null as never, notes: "  " }).merchant.map((said) => said.source).sort()).toEqual(["catalogue", "title"]);
  });

  it("are the package's as captured, not the mirror's as it is now", () => {
    const evidence = now({ product: { description_excerpt: "Made of solid oak." } });
    expect(refused(evidence, "Made of solid oak.")).toHaveLength(1);
  });

  it("of a brief saved before packages are the snapshot's own, and support no offer or policy", () => {
    const evidence = claimEvidenceFromSnapshot({
      title: "Oak table", description: "Made of solid oak. Pair it with the Silk Runner.", catalogClaims: [{ key: "origin", value: "Made in Portugal" }] as never, siblingTitles: ["Silk Runner"],
    });
    expect(refused(evidence, "Solid oak.", "Made in Portugal.")).toEqual([]);
    expect(evidence.merchant.at(-1)).toEqual({ id: "snapshot.title", source: "title", key: null, text: "Oak table" });
    expect(refused(evidence, "Real silk.", "Take 20% off.", "30-day returns.")).toEqual(["Real silk.", "Take 20% off.", "30-day returns."]);
  });
});

describe("offers", () => {
  it("are the store's current discount: its exact value, with the date it ends", () => {
    const evidence = now({ discounts: [{}] });
    expect(evidence.offers).toEqual({ unavailable: null, facts: [{ id: `discount:${OFFER.id}`, value: { kind: "percentage", percent: 20 }, valid_until: ENDS }] });
    expect(refused(evidence, "Take 20% off.", "Take 25% off.", "Take $20 off.")).toEqual(["Take 25% off.", "Take $20 off."]);
  });

  it("keep an amount's currency", () => {
    const evidence = now({ discounts: [{ value: { kind: "amount", amount: "15.00", currency: "USD", applies_on_each_item: false } }] });
    expect(evidence.offers.facts[0].value).toEqual({ kind: "amount", amount: 15, currency: "USD" });
    expect(refused(evidence, "$15 off.", "£15 off.", "15% off.")).toEqual(["£15 off.", "15% off."]);
  });

  it.each<[string, Partial<StoreDiscountEvidence>]>([
    ["has ended", { ends_at: ago(0) }],
    ["has not started", { starts_at: ago(-1) }],
    ["Shopify reports expired", { status: "EXPIRED" }],
    ["has no end date to show", { ends_at: null }],
    ["needs a code", { type: "DiscountCodeBasic" }],
    ["needs a minimum", { minimum: "subtotal" }],
    ["is for some customers", { buyers: "segments" }],
    ["covers collections", { items: { kind: "collections" } }],
    ["covers another product", { items: { kind: "products", product_ids: [2002], variant_ids: [], complete: true } }],
    ["covers some variants", { items: { kind: "products", product_ids: [], variant_ids: [11], complete: true } }],
    ["is buy X get Y", { type: "DiscountAutomaticBxgy", items: { kind: "unknown", reason: "bxgy" } as never }],
    ["is an app's own", { type: "DiscountAutomaticApp", value: { kind: "unknown" } as never }],
    ["is for shipping", { type: "DiscountAutomaticFreeShipping", items: { kind: "none" } }],
    ["has no value read", { value: undefined }],
  ])("are not claimed when the discount %s", (_label, change) => {
    const evidence = now({ discounts: [change] });
    expect(evidence.offers.facts).toEqual([]);
    expect(refused(evidence, "Take 20% off.")).toHaveLength(1);
  });

  it("need a reading less than 24 hours old", () => {
    expect(now({ discounts: [{}], contextSynced: ago(23.9) }).offers.facts).toHaveLength(1);
    expect(now({ discounts: [{}], contextSynced: ago(24) }).offers).toEqual({ facts: [], unavailable: "source_stale" });
    expect(now({ discounts: [{}], contextSynced: ago(-1) }).offers).toEqual({ facts: [], unavailable: "source_stale" });
    expect(now({ contextSynced: null }).offers).toEqual({ facts: [], unavailable: "source_unavailable" });
  });
});

describe("store policies", () => {
  it("are the store's current text, less than seven days old", () => {
    const fresh = now({ policies: [RETURNS], settingsSynced: ago(7 * 24 - 1) });
    expect(refused(fresh, "30-day returns.", "60-day returns.")).toEqual(["60-day returns."]);
    const stale = now({ policies: [RETURNS], settingsSynced: ago(7 * 24) });
    expect(stale.policies).toEqual({ facts: [], unavailable: "source_stale" });
    expect(refused(stale, "30-day returns.")).toHaveLength(1);
    expect(now({ settingsSynced: null }).policies).toEqual({ facts: [], unavailable: "source_unavailable" });
  });

  it("that were cut short never support free returns without conditions", () => {
    const body = "We offer free returns. You may return any item within 30 days of delivery. Items over";
    expect(refused(now({ policies: [{ ...RETURNS, body: "We offer free returns." }] }), "Free returns.")).toEqual([]);
    expect(refused(now({ policies: [{ ...RETURNS, body, truncated: true }] }), "Free returns.", "30-day returns.")).toEqual(["Free returns."]);
  });
});

describe("a mirror that is not this product's", () => {
  it.each<[string, EvidenceSource | null]>([
    ["could not be read", null],
    ["is another workspace's", mirror({ discounts: [{}], policies: [RETURNS], over: { workspace_id: "ws-2" } })],
    ["is another shop's", mirror({ discounts: [{}], policies: [RETURNS], over: { shop: { shop_key: 8, shopify_shop_id: "9", myshopify_domain: "x.myshopify.com" } } as never })],
    ["is another product's", mirror({ discounts: [{}], policies: [RETURNS], product: { shopify_id: 1002 } })],
  ])("supports no offer and no policy when it %s", (_label, source) => {
    const evidence = claimEvidenceFromPackage(PKG, source, NOW, TYPED);
    expect([evidence.offers, evidence.policies]).toEqual([{ facts: [], unavailable: "source_unavailable" }, { facts: [], unavailable: "source_unavailable" }]);
  });
});

describe("what the brief records", () => {
  const record = (changes: Changes, ...texts: string[]) => {
    const source = mirror(changes);
    const evidence = claimEvidenceFromPackage(PKG, source, NOW, TYPED);
    const review = checkClaims(texts.map((text) => ({ surface: "primary_text" as const, text })), evidence);
    expect(review.unsupported).toEqual([]);
    return claimRecord(review, evidence, source, NOW);
  };

  it("maps catalogue claims to the package's facts, with no current source", () => {
    expect(record({ discounts: [{}] }, "Seats four.")).toMatchObject({
      claimRulesVersion: 1, currentSources: null, offerValidUntil: null, mapping: [{ route: "catalogue", fact_ids: ["product.description"] }],
    });
    expect(record({}, "Hand-carved.")).toMatchObject({ currentSources: null, mapping: [{ route: "notes", fact_ids: ["merchant_notes"], source_label: "From your notes for this brief" }] });
  });

  it("keeps the offer and the policy as they were, and the earliest end date", () => {
    const later = { id: "gid://shopify/DiscountAutomaticNode/2", value: { kind: "percentage" as const, percentage: 0.1 }, ends_at: "2026-12-01T00:00:00Z" };
    const saved = record({ discounts: [{}, later], policies: [RETURNS] }, "Take 20% off.", "Take 10% off.", "30-day returns.");
    expect(saved.offerValidUntil).toBe(ENDS);
    expect(saved.currentSources).toMatchObject({
      checked_at: NOW.toISOString(),
      offers: [{ value: { percent: 20 }, valid_until: ENDS, synced_at: ago(1) }, { value: { percent: 10 } }],
      policies: [{ id: "policy:REFUND_POLICY", body_sha256: expect.stringMatching(/^[0-9a-f]{64}$/), synced_at: ago(1) }],
    });
    expect(JSON.stringify(saved)).not.toMatch(/verified/i);
  });
});
