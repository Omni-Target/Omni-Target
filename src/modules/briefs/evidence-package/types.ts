/**
 * The evidence package (Phase 6, task 4; D2, I1): what one brief was generated from, built by the server from the
 * Shopify mirror for one product of the signed-in workspace, stored once as canonical JSON keyed by its SHA-256
 * (migration 0066), and named by every brief version made from it.
 *
 *  - `facts` are what copy may rest on, each with its provenance, source, timestamps, validity and status at capture.
 *    `supports_claims` says whether the evidence rules of `versions.evidence_rules` accept the fact as support.
 *  - `context` is never claimable: tags, product type and category, the store's country and currency, order aggregates,
 *    marketing history, and the fingerprint of the merchant's own description (its text stays with the brief).
 *  - `calculated` holds Omnitarget's own values with their inputs, rule version and time; economics and assessment are
 *    the IDs of their recorded Phase 4 and 5 runs, added when the package is sealed after the last model call.
 *  - `code_only` is never sent to a model: the other products' titles, for the sibling checks.
 *
 * Nothing is labelled verified: catalogue facts are the merchant's own Shopify data, calculated values are ours.
 */

/** Raise on any change to the package's shape. */
export const EVIDENCE_PACKAGE_SCHEMA_VERSION = 1 as const;

/**
 * The evidence rules a package-backed brief is validated with. 1: only the product title, its Shopify description and
 * its catalogue claims (metafields, referenced metaobjects, variant metafields) support a claim; product type, category,
 * tags and anything the merchant typed are context only. (Legacy briefs keep the earlier rules, which also counted
 * product type.) Claims are now checked under `CREATIVE_RULES_VERSION` (task 6; modules/creative/claim-rules.ts), where the
 * options and the merchant's notes count too; this version still says how the package's facts are recorded.
 */
export const EVIDENCE_RULES_VERSION = 1 as const;

/** New-launch status: a product with fewer than `NEW_LAUNCH_THRESHOLD` units sold (the rule the brief pages applied). */
export const NEW_LAUNCH_RULE_VERSION = 1 as const;
export const NEW_LAUNCH_THRESHOLD = 3 as const;

/** How a discount's applicability to the product is read from the stored shop context (discounts.ts). */
export const DISCOUNT_APPLICABILITY_VERSION = 1 as const;

/** The copy prompt's user-message renderer (prompt.ts). The system prompt is versioned by its hash.
 *  2: the merchant's title, options and notes are sources, the image is not, and Omnitarget's own decisions follow (task 6). */
export const PROMPT_RENDERER_VERSION = 2 as const;

export type Provenance =
  | "catalogue"
  | "merchant_stated"
  | "merchant_attested"
  | "merchant_documented"
  | "externally_confirmed"
  | "omnitarget_calculated";

export type FactStatus = "active" | "expired" | "suspended";

export type FactSource =
  | { type: "product_field"; field: "title" | "description" }
  | { type: "product_metafield"; namespace: string; key: string; metafield_type: string; written_by_app: boolean }
  | { type: "metaobject_field"; metaobject_id: number; metaobject_type: string; field: string; via: { namespace: string; key: string; written_by_app: boolean } }
  | { type: "variant_metafield"; namespace: string; key: string; variant_ids: number[]; written_by_app: boolean }
  | { type: "variant"; variant_id: number }
  | { type: "shop_policy"; policy_type: string }
  | { type: "discount"; discount_id: string };

export type DiscountApplicability = "all_products" | "product" | "variants" | "not_applicable" | "unknown";

export interface DiscountFactData {
  /** Shopify's discount type (its GraphQL type name), and whether a code is needed. */
  discount_type: string | null;
  method: "code" | "automatic" | "unknown";
  shopify_status: string;
  value:
    | { kind: "percentage"; percentage: number }
    | { kind: "amount"; amount: string; currency: string; applies_on_each_item: boolean | null }
    | { kind: "quantity" }
    | { kind: "unknown" };
  buyers: "all" | "segments" | "customers" | "markets" | "unknown";
  minimum: "none" | "quantity" | "subtotal" | "unknown";
  /** Whether the discount applies to this product, as the stored context records it. Unknown is never eligibility. */
  applicability: { applies: DiscountApplicability; variant_ids: number[]; reason: string; rule_version: typeof DISCOUNT_APPLICABILITY_VERSION };
  summary: string;
}

export interface Fact {
  id: string;
  kind: "title" | "description" | "catalogue_claim" | "variant" | "policy" | "discount";
  provenance: Provenance;
  source: FactSource;
  /** The fact as text: what a claim is matched against when the fact supports claims. */
  text: string;
  /** A catalogue claim's key (`namespace.key`, or `metaobject_type.field`). */
  key?: string;
  supports_claims: boolean;
  truncated: boolean;
  captured_at: string;
  shopify_updated_at: string | null;
  synced_at: string | null;
  valid_from: string | null;
  valid_until: string | null;
  status: FactStatus;
  data?: Record<string, unknown>;
}

export interface ContextItem<T> {
  provenance: Provenance;
  source: string;
  value: T;
  /** When the value was read (synced_at) or computed (a snapshot's generated_at). */
  as_of: string | null;
  claimable: false;
}

export interface CalculatedValue<TInputs, TValue> {
  provenance: "omnitarget_calculated";
  rule: string;
  rule_version: number | null;
  computed_at: string | null;
  status: "available" | "unavailable";
  reason: string | null;
  value: TValue | null;
  inputs: TInputs | null;
}

export interface GatewayInputs {
  source: string;
  as_of: string | null;
  confidence: string | null;
  first_order_count: number | null;
  identified_first_orders: number | null;
  first_order_reach: number | null;
  later_order_count: number | null;
  identified_later_orders: number | null;
  later_order_reach: number | null;
  order_velocity: number | null;
  median_velocity: number | null;
  repeat_purchase_rate: number | null;
}

export interface NewLaunchInputs {
  units_sold: number | null;
  threshold: typeof NEW_LAUNCH_THRESHOLD;
  units_as_of: string | null;
}

/** A Phase 4 or 5 result, by the ID of its recorded run (never recalculated here, and no amounts). */
export interface RecordedRun {
  provenance: "omnitarget_calculated";
  status: string;
  reason: string | null;
  run_id: string | null;
  /** The assessment's economics run. */
  based_on_run_id: string | null;
  computed_at: string | null;
  versions: Record<string, string | number | null>;
}

export interface EvidencePackage {
  schema_version: typeof EVIDENCE_PACKAGE_SCHEMA_VERSION;
  captured_at: string;
  workspace: { id: string };
  shop: { shop_key: number; shopify_shop_id: number | null; myshopify_domain: string };
  product: {
    shopify_id: number;
    title: string;
    handle: string | null;
    status: string;
    vendor: string | null;
    is_gift_card: boolean | null;
    published_at: string | null;
    online_store_url: string | null;
    shopify_created_at: string | null;
    shopify_updated_at: string | null;
    synced_at: string | null;
    catalogue_fields_version: number | null;
    description_truncated: boolean;
  };
  facts: Fact[];
  context: {
    tags: ContextItem<string[]>;
    product_type: ContextItem<string | null>;
    category: ContextItem<string | null>;
    store_country: ContextItem<string | null>;
    currency: ContextItem<string | null>;
    top_locations: ContextItem<Array<{ city: string; country: string; percentage: number }>>;
    average_order_value: ContextItem<number | null>;
    top_channel: ContextItem<{ channel: string; percentage: number } | null>;
    marketing: ContextItem<unknown[]>;
    /** The merchant's own description for this brief, by fingerprint: the text is saved with the brief, not here. */
    merchant_description: { provenance: "merchant_stated"; sha256: string; characters: number; claimable: false } | null;
  };
  calculated: {
    gateway: CalculatedValue<GatewayInputs, string>;
    new_launch: CalculatedValue<NewLaunchInputs, boolean>;
    /** Null in a draft; the recorded runs once sealed. */
    economics: RecordedRun | null;
    assessment: RecordedRun | null;
  };
  code_only: { sibling_titles: string[]; sibling_titles_truncated: boolean };
  versions: {
    package_schema: typeof EVIDENCE_PACKAGE_SCHEMA_VERSION;
    evidence_rules: typeof EVIDENCE_RULES_VERSION;
    /** Task 7 introduces this; null until then. */
    attestation_policy: null;
    /** How the brief's text was counted and which button map was used (task 5); null in a package made before them. */
    text_counting: number | null;
    cta_mapping: number | null;
    prompt: { copy_system: string; renderer: typeof PROMPT_RENDERER_VERSION };
    model_routing: string;
    calculations: {
      /** The rule version the gateway class was computed with; null when it is unavailable. */
      gateway_rule: number | null;
      new_launch_rule: typeof NEW_LAUNCH_RULE_VERSION;
      discount_applicability: typeof DISCOUNT_APPLICABILITY_VERSION;
      shop_context_fields: number | null;
      snapshot_schema: number | null;
    };
  };
}

/** A sealed package: its canonical text and key. Frozen. */
export interface SealedEvidencePackage {
  readonly pkg: EvidencePackage;
  readonly canonical: string;
  readonly sha256: string;
}
