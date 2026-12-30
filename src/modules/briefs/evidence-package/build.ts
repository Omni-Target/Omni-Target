import type { BriefAssessment } from "@/lib/brief-assessment";
import type { BriefEconomics } from "@/lib/brief-economics";
import type { StoreData, StoreProduct } from "@/lib/store-data";
import { TEXT_COUNT_RULES_VERSION } from "@/modules/creative/counting";
import { CTA_MAP_VERSION } from "@/modules/creative/cta";
import { metaobjectReferenceIds } from "@/modules/ingestion/mappers";
import { canonicalJson, canonicalString, deepFreeze, sha256Hex } from "./canonical";
import { discountFacts, iso } from "./discounts";
import {
  DISCOUNT_APPLICABILITY_VERSION,
  EVIDENCE_PACKAGE_SCHEMA_VERSION,
  EVIDENCE_RULES_VERSION,
  NEW_LAUNCH_RULE_VERSION,
  NEW_LAUNCH_THRESHOLD,
  PROMPT_RENDERER_VERSION,
  type EvidencePackage,
  type Fact,
  type RecordedRun,
  type SealedEvidencePackage,
} from "./types";

/** brief_evidence_source's answer (migration 0066): the mirror rows for one product of the actor's own workspace. */
export interface EvidenceSource {
  workspace_id: string;
  shop: { shop_key: number; shopify_shop_id: number | string | null; myshopify_domain: string };
  product: {
    shopify_id: number; title: string; handle: string | null; status: string; product_type: string | null; vendor: string | null;
    category: string | null; category_id: string | null; tags: string[] | null; description_excerpt: string | null;
    description_truncated: boolean | null; is_gift_card: boolean | null; published_at: string | null; shopify_created_at: string | null;
    shopify_updated_at: string | null; synced_at: string | null; fields_version: number | null; online_store_url: string | null;
  };
  variants: Array<{
    shopify_id: number; title: string | null; position: number | null; selected_options: unknown; price: string | null;
    compare_at_price: string | null; available_for_sale: boolean | null; country_of_origin: string | null; province_of_origin: string | null;
    shopify_updated_at: string | null; synced_at: string | null;
  }>;
  metafields: Array<{
    owner_type: "product" | "variant"; owner_shopify_id: number; namespace: string; key: string; type: string; value: string | null;
    value_truncated: boolean | null; shopify_updated_at: string | null; synced_at: string | null;
  }>;
  metaobjects: Array<{ shopify_id: number; type: string; display_name: string | null; fields: Record<string, unknown> | null; shopify_updated_at: string | null; synced_at: string | null }>;
  settings: { country_code: string | null; currency: string | null; policies: unknown; shopify_updated_at: string | null; synced_at: string | null } | null;
  context: { fields_version: number | null; discounts: unknown; marketing: unknown; synced_at: string | null } | null;
  sibling_titles: string[];
}

/** The versions a package records that are not properties of the data: the prompt and the model routing in use. */
export interface PackageVersionInputs {
  /**
   * promptVersion() of the copy step. A brief passes the system prompt with its response schema, as the gateway records
   * the call; a package captured outside a brief has no call, and passes the system prompt alone.
   */
  copySystemPrompt: string;
  modelRouting: string;
}

/** Catalogue claims are the shorter metafield values only, as the snapshot's catalog claims have always been. */
const CLAIM_VALUE_CHARS = 1_000;
const VARIANT_CLAIM_VALUES = 10;
const SIBLING_TITLES = 5_000;
const TOP_LOCATIONS = 5;
const KIND_ORDER: Record<Fact["kind"], number> = { title: 0, description: 1, catalogue_claim: 2, variant: 3, policy: 4, discount: 5 };

const byId = <T extends { id: string }>(a: T, b: T) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const appOwned = (namespace: string) => namespace.startsWith("app--");
export const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const str = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);

/**
 * The store's top customer locations as a snapshot states them: at most five, each reduced to city, country and share.
 * One reading, shared by the package's context and by the current figures a generation records (performance-metrics.ts).
 */
export function snapshotTopLocations(snapshot: StoreData | null): Array<{ city: string; country: string; percentage: number }> {
  return (snapshot?.orders?.top_locations ?? []).slice(0, TOP_LOCATIONS)
    .map((l) => ({ city: String(l.city ?? ""), country: String(l.country ?? ""), percentage: num(l.percentage) ?? 0 }));
}

/** The store's leading acquisition channel as a snapshot states it; null when the snapshot names none. */
export function snapshotTopChannel(snapshot: StoreData | null): { channel: string; percentage: number } | null {
  const top = snapshot?.orders?.acquisition_channels?.[0];
  return top?.channel ? { channel: top.channel, percentage: num(top.percentage) ?? 0 } : null;
}

/** A Postgres numeric as text, written one way: at least two decimals, no trailing zeros beyond them. */
export function money(value: unknown): string | null {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const decimals = (match[2] ?? "").replace(/0+$/, "").padEnd(2, "0");
  return `${match[1]}.${decimals}`;
}

/** The text a merchant typed, comparable with catalogue text: NFC, whitespace collapsed, case folded. */
export function comparableText(value: string): string {
  return canonicalString(value).replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * The merchant's own description for this brief, kept only when it says something the catalogue does not: empty text, or
 * text equal to the product's Shopify description or title, is not a statement of its own.
 */
export function merchantDescriptionFor(raw: string | null | undefined, source: Pick<EvidenceSource, "product">): string | null {
  if (typeof raw !== "string") return null;
  const text = canonicalString(raw).trim();
  const comparable = comparableText(text);
  if (!comparable) return null;
  if (comparable === comparableText(source.product.description_excerpt ?? "") || comparable === comparableText(source.product.title)) return null;
  return text;
}

/**
 * The package for one brief, before its model calls (a draft: economics and assessment are added by sealing, after
 * the last model call). Pure and deterministic: the same source, snapshot, versions and `capturedAt` give the same
 * package, whatever order the rows arrive in. Frozen.
 */
export function buildEvidencePackage(params: {
  source: EvidenceSource;
  /** The shop's stored snapshot; null when there is none for this shop. Calculated values then say unavailable. */
  snapshot: StoreData | null;
  capturedAt: string;
  merchantDescription: string | null;
  versions: PackageVersionInputs;
}): EvidencePackage {
  const { source, snapshot, merchantDescription } = params;
  const capturedAt = iso(params.capturedAt);
  if (!capturedAt) throw new Error("evidence package: captured_at is not a time");
  const p = source.product;
  const productSynced = iso(p.synced_at);
  const productUpdated = iso(p.shopify_updated_at);
  const variantIds = source.variants.map((v) => Number(v.shopify_id)).filter(Number.isSafeInteger);
  const base = { provenance: "catalogue" as const, captured_at: capturedAt, valid_from: null, valid_until: null, status: "active" as const };

  const facts: Fact[] = [
    { ...base, id: "product.title", kind: "title", source: { type: "product_field", field: "title" }, text: p.title, supports_claims: true,
      truncated: false, shopify_updated_at: productUpdated, synced_at: productSynced },
  ];
  if (str(p.description_excerpt)) {
    facts.push({ ...base, id: "product.description", kind: "description", source: { type: "product_field", field: "description" },
      text: p.description_excerpt as string, supports_claims: true, truncated: p.description_truncated === true,
      shopify_updated_at: productUpdated, synced_at: productSynced });
  }

  // Catalogue claims, by the rules the snapshot's catalog claims follow (modules/insights/canonical.ts).
  const metaobjects = new Map(source.metaobjects.map((o) => [Number(o.shopify_id), o]));
  for (const m of source.metafields.filter((m) => m.owner_type === "product" && m.value !== null)) {
    const referenced = metaobjectReferenceIds(m.type, m.value);
    const via = { namespace: m.namespace, key: m.key, written_by_app: appOwned(m.namespace) };
    if (referenced.length) {
      for (const id of [...new Set(referenced)].sort((a, b) => a - b)) {
        const target = metaobjects.get(id);
        if (!target) continue;
        for (const [field, value] of Object.entries(target.fields ?? {}).sort(([a], [b]) => byText(a, b))) {
          if (typeof value !== "string" || !value || value.length > CLAIM_VALUE_CHARS || value.startsWith("gid://")) continue;
          facts.push({ ...base, id: `metaobject:${id}:${field}:via:${m.namespace}.${m.key}`, kind: "catalogue_claim",
            source: { type: "metaobject_field", metaobject_id: id, metaobject_type: target.type, field, via },
            key: `${target.type}.${field}`, text: value, supports_claims: true, truncated: false,
            shopify_updated_at: iso(target.shopify_updated_at), synced_at: iso(target.synced_at) });
        }
      }
      continue;
    }
    if (!m.value || m.value.length > CLAIM_VALUE_CHARS || m.type.includes("reference")) continue;
    facts.push({ ...base, id: `metafield:product:${m.namespace}.${m.key}`, kind: "catalogue_claim",
      source: { type: "product_metafield", namespace: m.namespace, key: m.key, metafield_type: m.type, written_by_app: appOwned(m.namespace) },
      key: `${m.namespace}.${m.key}`, text: m.value, supports_claims: true, truncated: m.value_truncated === true,
      shopify_updated_at: iso(m.shopify_updated_at), synced_at: iso(m.synced_at) });
  }
  // Variant metafields: one claim per distinct value of each key, at most ten values a key.
  const variantValues = new Map<string, Map<string, { owners: number[]; updated: string | null; synced: string | null; truncated: boolean }>>();
  for (const m of [...source.metafields].filter((m) => m.owner_type === "variant").sort((a, b) => a.owner_shopify_id - b.owner_shopify_id)) {
    if (m.value === null || !m.value || m.value.length > CLAIM_VALUE_CHARS || m.type.includes("reference")) continue;
    const key = `${m.namespace}.${m.key}`;
    const values = variantValues.get(key) ?? new Map();
    const entry = values.get(m.value);
    if (entry) {
      entry.owners.push(Number(m.owner_shopify_id));
      entry.updated = latest(entry.updated, iso(m.shopify_updated_at));
      entry.synced = latest(entry.synced, iso(m.synced_at));
    } else if (values.size < VARIANT_CLAIM_VALUES) {
      values.set(m.value, { owners: [Number(m.owner_shopify_id)], updated: iso(m.shopify_updated_at), synced: iso(m.synced_at), truncated: m.value_truncated === true });
    }
    variantValues.set(key, values);
  }
  for (const [key, values] of variantValues) {
    const [namespace, ...rest] = key.split(".");
    [...values].sort(([a], [b]) => byText(a, b)).forEach(([value, entry], index) => {
      facts.push({ ...base, id: `metafield:variant:${key}:${index}`, kind: "catalogue_claim",
        source: { type: "variant_metafield", namespace, key: rest.join("."), variant_ids: [...entry.owners].sort((a, b) => a - b), written_by_app: appOwned(namespace) },
        key, text: value, supports_claims: true, truncated: entry.truncated, shopify_updated_at: entry.updated, synced_at: entry.synced });
    });
  }

  for (const v of source.variants) {
    facts.push({ ...base, id: `variant:${v.shopify_id}`, kind: "variant", source: { type: "variant", variant_id: Number(v.shopify_id) },
      text: v.title ?? "", supports_claims: false, truncated: false, shopify_updated_at: iso(v.shopify_updated_at), synced_at: iso(v.synced_at),
      data: {
        position: num(v.position), selected_options: Array.isArray(v.selected_options) ? v.selected_options : [],
        price: money(v.price), compare_at_price: money(v.compare_at_price), available_for_sale: v.available_for_sale ?? null,
        country_of_origin: v.country_of_origin ?? null, province_of_origin: v.province_of_origin ?? null,
      } });
  }

  const policies = (source.settings?.policies as { items?: unknown } | null)?.items;
  for (const policy of Array.isArray(policies) ? policies : []) {
    const item = policy as { type?: unknown; title?: unknown; url?: unknown; body?: unknown; truncated?: unknown };
    if (typeof item.type !== "string" || typeof item.body !== "string") continue;
    facts.push({ ...base, id: `policy:${item.type}`, kind: "policy", source: { type: "shop_policy", policy_type: item.type },
      text: item.body, supports_claims: false, truncated: item.truncated === true,
      shopify_updated_at: iso(source.settings?.shopify_updated_at), synced_at: iso(source.settings?.synced_at),
      data: { title: typeof item.title === "string" ? item.title : null, url: typeof item.url === "string" ? item.url : null, body_sha256: sha256Hex(canonicalString(item.body)) } });
  }

  facts.push(...discountFacts({
    discounts: Array.isArray(source.context?.discounts) ? source.context.discounts : [],
    contextFieldsVersion: source.context?.fields_version ?? null,
    syncedAt: iso(source.context?.synced_at),
    productId: Number(p.shopify_id),
    variantIds,
    capturedAt,
  }));
  facts.sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || byId(a, b));

  const snapshotAsOf = iso(snapshot?.generated_at);
  const snapshotProduct = snapshot?.products?.find((product) => String(product.id) === String(p.shopify_id));
  const decision = snapshotProduct?.product_decision;
  const settingsSynced = iso(source.settings?.synced_at);
  const tags = [...new Set((p.tags ?? []).filter((t): t is string => typeof t === "string").map(canonicalString))].sort(byText);
  const siblings = [...new Set(source.sibling_titles.map(canonicalString))].sort(byText);

  const pkg: EvidencePackage = {
    schema_version: EVIDENCE_PACKAGE_SCHEMA_VERSION,
    captured_at: capturedAt,
    workspace: { id: source.workspace_id },
    shop: {
      shop_key: Number(source.shop.shop_key),
      shopify_shop_id: source.shop.shopify_shop_id === null ? null : Number(source.shop.shopify_shop_id),
      myshopify_domain: source.shop.myshopify_domain,
    },
    product: {
      shopify_id: Number(p.shopify_id), title: p.title, handle: p.handle ?? null, status: p.status, vendor: p.vendor ?? null,
      is_gift_card: p.is_gift_card ?? null, published_at: iso(p.published_at), online_store_url: p.online_store_url ?? null,
      shopify_created_at: iso(p.shopify_created_at), shopify_updated_at: productUpdated, synced_at: productSynced,
      catalogue_fields_version: p.fields_version ?? null, description_truncated: p.description_truncated === true,
    },
    facts,
    context: {
      tags: { provenance: "catalogue", source: "products.tags", value: tags, as_of: productSynced, claimable: false },
      product_type: { provenance: "catalogue", source: "products.product_type", value: str(p.product_type), as_of: productSynced, claimable: false },
      category: { provenance: "catalogue", source: "products.category", value: str(p.category), as_of: productSynced, claimable: false },
      store_country: { provenance: "catalogue", source: "shop_settings.country_code", value: source.settings?.country_code ?? null, as_of: settingsSynced, claimable: false },
      currency: { provenance: "catalogue", source: "shop_settings.currency", value: source.settings?.currency ?? null, as_of: settingsSynced, claimable: false },
      top_locations: {
        provenance: "omnitarget_calculated", source: "shop_insights.orders.top_locations", as_of: snapshotAsOf, claimable: false,
        value: snapshotTopLocations(snapshot),
      },
      average_order_value: { provenance: "omnitarget_calculated", source: "shop_insights.orders.average_order_value", value: num(snapshot?.orders?.average_order_value), as_of: snapshotAsOf, claimable: false },
      top_channel: {
        provenance: "omnitarget_calculated", source: "shop_insights.orders.acquisition_channels", as_of: snapshotAsOf, claimable: false,
        value: snapshotTopChannel(snapshot),
      },
      marketing: { provenance: "catalogue", source: "shop_context.marketing", value: Array.isArray(source.context?.marketing) ? source.context.marketing : [], as_of: iso(source.context?.synced_at), claimable: false },
      merchant_description: merchantDescription
        ? { provenance: "merchant_stated", sha256: sha256Hex(canonicalString(merchantDescription)), characters: [...canonicalString(merchantDescription)].length, claimable: false }
        : null,
    },
    calculated: {
      gateway: {
        provenance: "omnitarget_calculated",
        rule: "gateway_role",
        rule_version: decision ? decision.logic_version : null,
        computed_at: iso(decision?.as_of) ?? snapshotAsOf,
        status: decision ? "available" : "unavailable",
        reason: decision ? null : !snapshot ? "snapshot_unavailable" : !snapshotProduct ? "product_not_in_snapshot" : "not_decided",
        value: decision?.role ?? null,
        inputs: decision ? {
          source: decision.source, as_of: iso(decision.as_of), confidence: decision.role_confidence,
          first_order_count: num(decision.first_order_count), identified_first_orders: num(decision.identified_first_orders),
          first_order_reach: num(decision.first_order_reach), later_order_count: num(decision.later_order_count),
          identified_later_orders: num(decision.identified_later_orders), later_order_reach: num(decision.later_order_reach),
          order_velocity: num(snapshotProduct?.order_velocity), median_velocity: num(snapshotProduct?.gateway_evidence?.velocity_vs_median?.median),
          repeat_purchase_rate: num(snapshotProduct?.repeat_purchase_rate),
        } : null,
      },
      new_launch: newLaunch(snapshot, snapshotProduct, capturedAt, snapshotAsOf),
      economics: null,
      assessment: null,
    },
    code_only: { sibling_titles: siblings.slice(0, SIBLING_TITLES), sibling_titles_truncated: siblings.length > SIBLING_TITLES },
    versions: {
      package_schema: EVIDENCE_PACKAGE_SCHEMA_VERSION,
      evidence_rules: EVIDENCE_RULES_VERSION,
      attestation_policy: null,
      text_counting: TEXT_COUNT_RULES_VERSION,
      cta_mapping: CTA_MAP_VERSION,
      prompt: { copy_system: params.versions.copySystemPrompt, renderer: PROMPT_RENDERER_VERSION },
      model_routing: params.versions.modelRouting,
      calculations: {
        gateway_rule: decision ? decision.logic_version : null,
        new_launch_rule: NEW_LAUNCH_RULE_VERSION,
        discount_applicability: DISCOUNT_APPLICABILITY_VERSION,
        shop_context_fields: source.context?.fields_version ?? null,
        snapshot_schema: snapshot?.data_quality?.schema_version ?? null,
      },
    },
  };
  // Refuse now, not at the commit, anything canonical JSON cannot represent exactly.
  canonicalJson(pkg);
  return deepFreeze(pkg) as EvidencePackage;
}

function newLaunch(snapshot: StoreData | null, product: StoreProduct | undefined, capturedAt: string, snapshotAsOf: string | null): EvidencePackage["calculated"]["new_launch"] {
  const units = num(product?.units_sold);
  return {
    provenance: "omnitarget_calculated",
    rule: "new_launch",
    rule_version: NEW_LAUNCH_RULE_VERSION,
    computed_at: capturedAt,
    status: units === null ? "unavailable" : "available",
    reason: units !== null ? null : !snapshot ? "snapshot_unavailable" : !product ? "product_not_in_snapshot" : "orders_not_read",
    value: units === null ? null : units < NEW_LAUNCH_THRESHOLD,
    inputs: { units_sold: units, threshold: NEW_LAUNCH_THRESHOLD, units_as_of: snapshotAsOf },
  };
}

function latest(a: string | null, b: string | null): string | null {
  if (a === null) return b;
  if (b === null) return a;
  return a > b ? a : b;
}

function economicsRun(e: BriefEconomics | null | undefined): RecordedRun {
  return {
    provenance: "omnitarget_calculated",
    status: e?.status ?? "unavailable",
    reason: e ? e.unavailable_reason ?? null : "not_recorded",
    run_id: e?.run_id ?? null,
    based_on_run_id: null,
    computed_at: iso(e?.computed_at),
    versions: { brief_economics: e?.version ?? null, calc_version: e?.calc_version ?? null, policy_version: e?.policy_version ?? null },
  };
}

function assessmentRun(a: BriefAssessment | null | undefined): RecordedRun {
  return {
    provenance: "omnitarget_calculated",
    status: a?.status ?? "unavailable",
    // An assessment whose recording failed still happened; it has no run to name.
    reason: a ? a.unavailable_reason ?? (a.failed_steps?.includes("recording") ? "not_recorded" : null) : "not_recorded",
    run_id: a?.assessment_id ?? null,
    based_on_run_id: a?.economics_run_id ?? null,
    computed_at: iso(a?.assessed_at),
    versions: { brief_assessment: a?.version ?? null },
  };
}

/**
 * The package as stored: the draft with the recorded economics and assessment runs (by ID, never their amounts), its
 * canonical text and its SHA-256. Called after the last model call, so no model ever saw what the runs decided.
 */
export function sealEvidencePackage(draft: EvidencePackage, runs: { economics: BriefEconomics | null | undefined; assessment: BriefAssessment | null | undefined }): SealedEvidencePackage {
  const pkg: EvidencePackage = { ...draft, calculated: { ...draft.calculated, economics: economicsRun(runs.economics), assessment: assessmentRun(runs.assessment) } };
  const canonical = canonicalJson(pkg);
  return deepFreeze({ pkg, canonical, sha256: sha256Hex(canonical) }) as SealedEvidencePackage;
}

/**
 * A regeneration's draft from the original brief's stored package: the same facts, context and calculated values, as
 * captured, with this generation's prompt, routing, counting and button-map versions; economics and assessment are recorded again when sealed.
 */
export function redraftEvidencePackage(stored: EvidencePackage, versions: PackageVersionInputs): EvidencePackage {
  const pkg: EvidencePackage = {
    ...stored,
    calculated: { ...stored.calculated, economics: null, assessment: null },
    versions: {
      ...stored.versions,
      evidence_rules: EVIDENCE_RULES_VERSION,
      text_counting: TEXT_COUNT_RULES_VERSION,
      cta_mapping: CTA_MAP_VERSION,
      prompt: { copy_system: versions.copySystemPrompt, renderer: PROMPT_RENDERER_VERSION },
      model_routing: versions.modelRouting,
    },
  };
  return deepFreeze(pkg) as EvidencePackage;
}

/** A stored package's canonical text, read back. Refuses text that is not canonical or not of this schema. */
export function parseStoredPackage(canonical: string): EvidencePackage {
  const value = JSON.parse(canonical) as EvidencePackage;
  if (!value || value.schema_version !== EVIDENCE_PACKAGE_SCHEMA_VERSION || !Array.isArray(value.facts)) {
    throw new Error("evidence package: unsupported schema");
  }
  if (canonicalJson(value) !== canonical) throw new Error("evidence package: stored text is not canonical");
  return deepFreeze(value) as EvidencePackage;
}

/**
 * The prices, as text and lowest first, of the package's variants that Shopify records as available for sale
 * (`available_for_sale === true`; null, false or missing is not saleable) and whose price is a positive amount in the
 * canonical money text. Every price the brief states or saves comes from here.
 */
export function saleablePrices(pkg: EvidencePackage): string[] {
  return pkg.facts
    .filter((f) => f.kind === "variant" && f.data?.available_for_sale === true)
    .map((f) => f.data?.price)
    .filter((v): v is string => typeof v === "string" && money(v) === v && Number.isFinite(Number(v)) && Number(v) > 0)
    .sort((a, b) => Number(a) - Number(b));
}

/**
 * The lowest saleable price (see `saleablePrices`); null when no variant qualifies. It never falls back to unavailable
 * variants, the live snapshot, the store's average order value or a default.
 */
export function lowestPrice(pkg: EvidencePackage): string | null {
  return saleablePrices(pkg)[0] ?? null;
}
