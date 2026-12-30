import { describe, expect, it, vi } from "vitest";

const { stored } = vi.hoisted(() => ({ stored: vi.fn() }));
vi.mock("@/platform/supabase", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: stored }) }) }) },
}));

import { timingFromOrders } from "@/lib/recommendation-evidence";
import { boundBriefEvidence } from "@/modules/briefs/evidence";
import { readShopInsights } from "./repository";

describe("a store's buying days", () => {
  const read = async (orders: Record<string, unknown> | undefined) => {
    stored.mockResolvedValue({ data: { data: { store: { name: "A" }, products: [], orders }, computed_at: "2026-12-29T00:00:00Z", schema_version: 10 }, error: null });
    return (await readShopInsights(1))!.data;
  };

  it("are named from 20 orders, the number its places need, and not from fewer", async () => {
    expect((await read({ order_count: 20, peak_days: ["Monday", "Tuesday"] })).orders.peak_days).toEqual(["Monday", "Tuesday"]);
    const few = await read({ order_count: 19, average_order_value: 40, peak_days: ["Monday", "Tuesday"] });
    expect(few.orders).toEqual({ order_count: 19, average_order_value: 40, peak_days: [] });
    // So neither the brief's launch text nor the evidence saved with it names a day.
    expect(timingFromOrders(few)).toMatchObject({ peak_days: [], launch_recommendation: "No historical peak day is available. Launch when your store and creative are ready." });
    expect(boundBriefEvidence(few, "Tee")?.orders?.peak_days).toEqual([]);
  });

  it("leave a snapshot without orders as it is", async () => {
    expect((await read(undefined)).orders).toBeUndefined();
  });
});

describe("a stored snapshot from before the parts were recorded (Phase 7)", () => {
  const stored10 = (ingestion_complete: boolean) => ({
    store: { name: "A" }, orders: { order_count: 7, average_order_value: 40, repeat_customer_rate: 0, peak_days: [] }, customers: { total_count: 7, new_count: 7, returning_count: 0 },
    products: [{ id: "1", name: "Tee", in_stock: true, units_sold: 3, revenue: 60, gateway_classification: "Gateway" }], data_quality: { ingestion_complete },
  });
  const read = async (data: unknown) => {
    stored.mockResolvedValue({ data: { data, computed_at: "2026-12-29T00:00:00Z", schema_version: 10 }, error: null });
    return (await readShopInsights(1))!.data;
  };

  it("keeps its figures when its import was complete", async () => {
    const data = await read(stored10(true));
    expect(data.orders.order_count).toBe(7);
    expect(data.products[0]).toMatchObject({ units_sold: 3, gateway_classification: "Gateway" });
  });

  it("gives only its products when its import was not", async () => {
    const data = await read(stored10(false));
    expect(data.orders).toMatchObject({ order_count: null, average_order_value: null, repeat_customer_rate: null });
    expect(data.products[0]).toMatchObject({ name: "Tee", in_stock: null, units_sold: null, revenue: null });
    expect(data.products[0].gateway_classification).toBeUndefined();
  });
});
