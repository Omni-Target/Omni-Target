import "server-only";
import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { metaobjectReferenceIds } from "@/modules/ingestion/mappers";
import { supabaseAdmin } from "@/platform/supabase";
import type { MetaobjectEvidence, PolicyProductEvidence, PolicyVariantEvidence } from "./contract";

/**
 * The policy evidence extension (Phase 6.5, task 6.5-4; spec "Evidence contract with Phase 6 Task 4"). Task 4's evidence
 * package does not name several inputs the rules need, so the extension carries them, built from the same mirror rows,
 * versioned and hashed separately. Task 4's package format is unchanged.
 *
 *  - This file is the policy module's only mirror reader. It reads only the named product's rows in `products`,
 *    `product_variants`, `metafields` and `metaobjects`: never another product, sibling titles, bundle components,
 *    combined-listing members, a shop aggregate, any other table, Shopify or Meta.
 *  - Metafields and metaobject fields are read only where the ruleset names them (`evidence_requirements[].metafields`),
 *    and metaobject field keys only once `metaobject_fields.confirmed` confirms them for their type. A metaobject's type,
 *    handle, ID or display name is kept for traceability and never proves a fact. Ruleset v1 names none, so its
 *    extensions carry no metafield or metaobject.
 *  - Metaobject field types are not mirrored. The field-value contract records each value as key, type and value, but
 *    the ingestion mapper stores `metaobjects.fields` as key and value only; the type is in `metaobject_definitions`,
 *    which this file does not read. So no rule may rely on a metaobject field yet, and both boundaries fail closed:
 *    ruleset validation (`namedEvidenceFields`) refuses a ruleset that names one, even a confirmed key; and the builder,
 *    if given one, records the value with `type: null` and a `metaobject_field_type_unavailable` gap, and
 *    `engineEvidence` passes the engine no value without a type. Lifting this needs a separately approved design that
 *    mirrors each field's type (see architecture/phase-6.5-policy.md, Task 6.5-4, "Metaobject field types").
 *  - Canonical JSON by Task 4's rules (keys sorted, Unicode NFC, stable order), with its own schema version, stored
 *    append-only in policy_evidence_extensions and keyed by its SHA-256.
 *  - Completeness is recorded, never assumed: a truncated referencing metafield, a missing metaobject, an absent named
 *    field, truncated fields, a field without a recorded type or a missing named metafield is a recorded gap, and a gap
 *    never clears anything.
 *  - The package and the extension must describe the same product sync (`extensionMatchesPackage`).
 */

/** Raise on any change to the extension's shape. */
export const POLICY_EVIDENCE_EXTENSION_VERSION = 1 as const;

// ------------------------------------------------------------------------------------------- what the ruleset names

/** A metafield an evidence requirement names, and the metaobject fields it reads through it. */
export interface NamedMetafield {
  owner_type: "product" | "variant";
  namespace: string;
  key: string;
  /** Where the metafield references metaobjects: their type and the exact field keys the rules read. */
  metaobject: { type: string; fields: readonly string[] } | null;
}

export type NamedFieldsLoad = { ok: true; fields: readonly NamedMetafield[] } | { ok: false; problems: string[] };

const namedMetafieldSchema = z.strictObject({
  owner: z.enum(["product", "variant"]),
  namespace: z.string().min(1).max(255),
  key: z.string().min(1).max(64),
  metaobject: z.strictObject({ type: z.string().min(1).max(255), fields: z.array(z.string().min(1).max(64)).min(1) }).optional(),
});
const namingSchema = z.looseObject({
  evidence_requirements: z.array(z.looseObject({ id: z.string().min(1), metafields: z.array(namedMetafieldSchema).optional() })),
  metaobject_fields: z.looseObject({ confirmed: z.array(z.looseObject({ metaobject_type: z.string().min(1), field: z.string().min(1) })) }).optional(),
});

const fieldKey = (owner: string, namespace: string, key: string) => `${owner}\u0000${namespace}\u0000${key}`;
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Why no ruleset may name a metaobject field yet (see the file header). */
const METAOBJECT_FIELD_TYPE_UNAVAILABLE =
  "no rule may rely on a metaobject field while the mirror records no field type (metaobjects.fields holds key and value only)";

/**
 * The metafields and metaobject fields a ruleset's evidence requirements name, merged across requirements. A metaobject
 * field key must be confirmed for its type (the spec: "Until it is confirmed, no rule relies on it"); a malformed
 * naming, an unconfirmed key or one metafield named with two metaobject types makes the ruleset invalid.
 *
 * Any named metaobject field, confirmed or not, also makes the ruleset invalid while the mirror records no metaobject
 * field type: a value whose type is unknown cannot be evidence under the field-value contract (key, type, value), so the
 * service refuses such a ruleset (`policy_ruleset_invalid`) rather than let a rule rely on it. Metafields themselves
 * carry their type in the mirror and may be named.
 */
export function namedEvidenceFields(content: unknown): NamedFieldsLoad {
  const parsed = namingSchema.safeParse(content);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `named fields: ${issue.path.join(".")}: ${issue.message}`) };
  const confirmed = new Set((parsed.data.metaobject_fields?.confirmed ?? []).map((c) => `${c.metaobject_type}\u0000${c.field}`));
  const problems: string[] = [];
  const merged = new Map<string, { owner_type: "product" | "variant"; namespace: string; key: string; type: string | null; fields: Set<string> }>();
  for (const requirement of parsed.data.evidence_requirements) {
    for (const named of requirement.metafields ?? []) {
      const id = fieldKey(named.owner, named.namespace, named.key);
      const entry = merged.get(id) ?? { owner_type: named.owner, namespace: named.namespace, key: named.key, type: null, fields: new Set<string>() };
      if (named.metaobject) {
        if (entry.type !== null && entry.type !== named.metaobject.type) problems.push(`named fields: ${named.namespace}.${named.key} names metaobject types ${entry.type} and ${named.metaobject.type}`);
        entry.type = named.metaobject.type;
        for (const field of named.metaobject.fields) {
          if (!confirmed.has(`${named.metaobject.type}\u0000${field}`)) problems.push(`named fields: requirement ${requirement.id}: ${named.metaobject.type}.${field} is not a confirmed metaobject field`);
          problems.push(`named fields: requirement ${requirement.id}: ${named.metaobject.type}.${field}: ${METAOBJECT_FIELD_TYPE_UNAVAILABLE}`);
          entry.fields.add(field);
        }
      }
      merged.set(id, entry);
    }
  }
  if (problems.length > 0) return { ok: false, problems };
  const fields = [...merged.values()]
    .map((e): NamedMetafield => ({ owner_type: e.owner_type, namespace: e.namespace, key: e.key, metaobject: e.type === null ? null : { type: e.type, fields: [...e.fields].sort(byText) } }))
    .sort((a, b) => byText(fieldKey(a.owner_type, a.namespace, a.key), fieldKey(b.owner_type, b.namespace, b.key)));
  return { ok: true, fields };
}

// ------------------------------------------------------------------------------------------------ the mirror rows

export interface MirrorProduct {
  shopify_id: number;
  title: string;
  vendor: string | null;
  category: string | null;
  category_id: string | null;
  description_excerpt: string | null;
  description_truncated: boolean | null;
  is_bundle: boolean | null;
  combined_listing_role: string | null;
  option_names: string[] | null;
  shopify_updated_at: string | null;
  synced_at: string;
}

export interface MirrorVariant {
  shopify_id: number;
  title: string | null;
  selected_options: unknown;
  requires_components: boolean | null;
  shopify_updated_at: string | null;
  synced_at: string;
}

export interface MirrorMetafield {
  owner_type: "product" | "variant";
  owner_shopify_id: number;
  namespace: string;
  key: string;
  type: string;
  value_excerpt: string | null;
  value_truncated: boolean;
  shopify_updated_at: string | null;
  synced_at: string;
}

export interface MirrorMetaobject {
  shopify_id: number;
  type: string;
  handle: string | null;
  display_name: string | null;
  /** The mirror stores each field as key and value (at most 500 characters); it records no field type. */
  fields: Record<string, unknown>;
  fields_truncated: boolean;
  shopify_updated_at: string | null;
  synced_at: string;
}

/** The four reads the extension may make, each scoped to one shop and one product. */
export interface MirrorReads {
  product(shopKey: number, productId: number): Promise<MirrorProduct | null>;
  variants(shopKey: number, productId: number): Promise<MirrorVariant[]>;
  /** Only the named metafields, owned by the product or by one of its variants. */
  metafields(shopKey: number, owners: { product: number; variants: readonly number[] }, named: ReadonlyArray<Pick<NamedMetafield, "owner_type" | "namespace" | "key">>): Promise<MirrorMetafield[]>;
  /** Only the metaobjects these IDs name, of this shop. */
  metaobjects(shopKey: number, ids: readonly number[]): Promise<MirrorMetaobject[]>;
}

export interface MirrorRows {
  product: MirrorProduct;
  variants: MirrorVariant[];
  metafields: MirrorMetafield[];
  metaobjects: MirrorMetaobject[];
}

const namedReferencing = (named: readonly NamedMetafield[]) =>
  new Map(named.filter((n) => n.metaobject !== null).map((n) => [fieldKey(n.owner_type, n.namespace, n.key), n]));

/**
 * The extension's mirror rows for one product of one shop, or null when the shop has no such product. Metafields and
 * metaobjects are read only when the ruleset names them, and metaobjects only where a named metafield references them.
 * Anything a read returns outside the request is dropped.
 */
export async function readExtensionMirror(reads: MirrorReads, shopKey: number, productId: number, named: readonly NamedMetafield[]): Promise<MirrorRows | null> {
  const product = await reads.product(shopKey, productId);
  if (!product || Number(product.shopify_id) !== productId) return null;
  const variants = (await reads.variants(shopKey, productId)).filter((v) => Number.isSafeInteger(Number(v.shopify_id)));
  const variantIds = new Set(variants.map((v) => Number(v.shopify_id)));
  const wanted = new Set(named.map((n) => fieldKey(n.owner_type, n.namespace, n.key)));
  const owns = (m: MirrorMetafield) => (m.owner_type === "product" ? Number(m.owner_shopify_id) === productId : variantIds.has(Number(m.owner_shopify_id)));
  const metafields = named.length === 0 ? [] : (await reads.metafields(shopKey, { product: productId, variants: [...variantIds] }, named))
    .filter((m) => owns(m) && wanted.has(fieldKey(m.owner_type, m.namespace, m.key)));
  const referencing = namedReferencing(named);
  const ids = [...new Set(metafields.filter((m) => referencing.has(fieldKey(m.owner_type, m.namespace, m.key))).flatMap((m) => metaobjectReferenceIds(m.type, m.value_excerpt)))]
    .sort((a, b) => a - b);
  const wantedIds = new Set(ids);
  const metaobjects = ids.length === 0 ? [] : (await reads.metaobjects(shopKey, ids)).filter((o) => wantedIds.has(Number(o.shopify_id)));
  return { product, variants, metafields, metaobjects };
}

// --------------------------------------------------------------------------------------------- the extension itself

type Managed = "shopify" | "app" | "merchant";
type Instant = string | null;

export interface ExtensionMetafield {
  owner_type: "product" | "variant";
  owner_id: number;
  namespace: string;
  key: string;
  type: string;
  value_excerpt: string | null;
  value_truncated: boolean;
  managed_by: Managed;
  provenance: "catalogue";
  shopify_updated_at: Instant;
  synced_at: Instant;
}

export interface ExtensionMetaobject {
  via: { owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string; value_truncated: boolean; shopify_updated_at: Instant; synced_at: Instant };
  metaobject_id: number;
  /** Traceability only: none of these proves a fact. */
  type: string;
  handle: string | null;
  display_name: string | null;
  managed_by: Managed;
  provenance: "catalogue";
  fields_truncated: boolean;
  /**
   * Exactly the named field keys present in the mirror, with their values. `type` is null because the mirror records no
   * field type, so each such field is also a `metaobject_field_type_unavailable` gap and never reaches the engine.
   */
  fields: Array<{ key: string; type: string | null; value: string | null }>;
  /** Named field keys the mirror does not hold for this metaobject. */
  absent_fields: string[];
  shopify_updated_at: Instant;
  synced_at: Instant;
}

export type ExtensionGap =
  | { kind: "metafield_missing"; owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string }
  | { kind: "metafield_truncated"; owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string }
  | { kind: "metaobject_missing"; owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string; metaobject_id: number }
  | { kind: "metaobject_type_mismatch"; owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string; metaobject_id: number }
  | { kind: "metaobject_fields_truncated"; metaobject_id: number }
  | { kind: "metaobject_field_absent"; metaobject_id: number; field: string }
  | { kind: "metaobject_field_type_unavailable"; metaobject_id: number; field: string };

export interface PolicyEvidenceExtension {
  schema_version: typeof POLICY_EVIDENCE_EXTENSION_VERSION;
  /** The Task 4 package this extension accompanies. */
  evidence_package_sha256: string;
  /** The ruleset whose evidence requirements chose the fields. */
  ruleset_sha256: string;
  taxonomy: { release: string; snapshot_sha256: string };
  shop: { shop_key: number };
  product: {
    shopify_id: number;
    title: string;
    vendor: string | null;
    category_id: string | null;
    /** For messages only; never evidence. */
    category_name: string | null;
    description_excerpt: string | null;
    description_truncated: boolean;
    option_names: string[];
    is_bundle: boolean;
    combined_listing_role: "parent" | "child" | null;
    provenance: "catalogue";
    shopify_updated_at: Instant;
    synced_at: string;
  };
  variants: Array<{
    shopify_id: number;
    title: string;
    selected_options: Array<{ name: string; value: string }>;
    requires_components: boolean;
    provenance: "catalogue";
    shopify_updated_at: Instant;
    synced_at: Instant;
  }>;
  metafields: ExtensionMetafield[];
  metaobjects: ExtensionMetaobject[];
  completeness: { complete: boolean; gaps: ExtensionGap[] };
}

export interface BuiltExtension {
  /** The document as its canonical text says it (NFC), not as the rows arrived. */
  readonly extension: PolicyEvidenceExtension;
  readonly canonical: string;
  readonly sha256: string;
}

/** An instant in one form (ISO-8601, UTC, milliseconds), whatever form the database answered in. */
export function instant(value: unknown): Instant {
  if (value === null || value === undefined) return null;
  const parsed = value instanceof Date ? value.getTime() : typeof value === "string" ? Date.parse(value) : Number.NaN;
  if (Number.isNaN(parsed)) throw new Error("policy evidence extension: an instant is not a time");
  return new Date(parsed).toISOString();
}

const managedByNamespace = (namespace: string): Managed =>
  namespace === "shopify" || namespace.startsWith("shopify--") ? "shopify" : namespace.startsWith("app--") ? "app" : "merchant";
const managedByType = (type: string): Managed => (type.startsWith("shopify--") ? "shopify" : type.startsWith("app--") ? "app" : "merchant");

function selectedOptions(value: unknown): Array<{ name: string; value: string }> {
  if (!Array.isArray(value)) return [];
  return value.flatMap((option) => {
    const o = option as { name?: unknown; value?: unknown } | null;
    return o && typeof o.name === "string" && typeof o.value === "string" ? [{ name: o.name, value: o.value }] : [];
  });
}

const gapKey = (gap: ExtensionGap) => canonicalJson(gap);

/**
 * The extension for one product, from its mirror rows. Pure and deterministic: the same rows give the same text,
 * whatever order they arrive in. A named metaobject field present in the mirror is recorded with its value and
 * `type: null`, plus a `metaobject_field_type_unavailable` gap, because the mirror records no field type: the
 * extension is then incomplete, and the value is never evidence (ruleset validation already refuses such a naming).
 */
export function buildPolicyEvidenceExtension(params: {
  packageSha256: string;
  rulesetSha256: string;
  taxonomy: { release: string; sha256: string };
  shopKey: number;
  mirror: MirrorRows;
  named: readonly NamedMetafield[];
}): BuiltExtension {
  const { mirror, named } = params;
  const p = mirror.product;
  const productId = Number(p.shopify_id);
  const variants = [...mirror.variants].sort((a, b) => Number(a.shopify_id) - Number(b.shopify_id));
  const gaps: ExtensionGap[] = [];

  // Named metafields: each owner that should hold one.
  const rows = new Map(mirror.metafields.map((m) => [`${fieldKey(m.owner_type, m.namespace, m.key)}\u0000${Number(m.owner_shopify_id)}`, m]));
  const metafields: ExtensionMetafield[] = [];
  for (const n of named) {
    const owners = n.owner_type === "product" ? [productId] : variants.map((v) => Number(v.shopify_id));
    for (const owner of owners) {
      const m = rows.get(`${fieldKey(n.owner_type, n.namespace, n.key)}\u0000${owner}`);
      if (!m) {
        gaps.push({ kind: "metafield_missing", owner_type: n.owner_type, owner_id: owner, namespace: n.namespace, key: n.key });
        continue;
      }
      if (m.value_truncated) gaps.push({ kind: "metafield_truncated", owner_type: n.owner_type, owner_id: owner, namespace: n.namespace, key: n.key });
      metafields.push({
        owner_type: m.owner_type, owner_id: owner, namespace: m.namespace, key: m.key, type: m.type, value_excerpt: m.value_excerpt,
        value_truncated: m.value_truncated === true, managed_by: managedByNamespace(m.namespace), provenance: "catalogue",
        shopify_updated_at: instant(m.shopify_updated_at), synced_at: instant(m.synced_at),
      });
    }
  }

  // Metaobjects referenced by a named metafield that names a metaobject type: exactly the named field values.
  const referencing = namedReferencing(named);
  const objects = new Map(mirror.metaobjects.map((o) => [Number(o.shopify_id), o]));
  const metaobjects: ExtensionMetaobject[] = [];
  for (const m of metafields) {
    const n = referencing.get(fieldKey(m.owner_type, m.namespace, m.key));
    if (!n || !n.metaobject) continue;
    const via = { owner_type: m.owner_type, owner_id: m.owner_id, namespace: m.namespace, key: m.key, value_truncated: m.value_truncated, shopify_updated_at: m.shopify_updated_at, synced_at: m.synced_at };
    for (const id of [...new Set(metaobjectReferenceIds(m.type, m.value_excerpt))].sort((a, b) => a - b)) {
      const o = objects.get(id);
      if (!o) {
        gaps.push({ kind: "metaobject_missing", owner_type: m.owner_type, owner_id: m.owner_id, namespace: m.namespace, key: m.key, metaobject_id: id });
        continue;
      }
      if (o.type !== n.metaobject.type) {
        gaps.push({ kind: "metaobject_type_mismatch", owner_type: m.owner_type, owner_id: m.owner_id, namespace: m.namespace, key: m.key, metaobject_id: id });
        continue;
      }
      const stored = o.fields && typeof o.fields === "object" ? o.fields : {};
      // The mirror stores each field as key and value only, so no field's type is known (null).
      const fields = n.metaobject.fields.filter((f) => Object.prototype.hasOwnProperty.call(stored, f))
        .map((f) => ({ key: f, type: null, value: typeof stored[f] === "string" ? (stored[f] as string) : null }));
      const absent = n.metaobject.fields.filter((f) => !Object.prototype.hasOwnProperty.call(stored, f));
      if (o.fields_truncated) gaps.push({ kind: "metaobject_fields_truncated", metaobject_id: id });
      for (const field of absent) gaps.push({ kind: "metaobject_field_absent", metaobject_id: id, field });
      for (const field of fields) gaps.push({ kind: "metaobject_field_type_unavailable", metaobject_id: id, field: field.key });
      metaobjects.push({
        via, metaobject_id: id, type: o.type, handle: o.handle, display_name: o.display_name, managed_by: managedByType(o.type),
        provenance: "catalogue", fields_truncated: o.fields_truncated === true, fields, absent_fields: absent,
        shopify_updated_at: instant(o.shopify_updated_at), synced_at: instant(o.synced_at),
      });
    }
  }

  const role = p.combined_listing_role === "parent" || p.combined_listing_role === "child" ? p.combined_listing_role : null;
  const document: PolicyEvidenceExtension = {
    schema_version: POLICY_EVIDENCE_EXTENSION_VERSION,
    evidence_package_sha256: params.packageSha256,
    ruleset_sha256: params.rulesetSha256,
    taxonomy: { release: params.taxonomy.release, snapshot_sha256: params.taxonomy.sha256 },
    shop: { shop_key: params.shopKey },
    product: {
      shopify_id: productId, title: p.title, vendor: p.vendor ?? null, category_id: p.category_id ?? null, category_name: p.category ?? null,
      description_excerpt: p.description_excerpt ?? null, description_truncated: p.description_truncated === true,
      option_names: Array.isArray(p.option_names) ? p.option_names.filter((n): n is string => typeof n === "string") : [],
      is_bundle: p.is_bundle === true, combined_listing_role: role, provenance: "catalogue",
      shopify_updated_at: instant(p.shopify_updated_at), synced_at: instant(p.synced_at) as string,
    },
    variants: variants.map((v) => ({
      shopify_id: Number(v.shopify_id), title: v.title ?? "", selected_options: selectedOptions(v.selected_options),
      requires_components: v.requires_components === true, provenance: "catalogue" as const,
      shopify_updated_at: instant(v.shopify_updated_at), synced_at: instant(v.synced_at),
    })),
    metafields: metafields.sort((a, b) => byText(`${fieldKey(a.owner_type, a.namespace, a.key)}\u0000${a.owner_id}`, `${fieldKey(b.owner_type, b.namespace, b.key)}\u0000${b.owner_id}`)),
    metaobjects: metaobjects.sort((a, b) => byText(`${fieldKey(a.via.owner_type, a.via.namespace, a.via.key)}\u0000${a.via.owner_id}`, `${fieldKey(b.via.owner_type, b.via.namespace, b.via.key)}\u0000${b.via.owner_id}`) || a.metaobject_id - b.metaobject_id),
    completeness: { complete: gaps.length === 0, gaps: [...new Map(gaps.map((g) => [gapKey(g), g])).values()].sort((a, b) => byText(gapKey(a), gapKey(b))) },
  };
  const canonical = canonicalJson(document);
  return Object.freeze({ extension: JSON.parse(canonical) as PolicyEvidenceExtension, canonical, sha256: sha256Hex(canonical) });
}

// ---------------------------------------------------------------------------------- consistency with the package

const variantFacts = (pkg: EvidencePackage) =>
  pkg.facts.filter((f) => f.kind === "variant" && f.source.type === "variant")
    .map((f) => ({ id: (f.source as { variant_id: number }).variant_id, fact: f }))
    .sort((a, b) => a.id - b.id);

/**
 * Whether the package and the extension describe the same product sync: the same shop, product, product synced_at and
 * Shopify updated_at (the spec's check), and the same variants with the same timestamps. Returns what differs; empty
 * when they agree.
 */
export function extensionMatchesPackage(pkg: EvidencePackage, packageSha256: string, extension: PolicyEvidenceExtension): string[] {
  const problems: string[] = [];
  if (extension.evidence_package_sha256 !== packageSha256) problems.push("the extension names another package");
  if (Number(pkg.shop.shop_key) !== extension.shop.shop_key) problems.push("shop");
  if (Number(pkg.product.shopify_id) !== extension.product.shopify_id) problems.push("product");
  if (instant(pkg.product.synced_at) !== extension.product.synced_at) problems.push("product synced_at");
  if (instant(pkg.product.shopify_updated_at) !== extension.product.shopify_updated_at) problems.push("product shopify_updated_at");
  const packaged = variantFacts(pkg);
  if (packaged.map((v) => v.id).join(",") !== extension.variants.map((v) => v.shopify_id).join(",")) problems.push("variants");
  else {
    packaged.forEach(({ fact }, index) => {
      const variant = extension.variants[index];
      if (instant(fact.shopify_updated_at) !== variant.shopify_updated_at || instant(fact.synced_at) !== variant.synced_at) problems.push(`variant ${variant.shopify_id} timestamps`);
    });
  }
  return problems;
}

// ------------------------------------------------------------------------------------------ the engine's evidence

/**
 * The engine's typed evidence (contract.ts) for a consistent package and extension. From the package: the title, the
 * description excerpt, product type, tags, the product's Shopify updated_at and each variant's title, options and
 * updated_at. From the extension: the category, vendor, the description's truncation flag, option names, each variant's
 * bundle flag, the combined-listing role and the named metaobject field values that carry a type. Sibling titles are
 * never read.
 *
 * A metaobject field reaches the engine only with its type (key, type, value). A value whose type the mirror does not
 * record (all of them, today) is left out, so the engine sees it exactly as it sees an absent field: it can never clear
 * anything. The engine's contract (contract.ts) is unchanged and no engine logic reads metaobject fields yet.
 */
export function engineEvidence(pkg: EvidencePackage, extension: PolicyEvidenceExtension): PolicyProductEvidence {
  const description = pkg.facts.find((f) => f.id === "product.description" && f.kind === "description");
  const requiresComponents = new Map(extension.variants.map((v) => [v.shopify_id, v.requires_components]));
  const variants: PolicyVariantEvidence[] = variantFacts(pkg).map(({ id, fact }) => ({
    variant_id: id,
    title: fact.text,
    selected_options: selectedOptions(fact.data?.selected_options),
    requires_components: requiresComponents.get(id) === true,
    shopify_updated_at: instant(fact.shopify_updated_at),
  }));
  const metaobjects: MetaobjectEvidence[] = extension.metaobjects.map((o) => ({
    via: { owner_type: o.via.owner_type, owner_id: o.via.owner_id, namespace: o.via.namespace, key: o.via.key, value_truncated: o.via.value_truncated },
    metaobject_id: o.metaobject_id, type: o.type, handle: o.handle, display_name: o.display_name, fields_truncated: o.fields_truncated,
    fields: o.fields.flatMap((f) => (f.type === null ? [] : [{ key: f.key, type: f.type, value: f.value }])),
  }));
  return {
    product_id: extension.product.shopify_id,
    category_id: extension.product.category_id,
    category_name: extension.product.category_name,
    title: pkg.product.title,
    description_excerpt: description ? description.text : null,
    description_truncated: extension.product.description_truncated,
    product_type: pkg.context.product_type.value,
    tags: [...pkg.context.tags.value],
    vendor: extension.product.vendor,
    option_names: [...extension.product.option_names],
    shopify_updated_at: instant(pkg.product.shopify_updated_at),
    is_bundle: extension.product.is_bundle,
    combined_listing_role: extension.product.combined_listing_role,
    variants,
    metaobjects,
  };
}

// ----------------------------------------------------------------------------------- the mirror reads, in Supabase

const ID_CHUNK = 200;
const chunks = <T>(values: readonly T[]) => Array.from({ length: Math.ceil(values.length / ID_CHUNK) }, (_, i) => values.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));
const failed = (what: string, error: { message: string }) => new Error(`policy mirror read (${what}) failed: ${error.message}`);

/** The four reads against the mirror, as service_role, each filtered to the shop and the product. */
export function supabaseMirrorReads(): MirrorReads {
  return {
    async product(shopKey, productId) {
      const { data, error } = await supabaseAdmin.from("products")
        .select("shopify_id, title, vendor, category, category_id, description_excerpt, description_truncated, is_bundle, combined_listing_role, option_names, shopify_updated_at, synced_at")
        .eq("shop_key", shopKey).eq("shopify_id", productId).maybeSingle();
      if (error) throw failed("products", error);
      return (data as MirrorProduct | null) ?? null;
    },
    async variants(shopKey, productId) {
      const { data, error } = await supabaseAdmin.from("product_variants")
        .select("shopify_id, title, selected_options, requires_components, shopify_updated_at, synced_at")
        .eq("shop_key", shopKey).eq("product_shopify_id", productId).order("shopify_id");
      if (error) throw failed("product_variants", error);
      return (data as MirrorVariant[] | null) ?? [];
    },
    async metafields(shopKey, owners, named) {
      const columns = "owner_type, owner_shopify_id, namespace, key, type, value_excerpt, value_truncated, shopify_updated_at, synced_at";
      const out: MirrorMetafield[] = [];
      for (const ownerType of ["product", "variant"] as const) {
        const wanted = named.filter((n) => n.owner_type === ownerType);
        const ids = ownerType === "product" ? [owners.product] : [...owners.variants];
        if (wanted.length === 0 || ids.length === 0) continue;
        const namespaces = [...new Set(wanted.map((n) => n.namespace))];
        const keys = [...new Set(wanted.map((n) => n.key))];
        for (const part of chunks(ids)) {
          const { data, error } = await supabaseAdmin.from("metafields").select(columns)
            .eq("shop_key", shopKey).eq("owner_type", ownerType).in("owner_shopify_id", part).in("namespace", namespaces).in("key", keys);
          if (error) throw failed("metafields", error);
          out.push(...((data as MirrorMetafield[] | null) ?? []));
        }
      }
      return out;
    },
    async metaobjects(shopKey, ids) {
      const out: MirrorMetaobject[] = [];
      for (const part of chunks(ids)) {
        const { data, error } = await supabaseAdmin.from("metaobjects")
          .select("shopify_id, type, handle, display_name, fields, fields_truncated, shopify_updated_at, synced_at")
          .eq("shop_key", shopKey).in("shopify_id", part);
        if (error) throw failed("metaobjects", error);
        out.push(...((data as MirrorMetaobject[] | null) ?? []));
      }
      return out;
    },
  };
}
