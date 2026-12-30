import { describe, expect, it } from "vitest";
import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import { buildCopyValidationEvidence } from "@/lib/campaigns/copy-evidence";
import { validateCopy } from "@/lib/campaigns/validate-copy";
import { withoutUnconfirmed } from "@/lib/store-confirmed";
import type { StoreData, StoreDiscountEvidence } from "@/lib/store-data";
import { TEXT_COUNT_RULES_VERSION } from "@/modules/creative/counting";
import { CTA_MAP_VERSION } from "@/modules/creative/cta";
import {
  buildEvidencePackage,
  lowestPrice,
  merchantDescriptionFor,
  money,
  parseStoredPackage,
  redraftEvidencePackage,
  sealEvidencePackage,
  type EvidenceSource,
} from "./build";
import { canonicalJson, canonicalString, deepFreeze, sha256Hex } from "./canonical";
import { discountFacts } from "./discounts";
import { packagePerformanceMetrics, priceLessUnitCost, productRole } from "./performance-metrics";
import { copyPromptInputFromPackage, renderCopyPrompt } from "./prompt";
import { parseGenerateRequest, REMOVED_REQUEST_FIELDS } from "./request";
import { revalidate } from "./revalidate";
import { applicableDiscounts, targetingInputsFromPackage } from "./targeting";
import type { DiscountFactData, EvidencePackage } from "./types";

/**
 * The evidence package (Phase 6, task 4): built from the mirror only, every fact with its provenance, source, times,
 * validity and status; calculated values with their inputs, rule version and time; discounts applicable only when
 * Shopify's own scope says so; canonical, hashed, frozen and reproducible; validated and rendered from the package.
 */
const CAPTURED = "2026-10-01T12:00:00.000Z";
const WORKSPACE = "8fe41d08-0000-4000-8000-000000000001";
const VERSIONS = { copySystemPrompt: "sha256:0123456789abcdef", modelRouting: "routing-test" };
const SYNCED = "2026-09-30T00:00:00.000Z";
const UPDATED = "2026-09-01T00:00:00.000Z";

function discount(id: string, extra: Partial<StoreDiscountEvidence>): StoreDiscountEvidence {
  return {
    id: `gid://shopify/DiscountCodeNode/${id}`, title: `Offer ${id}`, summary: "20% off", status: "ACTIVE",
    type: "DiscountCodeBasic", starts_at: "2026-09-01T00:00:00Z", ends_at: null,
    value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none",
    items: { kind: "all" },
    ...extra,
  };
}

const DISCOUNTS: StoreDiscountEvidence[] = [
  discount("1", { title: "Store-wide 20%", items: { kind: "all" } }),
  discount("2", { items: { kind: "products", product_ids: [1001], variant_ids: [], complete: true } }),
  discount("3", { items: { kind: "products", product_ids: [], variant_ids: [11, 99], complete: true } }),
  discount("4", { items: { kind: "products", product_ids: [2002], variant_ids: [], complete: true } }),
  discount("5", { items: { kind: "products", product_ids: [2002], variant_ids: [], complete: false } }),
  discount("6", { items: { kind: "collections" } }),
  discount("7", { type: "DiscountAutomaticFreeShipping", items: { kind: "none" } }),
  discount("8", { title: "All products 30% off", items: { kind: "unknown", reason: "app_discount" } }),
  discount("9", { ends_at: "2026-09-30T00:00:00Z" }),
  discount("10", { starts_at: "2026-12-01T00:00:00Z" }),
];

function source(): EvidenceSource {
  return {
    workspace_id: WORKSPACE,
    shop: { shop_key: 7, shopify_shop_id: "555", myshopify_domain: "kasa.myshopify.com" },
    product: {
      shopify_id: 1001, title: "Ego Pants (Noir)", handle: "ego-pants-noir", status: "ACTIVE", product_type: "Pants", vendor: "KASA",
      category: "Apparel & Accessories > Clothing > Pants", category_id: "aa-1-12", tags: ["summer", "Linen", "summer"],
      description_excerpt: "Wide-leg pants with hand-beaded cowrie details.", description_truncated: false, is_gift_card: false,
      published_at: "2026-01-01T00:00:00Z", shopify_created_at: "2026-01-01T00:00:00Z", shopify_updated_at: UPDATED, synced_at: SYNCED,
      fields_version: 3, online_store_url: "https://kasa.example/products/ego-pants-noir",
    },
    variants: [
      { shopify_id: 12, title: "M", position: 2, selected_options: [{ name: "Size", value: "M" }], price: "499.5000", compare_at_price: null,
        available_for_sale: false, country_of_origin: null, province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED },
      { shopify_id: 11, title: "S", position: 1, selected_options: [{ name: "Size", value: "S" }], price: "450", compare_at_price: "500.0",
        available_for_sale: true, country_of_origin: "NG", province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED },
    ],
    metafields: [
      { owner_type: "product", owner_shopify_id: 1001, namespace: "custom", key: "material", type: "single_line_text_field", value: "100% linen",
        value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED },
      { owner_type: "product", owner_shopify_id: 1001, namespace: "shopify", key: "activity", type: "list.metaobject_reference",
        value: JSON.stringify(["gid://shopify/Metaobject/501"]), value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED },
      { owner_type: "variant", owner_shopify_id: 12, namespace: "custom", key: "colour", type: "single_line_text_field", value: "Noir",
        value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED },
      { owner_type: "variant", owner_shopify_id: 11, namespace: "custom", key: "colour", type: "single_line_text_field", value: "Noir",
        value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED },
    ],
    metaobjects: [
      { shopify_id: 501, type: "activity", display_name: "Lounging", fields: { label: "Lounging", icon: "gid://shopify/MediaImage/9" },
        shopify_updated_at: UPDATED, synced_at: SYNCED },
    ],
    settings: {
      country_code: "NG", currency: "NGN", shopify_updated_at: UPDATED, synced_at: SYNCED,
      policies: { items: [{ type: "REFUND_POLICY", title: "Refunds", url: "https://kasa.example/policies/refund", body: "Returns within 30 days." }] },
    },
    context: { fields_version: 2, discounts: DISCOUNTS, marketing: [], synced_at: SYNCED },
    sibling_titles: ["Sahara Crop Top", "Adire Shirt", "Sahara Crop Top"],
  };
}

const snapshot = {
  store: { name: "KASA", domain: "kasa.example", currency: "NGN", country: "Nigeria", platform: "shopify" },
  orders: {
    average_order_value: 400, order_count: 10, top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 80 }],
    acquisition_channels: [{ channel: "Instagram", percentage: 60 }], peak_days: [], peak_hours: [],
  },
  products: [{
    id: "1001", name: "Ego Pants (Noir)", units_sold: 2, price: 450, order_velocity: 3, repeat_purchase_rate: 0.2,
    gateway_evidence: { velocity_vs_median: { median: 1 } },
    product_decision: {
      role: "Gateway", logic_version: 2, as_of: "2026-09-29T00:00:00Z", source: "orders", role_confidence: "strong",
      first_order_count: 5, identified_first_orders: 6, first_order_reach: 0.4, later_order_count: 1, identified_later_orders: 2, later_order_reach: 0.1,
    },
  }],
  prespend: { active_discounts: DISCOUNTS, marketing_history: [], policies: [] },
  generated_at: "2026-09-29T00:00:00Z",
  data_quality: { schema_version: 3 },
} as unknown as StoreData;

const build = (overrides: Partial<Parameters<typeof buildEvidencePackage>[0]> = {}) =>
  buildEvidencePackage({ source: source(), snapshot, capturedAt: CAPTURED, merchantDescription: null, versions: VERSIONS, ...overrides });
/** The current performance figures for a package, read from `current` (the fixture snapshot unless a test says otherwise). */
const REFERENCE = { shopKey: 7, computedAt: "2026-09-29T00:05:00Z" };
const metricsFor = (pkg: EvidencePackage, current: StoreData = snapshot, targeting: "generated" | "reused" = "generated") =>
  packagePerformanceMetrics({ pkg, snapshot: current, reference: REFERENCE, targeting });
const RUNS = {
  economics: { status: "available", run_id: "econ-run-1", computed_at: "2026-10-01T12:00:05Z", version: 3, calc_version: "calc-7", policy_version: "pol-2", budget: { daily_minor_units: 9876543 } } as unknown as BriefEconomics,
  assessment: { status: "available", assessment_id: "assess-1", economics_run_id: "econ-run-1", assessed_at: "2026-10-01T12:00:06Z", version: 2 } as unknown as BriefAssessment,
};

describe("canonical JSON", () => {
  it("sorts keys, writes NFC strings, omits undefined members and writes -0 as 0", () => {
    expect(canonicalJson({ b: 1, a: { d: "é", c: -0, u: undefined }, list: [3, "x"] })).toBe('{"a":{"c":0,"d":"é"},"b":1,"list":[3,"x"]}');
    expect(canonicalString("a\u0000b\uD800c")).toBe("ab�c");
  });

  it("refuses what JSON would change silently", () => {
    for (const value of [{ n: Number.NaN }, { n: Infinity }, { d: new Date(0) }, { m: new Map() }, [undefined], { "é": 1, "é": 2 }]) {
      expect(() => canonicalJson(value)).toThrow(TypeError);
    }
  });

  it("freezes deeply", () => {
    const value = deepFreeze({ a: { b: [1, { c: 2 }] } });
    expect(Object.isFrozen(value.a.b[1])).toBe(true);
  });
});

describe("the package (I1)", () => {
  it("records the identity, catalogue metadata and every version", () => {
    const pkg = build();
    expect(pkg).toMatchObject({
      schema_version: 1,
      captured_at: CAPTURED,
      workspace: { id: WORKSPACE },
      shop: { shop_key: 7, shopify_shop_id: 555, myshopify_domain: "kasa.myshopify.com" },
      product: {
        shopify_id: 1001, title: "Ego Pants (Noir)", handle: "ego-pants-noir", status: "ACTIVE", vendor: "KASA", is_gift_card: false,
        published_at: "2026-01-01T00:00:00.000Z", shopify_updated_at: UPDATED, synced_at: SYNCED, catalogue_fields_version: 3,
      },
      versions: {
        package_schema: 1, evidence_rules: 1, attestation_policy: null, text_counting: 1, cta_mapping: 1,
        prompt: { copy_system: VERSIONS.copySystemPrompt, renderer: 2 }, model_routing: VERSIONS.modelRouting,
        calculations: { gateway_rule: 2, new_launch_rule: 1, discount_applicability: 1, shop_context_fields: 2, snapshot_schema: 3 },
      },
    });
  });

  it("gives every fact its provenance, source, times, validity and status, and labels nothing verified", () => {
    const pkg = build();
    expect(pkg.facts.length).toBeGreaterThan(10);
    for (const fact of pkg.facts) {
      expect(fact.provenance, fact.id).toBe("catalogue");
      expect(typeof fact.source.type, fact.id).toBe("string");
      expect(fact.captured_at, fact.id).toBe(CAPTURED);
      for (const key of ["shopify_updated_at", "synced_at", "valid_from", "valid_until"]) expect(fact, `${fact.id}.${key}`).toHaveProperty(key);
      expect(["active", "expired", "suspended"], fact.id).toContain(fact.status);
    }
    expect(JSON.stringify(pkg)).not.toMatch(/verified|externally_confirmed|merchant_attested/i);
  });

  it("keeps catalogue claims from metafields, referenced metaobjects and variant metafields, as the snapshot does", () => {
    const claims = build().facts.filter((f) => f.kind === "catalogue_claim");
    expect(claims.map((f) => [f.id, f.key, f.text, f.supports_claims])).toEqual([
      ["metafield:product:custom.material", "custom.material", "100% linen", true],
      ["metafield:variant:custom.colour:0", "custom.colour", "Noir", true],
      ["metaobject:501:label:via:shopify.activity", "activity.label", "Lounging", true],
    ]);
    expect(claims[1].source).toMatchObject({ type: "variant_metafield", variant_ids: [11, 12] });
  });

  it("records variants, prices and policies as facts that support no claim", () => {
    const pkg = build();
    const variants = pkg.facts.filter((f) => f.kind === "variant");
    expect(variants.map((f) => [f.id, f.data?.price, f.data?.compare_at_price, f.data?.available_for_sale])).toEqual([
      ["variant:11", "450.00", "500.00", true],
      ["variant:12", "499.50", null, false],
    ]);
    const policy = pkg.facts.find((f) => f.kind === "policy");
    expect(policy).toMatchObject({ id: "policy:REFUND_POLICY", supports_claims: false, data: { body_sha256: sha256Hex("Returns within 30 days.") } });
    expect(money("12")).toBe("12.00");
    expect(money("12.3400")).toBe("12.34");
    expect(money("n/a")).toBeNull();
  });

  it("keeps tags, type, category, store country, aggregates and the merchant's description as non-claimable context", () => {
    const pkg = build({ merchantDescription: "Our summer staple." });
    for (const [key, item] of Object.entries(pkg.context)) {
      if (item) expect(item.claimable, key).toBe(false);
    }
    expect(pkg.context.tags.value).toEqual(["Linen", "summer"]);
    expect(pkg.context.product_type.value).toBe("Pants");
    expect(pkg.context.category.value).toBe("Apparel & Accessories > Clothing > Pants");
    expect(pkg.context.merchant_description).toEqual({ provenance: "merchant_stated", sha256: sha256Hex("Our summer staple."), characters: 18, claimable: false });
    expect(canonicalJson(pkg)).not.toContain("Our summer staple.");
    expect(pkg.facts.some((f) => f.text === "Pants" || f.text === "Linen")).toBe(false);
  });

  it("keeps the merchant's description only when it says something the catalogue does not", () => {
    const s = source();
    expect(merchantDescriptionFor("  Wide-leg pants with   hand-beaded cowrie details. ", s)).toBeNull();
    expect(merchantDescriptionFor("ego pants (noir)", s)).toBeNull();
    expect(merchantDescriptionFor("   ", s)).toBeNull();
    expect(merchantDescriptionFor(undefined, s)).toBeNull();
    expect(merchantDescriptionFor("Cut for the heat.", s)).toBe("Cut for the heat.");
  });

  it("records calculated values with their inputs, rule version and time", () => {
    const pkg = build();
    expect(pkg.calculated.gateway).toEqual({
      provenance: "omnitarget_calculated", rule: "gateway_role", rule_version: 2, computed_at: "2026-09-29T00:00:00.000Z",
      status: "available", reason: null, value: "Gateway",
      inputs: {
        source: "orders", as_of: "2026-09-29T00:00:00.000Z", confidence: "strong", first_order_count: 5, identified_first_orders: 6,
        first_order_reach: 0.4, later_order_count: 1, identified_later_orders: 2, later_order_reach: 0.1,
        order_velocity: 3, median_velocity: 1, repeat_purchase_rate: 0.2,
      },
    });
    expect(pkg.calculated.new_launch).toEqual({
      provenance: "omnitarget_calculated", rule: "new_launch", rule_version: 1, computed_at: CAPTURED, status: "available", reason: null,
      value: true, inputs: { units_sold: 2, threshold: 3, units_as_of: "2026-09-29T00:00:00.000Z" },
    });
    // Economics and assessment are added by sealing, after the last model call.
    expect(pkg.calculated.economics).toBeNull();
    expect(pkg.calculated.assessment).toBeNull();
  });

  it("says why a calculated value is unavailable rather than guessing it", () => {
    expect(build({ snapshot: null }).calculated.gateway).toMatchObject({ status: "unavailable", reason: "snapshot_unavailable", value: null, inputs: null });
    expect(build({ snapshot: null }).calculated.new_launch).toMatchObject({ status: "unavailable", reason: "snapshot_unavailable", value: null });
    // Its orders are still being read: not a new launch, and no Gateway either.
    const unread = withoutUnconfirmed(snapshot as unknown as StoreData, { products: true, stock: true, orders: false, customers: false });
    expect(build({ snapshot: unread }).calculated.new_launch).toMatchObject({ status: "unavailable", reason: "orders_not_read", value: null });
    expect(build({ snapshot: unread }).calculated.gateway).toMatchObject({ status: "unavailable", value: null });
    const other = { ...snapshot, products: [] } as unknown as StoreData;
    expect(build({ snapshot: other }).calculated.gateway).toMatchObject({ status: "unavailable", reason: "product_not_in_snapshot" });
  });

  it("keeps the other products' titles for code only, sorted and unique", () => {
    expect(build().code_only).toEqual({ sibling_titles: ["Adire Shirt", "Sahara Crop Top"], sibling_titles_truncated: false });
  });

  it("is frozen in memory", () => {
    const pkg = build();
    expect(Object.isFrozen(pkg)).toBe(true);
    expect(Object.isFrozen(pkg.facts[0])).toBe(true);
    expect(() => { (pkg.product as { title: string }).title = "Other"; }).toThrow(TypeError);
  });
});

describe("discount applicability (task 4, D)", () => {
  const facts = () => discountFacts({ discounts: DISCOUNTS, contextFieldsVersion: 2, syncedAt: SYNCED, productId: 1001, variantIds: [11, 12], capturedAt: CAPTURED });
  const applies = (list = facts()) => Object.fromEntries(list.map((f) => {
    const data = f.data as unknown as DiscountFactData;
    return [f.id.replace("discount:gid://shopify/DiscountCodeNode/", ""), [data.applicability.applies, data.applicability.reason]];
  }));

  it("is confirmed only by Shopify's own scope; anything else is unknown, never eligibility, and never read from the title", () => {
    expect(applies()).toEqual({
      "1": ["all_products", "shopify_all_items"],
      "2": ["product", "product_listed"],
      "3": ["variants", "variants_listed"],
      "4": ["not_applicable", "not_listed"],
      "5": ["unknown", "list_incomplete"],
      "6": ["unknown", "collections_not_mirrored"],
      "7": ["unknown", "shipping_discount"],
      "8": ["unknown", "app_discount"],
      "9": ["all_products", "shopify_all_items"],
      "10": ["all_products", "shopify_all_items"],
    });
    const variants = facts().find((f) => f.id.endsWith("/3"))!.data as unknown as DiscountFactData;
    expect(variants.applicability.variant_ids).toEqual([11]);
  });

  it("is unknown for every discount of a shop context read before applicability was recorded", () => {
    const old = discountFacts({ discounts: DISCOUNTS, contextFieldsVersion: 1, syncedAt: SYNCED, productId: 1001, variantIds: [11], capturedAt: CAPTURED });
    expect(new Set(Object.values(applies(old)).map(([a, r]) => `${a}:${r}`))).toEqual(new Set(["unknown:recorded_without_applicability"]));
  });

  it("records the discount's ID, type, value, window and status at capture, and supports no claim", () => {
    const list = facts();
    const first = list.find((f) => f.id.endsWith("/1"))!;
    expect(first).toMatchObject({
      kind: "discount", provenance: "catalogue", source: { type: "discount", discount_id: "gid://shopify/DiscountCodeNode/1" },
      text: "Store-wide 20%", supports_claims: false, valid_from: "2026-09-01T00:00:00.000Z", valid_until: null, status: "active",
      data: { discount_type: "DiscountCodeBasic", method: "code", value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none" },
    });
    expect(list.find((f) => f.id.endsWith("/9"))!.status).toBe("expired");
    expect(list.find((f) => f.id.endsWith("/10"))!.status).toBe("suspended");
    expect(list.every((f) => !f.supports_claims)).toBe(true);
  });

  it("gives the targeting step only the discounts confirmed to apply and active at capture", () => {
    const listed = applicableDiscounts(build()).map((d) => d.id.replace("gid://shopify/DiscountCodeNode/", ""));
    expect(listed).toEqual(["1", "2", "3"]);
    expect(applicableDiscounts(build()).find((d) => d.id.endsWith("/3"))!.summary).toMatch(/some of this product's variants only/);
  });
});

describe("storage and reproducibility (task 4, E and F)", () => {
  function shuffled(): EvidenceSource {
    const s = source();
    return {
      ...s,
      product: { ...s.product, tags: [...(s.product.tags ?? [])].reverse() },
      variants: [...s.variants].reverse(),
      metafields: [...s.metafields].reverse(),
      metaobjects: [...s.metaobjects].reverse(),
      context: { ...s.context!, discounts: [...DISCOUNTS].reverse() },
      sibling_titles: [...s.sibling_titles].reverse(),
    };
  }

  it("seals to canonical text keyed by its SHA-256, recording the runs by ID and never their amounts", () => {
    const sealed = sealEvidencePackage(build(), RUNS);
    expect(sealed.sha256).toBe(sha256Hex(sealed.canonical));
    expect(sealed.canonical).toBe(canonicalJson(JSON.parse(sealed.canonical)));
    expect(sealed.pkg.calculated.economics).toEqual({
      provenance: "omnitarget_calculated", status: "available", reason: null, run_id: "econ-run-1", based_on_run_id: null,
      computed_at: "2026-10-01T12:00:05.000Z", versions: { brief_economics: 3, calc_version: "calc-7", policy_version: "pol-2" },
    });
    expect(sealed.pkg.calculated.assessment).toMatchObject({ run_id: "assess-1", based_on_run_id: "econ-run-1" });
    expect(sealed.canonical).not.toMatch(/9876543|daily_minor_units|budget/);
    expect(Object.isFrozen(sealed)).toBe(true);
    const unrecorded = sealEvidencePackage(build(), { economics: null, assessment: null });
    expect(unrecorded.pkg.calculated.economics).toMatchObject({ status: "unavailable", reason: "not_recorded", run_id: null });
  });

  it("rebuilds to the same hash from the same state, versions and capture time, whatever order the rows arrive in", () => {
    const a = sealEvidencePackage(build(), RUNS);
    const b = sealEvidencePackage(build({ source: shuffled() }), RUNS);
    expect(b.canonical).toBe(a.canonical);
    expect(b.sha256).toBe(a.sha256);
    expect(sealEvidencePackage(build({ capturedAt: "2026-10-01T12:00:01.000Z" }), RUNS).sha256).not.toBe(a.sha256);
    expect(sealEvidencePackage(build({ versions: { ...VERSIONS, modelRouting: "other" } }), RUNS).sha256).not.toBe(a.sha256);
  });

  it("reads a stored package back exactly, and refuses text that is not canonical or not of this schema", () => {
    const sealed = sealEvidencePackage(build(), RUNS);
    const read = parseStoredPackage(sealed.canonical);
    expect(canonicalJson(read)).toBe(sealed.canonical);
    expect(Object.isFrozen(read)).toBe(true);
    expect(() => parseStoredPackage(JSON.stringify(JSON.parse(sealed.canonical), null, 2))).toThrow(/not canonical/);
    expect(() => parseStoredPackage(canonicalJson({ ...JSON.parse(sealed.canonical), schema_version: 2 }))).toThrow(/unsupported schema/);
  });

  it("varies from a stored package as captured: same facts and time, this generation's prompt and routing, runs recorded again", () => {
    const stored = parseStoredPackage(sealEvidencePackage(build(), RUNS).canonical);
    const redraft = redraftEvidencePackage(stored, { copySystemPrompt: "sha256:newer", modelRouting: "routing-new" });
    expect(redraft.captured_at).toBe(CAPTURED);
    expect(redraft.facts).toEqual(stored.facts);
    expect(redraft.calculated.gateway).toEqual(stored.calculated.gateway);
    expect(redraft.calculated.economics).toBeNull();
    expect(redraft.versions.prompt.copy_system).toBe("sha256:newer");
    expect(redraft.versions.model_routing).toBe("routing-new");
    expect(Object.isFrozen(redraft)).toBe(true);
  });

  it("still reads a package stored before the counting and button rules had versions, and a variation of it records today's (task 5)", () => {
    const current = build();
    const older = { ...current, versions: { ...current.versions, text_counting: null, cta_mapping: null } };
    const canonical = canonicalJson(older);
    const stored = parseStoredPackage(canonical);
    expect(stored.schema_version).toBe(1);
    expect(stored.versions).toMatchObject({ text_counting: null, cta_mapping: null });
    expect(canonicalJson(stored)).toBe(canonical);
    expect(revalidate(stored, { headline: "Wide-leg, made to move", primaryText: "In 100% linen.", description: "Wide-leg pants", cta: "Shop Now" }).errors).toEqual([]);
    expect(redraftEvidencePackage(stored, VERSIONS).versions).toMatchObject({ package_schema: 1, text_counting: TEXT_COUNT_RULES_VERSION, cta_mapping: CTA_MAP_VERSION });
    expect(stored.versions.text_counting).toBeNull();   // the stored package itself never changes
  });
});

describe("validation against the package (task 4, F and I1)", () => {
  const copy = (primaryText: string) => ({ headline: "Wide-leg, made to move", primaryText, description: "Wide-leg pants", cta: "Shop Now" });

  it("maps each recognised claim to the facts that support it", () => {
    const result = revalidate(build(), copy("Ego Pants (Noir) in 100% linen, with hand-beaded cowrie details."));
    expect(result.errors).toEqual([]);
    expect(result.rules_version).toBe(1);
    expect(result.mapping).toEqual(expect.arrayContaining([
      { kind: "factual_claim", claim: "100% linen", fact_ids: ["metafield:product:custom.material"] },
      { kind: "factual_claim", claim: "hand-beaded", fact_ids: ["product.description"] },
    ]));
  });

  it("refuses a claim no fact supports, and any other product's title", () => {
    expect(revalidate(build(), copy("Ego Pants (Noir) in pure silk.")).errors.join(" ")).toMatch(/silk/i);
    expect(revalidate(build(), copy("Pair the Ego Pants (Noir) with the Sahara Crop Top.")).errors.join(" ")).toMatch(/Sahara Crop Top/);
  });

  it("re-validating the stored package reproduces the result and the mapping", () => {
    const draft = build();
    const stored = parseStoredPackage(sealEvidencePackage(draft, RUNS).canonical);
    for (const text of ["Ego Pants (Noir) in 100% linen, with hand-beaded cowrie details.", "Ego Pants (Noir) in pure silk."]) {
      expect(revalidate(stored, copy(text))).toEqual(revalidate(draft, copy(text)));
    }
  });

  it("does not take the product type as evidence, as the legacy rules did", () => {
    const s = source();
    const plain: EvidenceSource = { ...s, product: { ...s.product, product_type: "Pure Linen Pants" }, metafields: [] };
    const pkg = build({ source: plain });
    const text = copy("Ego Pants (Noir): wide-leg pants in pure linen.");
    expect(revalidate(pkg, text).errors.join(" ")).toMatch(/pure linen/i);
    const legacy = buildCopyValidationEvidence(
      { id: "1001", name: "Ego Pants (Noir)", description: s.product.description_excerpt!, tags: [], product_type: "Pure Linen Pants" },
      [], "",
    );
    expect(validateCopy(text, legacy.groundedProductEvidence, legacy.forbiddenProductNames, legacy.factualEvidence)).toEqual([]);
  });
});

describe("the request contract (task 4, A)", () => {
  const valid = { requestId: "2f6a1c3e-6b8f-4c1d-9a7e-0d1f2a3b4c5d", brandName: " KASA ", productId: "1001" };

  it("accepts the product's Shopify ID and the merchant's own choices", () => {
    const parsed = parseGenerateRequest({ ...valid, merchantDescription: "Notes", campaignGoal: "Drive Website Sales", imageUrl: null });
    expect(parsed).toEqual({ ok: true, request: { ...valid, brandName: "KASA", productId: 1001, merchantDescription: "Notes", campaignGoal: "Drive Website Sales", imageUrl: null } });
  });

  it.each(REMOVED_REQUEST_FIELDS)("refuses %s, by name, uncharged", (field) => {
    const parsed = parseGenerateRequest({ ...valid, [field]: "x" });
    expect(parsed).toMatchObject({ ok: false, body: { error: "invalid_request", fields: [field], charged: false, requestId: valid.requestId } });
    if (!parsed.ok) expect(parsed.body.message).toContain(field);
  });

  it("refuses unknown fields, a missing product, a variation without its campaign, and a body that is not an object", () => {
    expect(parseGenerateRequest({ ...valid, workspaceId: WORKSPACE })).toMatchObject({ ok: false, body: { fields: ["workspaceId"] } });
    expect(parseGenerateRequest({ brandName: "KASA" })).toMatchObject({ ok: false, body: { fields: ["productId"], requestId: null } });
    expect(parseGenerateRequest({ brandName: "KASA", isRegeneration: true })).toMatchObject({ ok: false, body: { fields: ["campaignId"] } });
    expect(parseGenerateRequest({ ...valid, productId: "1e3" })).toMatchObject({ ok: false, body: { fields: ["productId"] } });
    expect(parseGenerateRequest(null)).toMatchObject({ ok: false, body: { error: "invalid_request", charged: false } });
  });
});

describe("the copy prompt from the package (task 4, G)", () => {
  const settings = { brandName: "KASA", audience: "Broad", goal: "Drive Website Sales", tone: "Let AI decide", media: "none" as const, decisions: null, nameRule: "" };

  it("states the package's facts, the merchant's notes under their own label, and nothing as verified", () => {
    const pkg = build({ merchantDescription: "Cut for the heat." });
    const prompt = renderCopyPrompt(copyPromptInputFromPackage(pkg, settings, "Cut for the heat.", metricsFor(pkg)));
    expect(prompt).toContain("Product: Ego Pants (Noir)");
    expect(prompt).toContain("Shopify product description: Wide-leg pants with hand-beaded cowrie details.");
    expect(prompt).toContain("Shopify catalogue claims (the merchant's own Shopify product data): custom.material: 100% linen; custom.colour: Noir; activity.label: Lounging");
    // M (499.50) is not available for sale, so its price is not the product's.
    expect(prompt).toContain("Product Price: 450.00 NGN");
    expect(prompt).not.toContain("499.50");
    expect(prompt).toContain("Store Primary Country: Nigeria");
    expect(prompt).toContain("Variants in the Shopify catalogue: S, M (not available for sale)");
    expect(prompt).toContain("Merchant's notes for this brief (their own words, and as good a source as the Shopify description): Cut for the heat.");
    expect(prompt).toContain("Omnitarget's calculation from this store's paid orders classifies this product as a GATEWAY PRODUCT");
    expect(prompt).toContain("NEW LAUNCH BRIEF");
    expect(prompt).not.toMatch(/\bverified\b|\bproven\b/i);
    for (const sibling of pkg.code_only.sibling_titles) expect(prompt).not.toContain(sibling);
  });

  it("has no notes line when the merchant wrote none", () => {
    const pkg = build();
    expect(renderCopyPrompt(copyPromptInputFromPackage(pkg, settings, null, metricsFor(pkg)))).not.toContain("Merchant's notes");
  });

  it("takes product facts from the merchant's words, never from what a photo or a video shows or has written on it", () => {
    const pkg = build();
    const prompt = (media: "image" | "video" | "none") => renderCopyPrompt(copyPromptInputFromPackage(pkg, { ...settings, media }, null, metricsFor(pkg)));
    const merchantOnly = "State a material, closure or feature only when the merchant's own words give it";
    expect(prompt("video")).toContain(`${merchantOnly}: the title, the Shopify description, the catalogue claims, the variants or the notes. A video is not a source, and neither are words that can be read in it, such as on a label or packaging.`);
    expect(prompt("video")).toContain("You may write about the action and the setting it shows.");
    expect(prompt("video")).toContain("Another thing it shows, such as a tool or an accessory, does not come with the product unless the merchant says so: never suggest that it does.");
    expect(prompt("image")).toContain(`${merchantOnly}: the title, the Shopify description, the catalogue claims, the variants or the notes. An image alone is not a source.`);
    expect(prompt("none")).not.toContain("not a source");
  });

  it("gives the targeting step the package's product and only the discounts that apply", () => {
    const { product, snapshot: forTargeting } = targetingInputsFromPackage(build(), snapshot, null);
    expect(product).toMatchObject({ id: "1001", name: "Ego Pants (Noir)", description: "Wide-leg pants with hand-beaded cowrie details.", price: 450, tags: ["Linen", "summer"] });
    expect(product.catalog_claims).toEqual([
      { key: "custom.material", value: "100% linen", source: "product_metafield" },
      { key: "custom.colour", value: "Noir", source: "variant_metafield" },
      { key: "activity.label", value: "Lounging", source: "referenced_metaobject" },
    ]);
    expect(forTargeting.prespend?.active_discounts.map((d) => d.title)).toEqual(["Store-wide 20%", "Offer 2", "Offer 3"]);
    expect(forTargeting.products.find((p) => p.id === "1001")).toEqual(product);
  });
});

describe("the product's price for targeting (task 4 remediation)", () => {
  type Variant = EvidenceSource["variants"][number];
  const variant = (id: number, price: unknown, available_for_sale: boolean | null): Variant =>
    ({ shopify_id: id, title: `V${id}`, position: id, selected_options: [], price, compare_at_price: null, available_for_sale,
      country_of_origin: null, province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED }) as Variant;
  const withVariants = (variants: Variant[]) => build({ source: { ...source(), variants } });
  // A mirrored product priced 33 and a store whose average order value is 77: neither is this product's price.
  const mirroredAt = (price: number) => ({
    ...snapshot,
    orders: { ...snapshot.orders, average_order_value: 77 },
    products: snapshot.products.map((p) => ({ ...p, price })),
  }) as StoreData;

  it("is the lowest price among variants available for sale, never an unavailable one's", () => {
    expect(lowestPrice(withVariants([variant(1, "10", false), variant(2, "25.50", true), variant(3, "30", true)]))).toBe("25.50");
    expect(lowestPrice(build())).toBe("450.00");
  });

  it("does not treat an availability that is null as saleable", () => {
    expect(lowestPrice(withVariants([variant(1, "10", null), variant(2, "25", true)]))).toBe("25.00");
    expect(lowestPrice(withVariants([variant(1, "10", null)]))).toBeNull();
  });

  it("is null when no variant is available for sale or the product has none", () => {
    expect(lowestPrice(withVariants([variant(1, "10", false), variant(2, "20", null)]))).toBeNull();
    expect(lowestPrice(withVariants([]))).toBeNull();
  });

  it("ignores prices that are missing, malformed, zero or negative", () => {
    expect(lowestPrice(withVariants([
      variant(1, null, true), variant(2, "n/a", true), variant(3, "0", true), variant(4, "-5", true), variant(5, "", true), variant(6, "40", true),
    ]))).toBe("40.00");
    expect(lowestPrice(withVariants([
      variant(1, null, true), variant(2, "n/a", true), variant(3, "0", true), variant(4, "-5", true), variant(5, "", true),
    ]))).toBeNull();
  });

  it("ignores stored price text that is not canonical money text or not a positive amount", () => {
    // A built package only ever holds money() text, so the guard is exercised on package text read back as stored.
    const pkg = build();
    const withRawPrices = (prices: unknown[]) => {
      let next = 0;
      const facts = pkg.facts.filter((f) => f.kind !== "variant");
      for (const price of prices) facts.push({ ...pkg.facts.find((f) => f.kind === "variant")!, id: `variant:${next++}`, data: { price, available_for_sale: true } });
      return { ...pkg, facts };
    };
    expect(lowestPrice(withRawPrices(["n/a", "", " 12.50", "12.5", "1e3", "NaN", "Infinity", "0.00", "-5.00", 12.5, null]))).toBeNull();
    expect(lowestPrice(withRawPrices(["n/a", "12.50", "20.00"]))).toBe("12.50");
  });

  it("is null for the targeting step when no price is saleable: never the mirrored product's, the average order value, 50 or 0", () => {
    const pkg = withVariants([variant(1, "10", false), variant(2, null, true)]);
    const { product, snapshot: forTargeting } = targetingInputsFromPackage(pkg, mirroredAt(33), null);
    expect(product.price).toBeNull();
    // The store-wide list's entry for the target carries the package's own (unknown) price, never the mirrored product's 33:
    // this list is also what the brief's bounded evidence saves.
    const listed = forTargeting.products.find((p) => p.id === "1001");
    expect(listed).toBeDefined();
    expect(listed?.price).toBeNull();
  });

  it("adds nothing to the store-wide list when no price is saleable and the product is not mirrored", () => {
    const pkg = withVariants([variant(1, "10", false)]);
    const unmirrored = { ...mirroredAt(33), products: [] } as unknown as StoreData;
    const { product, snapshot: forTargeting } = targetingInputsFromPackage(pkg, unmirrored, null);
    expect(product.price).toBeNull();
    expect(forTargeting.products).toEqual([]);
  });

  it("does not take the mirrored product's price even when it is lower than the package's saleable price", () => {
    const { product, snapshot: forTargeting } = targetingInputsFromPackage(withVariants([variant(1, "90", true)]), mirroredAt(33), null);
    expect(product.price).toBe(90);
    expect(forTargeting.products.find((p) => p.id === "1001")?.price).toBe(90);
  });

  it("is the package's lowest saleable price as a number when there is one", () => {
    const { product } = targetingInputsFromPackage(withVariants([variant(1, "12", false), variant(2, "25.50", true)]), mirroredAt(33), null);
    expect(product.price).toBe(25.5);
  });

  it("is the copy prompt's price range too: saleable variants only, Unknown when none", () => {
    const settings = { brandName: "KASA", audience: "Broad", goal: "Drive Website Sales", tone: "Let AI decide", media: "none" as const, decisions: null, nameRule: "" };
    const copyPrompt = (pkg: EvidencePackage) => renderCopyPrompt(copyPromptInputFromPackage(pkg, settings, null, metricsFor(pkg)));
    const mixed = copyPrompt(withVariants([variant(1, "10", false), variant(2, "25.50", true), variant(3, "30", true), variant(4, "99", false)]));
    expect(mixed).toContain("Product Price: 25.50–30.00 NGN");
    expect(mixed).not.toMatch(/10\.00|99\.00/);
    expect(copyPrompt(withVariants([variant(1, "10", false)]))).toContain("Product Price: Unknown");
  });
});

describe("current performance metrics (task 4 decision, 2026-12-06)", () => {
  const settings = { brandName: "KASA", audience: "Broad", goal: "Drive Website Sales", tone: "Let AI decide", media: "none" as const, decisions: null, nameRule: "" };
  const decision = snapshot.products[0].product_decision!;
  /** The fixture snapshot with its one product patched (null: the product is not in it) and its order aggregates patched. */
  const snapshotWith = (patch: Record<string, unknown> | null, orders: Record<string, unknown> = {}) => ({
    ...snapshot,
    orders: { ...snapshot.orders, ...orders },
    products: patch === null ? [] : [{ ...snapshot.products[0], ...patch }],
  }) as unknown as StoreData;

  it("records the snapshot it was read from, and the product's and the store's figures", () => {
    const pkg = build();
    const metrics = metricsFor(pkg);
    expect(metrics).toEqual({
      version: 1,
      kind: "package",
      targeting: "generated",
      // The time the snapshot was stored (the given reference) and the time its figures describe; never the generation time.
      snapshot: { source: "shop_insights", shop_key: 7, computed_at: "2026-09-29T00:05:00.000Z", as_of: "2026-09-29T00:00:00.000Z", schema_version: 3 },
      product: {
        units_sold: 2, revenue: null, order_count: null, order_velocity: 3, median_velocity: 1, first_time_buyer_ratio: null,
        first_time_buyer_count: null, unique_customer_count: null, repeat_purchase_rate: 0.2, top_acquisition_channel: null,
        unit_cost: null, unit_cost_currency: null, unit_cost_coverage: null, in_stock: null, has_partial_stock: null,
        in_stock_variant_count: null, total_variant_count: null, gateway_classification: null, product_decision: decision,
      },
      store: {
        average_order_value: 400, order_count: 10, orders_last_30_days: null, repeat_customer_rate: null, oldest_order_date: null, peak_days: [],
        top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 80 }], top_channel: { channel: "Instagram", percentage: 60 },
        acquisition_channels: [{ channel: "Instagram", percentage: 60 }], analytics: null,
      },
      role: { value: "Gateway", source: "product_decision" },
      new_launch: { value: true, units_sold: 2, threshold: 3, rule_version: 1 },
      price_less_unit_cost: { value: null, price: "450.00", unit_cost: null, reason: "no_unit_cost" },
    });
    // From the same snapshot, the store figures are the ones the package captured.
    expect(metrics.store.top_locations).toEqual(pkg.context.top_locations.value);
    expect(metrics.store.top_channel).toEqual(pkg.context.top_channel.value);
    expect(metrics.store.average_order_value).toBe(pkg.context.average_order_value.value);
    expect(metricsFor(pkg, snapshot, "reused").targeting).toBe("reused");
    expect(packagePerformanceMetrics({ pkg, snapshot, reference: { shopKey: 7, computedAt: null }, targeting: "generated" }).snapshot.computed_at).toBeNull();
  });

  it("reads every figure the snapshot holds, the leading three channels and the funnel keys it states; an invalid figure is null", () => {
    const current = snapshotWith({
      revenue: 900, order_count: 4, first_time_buyer_ratio: 0.5, first_time_buyer_count: 3, unique_customer_count: 6, top_acquisition_channel: "Instagram",
      unit_cost: 120, unit_cost_currency: "NGN", unit_cost_coverage: "complete", in_stock: true, has_partial_stock: false, in_stock_variant_count: 2,
      total_variant_count: 3, gateway_classification: "Hybrid", order_velocity: "fast", units_sold: 7,
    }, {
      orders_last_30_days: 4, repeat_customer_rate: 0.25, oldest_order_date: "2026-01-01", peak_days: ["Friday", "Saturday"],
      acquisition_channels: ["Instagram", "TikTok", "Email", "Direct"].map((channel, i) => ({ channel, order_count: 4 - i, percentage: 40 - i * 10 })),
    });
    (current as { prespend?: unknown }).prespend = {
      analytics: { window_days: 30, sessions: 900, visitors: 500, sessions_with_cart_additions: 90, sessions_that_reached_checkout: 40, sessions_that_completed_checkout: 20,
        conversion_rate: 0.022, gross_sales: 5000, recent_funnel: { source: "shopifyql_sessions", window_days: 30, sessions: 300 } },
    };
    const metrics = metricsFor(build(), current);
    expect(metrics.product).toMatchObject({
      units_sold: 7, revenue: 900, order_count: 4, order_velocity: null, first_time_buyer_ratio: 0.5, first_time_buyer_count: 3, unique_customer_count: 6,
      top_acquisition_channel: "Instagram", unit_cost: 120, unit_cost_currency: "NGN", unit_cost_coverage: "complete", in_stock: true,
      has_partial_stock: false, in_stock_variant_count: 2, total_variant_count: 3, gateway_classification: "Hybrid",
    });
    expect(metrics.store).toMatchObject({ orders_last_30_days: 4, repeat_customer_rate: 0.25, oldest_order_date: "2026-01-01", peak_days: ["Friday", "Saturday"] });
    expect(metrics.store.acquisition_channels).toEqual([
      { channel: "Instagram", percentage: 40 }, { channel: "TikTok", percentage: 30 }, { channel: "Email", percentage: 20 },
    ]);
    // Only the funnel fields the record keeps, as the snapshot stores them.
    expect(metrics.store.analytics).toEqual({
      window_days: 30, sessions: 900, sessions_with_cart_additions: 90, sessions_that_reached_checkout: 40, sessions_that_completed_checkout: 20,
      conversion_rate: 0.022, recent_funnel: { source: "shopifyql_sessions", window_days: 30, sessions: 300 },
    });
  });

  it("takes the role from the product decision, else the gateway classification, else none; a product missing from the snapshot has none", () => {
    const role = (patch: Record<string, unknown> | null) => metricsFor(build(), snapshotWith(patch));
    expect(role({}).role).toEqual({ value: "Gateway", source: "product_decision" });
    // A decision wins over a classification that disagrees.
    expect(role({ gateway_classification: "Hybrid" }).role).toEqual({ value: "Gateway", source: "product_decision" });
    expect(role({ product_decision: undefined, gateway_classification: "Consideration" }).role).toEqual({ value: "Consideration", source: "gateway_classification" });
    expect(role({ product_decision: undefined }).role).toEqual({ value: null, source: null });
    expect(productRole(undefined)).toEqual({ value: null, source: null });
    const missing = role(null);
    expect(missing.product).toBeNull();
    expect(missing.role).toEqual({ value: null, source: null });
    expect(missing.new_launch).toEqual({ value: null, units_sold: null, threshold: 3, rule_version: 1 });
    expect(missing.price_less_unit_cost).toEqual({ value: null, price: "450.00", unit_cost: null, reason: "product_not_in_snapshot" });
  });

  it("is new-launch only on the current units: three or more is not", () => {
    expect(metricsFor(build(), snapshotWith({ units_sold: 2 })).new_launch.value).toBe(true);
    expect(metricsFor(build(), snapshotWith({ units_sold: 3 })).new_launch).toMatchObject({ value: false, units_sold: 3 });
  });

  describe("the margin", () => {
    // The fixture package's lowest saleable price is variant 11 at "450" (stored as "450.00"); variant 12, at 499.50, is not saleable.
    const costed = (extra: Record<string, unknown> = {}) => snapshotWith({ unit_cost: 120, price: 9999, price_less_unit_cost: 999, ...extra });

    it("is the package's captured price less the snapshot's unit cost, never the snapshot's own price or margin", () => {
      expect(priceLessUnitCost(build(), costed().products[0])).toEqual({ value: 330, price: "450.00", unit_cost: 120, reason: null });
      expect(priceLessUnitCost(build(), costed({ unit_cost_currency: "NGN" }).products[0])).toEqual({ value: 330, price: "450.00", unit_cost: 120, reason: null });
      expect(metricsFor(build(), costed()).price_less_unit_cost.value).toBe(330);
    });

    it("is not known across currencies, without a unit cost, without a saleable price or without the product", () => {
      expect(priceLessUnitCost(build(), costed({ unit_cost_currency: "USD" }).products[0]))
        .toEqual({ value: null, price: "450.00", unit_cost: 120, reason: "currency_mismatch" });
      expect(priceLessUnitCost(build(), costed({ unit_cost: null }).products[0])).toMatchObject({ value: null, unit_cost: null, reason: "no_unit_cost" });
      const unsaleable = build({ source: { ...source(), variants: source().variants.map((v) => ({ ...v, available_for_sale: false })) } });
      expect(priceLessUnitCost(unsaleable, costed().products[0])).toEqual({ value: null, price: null, unit_cost: 120, reason: "no_saleable_price" });
      expect(priceLessUnitCost(build(), undefined)).toEqual({ value: null, price: "450.00", unit_cost: null, reason: "product_not_in_snapshot" });
    });

    it("is what the targeting step is given, in place of the mirrored product's margin, for the product and its entry in the list", () => {
      const { product, snapshot: forTargeting } = targetingInputsFromPackage(build(), costed(), null);
      expect(product.price_less_unit_cost).toBe(330);
      expect(product.price).toBe(450);
      expect(forTargeting.products.find((p) => p.id === "1001")).toMatchObject({ price: 450, price_less_unit_cost: 330, unit_cost: 120 });
    });

    it("is null for the targeting step when no price is saleable, not the mirrored product's margin", () => {
      const unsaleable = build({ source: { ...source(), variants: source().variants.map((v) => ({ ...v, available_for_sale: false })) } });
      const { product, snapshot: forTargeting } = targetingInputsFromPackage(unsaleable, costed(), null);
      expect(product.price_less_unit_cost).toBeNull();
      expect(forTargeting.products.find((p) => p.id === "1001")?.price_less_unit_cost).toBeNull();
    });
  });

  it("writes the copy prompt with the current role, new-launch status and store figures, and the package's catalogue facts as captured", () => {
    const pkg = build();
    // The package captured a gateway, new-launch product in an Instagram-led Lagos store with an average order value of 400.
    expect(pkg.calculated.gateway.value).toBe("Gateway");
    expect(pkg.calculated.new_launch.value).toBe(true);
    const current = snapshotWith({
      name: "Ego Pants Renamed", price: 9123, description: "A different description.", tags: ["other-tag"],
      catalog_claims: [{ key: "custom.material", value: "100% silk", source: "product_metafield" }],
      units_sold: 40, product_decision: { ...decision, role: "Consideration" },
    }, {
      average_order_value: 999, top_locations: [{ city: "Abuja", country: "Nigeria", percentage: 70 }],
      acquisition_channels: [{ channel: "TikTok", order_count: 5, percentage: 55 }],
    });
    const prompt = renderCopyPrompt(copyPromptInputFromPackage(pkg, settings, null, metricsFor(pkg, current)));
    expect(prompt).toContain("CONSIDERATION PRODUCT");
    expect(prompt).not.toContain("GATEWAY PRODUCT");
    expect(prompt).not.toContain("NEW LAUNCH BRIEF");
    expect(prompt).toMatch(/Price Position: (?:Less than|About the same as|More than) the store's usual order/);
    expect(prompt).not.toContain("999");
    expect(prompt).toContain("Top Customer Locations: Abuja (Nigeria)");
    expect(prompt).toContain("Primary Entry Channel: TikTok (55% of historical store orders)");
    expect(prompt).not.toContain("Instagram");
    // The catalogue facts are the package's, though the current snapshot's mirrored product differs in each.
    expect(prompt).toContain("Product: Ego Pants (Noir)");
    expect(prompt).toContain("Shopify product description: Wide-leg pants with hand-beaded cowrie details.");
    expect(prompt).toContain("Product Price: 450.00 NGN");
    expect(prompt).toContain("never state them as product facts): Linen, summer");
    expect(prompt).toContain("custom.material: 100% linen");
    for (const fromCurrentSnapshot of ["Ego Pants Renamed", "9123", "A different description.", "other-tag", "silk"]) expect(prompt).not.toContain(fromCurrentSnapshot);
  });

  it("states no role, and no new launch, when the snapshot has no such product", () => {
    const pkg = build();
    const prompt = renderCopyPrompt(copyPromptInputFromPackage(pkg, settings, null, metricsFor(pkg, snapshotWith(null))));
    expect(prompt).not.toMatch(/GATEWAY PRODUCT|CONSIDERATION PRODUCT|NEW LAUNCH BRIEF/);
  });

  it("leaves the package, and so its hash, untouched", () => {
    const pkg = build();
    const before = canonicalJson(pkg);
    const sealedBefore = sealEvidencePackage(pkg, RUNS);
    const current = snapshotWith({ unit_cost: 120, units_sold: 40, product_decision: { ...decision, role: "Consideration" } }, { average_order_value: 999 });
    metricsFor(pkg, current);
    copyPromptInputFromPackage(pkg, settings, null, metricsFor(pkg, current));
    targetingInputsFromPackage(pkg, current, null);
    expect(canonicalJson(pkg)).toBe(before);
    expect(sealEvidencePackage(pkg, RUNS).sha256).toBe(sealedBefore.sha256);
    expect(canonicalJson(pkg)).not.toContain("Consideration");
  });
});
