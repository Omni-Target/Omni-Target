import { describe, expect, it } from "vitest";
import { confirmedParts, withoutUnconfirmed } from "./store-confirmed";
import type { StoreConfirmedParts, StoreData } from "./store-data";

const all: StoreConfirmedParts = { products: true, stock: true, orders: true, customers: true };
const snapshot = () => ({
  store: { name: "A", total_products: 1 },
  orders: { total_revenue: 100, order_count: 5, average_order_value: 20, top_locations: [{ city: "Leeds" }], peak_days: ["Monday"], peak_hours: [9], repeat_customer_rate: 0.2,
    revenue_last_30_days: 50, orders_last_30_days: 2, revenue_last_60_days: 80, median_days_to_second_order: 12, repeat_buyers_observed: 1 },
  products: [{ id: "1", name: "Tee", price: 20, in_stock: true, should_advertise: true, has_partial_stock: false, in_stock_variant_count: 1, units_sold: 3, revenue: 60, order_count: 3,
    first_time_buyer_ratio: 0.5, unique_customer_count: 2, repeat_purchase_rate: 0.1, gateway_classification: "Gateway", product_decision: {}, return_evidence: {} }],
  customers: { total_count: 5, new_count: 4, returning_count: 1 },
  data_quality: { ingestion_complete: true },
}) as unknown as StoreData;

describe("what a snapshot may say", () => {
  it("is everything when every part is confirmed", () => {
    expect(withoutUnconfirmed(snapshot(), all)).toEqual({ ...snapshot(), data_quality: { ingestion_complete: true, confirmed: all } });
  });

  it("keeps order figures without customers, but never who came back or a Gateway", () => {
    const data = withoutUnconfirmed(snapshot(), { ...all, customers: false });
    expect(data.orders).toMatchObject({ average_order_value: 20, order_count: 5, repeat_customer_rate: null, repeat_buyers_observed: null, median_days_to_second_order: null });
    expect(data.customers).toEqual({ total_count: null, new_count: null, returning_count: null });
    const [tee] = data.products;
    expect(tee).toMatchObject({ units_sold: 3, revenue: 60, in_stock: true });
    for (const key of ["first_time_buyer_ratio", "unique_customer_count", "repeat_purchase_rate", "gateway_classification", "product_decision"]) expect(tee).not.toHaveProperty(key);
  });

  it("gives no stock and no Gateway without stock, and keeps the sales", () => {
    const [tee] = withoutUnconfirmed(snapshot(), { ...all, stock: false }).products;
    expect(tee).toMatchObject({ in_stock: null, should_advertise: null, has_partial_stock: null, in_stock_variant_count: null, units_sold: 3, unique_customer_count: 2 });
    expect(tee).not.toHaveProperty("gateway_classification");
  });

  it("gives no zero for orders that were not read", () => {
    const data = withoutUnconfirmed(snapshot(), { ...all, orders: false });
    expect(Object.values(data.orders).filter((v) => typeof v === "number")).toEqual([]);
    expect(data.orders).toMatchObject({ top_locations: [], peak_days: [] });
    expect(data.products[0]).toMatchObject({ name: "Tee", price: 20, in_stock: true, units_sold: null, revenue: null });
    expect(data.products[0]).not.toHaveProperty("return_evidence");
  });

  it("applies what was recorded when it is read again", () => {
    const parts = { ...all, orders: false };
    const once = withoutUnconfirmed(snapshot(), parts);
    expect(confirmedParts(once)).toEqual(parts);
    expect(withoutUnconfirmed(once)).toEqual(once);
  });
});
