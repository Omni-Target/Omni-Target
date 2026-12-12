import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildEvidencePackage, parseStoredPackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import {
  buildPolicyEvidenceExtension, engineEvidence, extensionMatchesPackage, namedEvidenceFields, POLICY_EVIDENCE_EXTENSION_VERSION, readExtensionMirror,
  type MirrorMetafield, type MirrorMetaobject, type MirrorProduct, type MirrorReads, type MirrorRows, type MirrorVariant, type NamedMetafield,
} from "./extension";

/**
 * Phase 6.5, task 6.5-4: the policy evidence extension. Synthetic rows only (no merchant data). The extension reads only
 * the named product's rows, only the fields the ruleset names, records completeness, and must describe the same
 * product sync as the Task 4 package it accompanies.
 */
const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const V1 = read("rulesets/meta/v1.json");

const SHOP = 7;
const PRODUCT = 1001;
const UPDATED = "2026-12-09T10:00:00.000Z";
const SYNCED = "2026-12-10T08:00:00.000Z";
const CAPTURED = "2026-12-10T09:00:00.000Z";
const RULESET_SHA = "b".repeat(64);
const TAXONOMY = { release: "2026-08", sha256: "c".repeat(64) };
const SIBLING = "Sibling product title that is never evidence";

const NAMING = {
  evidence_requirements: [
    { id: "REQ-size", metafields: [{ owner: "product", namespace: "shopify", key: "size", metaobject: { type: "shopify--size", fields: ["taxonomy_reference"] } }] },
    { id: "REQ-material", metafields: [{ owner: "variant", namespace: "custom", key: "material" }] },
  ],
  metaobject_fields: { confirmed: [{ metaobject_type: "shopify--size", field: "taxonomy_reference" }] },
};
/**
 * The builder's input for NAMING, written by hand: ruleset validation refuses NAMING while the mirror records no
 * metaobject field type, and the builder must still fail closed if it is ever given such a naming.
 */
const named = (): NamedMetafield[] => [
  { owner_type: "product", namespace: "shopify", key: "size", metaobject: { type: "shopify--size", fields: ["taxonomy_reference"] } },
  { owner_type: "variant", namespace: "custom", key: "material", metaobject: null },
];
const TYPE_UNAVAILABLE = { kind: "metaobject_field_type_unavailable", metaobject_id: 501, field: "taxonomy_reference" } as const;

const product = (over: Partial<MirrorProduct> = {}): MirrorProduct => ({
  shopify_id: PRODUCT, title: "Plain cotton crew-neck tee", vendor: "Example Outfitters", category: "Apparel & Accessories > Clothing > Shirts & Tops > T-Shirts",
  category_id: "aa-1-13-8", description_excerpt: "A plain tee.", description_truncated: false, is_bundle: false, combined_listing_role: null,
  option_names: ["Size"], shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
});
const variant = (id: number, size: string, over: Partial<MirrorVariant> = {}): MirrorVariant => ({
  shopify_id: id, title: size, selected_options: [{ name: "Size", value: size }], requires_components: false, shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
});
const metafield = (over: Partial<MirrorMetafield>): MirrorMetafield => ({
  owner_type: "product", owner_shopify_id: PRODUCT, namespace: "shopify", key: "size", type: "list.metaobject_reference",
  value_excerpt: JSON.stringify(["gid://shopify/Metaobject/501"]), value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
});
const metaobject = (over: Partial<MirrorMetaobject> = {}): MirrorMetaobject => ({
  shopify_id: 501, type: "shopify--size", handle: "size-m", display_name: "M", fields: { taxonomy_reference: "gid://shopify/TaxonomyValue/1", label: "Medium" },
  fields_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
});

const rows = (over: Partial<MirrorRows> = {}): MirrorRows => ({
  product: product(),
  variants: [variant(12, "M"), variant(11, "S")],
  metafields: [
    metafield({}),
    metafield({ owner_type: "variant", owner_shopify_id: 11, namespace: "custom", key: "material", type: "single_line_text_field", value_excerpt: "Cotton" }),
    metafield({ owner_type: "variant", owner_shopify_id: 12, namespace: "custom", key: "material", type: "single_line_text_field", value_excerpt: "Cotton" }),
  ],
  metaobjects: [metaobject()],
  ...over,
});

function source(mirror: MirrorRows): EvidenceSource {
  const p = mirror.product;
  return {
    workspace_id: "11111111-1111-4111-8111-111111111111",
    shop: { shop_key: SHOP, shopify_shop_id: 555, myshopify_domain: "synthetic.myshopify.com" },
    product: {
      shopify_id: Number(p.shopify_id), title: p.title, handle: null, status: "ACTIVE", product_type: "T-Shirts", vendor: p.vendor, category: p.category,
      category_id: p.category_id, tags: ["cotton"], description_excerpt: p.description_excerpt, description_truncated: p.description_truncated,
      is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: p.shopify_updated_at, synced_at: p.synced_at,
      fields_version: 1, online_store_url: null,
    },
    variants: mirror.variants.map((v, i) => ({
      shopify_id: Number(v.shopify_id), title: v.title, position: i + 1, selected_options: v.selected_options, price: "20.00", compare_at_price: null,
      available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: v.shopify_updated_at, synced_at: v.synced_at,
    })),
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [SIBLING],
  };
}

function stored(mirror: MirrorRows): { sha256: string; pkg: EvidencePackage } {
  const pkg = buildEvidencePackage({ source: source(mirror), snapshot: null, capturedAt: CAPTURED, merchantDescription: null, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const canonical = canonicalJson(pkg);
  return { sha256: sha256Hex(canonical), pkg: parseStoredPackage(canonical) };
}

const build = (mirror: MirrorRows = rows(), fields: readonly NamedMetafield[] = named(), packageSha256 = "a".repeat(64)) =>
  buildPolicyEvidenceExtension({ packageSha256, rulesetSha256: RULESET_SHA, taxonomy: TAXONOMY, shopKey: SHOP, mirror, named: fields });

/** Mirror reads over fixed rows that record every call, and can return rows outside the request (a misbehaving read). */
function recordingReads(world: MirrorRows, extra: { metafields?: MirrorMetafield[]; metaobjects?: MirrorMetaobject[] } = {}) {
  const calls: Array<[string, ...unknown[]]> = [];
  const reads: MirrorReads = {
    product: async (shopKey, productId) => (calls.push(["product", shopKey, productId]), shopKey === SHOP && productId === PRODUCT ? world.product : null),
    variants: async (shopKey, productId) => (calls.push(["variants", shopKey, productId]), world.variants),
    metafields: async (shopKey, owners, fields) => (calls.push(["metafields", shopKey, owners, fields]), [...world.metafields, ...(extra.metafields ?? [])]),
    metaobjects: async (shopKey, ids) => (calls.push(["metaobjects", shopKey, ids]), [...world.metaobjects, ...(extra.metaobjects ?? [])]),
  };
  return { reads, calls };
}

describe("the fields a ruleset names", () => {
  it("names no metafield or metaobject in ruleset v1", () => {
    expect(namedEvidenceFields(V1)).toEqual({ ok: true, fields: [] });
  });

  it("merges named metafields across requirements, sorted", () => {
    const metafieldsOnly = {
      evidence_requirements: [
        { id: "REQ-material", metafields: [{ owner: "variant", namespace: "custom", key: "material" }] },
        { id: "REQ-care", metafields: [{ owner: "product", namespace: "custom", key: "care" }, { owner: "variant", namespace: "custom", key: "material" }] },
      ],
    };
    expect(namedEvidenceFields(metafieldsOnly)).toEqual({ ok: true, fields: [
      { owner_type: "product", namespace: "custom", key: "care", metaobject: null },
      { owner_type: "variant", namespace: "custom", key: "material", metaobject: null },
    ] });
    expect(namedEvidenceFields({ evidence_requirements: [{ id: "x", metafields: [{ owner: "shop", namespace: "a", key: "b" }] }] }).ok).toBe(false);
  });

  it("refuses any named metaobject field, even a confirmed key, because the mirror records no field type", () => {
    const typeProblem = "named fields: requirement REQ-size: shopify--size.taxonomy_reference: no rule may rely on a metaobject field while the mirror records no field type (metaobjects.fields holds key and value only)";
    expect(namedEvidenceFields(NAMING)).toEqual({ ok: false, problems: [typeProblem] });
    // v1's own confirmed key, with v1's own confirmation (which documents the field type but cannot observe it).
    const v1 = V1 as { evidence_requirements: Array<Record<string, unknown>>; metaobject_fields: { confirmed: Array<{ field_type: string }> } };
    expect(v1.metaobject_fields.confirmed[0].field_type).toBe("product_taxonomy_value_reference");
    const reliant = { ...v1, evidence_requirements: [{ ...v1.evidence_requirements[0], id: "REQ-size", metafields: NAMING.evidence_requirements[0].metafields }] };
    expect(namedEvidenceFields(reliant)).toEqual({ ok: false, problems: [typeProblem] });
    const unconfirmed = structuredClone(NAMING);
    (unconfirmed.evidence_requirements[0].metafields[0] as { metaobject: { fields: string[] } }).metaobject.fields = ["taxonomy_reference", "label"];
    const load = namedEvidenceFields(unconfirmed);
    expect(load.ok).toBe(false);
    expect(!load.ok && load.problems).toEqual(expect.arrayContaining([
      expect.stringContaining("shopify--size.label is not a confirmed metaobject field"), expect.stringContaining("shopify--size.label: no rule may rely"),
    ]));
    const twoTypes = structuredClone(NAMING);
    twoTypes.evidence_requirements.push({ id: "REQ-other", metafields: [{ owner: "product", namespace: "shopify", key: "size", metaobject: { type: "shopify--color-pattern", fields: ["taxonomy_reference"] } }] });
    expect(namedEvidenceFields(twoTypes).ok).toBe(false);
  });
});

describe("reading the mirror", () => {
  it("reads only the named product's rows, and metafields and metaobjects only where the ruleset names them", async () => {
    const world = rows();
    const plain = recordingReads(world);
    const none = await readExtensionMirror(plain.reads, SHOP, PRODUCT, []);
    expect(plain.calls).toEqual([["product", SHOP, PRODUCT], ["variants", SHOP, PRODUCT]]);
    expect(none).toMatchObject({ metafields: [], metaobjects: [] });

    const withNamed = recordingReads(world);
    await readExtensionMirror(withNamed.reads, SHOP, PRODUCT, named());
    expect(withNamed.calls).toEqual([
      ["product", SHOP, PRODUCT],
      ["variants", SHOP, PRODUCT],
      ["metafields", SHOP, { product: PRODUCT, variants: [12, 11] }, named()],
      ["metaobjects", SHOP, [501]],
    ]);
  });

  it("drops rows a read returns outside the request: other products, other owners, unnamed fields, unreferenced metaobjects", async () => {
    const world = rows();
    const { reads, calls } = recordingReads(world, {
      metafields: [
        metafield({ owner_shopify_id: 9999 }),
        metafield({ owner_type: "variant", owner_shopify_id: 777, namespace: "custom", key: "material", type: "single_line_text_field", value_excerpt: "x" }),
        metafield({ namespace: "custom", key: "unnamed", type: "list.metaobject_reference", value_excerpt: JSON.stringify(["gid://shopify/Metaobject/888"]) }),
      ],
      metaobjects: [metaobject({ shopify_id: 888 })],
    });
    const mirror = await readExtensionMirror(reads, SHOP, PRODUCT, named());
    expect(mirror?.metafields).toHaveLength(3);
    expect(mirror?.metafields.every((m) => (m.owner_type === "product" ? m.owner_shopify_id === PRODUCT : [11, 12].includes(m.owner_shopify_id)))).toBe(true);
    expect(mirror?.metaobjects.map((o) => o.shopify_id)).toEqual([501]);
    expect(calls.find((c) => c[0] === "metaobjects")).toEqual(["metaobjects", SHOP, [501]]);
  });

  it("finds no product in another shop, and none whose row is another product's", async () => {
    const { reads } = recordingReads(rows());
    expect(await readExtensionMirror(reads, SHOP + 1, PRODUCT, [])).toBeNull();
    expect(await readExtensionMirror(reads, SHOP, PRODUCT + 1, [])).toBeNull();
    const wrong = recordingReads(rows({ product: product({ shopify_id: 2002 }) }));
    expect(await readExtensionMirror(wrong.reads, SHOP, PRODUCT, [])).toBeNull();
  });
});

describe("the extension document", () => {
  it("is canonical, versioned and hashed: the same rows give the same text in any order, and Unicode is NFC", () => {
    const first = build();
    expect(first.extension.schema_version).toBe(POLICY_EVIDENCE_EXTENSION_VERSION);
    expect(first.canonical).toBe(canonicalJson(first.extension));
    expect(first.sha256).toBe(sha256Hex(first.canonical));
    const world = rows();
    const shuffled = build({ ...world, variants: [...world.variants].reverse(), metafields: [...world.metafields].reverse() });
    expect(shuffled.sha256).toBe(first.sha256);
    const composed = build(rows({ product: product({ title: "Café tee" }) }));
    const decomposed = build(rows({ product: product({ title: "Café tee" }) }));
    expect(decomposed.sha256).toBe(composed.sha256);
    expect(build(rows({ product: product({ title: "Another tee" }) })).sha256).not.toBe(first.sha256);
  });

  it("records the package, ruleset, taxonomy, shop and product identity and the sync timestamps, in one instant form", () => {
    const ext = build(rows({ product: product({ synced_at: "2026-12-10T08:00:00Z", shopify_updated_at: new Date(UPDATED) as unknown as string }) })).extension;
    expect(ext).toMatchObject({
      evidence_package_sha256: "a".repeat(64), ruleset_sha256: RULESET_SHA, taxonomy: { release: "2026-08", snapshot_sha256: TAXONOMY.sha256 }, shop: { shop_key: SHOP },
      product: {
        shopify_id: PRODUCT, title: "Plain cotton crew-neck tee", vendor: "Example Outfitters", category_id: "aa-1-13-8", description_excerpt: "A plain tee.",
        description_truncated: false, option_names: ["Size"], is_bundle: false, combined_listing_role: null, provenance: "catalogue",
        shopify_updated_at: UPDATED, synced_at: SYNCED,
      },
    });
  });

  it("captures every variant's identity, title, options, bundle flag and timestamps, and the bundle and combined-listing flags", () => {
    const ext = build(rows({
      product: product({ is_bundle: true, combined_listing_role: "parent" }),
      variants: [variant(12, "M", { requires_components: true }), variant(11, "S")],
    })).extension;
    expect(ext.variants).toEqual([
      { shopify_id: 11, title: "S", selected_options: [{ name: "Size", value: "S" }], requires_components: false, provenance: "catalogue", shopify_updated_at: UPDATED, synced_at: SYNCED },
      { shopify_id: 12, title: "M", selected_options: [{ name: "Size", value: "M" }], requires_components: true, provenance: "catalogue", shopify_updated_at: UPDATED, synced_at: SYNCED },
    ]);
    expect(ext.product).toMatchObject({ is_bundle: true, combined_listing_role: "parent" });
    expect(build(rows({ product: product({ combined_listing_role: "something" }) })).extension.product.combined_listing_role).toBeNull();
  });

  it("captures exactly the named metafields with owner, type, value, provenance, truncation and timestamps", () => {
    const ext = build().extension;
    expect(ext.metafields.map((m) => [m.owner_type, m.owner_id, m.namespace, m.key])).toEqual([
      ["product", PRODUCT, "shopify", "size"], ["variant", 11, "custom", "material"], ["variant", 12, "custom", "material"],
    ]);
    expect(ext.metafields[0]).toEqual({
      owner_type: "product", owner_id: PRODUCT, namespace: "shopify", key: "size", type: "list.metaobject_reference",
      value_excerpt: JSON.stringify(["gid://shopify/Metaobject/501"]), value_truncated: false, managed_by: "shopify", provenance: "catalogue",
      shopify_updated_at: UPDATED, synced_at: SYNCED,
    });
    expect(ext.metafields[1].managed_by).toBe("merchant");
    expect(build(rows(), []).extension).toMatchObject({ metafields: [], metaobjects: [], completeness: { complete: true, gaps: [] } });
  });

  it("captures only the named metaobject field keys; type, handle and display name are kept for traceability only", () => {
    const ext = build().extension;
    expect(ext.metaobjects).toEqual([{
      via: { owner_type: "product", owner_id: PRODUCT, namespace: "shopify", key: "size", value_truncated: false, shopify_updated_at: UPDATED, synced_at: SYNCED },
      metaobject_id: 501, type: "shopify--size", handle: "size-m", display_name: "M", managed_by: "shopify", provenance: "catalogue", fields_truncated: false,
      fields: [{ key: "taxonomy_reference", type: null, value: "gid://shopify/TaxonomyValue/1" }], absent_fields: [],
      shopify_updated_at: UPDATED, synced_at: SYNCED,
    }]);
    expect(JSON.stringify(ext)).not.toContain("Medium");
    expect(ext.completeness).toEqual({ complete: false, gaps: [TYPE_UNAVAILABLE] });
  });

  it("records a confirmed field key whose type the mirror does not record as incomplete, and gives the engine no value for it", () => {
    // shopify--size.taxonomy_reference is v1's confirmed key; its value is present, its actual type is not recorded.
    const world = rows();
    const pkg = stored(world);
    const typeless = build(world, named(), pkg.sha256).extension;
    expect(typeless.metaobjects[0].fields).toEqual([{ key: "taxonomy_reference", type: null, value: "gid://shopify/TaxonomyValue/1" }]);
    expect(typeless.completeness).toEqual({ complete: false, gaps: [TYPE_UNAVAILABLE] });
    // The engine sees the typeless value exactly as it sees the field absent: it cannot clear anything.
    const absent = build({ ...world, metaobjects: [metaobject({ fields: { label: "Medium" } })] }, named(), pkg.sha256).extension;
    expect(absent.completeness.gaps).toEqual([{ kind: "metaobject_field_absent", metaobject_id: 501, field: "taxonomy_reference" }]);
    const evidence = engineEvidence(pkg.pkg, typeless);
    expect(evidence.metaobjects).toEqual([expect.objectContaining({ metaobject_id: 501, fields: [] })]);
    expect(evidence).toEqual(engineEvidence(pkg.pkg, absent));
    expect(JSON.stringify(evidence)).not.toContain("TaxonomyValue");
  });

  it("records missing, truncated and incomplete evidence as gaps, never as evidence", () => {
    const gaps = (mirror: MirrorRows) => build(mirror).extension.completeness;
    const world = rows();
    expect(gaps({ ...world, metafields: world.metafields.filter((m) => m.owner_shopify_id !== 12) })).toEqual({
      complete: false, gaps: [TYPE_UNAVAILABLE, { kind: "metafield_missing", owner_type: "variant", owner_id: 12, namespace: "custom", key: "material" }],
    });
    expect(gaps({ ...world, metafields: [metafield({ value_truncated: true }), ...world.metafields.slice(1)] }).gaps).toContainEqual(
      { kind: "metafield_truncated", owner_type: "product", owner_id: PRODUCT, namespace: "shopify", key: "size" });
    expect(gaps({ ...world, metaobjects: [] }).gaps).toContainEqual(
      { kind: "metaobject_missing", owner_type: "product", owner_id: PRODUCT, namespace: "shopify", key: "size", metaobject_id: 501 });
    expect(gaps({ ...world, metaobjects: [metaobject({ type: "shopify--color-pattern" })] }).gaps).toContainEqual(
      { kind: "metaobject_type_mismatch", owner_type: "product", owner_id: PRODUCT, namespace: "shopify", key: "size", metaobject_id: 501 });
    expect(gaps({ ...world, metaobjects: [metaobject({ fields_truncated: true })] }).gaps).toContainEqual({ kind: "metaobject_fields_truncated", metaobject_id: 501 });
    const absent = build({ ...world, metaobjects: [metaobject({ fields: { label: "Medium" } })] }).extension;
    expect(absent.completeness.gaps).toContainEqual({ kind: "metaobject_field_absent", metaobject_id: 501, field: "taxonomy_reference" });
    expect(absent.metaobjects[0]).toMatchObject({ fields: [], absent_fields: ["taxonomy_reference"] });
  });
});

describe("consistency with the Task 4 package", () => {
  it("agrees when both describe the same product sync", () => {
    const world = rows();
    const pkg = stored(world);
    expect(extensionMatchesPackage(pkg.pkg, pkg.sha256, build(world, named(), pkg.sha256).extension)).toEqual([]);
  });

  it("reports a different package, product sync, Shopify update, variant set or variant timestamps", () => {
    const world = rows();
    const pkg = stored(world);
    const differs = (mirror: MirrorRows, sha = pkg.sha256) => extensionMatchesPackage(pkg.pkg, pkg.sha256, build(mirror, named(), sha).extension);
    expect(differs(world, "d".repeat(64))).toEqual(["the extension names another package"]);
    expect(differs({ ...world, product: product({ synced_at: "2026-12-11T08:00:00.000Z" }) })).toEqual(["product synced_at"]);
    expect(differs({ ...world, product: product({ shopify_updated_at: "2026-12-11T08:00:00.000Z" }) })).toEqual(["product shopify_updated_at"]);
    expect(differs({ ...world, variants: [...world.variants, variant(13, "L")] })).toEqual(["variants"]);
    expect(differs({ ...world, variants: [variant(12, "M", { synced_at: "2026-12-11T08:00:00.000Z" }), variant(11, "S")] })).toEqual(["variant 12 timestamps"]);
  });
});

describe("the engine's evidence", () => {
  it("takes package facts from the package and the rest from the extension, and never reads sibling titles", () => {
    const world = rows({ product: product({ is_bundle: true, combined_listing_role: "child", description_truncated: true }), variants: [variant(11, "S", { requires_components: true })] });
    const pkg = stored(world);
    const evidence = engineEvidence(pkg.pkg, build(world, named(), pkg.sha256).extension);
    expect(evidence).toMatchObject({
      product_id: PRODUCT, category_id: "aa-1-13-8", title: "Plain cotton crew-neck tee", description_excerpt: "A plain tee.", description_truncated: true,
      product_type: "T-Shirts", tags: ["cotton"], vendor: "Example Outfitters", option_names: ["Size"], shopify_updated_at: UPDATED, is_bundle: true,
      combined_listing_role: "child",
      variants: [{ variant_id: 11, title: "S", selected_options: [{ name: "Size", value: "S" }], requires_components: true, shopify_updated_at: UPDATED }],
      metaobjects: [{ metaobject_id: 501, fields: [] }],
    });
    expect(JSON.stringify(evidence)).not.toContain(SIBLING);
  });
});
