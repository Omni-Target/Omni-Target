import type { StoreConfirmedParts, StoreData, StoreProduct } from "./store-data";

/**
 * What a store snapshot may say (Phase 7). A figure is there only when every part of the shop it is calculated from has been
 * confirmed; otherwise it is null or absent, never zero. "No orders" and "orders not read" are different facts.
 *
 *  - products: the catalogue itself, its count, prices, texts and recorded costs;
 *  - stock: what can be bought now;
 *  - orders: sales, order value, places, days and channels;
 *  - customers: who came back. An order names its buyer only when customers may be read;
 *  - the Gateway decision reads all four: roles from who ordered what first, and its ranking and readiness from stock too.
 */
export const EVERYTHING_CONFIRMED: StoreConfirmedParts = { products: true, stock: true, orders: true, customers: true };

/** Snapshots stored before the parts were recorded: complete when their import was, and otherwise only their products are taken. */
export function confirmedParts(data: Pick<StoreData, "data_quality"> | null | undefined): StoreConfirmedParts {
  const quality = data?.data_quality;
  if (quality?.confirmed) return quality.confirmed;
  return quality?.ingestion_complete === false ? { products: true, stock: false, orders: false, customers: false } : EVERYTHING_CONFIRMED;
}

export const gatewayConfirmed = (parts: StoreConfirmedParts) => parts.products && parts.stock && parts.orders && parts.customers;

function product(p: StoreProduct, parts: StoreConfirmedParts): StoreProduct {
  const known = { ...p };
  if (!parts.stock) {
    known.in_stock = null;
    known.should_advertise = null;
    known.has_partial_stock = null;
    known.in_stock_variant_count = null;
    delete known.in_stock_variant_names;
    delete known.reason;
  }
  if (!parts.orders) {
    known.revenue = null;
    known.units_sold = null;
    delete known.order_count;
    delete known.order_velocity;
    delete known.top_acquisition_channel;
    delete known.return_evidence;
  }
  if (!parts.orders || !parts.customers) {
    delete known.first_time_buyer_ratio;
    delete known.first_time_buyer_count;
    delete known.unique_customer_count;
    delete known.repeat_purchase_rate;
    delete known.high_value_entry;
    delete known.post_entry_bridge;
  }
  if (!gatewayConfirmed(parts)) {
    delete known.gateway_classification;
    delete known.gateway_evidence;
    delete known.product_decision;
  }
  return known;
}

/** The snapshot without anything that depends on a part that was not confirmed, and with the parts recorded in it. */
export function withoutUnconfirmed(data: StoreData, parts: StoreConfirmedParts = confirmedParts(data)): StoreData {
  if (parts.products && gatewayConfirmed(parts)) return data.data_quality?.confirmed ? data : { ...data, ...recorded(data, parts) };
  const orders: StoreData["orders"] = parts.orders ? { ...data.orders } : {
    total_revenue: null, order_count: null, average_order_value: null, top_locations: [], peak_days: [], peak_hours: [], repeat_customer_rate: null,
    revenue_last_30_days: null, orders_last_30_days: null, revenue_last_60_days: null,
  };
  if (!parts.customers) Object.assign(orders, { repeat_customer_rate: null, median_days_to_second_order: null, repeat_buyers_observed: null });
  const store = { ...data.store };
  if (!parts.products) delete store.total_products;
  const kept: StoreData = {
    ...data,
    store,
    orders,
    products: parts.products ? data.products.map((p) => product(p, parts)) : [],
    customers: parts.orders && parts.customers ? data.customers : { total_count: null, new_count: null, returning_count: null },
    ...recorded(data, parts),
  };
  if (kept.data_quality && !gatewayConfirmed(parts)) delete kept.data_quality.gateway_signal_validation;
  return kept;
}

const recorded = (data: StoreData, confirmed: StoreConfirmedParts): Pick<StoreData, "data_quality"> =>
  (data.data_quality ? { data_quality: { ...data.data_quality, confirmed } } : {});
