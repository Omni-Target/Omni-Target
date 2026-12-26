import type { ProductDecisionEvidence, StoreAnalytics, StoreData, StoreProduct } from "@/lib/store-data";
import { lowestPrice, num, snapshotTopChannel, snapshotTopLocations } from "./build";
import { iso } from "./discounts";
import { NEW_LAUNCH_RULE_VERSION, NEW_LAUNCH_THRESHOLD, type EvidencePackage } from "./types";

/**
 * The current performance figures a generation was written with (Phase 6, task 4; the product owner's decision of
 * 2026-12-06). An evidence package fixes the product's catalogue facts as they were captured: title, description,
 * advertised price, tags, type, catalogue claims and the discounts active then. How the product and the store are
 * performing is not a catalogue fact and goes stale, so every generation, a voice variation included, reads it from the
 * store's current snapshot. The package and its hash are never touched: these figures are recorded with the brief
 * version instead, with the snapshot they came from, because the snapshot row is overwritten on each recompute and
 * could not be read again later.
 *
 * Pure: the module reads a package and a snapshot and writes into neither.
 */
export const PERFORMANCE_METRICS_VERSION = 1 as const;

/** The storefront funnel fields of the snapshot's analytics that a generation records. */
const ANALYTICS_KEYS = [
  "window_days", "sessions", "sessions_with_cart_additions", "sessions_that_reached_checkout", "sessions_that_completed_checkout",
  "conversion_rate", "recent_funnel",
] as const;

/**
 * Which snapshot the figures came from. shop_insights keeps one row per shop and overwrites it on each recompute, so
 * this reference (not a lookup) is what identifies the snapshot after the fact.
 */
export interface SnapshotReference {
  source: "shop_insights";
  shop_key: number;
  /** shop_insights.computed_at: when the snapshot was stored. With shop_key it identifies the snapshot (the row is overwritten on each recompute, so it cannot be re-read later). */
  computed_at: string | null;
  /** The time the snapshot's figures describe (StoreData.generated_at). Never the generation time. */
  as_of: string | null;
  /** data_quality.schema_version of the snapshot. */
  schema_version: number | null;
}

/** A product's role in the store, and which of the snapshot's two fields it was read from. */
export interface ProductRole {
  value: string | null;
  source: "product_decision" | "gateway_classification" | null;
}

/** The snapshot's own figures for the package's product; null for a figure the snapshot lacks or holds in an invalid form. */
export interface ProductMetrics {
  units_sold: number | null;
  revenue: number | null;
  order_count: number | null;
  order_velocity: number | null;
  median_velocity: number | null;
  first_time_buyer_ratio: number | null;
  first_time_buyer_count: number | null;
  unique_customer_count: number | null;
  repeat_purchase_rate: number | null;
  top_acquisition_channel: string | null;
  unit_cost: number | null;
  unit_cost_currency: string | null;
  unit_cost_coverage: string | null;
  in_stock: boolean | null;
  has_partial_stock: boolean | null;
  in_stock_variant_count: number | null;
  total_variant_count: number | null;
  gateway_classification: string | null;
  /** The snapshot's product decision as stored (role reason, test readiness, 60-day follow-up and the rest). */
  product_decision: ProductDecisionEvidence | null;
}

/** The store-wide figures of the snapshot a generation read. */
export interface StoreMetrics {
  average_order_value: number | null;
  order_count: number | null;
  orders_last_30_days: number | null;
  repeat_customer_rate: number | null;
  oldest_order_date: string | null;
  peak_days: string[];
  top_locations: Array<{ city: string; country: string; percentage: number }>;
  top_channel: { channel: string; percentage: number } | null;
  /** The three leading acquisition channels. */
  acquisition_channels: Array<{ channel: string; percentage: number }>;
  /** The storefront funnel as the snapshot states it, only the keys it holds; null when the snapshot has no analytics. */
  analytics: Partial<Pick<StoreAnalytics, (typeof ANALYTICS_KEYS)[number]>> | null;
}

/** The package's captured price less the snapshot's current unit cost, or why it is not known. */
export interface PriceLessUnitCost {
  value: number | null;
  /** The package's lowest saleable price, as captured (canonical money text). */
  price: string | null;
  unit_cost: number | null;
  reason: null | "no_saleable_price" | "product_not_in_snapshot" | "no_unit_cost" | "currency_mismatch";
}

export interface PackagePerformanceMetrics {
  version: typeof PERFORMANCE_METRICS_VERSION;
  kind: "package";
  snapshot: SnapshotReference;
  /** "reused": this generation reused an earlier version's targeting (no targeting call), so it was informed by that version's figures. Its hooks are reused too, or, when they break a current rule, generated again from the product's facts alone. */
  targeting: "generated" | "reused";
  /** The snapshot's entry for the package's product (by Shopify ID), or null when the snapshot does not hold it. */
  product: ProductMetrics | null;
  store: StoreMetrics;
  role: ProductRole;
  new_launch: {
    value: boolean | null;
    units_sold: number | null;
    threshold: typeof NEW_LAUNCH_THRESHOLD;
    rule_version: typeof NEW_LAUNCH_RULE_VERSION;
  };
  price_less_unit_cost: PriceLessUnitCost;
}

/**
 * A variation of a brief saved before packages keeps reading the snapshot by name, as it always did, so it records only
 * which snapshot that was.
 */
export interface LegacyPerformanceMetrics {
  version: typeof PERFORMANCE_METRICS_VERSION;
  kind: "legacy";
  snapshot: SnapshotReference;
  targeting: "generated" | "reused";
}

export type PerformanceMetrics = PackagePerformanceMetrics | LegacyPerformanceMetrics;

/** The snapshot the loader returned: its shop and `shop_insights.computed_at`. */
interface ReferenceInput {
  shopKey: number;
  computedAt: string | null;
}

const text = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value : null);
const flag = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);

export function snapshotReference(snapshot: StoreData, ref: ReferenceInput): SnapshotReference {
  return {
    source: "shop_insights",
    shop_key: ref.shopKey,
    computed_at: iso(ref.computedAt),
    as_of: iso(snapshot.generated_at),
    schema_version: num(snapshot.data_quality?.schema_version),
  };
}

/**
 * The product's role: the product decision's when the snapshot has one, else the gateway classification. This is the
 * precedence the targeting step has always used, so the copy step, the targeting step and the record agree on one role.
 */
export function productRole(product: StoreProduct | undefined): ProductRole {
  const decided = text(product?.product_decision?.role);
  if (decided !== null) return { value: decided, source: "product_decision" };
  const classified = text(product?.gateway_classification);
  if (classified !== null) return { value: classified, source: "gateway_classification" };
  return { value: null, source: null };
}

/**
 * The margin the targeting step is shown: the package's captured advertised price less the snapshot's latest unit cost.
 * The price is never the snapshot's own (it moves with the catalogue), and the connector's `price_less_unit_cost` is
 * never read: it is built from the snapshot's first variant, not the package's lowest saleable price. No rounding,
 * as the connector has none. A cost in another currency than the store's is not subtracted from a price in it.
 */
export function priceLessUnitCost(pkg: EvidencePackage, product: StoreProduct | undefined): PriceLessUnitCost {
  const price = lowestPrice(pkg);
  const unitCost = num(product?.unit_cost);
  const known = { price, unit_cost: unitCost };
  if (price === null) return { value: null, ...known, reason: "no_saleable_price" };
  if (!product) return { value: null, ...known, reason: "product_not_in_snapshot" };
  if (unitCost === null) return { value: null, ...known, reason: "no_unit_cost" };
  const costCurrency = text(product.unit_cost_currency);
  const storeCurrency = text(pkg.context.currency.value);
  if (costCurrency !== null && storeCurrency !== null && costCurrency !== storeCurrency) return { value: null, ...known, reason: "currency_mismatch" };
  return { value: Number(price) - unitCost, ...known, reason: null };
}

function productMetrics(product: StoreProduct): ProductMetrics {
  return {
    units_sold: num(product.units_sold),
    revenue: num(product.revenue),
    order_count: num(product.order_count),
    order_velocity: num(product.order_velocity),
    median_velocity: num(product.gateway_evidence?.velocity_vs_median?.median),
    first_time_buyer_ratio: num(product.first_time_buyer_ratio),
    first_time_buyer_count: num(product.first_time_buyer_count),
    unique_customer_count: num(product.unique_customer_count),
    repeat_purchase_rate: num(product.repeat_purchase_rate),
    top_acquisition_channel: text(product.top_acquisition_channel),
    unit_cost: num(product.unit_cost),
    unit_cost_currency: text(product.unit_cost_currency),
    unit_cost_coverage: text(product.unit_cost_coverage),
    in_stock: flag(product.in_stock),
    has_partial_stock: flag(product.has_partial_stock),
    in_stock_variant_count: num(product.in_stock_variant_count),
    total_variant_count: num(product.total_variant_count),
    gateway_classification: text(product.gateway_classification),
    product_decision: product.product_decision && typeof product.product_decision === "object" ? product.product_decision : null,
  };
}

function storeMetrics(snapshot: StoreData): StoreMetrics {
  const orders = snapshot.orders;
  const analytics = snapshot.prespend?.analytics;
  let funnel: StoreMetrics["analytics"] = null;
  if (analytics) {
    const picked: Record<string, unknown> = {};
    for (const key of ANALYTICS_KEYS) if (analytics[key] !== undefined) picked[key] = analytics[key];
    funnel = picked as NonNullable<StoreMetrics["analytics"]>;
  }
  return {
    average_order_value: num(orders?.average_order_value),
    order_count: num(orders?.order_count),
    orders_last_30_days: num(orders?.orders_last_30_days),
    repeat_customer_rate: num(orders?.repeat_customer_rate),
    oldest_order_date: text(orders?.oldest_order_date),
    peak_days: Array.isArray(orders?.peak_days) ? [...orders.peak_days] : [],
    top_locations: snapshotTopLocations(snapshot),
    top_channel: snapshotTopChannel(snapshot),
    acquisition_channels: (orders?.acquisition_channels ?? []).slice(0, 3)
      .map((c) => ({ channel: String(c.channel ?? ""), percentage: num(c.percentage) ?? 0 })),
    analytics: funnel,
  };
}

/**
 * The current figures for a package-backed generation, read from the snapshot beside the package. The product is the
 * snapshot's entry with the package's Shopify ID. New-launch status follows the package's rule (fewer than three units
 * sold) applied to the current units. Nothing here is written into the package.
 */
export function packagePerformanceMetrics(params: {
  pkg: EvidencePackage;
  snapshot: StoreData;
  reference: ReferenceInput;
  targeting: "generated" | "reused";
}): PackagePerformanceMetrics {
  const { pkg, snapshot } = params;
  const product = snapshot.products?.find((p) => String(p.id) === String(pkg.product.shopify_id));
  const units = num(product?.units_sold);
  return {
    version: PERFORMANCE_METRICS_VERSION,
    kind: "package",
    snapshot: snapshotReference(snapshot, params.reference),
    targeting: params.targeting,
    product: product ? productMetrics(product) : null,
    store: storeMetrics(snapshot),
    role: productRole(product),
    new_launch: {
      value: units === null ? null : units < NEW_LAUNCH_THRESHOLD,
      units_sold: units,
      threshold: NEW_LAUNCH_THRESHOLD,
      rule_version: NEW_LAUNCH_RULE_VERSION,
    },
    price_less_unit_cost: priceLessUnitCost(pkg, product),
  };
}

/** The record for a variation of a legacy brief: the snapshot it was written from, and nothing else. */
export function legacyPerformanceMetrics(params: {
  snapshot: StoreData;
  reference: ReferenceInput;
  targeting: "generated" | "reused";
}): LegacyPerformanceMetrics {
  return {
    version: PERFORMANCE_METRICS_VERSION,
    kind: "legacy",
    snapshot: snapshotReference(params.snapshot, params.reference),
    targeting: params.targeting,
  };
}
