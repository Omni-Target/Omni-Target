// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { StoreDiscountEvidence } from "@/lib/store-data";
import type { CtaLabel } from "@/modules/creative/cta";
import { buildEvidencePackage, type EvidenceSource } from "./build";
import { eligibleCtas, LEGACY_CTAS, OFFER_CONTEXT_MAX_AGE_MS } from "./cta-eligibility";
import type { EvidencePackage } from "./types";

// Which buttons one product may use, from its evidence (Phase 6, task 5; I4). Whatever is not confirmed is left out.

const NOW = new Date("2026-10-01T12:00:00.000Z");
const SYNCED = "2026-10-01T06:00:00.000Z";
const BUY: CtaLabel[] = ["Shop Now", "Order Now"];

/** Open to every buyer, automatic, store-wide, with no minimum: the only kind that allows Get Offer. */
const OFFER: StoreDiscountEvidence = {
  id: "gid://shopify/DiscountAutomaticNode/1", title: "Store-wide 20%", summary: "20% off", status: "ACTIVE", type: "DiscountAutomaticBasic",
  starts_at: "2026-09-01T00:00:00Z", ends_at: null, value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
};

type Changes = {
  product?: Partial<EvidenceSource["product"]>;
  variants?: Partial<EvidenceSource["variants"][number]>[];
  discounts?: StoreDiscountEvidence[];
  context?: Partial<NonNullable<EvidenceSource["context"]>> | null;
  policies?: unknown;
};

function mirror({ product = {}, variants = [{}], discounts = [], context = {}, policies = { items: [] } }: Changes = {}): EvidenceSource {
  return {
    workspace_id: "ws-1",
    shop: { shop_key: 7, shopify_shop_id: "555", myshopify_domain: "kasa.myshopify.com" },
    product: {
      shopify_id: 1001, title: "Ego Pants", handle: "ego-pants", status: "active", product_type: "Pants", vendor: "KASA",
      category: "Apparel & Accessories > Clothing > Pants", category_id: "aa-1-12", tags: [], description_excerpt: "Wide-leg pants.",
      description_truncated: false, is_gift_card: false, published_at: "2026-01-01T00:00:00Z", shopify_created_at: "2026-01-01T00:00:00Z",
      shopify_updated_at: SYNCED, synced_at: SYNCED, fields_version: 3, online_store_url: "https://kasa.example/products/ego-pants",
      ...product,
    },
    variants: variants.map((variant, i) => ({
      shopify_id: 11 + i, title: "S", position: i + 1, selected_options: [], price: "450", compare_at_price: null, available_for_sale: true,
      country_of_origin: null, province_of_origin: null, shopify_updated_at: SYNCED, synced_at: SYNCED, ...variant,
    })),
    metafields: [], metaobjects: [],
    settings: { country_code: "NG", currency: "NGN", shopify_updated_at: SYNCED, synced_at: SYNCED, policies },
    context: context === null ? null : { fields_version: 2, discounts, marketing: [], synced_at: SYNCED, ...context },
    sibling_titles: [],
  } as EvidenceSource;
}

const packageOf = (source: EvidenceSource): EvidencePackage => buildEvidencePackage({
  source, snapshot: null as never, capturedAt: "2026-10-01T11:59:00.000Z", merchantDescription: null,
  versions: { copySystemPrompt: "sha256:0", modelRouting: "routing" },
});
/** A new brief: its package is built from the same reading of the mirror. */
const forNewBrief = (changes: Changes = {}) => { const source = mirror(changes); return eligibleCtas({ pkg: packageOf(source), source, now: NOW }); };
/** A variation: the package as captured earlier, the mirror as it is now. */
const forVariation = (captured: Changes, current: Changes) => eligibleCtas({ pkg: packageOf(mirror(captured)), source: mirror(current), now: NOW });

describe("Learn More", () => {
  it("is always eligible, and is all there is without evidence", () => {
    expect(eligibleCtas({ pkg: packageOf(mirror()), source: null, now: NOW })).toEqual(["Learn More"]);
    expect(forNewBrief({ product: { status: "draft" } })).toEqual(["Learn More"]);
    expect(LEGACY_CTAS).toEqual(["Learn More"]);
  });

  it("is all there is when the mirror read is another product, store or workspace", () => {
    const pkg = packageOf(mirror());
    const other = mirror();
    expect(eligibleCtas({ pkg, source: { ...other, workspace_id: "ws-2" }, now: NOW })).toEqual(["Learn More"]);
    expect(eligibleCtas({ pkg, source: { ...other, shop: { ...other.shop, shop_key: 8 } }, now: NOW })).toEqual(["Learn More"]);
    expect(eligibleCtas({ pkg, source: mirror({ product: { shopify_id: 1002 } }), now: NOW })).toEqual(["Learn More"]);
  });
});

describe("Shop Now and Order Now", () => {
  it("need a product that can be bought in the online store now", () => {
    expect(forNewBrief()).toEqual(["Shop Now", "Learn More", "Order Now"]);
    expect(forNewBrief({ variants: [{ available_for_sale: false }, { available_for_sale: true }] })).toEqual(expect.arrayContaining(BUY));
  });

  it.each<[string, Changes]>([
    ["a draft", { product: { status: "DRAFT" } }],
    ["an archived product", { product: { status: "archived" } }],
    ["no publication date", { product: { published_at: null } }],
    ["a publication date to come", { product: { published_at: "2026-12-01T00:00:00Z" } }],
    ["no online store URL", { product: { online_store_url: null } }],
    ["an online store URL never read", { product: { online_store_url: undefined } }],
    ["a gift card", { product: { is_gift_card: true } }],
    ["gift-card status unknown", { product: { is_gift_card: null } }],
    ["no variant", { variants: [] }],
    ["no saleable variant", { variants: [{ available_for_sale: false }] }],
    ["availability unknown", { variants: [{ available_for_sale: null }] }],
  ])("are left out for %s", (_label, changes) => {
    expect(forNewBrief(changes)).toEqual(["Learn More"]);
  });

  it("follow the mirror as it is now for a variation, not the package", () => {
    expect(forVariation({}, { variants: [{ available_for_sale: false }] })).toEqual(["Learn More"]);
    expect(forVariation({ variants: [{ available_for_sale: false }] }, {})).toEqual(["Shop Now", "Learn More", "Order Now"]);
  });
});

describe("Get Offer", () => {
  it("needs an automatic discount for every buyer, with no minimum, on the whole product", () => {
    expect(forNewBrief({ discounts: [OFFER] })).toEqual(["Shop Now", "Learn More", "Order Now", "Get Offer"]);
    expect(forNewBrief({ discounts: [{ ...OFFER, items: { kind: "products", product_ids: [1001], variant_ids: [], complete: true } }] })).toContain("Get Offer");
  });

  it.each<[string, Partial<StoreDiscountEvidence>]>([
    ["a code discount", { type: "DiscountCodeBasic" }],
    ["an unknown type", { type: undefined }],
    ["selected customers", { buyers: "customers" }],
    ["customer segments", { buyers: "segments" }],
    ["buyers not read", { buyers: undefined }],
    ["a minimum quantity", { minimum: "quantity" }],
    ["a minimum subtotal", { minimum: "subtotal" }],
    ["a minimum not read", { minimum: undefined }],
    ["some variants only", { items: { kind: "products", product_ids: [], variant_ids: [11], complete: true } }],
    ["another product", { items: { kind: "products", product_ids: [2002], variant_ids: [], complete: true } }],
    ["collections", { items: { kind: "collections" } }],
    ["free shipping", { type: "DiscountAutomaticFreeShipping", items: { kind: "none" } }],
    ["items not read", { items: undefined }],
    ["a discount that has ended", { ends_at: "2026-10-01T11:59:59Z" }],
    ["a discount still to start", { starts_at: "2026-10-02T00:00:00Z" }],
    ["a discount Shopify reports expired", { status: "EXPIRED" }],
    ["a scheduled discount", { status: "SCHEDULED" }],
  ])("is left out for %s", (_label, changes) => {
    expect(forNewBrief({ discounts: [{ ...OFFER, ...changes } as StoreDiscountEvidence] })).toEqual(["Shop Now", "Learn More", "Order Now"]);
  });

  it("needs the shop context read within the last 24 hours, and not dated ahead", () => {
    const at = (ms: number) => ({ discounts: [OFFER], context: { synced_at: new Date(NOW.getTime() - ms).toISOString() } });
    expect(OFFER_CONTEXT_MAX_AGE_MS).toBe(86_400_000);
    expect(forNewBrief(at(OFFER_CONTEXT_MAX_AGE_MS))).toContain("Get Offer");
    expect(forNewBrief(at(OFFER_CONTEXT_MAX_AGE_MS + 1))).not.toContain("Get Offer");
    expect(forNewBrief(at(-1))).not.toContain("Get Offer");
    expect(forNewBrief({ discounts: [OFFER], context: { synced_at: null } as never })).not.toContain("Get Offer");
    expect(forNewBrief({ context: null })).not.toContain("Get Offer");
    expect(forNewBrief({ discounts: [OFFER], context: { fields_version: 1 } })).not.toContain("Get Offer");
  });

  it("is checked against the shop's discounts as they are now: the package's captured dates are not enough", () => {
    const captured = { discounts: [OFFER] };
    expect(forVariation(captured, captured)).toContain("Get Offer");
    for (const current of [[], [{ ...OFFER, status: "EXPIRED" }], [{ ...OFFER, ends_at: "2026-10-01T00:00:00Z" }], [{ ...OFFER, id: "gid://shopify/DiscountAutomaticNode/2" }]]) {
      expect(forVariation(captured, { discounts: current })).not.toContain("Get Offer");
    }
    expect(eligibleCtas({ pkg: packageOf(mirror(captured)), source: null, now: NOW })).toEqual(["Learn More"]);
  });

  it("is left out when the offer began after the package was captured: nothing in the package supports it", () => {
    expect(forVariation({}, { discounts: [OFFER] })).not.toContain("Get Offer");
  });

  it("is left out when the product itself cannot be bought", () => {
    expect(forNewBrief({ discounts: [OFFER], variants: [{ available_for_sale: false }] })).toEqual(["Learn More"]);
  });
});

describe("Book Now", () => {
  const SERVICE = { category: "Services > Beauty Services", category_id: "se-1" };

  it("needs Shopify's own Services category in the package and in the mirror", () => {
    expect(forNewBrief({ product: SERVICE })).toContain("Book Now");
    expect(forNewBrief({ product: { category: "Services", category_id: "se" } })).toContain("Book Now");
    expect(forVariation({ product: SERVICE }, {})).not.toContain("Book Now");
    expect(forVariation({}, { product: SERVICE })).not.toContain("Book Now");
  });

  it("never rests on the merchant's own words", () => {
    expect(forNewBrief({ product: { product_type: "Services", title: "Bridal styling service booking", tags: ["services", "booking"] } })).not.toContain("Book Now");
    expect(forNewBrief({ product: { category: "Services", category_id: null } })).not.toContain("Book Now");
    expect(forNewBrief({ product: { category: "Software > Services", category_id: "so-1" } })).not.toContain("Book Now");
    expect(forNewBrief({ product: { category: "Services", category_id: "sg-4" } })).not.toContain("Book Now");
  });
});

describe("Contact Us", () => {
  const contact = (body: unknown, extra: Record<string, unknown> = {}) =>
    ({ policies: { items: [{ type: "CONTACT_INFORMATION", title: "Contact", url: "https://kasa.example/policies/contact-information", body, ...extra }] } });

  it.each([
    ["an email address", "Trade name: KASA. Email: hello@kasa.ng"],
    ["a labelled phone number", "Phone number: +234 801 234 5678"],
    ["a WhatsApp number", "WhatsApp us on 0801-234-5678"],
  ])("needs a usable published contact method: %s", (_label, body) => {
    expect(forNewBrief(contact(body))).toContain("Contact Us");
  });

  it.each([
    ["an empty record", contact("")],
    ["no body", contact(null)],
    ["text without a contact method", contact("We love to hear from our customers.")],
    ["a placeholder email", contact("Email: hello@example.com")],
    ["a store placeholder", contact("Email: info@yourstore.com")],
    ["a registration number, not a phone number", contact("Company registration: 1234567890. VAT number: 9876543210")],
    ["a phone placeholder", contact("Phone: 000 000 0000")],
    ["no published page", contact("hello@kasa.ng", { url: null })],
    ["another policy that names an email", contact("Returns: hello@kasa.ng", { type: "REFUND_POLICY" })],
    ["no policy read", { policies: null }],
  ])("is left out for %s", (_label, changes) => {
    expect(forNewBrief(changes)).toEqual(["Shop Now", "Learn More", "Order Now"]);
  });
});

describe("Sign Up", () => {
  it("is never eligible, and the list keeps the fixed order", () => {
    const all = forNewBrief({
      product: { category: "Services", category_id: "se" }, discounts: [OFFER],
      policies: { items: [{ type: "CONTACT_INFORMATION", title: "Contact", url: "https://kasa.example/contact", body: "hello@kasa.ng" }] },
    });
    expect(all).toEqual(["Shop Now", "Learn More", "Order Now", "Get Offer", "Book Now", "Contact Us"]);
  });
});
