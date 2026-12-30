export interface StoreLocation {
  city: string;
  country: string;
  percentage: number;
  source?: "from_data" | "recommended";
  /** Up to 10 unnormalized city strings from orders, kept for auditing (GEO-01). */
  raw_cities?: string[];
}

export interface StoreProduct {
  id: string;
  name: string;
  handle?: string;
  /** Null, here and below: not known, because the part of the shop it comes from has not been confirmed. Never zero. */
  revenue: number | null;
  units_sold: number | null;
  in_stock: boolean | null;
  price: number;
  collection: string;
  image_url: string;
  should_advertise: boolean | null;
  reason?: string;
  description: string;
  tags: string[];
  product_type: string;
  has_partial_stock: boolean | null;
  in_stock_variant_count: number | null;
  total_variant_count: number;
  in_stock_variant_names?: string[];
  first_time_buyer_ratio?: number;
  first_time_buyer_count?: number;
  unique_customer_count?: number;
  order_velocity?: number;
  repeat_purchase_rate?: number;
  gateway_classification?: "Gateway" | "Consideration" | "Hybrid" | "Insufficient Data";
  gateway_evidence?: {
    ftb_vs_baseline: { product: number; baseline: number };
    price_vs_aov: { price: number; aov: number };
    velocity_vs_median: { velocity: number; median: number };
    repeat_rate: number;
  };
  product_decision?: ProductDecisionEvidence;
  top_acquisition_channel?: string;
  created_at?: string;
  order_count?: number;
  unit_cost?: number | null;
  unit_cost_currency?: string;
  unit_cost_coverage?: "complete" | "partial" | "missing";
  price_less_unit_cost?: number | null;
  catalog_claims?: StoreCatalogClaim[];
  /** Phase 3, task 4: signals that the product may not be returnable; none is not proof that it is. */
  return_signals?: StoreReturnSignal[];
  /** Phase 3, task 6: each field's data-quality state and its reason (modules/quality/rules.ts). */
  quality?: StoreProductQuality;
  high_value_entry?: StoreHighValueEntryEvidence;
  post_entry_bridge?: StorePostEntryBridgeEvidence;
  return_evidence?: StoreProductReturnEvidence;
}

/** The product a targeting step writes for. Its price is null when no trustworthy price is known; never a substitute. */
export type TargetProduct = Omit<StoreProduct, "price"> & { price: number | null };

export interface StoreHighValueEntryEvidence {
  eligible_first_buyers: number;
  high_value_buyers: number;
  high_value_first_buyers_with_product: number;
  all_first_buyers_with_product: number;
  high_value_share: number;
  baseline_share: number;
}

export interface StorePostEntryBridgeEvidence {
  repeat_buyers_from_entry: number;
  cross_catalog_repeat_buyers: number;
  same_sku_repeat_buyers: number;
  median_days_to_second_order: number | null;
  top_next_product_id?: number;
  top_next_product_name?: string;
  top_next_product_buyers?: number;
  top_next_product_share?: number | null;
  avg_first_order_spend: number | null;
  avg_60d_cumulative_spend: number | null;
  value_expansion_60d_multiple: number | null;
}

export interface StoreProductReturnEvidence {
  eligible_units: number;
  /** Null when some of the cohort's returns were read before their processed quantities were (Phase 3, task 4). */
  processed_return_units: number | null;
  /** Null when some of the cohort's refunds have not had their line items read yet (Phase 3, task 4). */
  refunded_units: number | null;
  processed_return_rate: number | null;
  primary_reason?: string;
  /** "incomplete": the mirror holds returns not yet read with Phase 3's fields; no rate is given. */
  risk: "observed" | "review" | "insufficient_data" | "incomplete";
  window_days: 365;
  maturity_days: 60;
}

/** A field's data-quality state (Phase 3, task 6): present, empty (none needed), missing (not set), unavailable (not readable), unverified. */
export interface StoreQualityFlag {
  state: "present" | "empty" | "missing" | "unavailable" | "unverified";
  reason: string;
  detail?: string;
}
export interface StoreProductQuality {
  calc_version: number;
  flags: Record<string, StoreQualityFlag>;
  counts: Record<string, number>;
}

/** Why a product may not be returnable (Phase 3, task 4), with its source and how far it can be trusted. */
export interface StoreReturnSignal {
  signal: "gift_card" | "declined_final_sale" | "tag" | "metafield";
  trust: "verified" | "observed" | "unverified";
  source: string;
  detail: string | null;
}

export interface StoreGatewaySignalValidation {
  candidate_product_id: number;
  training_first_buyers: number;
  training_first_buyers_with_product: number;
  later_first_buyers: number;
  later_first_buyers_with_product: number;
  training_share: number;
  later_share: number;
  limitation: "historical_first_order_signal_only";
}

export interface StoreAcquisitionMomentum {
  recent_60d_first_orders: number;
  recent_60d_total_first_orders: number;
  recent_first_order_reach: number | null;
  decayed_first_order_score: number;
  velocity_trend: "accelerating" | "steady" | "cooling" | "new_signal" | "insufficient_data";
  is_emerging_gateway: boolean;
}

export interface StoreFirstOrderEconomics {
  avg_first_order_value: number | null;
  basket_multiplier: number | null;
  multi_item_first_order_rate: number | null;
  price_vs_median_first_order: number | null;
}

export interface StoreVariantStockCoverage {
  in_stock_variants: number;
  total_variants: number;
  unweighted_stock_share: number;
  demand_weighted_stock_share: number | null;
  core_variant_stockout: boolean;
  stocked_out_core_variants: string[];
}

export interface StoreProductElectionScore {
  total: number;
  breakdown: {
    entry_lift: number;
    retention_ltv: number;
    momentum: number;
    basket_economics: number;
    operational_readiness: number;
  };
}

/** A reproducible product-role observation and a separate launch-readiness check. */
export interface ProductDecisionEvidence {
  logic_version: 1 | 2 | 3;
  source: "shopify_accessible_paid_orders_and_catalog";
  as_of: string;
  role: "Gateway" | "Consideration" | "Hybrid" | "Insufficient Data";
  role_confidence: "strong" | "directional" | "insufficient";
  first_order_count: number;
  identified_first_orders: number;
  first_order_reach: number | null;
  later_order_count: number;
  identified_later_orders: number;
  later_order_reach: number | null;
  role_reason: string;
  follow_up_60d: {
    eligible_first_order_buyers: number;
    buyers_with_another_order: number;
    repeat_rate: number | null;
  };
  high_value_entry?: StoreHighValueEntryEvidence;
  post_entry_bridge?: StorePostEntryBridgeEvidence;
  return_evidence?: StoreProductReturnEvidence;
  return_evidence_state?: "available" | "insufficient_data" | "missing_scope" | "error" | "unavailable";
  acquisition_momentum?: StoreAcquisitionMomentum;
  first_order_economics?: StoreFirstOrderEconomics;
  variant_stock_coverage?: StoreVariantStockCoverage;
  election_score?: StoreProductElectionScore;
  test_readiness: "planning_candidate" | "review" | "hold";
  readiness_reasons: string[];
  limitations: string[];
}

export interface StoreCatalogClaim {
  key: string;
  value: string;
  source: "product_metafield" | "referenced_metaobject" | "variant_metafield";
}

export interface StoreAnalytics {
  source: "shopifyql";
  window_days: number;
  recent_funnel?: StoreRecentFunnel | null;
  sessions: number | null;
  visitors: number | null;
  sessions_with_cart_additions: number | null;
  sessions_that_reached_checkout: number | null;
  sessions_that_completed_checkout: number | null;
  added_to_cart_rate: number | null;
  checkout_conversion_rate: number | null;
  conversion_rate: number | null;
  gross_sales: number | null;
  discounts: number | null;
  returns: number | null;
  net_sales: number | null;
  shipping_charges: number | null;
  taxes: number | null;
  total_sales: number | null;
  order_count: number | null;
  average_order_value: number | null;
  top_countries: Array<{
    country: string;
    sessions: number;
    completed_checkouts: number;
    conversion_rate: number | null;
  }>;
}

export interface StoreRecentFunnel {
  source: "shopifyql_sessions";
  window_days: 30;
  sessions: number | null;
  cart_sessions: number | null;
  checkout_sessions: number | null;
  completed_checkout_sessions: number | null;
  checkout_conversion_rate: number | null;
}

export interface StoreMarketReadiness {
  id: string;
  name: string;
  status: "ACTIVE" | "DRAFT" | string;
  countries: string[];
}

export interface StoreShippingZone {
  profile_id: string;
  profile_name: string;
  /** Shopify's coversAllItems: the profile's rates apply to every item, overriding product assignments. */
  applies_to_all_products: boolean;
  /** Shopify's default (General) profile: every product not assigned to a custom profile. Absent in contexts read before Phase 5. */
  default_profile?: boolean;
  zone_name: string;
  countries: string[];
  active_methods: number;
}

export interface StoreFulfillmentLocation {
  id: string;
  name: string;
  fulfills_online_orders: boolean;
  has_active_inventory: boolean;
}

export interface StorePolicyEvidence {
  type: string;
  title: string;
  body: string;
  url: string;
}

export interface StoreDiscountEvidence {
  id: string;
  title: string;
  summary: string;
  status: string;
  /**
   * Shop context version 2 (Phase 6, task 4): what the discount is and what it applies to, as Shopify states it.
   * Absent in contexts read before, which therefore say nothing about applicability.
   */
  type?: string;
  starts_at?: string | null;
  ends_at?: string | null;
  value?: StoreDiscountValue;
  items?: StoreDiscountItems;
  /** Who may use it (Shopify's discount context): everyone, or only some buyers. */
  buyers?: "all" | "segments" | "customers" | "markets" | "unknown";
  minimum?: "none" | "quantity" | "subtotal" | "unknown";
}

/** The discount's value as Shopify gives it; a percentage is kept exactly as Shopify returns it. */
export type StoreDiscountValue =
  | { kind: "percentage"; percentage: number }
  | { kind: "amount"; amount: string; currency: string; applies_on_each_item: boolean | null }
  | { kind: "quantity" }
  | { kind: "unknown" };

/**
 * What the discount applies to. `products` lists the product and variant IDs Shopify named, and `complete` is false
 * when there were more than were read. `none`: a shipping discount, which applies to no item. `unknown`: not read, with
 * the reason.
 */
export type StoreDiscountItems =
  | { kind: "all" }
  | { kind: "products"; product_ids: number[]; variant_ids: number[]; complete: boolean }
  | { kind: "collections" }
  | { kind: "none" }
  | { kind: "unknown"; reason: string };

export interface StoreMarketingEvidence {
  id: string;
  source: "marketing_event" | "integrated_campaign";
  title?: string;
  type?: string;
  status?: string;
  channel?: string;
  source_and_medium?: string;
  started_at?: string;
  ended_at?: string;
  updated_at?: string;
  spend?: number | null;
  currency?: string;
}

export interface StoreCapability {
  status: "available" | "partial" | "missing_scope" | "unavailable" | "error";
  required_scopes: string[];
  detail?: string;
}

export interface StorePrespendIntelligence {
  granted_scopes: string[];
  missing_required_scopes: string[];
  capabilities: Record<string, StoreCapability>;
  analytics?: StoreAnalytics;
  markets: StoreMarketReadiness[];
  shipping_zones: StoreShippingZone[];
  fulfillment_locations: StoreFulfillmentLocation[];
  active_discounts: StoreDiscountEvidence[];
  marketing_history: StoreMarketingEvidence[];
  policies: StorePolicyEvidence[];
  locales: Array<{ locale: string; primary: boolean; published: boolean }>;
}

export interface StoreAcquisitionChannel {
  channel: string;
  order_count: number;
  percentage: number;
  source?: "from_data" | "recommended";
}

/**
 * The snapshot shape the readers accept. 10 (OT-ONEOFF-01, PR A) adds `data_quality.product_coverage`; a stored snapshot
 * of another version is rebuilt before it is shown, so an older shape is never read as this one.
 */
export const STORE_SNAPSHOT_SCHEMA_VERSION = 10 as const;

/**
 * How much of the catalogue a snapshot's products cover, as its producer recorded it (schema 10). `store.total_products`
 * keeps its older meaning (the larger of a count and the products read), so it is never a catalogue count by itself.
 */
export interface StoreProductCoverage {
  /**
   * The active catalogue count as its source returned it, zero included. `unavailable`: no count could be read; it is
   * never replaced by the number of products read. `mirror_active_count` counts the stored mirror, which stands for
   * the Shopify catalogue only when the snapshot's `ingestion_complete` is true.
   */
  catalogue_count:
    | { status: "known"; active_products: number; source: "shopify_count_api" | "mirror_active_count" }
    | { status: "unavailable" };
  /**
   * complete: the product read reached the end of the active catalogue. truncated: it stopped early (a time or page
   * budget, an error after the first page, or the mirror read limit). failed: no product could be read. Recorded apart
   * from `ingestion_complete`, which also covers orders.
   */
  product_read: "complete" | "truncated" | "failed";
  /** Products evaluated before the snapshot cap. */
  products_evaluated: number;
  /** The most products a snapshot keeps (its top-selling and active products). */
  snapshot_cap: number;
}

/** The parts of a shop whose reading the server has confirmed (modules/ingestion/reading.ts). */
export interface StoreConfirmedParts { products: boolean; stock: boolean; orders: boolean; customers: boolean }

export interface StoreData {
  store: {
    name: string;
    domain: string;
    currency: string;
    currency_symbol?: string;
    country: string;
    platform: "shopify" | "woocommerce" | "bigcommerce" | "other";
    total_products?: number;
  };
  orders: {
    /** Null: the orders, or for the repeat rate the customers, have not been confirmed. Never calculated from part of them. */
    total_revenue: number | null;
    order_count: number | null;
    average_order_value: number | null;
    top_locations: StoreLocation[];
    top_order_countries?: Array<{ country: string; order_count: number }>;
    peak_days: string[];
    peak_hours: number[];
    repeat_customer_rate: number | null;
    median_days_to_second_order?: number | null;
    repeat_buyers_observed?: number | null;
    revenue_last_30_days: number | null;
    orders_last_30_days: number | null;
    revenue_last_60_days?: number | null;
    oldest_order_date?: string;
    acquisition_channels?: StoreAcquisitionChannel[];
  };
  products: StoreProduct[];
  customers: {
    total_count: number | null;
    new_count: number | null;
    returning_count: number | null;
  };
  prespend?: StorePrespendIntelligence;
  data_quality?: {
    schema_version: 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;
    ingestion_complete: boolean;
    /**
     * Which parts of the shop were confirmed when this was calculated (Phase 7). What depends on another part is null or
     * absent. Snapshots stored before this field are read through `withoutUnconfirmed`, which sets it.
     */
    confirmed?: StoreConfirmedParts;
    history_basis: "accessible_paid_orders";
    oldest_order_at?: string;
    anonymous_orders: number;
    orders_without_city: number;
    warnings: string[];
    gateway_signal_validation?: StoreGatewaySignalValidation;
    /** Where the catalogue count came from and whether the product read was complete (schema 10). Absent before. */
    product_coverage?: StoreProductCoverage;
  };
  generated_at: string;
}
