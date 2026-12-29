import { describe, expect, it, vi } from "vitest";

const { stored } = vi.hoisted(() => ({ stored: vi.fn() }));
vi.mock("@/platform/supabase", () => ({
  supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: stored }) }) }) },
}));

import { timingFromOrders } from "@/lib/recommendation-evidence";
import { boundBriefEvidence } from "@/modules/briefs/evidence";
import { importsComplete, readShopInsights } from "./repository";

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

describe("whether the snapshot's inputs are complete (task 11)", () => {
  const coverage = (domains: Record<string, string>) => ({ domains: Object.fromEntries(Object.entries(domains).map(([d, status]) => [d, { status }])) });

  it("takes each domain from the newest import that covered it, so a scoped import keeps the others", () => {
    // Newest first: a scoped orders import after a full one.
    expect(importsComplete([coverage({ orders: "succeeded", customers: "succeeded" }), coverage({ orders: "succeeded", catalog: "succeeded" })], ["orders", "catalog"])).toBe(true);
    // As a scoped import records it: the domains it did not import are skipped.
    expect(importsComplete([coverage({ orders: "succeeded", catalog: "skipped" }), coverage({ orders: "succeeded", catalog: "succeeded" })], ["orders", "catalog"])).toBe(true);
    expect(importsComplete([coverage({ catalog: "partial" }), coverage({ orders: "succeeded", catalog: "succeeded" })], ["orders", "catalog"])).toBe(false);
    expect(importsComplete([coverage({ orders: "succeeded" })], ["orders", "catalog"])).toBe(false);
    expect(importsComplete([], ["orders"])).toBe(false);
  });
});
