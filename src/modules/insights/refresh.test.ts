import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ readProductAgain: vi.fn(), reconcile: vi.fn(), process: vi.fn(), context: vi.fn(), compute: vi.fn(), ms: vi.fn(), syncedAt: vi.fn(), insights: vi.fn(), sync: vi.fn() }));
vi.mock("@/modules/ingestion/sync", () => ({ readProductAgain: m.readProductAgain, reconcileShopUpdates: m.reconcile, processShopEvents: m.process }));
vi.mock("@/modules/ingestion/sync-live", () => ({ liveSyncDeps: () => ({}), liveReconcileDeps: () => ({}) }));
vi.mock("@/modules/jobs/trigger", () => ({ dispatchShopInsights: m.insights, dispatchShopSync: m.sync, insightsWindow: () => "w" }));
vi.mock("./context-sync", () => ({ ensureShopContext: m.context }));
vi.mock("./live", () => ({ computeShopInsights: m.compute }));
vi.mock("./repository", () => ({ lastCalculationMs: m.ms, productSyncedAt: m.syncedAt }));
import { recalculate, refreshProduct, refreshShop } from "./refresh";

const NOW = Date.parse("2026-12-30T12:00:00Z"), ask = { shopDomain: "a.myshopify.com", shopKey: 7, productId: 3, now: NOW };
beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.syncedAt.mockResolvedValue("2026-12-29T12:00:00Z"); m.readProductAgain.mockResolvedValue("read"); m.context.mockResolvedValue({ outcome: "saved" });
  m.ms.mockResolvedValue(2_000); m.compute.mockResolvedValue({ outcome: "saved" }); m.insights.mockResolvedValue("run"); m.sync.mockResolvedValue("run"); m.reconcile.mockResolvedValue({}); m.process.mockResolvedValue({});
});

describe("what changed in Shopify, seen straight away", () => {
  it("reads the product and the shop's policies again, unless both were read a moment ago", async () => {
    expect(await refreshProduct(ask)).toEqual({ product: "read", shop: "read", changed: true });
    m.syncedAt.mockResolvedValue("2026-12-30T11:59:55Z"); m.context.mockResolvedValue({ outcome: "fresh" });
    expect(await refreshProduct(ask)).toEqual({ product: "fresh", shop: "fresh", changed: false });
    expect(m.readProductAgain).toHaveBeenCalledTimes(1);
  });

  it("says so when Shopify cannot be asked, and still takes what it could read", async () => {
    m.readProductAgain.mockRejectedValue(new Error("down"));
    expect(await refreshProduct(ask)).toEqual({ product: "unreachable", shop: "read", changed: true });
    m.readProductAgain.mockResolvedValue("no_access"); m.context.mockResolvedValue({ outcome: "failed" });
    expect(await refreshProduct(ask)).toEqual({ product: "unreachable", shop: "unreachable", changed: false });
  });

  it("works out a small shop's figures itself, and leaves a large one's, or a failure, to the worker", async () => {
    expect(await recalculate("a.myshopify.com", 7)).toBe("done");
    expect(m.insights).not.toHaveBeenCalled();
    m.ms.mockResolvedValue(23_000);
    expect(await recalculate("a.myshopify.com", 7)).toBe("dispatched");
    m.ms.mockResolvedValue(2_000); m.compute.mockRejectedValue(new Error("x"));
    expect(await recalculate("a.myshopify.com", 7)).toBe("dispatched");
    expect(m.compute).toHaveBeenCalledTimes(2);
  });

  it("refreshes a whole small shop: its changes and its settings first, its figures last", async () => {
    const order: string[] = [];
    m.reconcile.mockImplementation(async () => { order.push("changes found"); }); m.process.mockImplementation(async () => { order.push("changes read"); }); m.compute.mockImplementation(async () => { order.push("figures"); return { outcome: "saved" }; });
    await refreshShop("a.myshopify.com", 7);
    expect(order).toEqual(["changes found", "changes read", "figures"]);
    m.ms.mockResolvedValue(23_000);
    await refreshShop("a.myshopify.com", 7);
    expect(m.sync).toHaveBeenCalledTimes(1);
    expect(m.reconcile).toHaveBeenCalledTimes(1);
  });
});
