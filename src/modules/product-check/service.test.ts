import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildScenario, HEALTHY_80 } from "@/modules/economics/__fixtures__/scenario";
import { POLICY_V3 } from "@/modules/economics/__fixtures__/policy-v3";
import { recommendProduct } from "@/modules/economics/recommend";

const m = vi.hoisted(() => ({ workspace: vi.fn(), shopKey: vi.fn(), economics: vi.fn(), reads: vi.fn() }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: m.workspace }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: m.shopKey }));
vi.mock("@/modules/economics/service", () => ({ productEconomicsNow: m.economics }));
vi.mock("@/modules/intelligence/assessment-service", () => ({ startReadinessReads: m.reads, metaTracking: async () => ({ meta_connected: true, pixel_set: true }) }));

import { checkProduct } from "./service";

const PRODUCT = { product_id: 1, status: "active", online_store_url: "https://shop.example/p", published_at: "2026-01-01", page_read: true };
const reads = (page: unknown = { product: PRODUCT, handle: "p", requires_shipping: true }) => ({ page: Promise.resolve(page), storefront: Promise.resolve("open"),
  shop: Promise.resolve({ policies: [{ type: "REFUND_POLICY", title: "Refund policy" }], context: null }), quality: Promise.resolve(null), metaAccess: Promise.resolve(null) });
const now = new Date("2026-12-30T10:00:00Z");
const check = () => checkProduct({ userId: "user-1", productId: 1, now });

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.workspace.mockResolvedValue({ status: "active", shop_domain: "a.myshopify.com" });
  m.shopKey.mockResolvedValue(7);
  m.reads.mockReturnValue(reads());
  m.economics.mockResolvedValue(recommendProduct({ ...buildScenario({ ...HEALTHY_80, policy: POLICY_V3.settings }), asOf: "2026-11-24T00:00:00Z", freshness: { inventory: "2026-11-24T00:00:00Z" } }));
});

describe("a product's money and shop checks, for its page", () => {
  it("answers for the user's own shop, with both engines' results", async () => {
    const result = await check();
    expect(m.economics).toHaveBeenCalledWith({ shopKey: 7, productId: 1, asOf: now });
    expect(m.reads).toHaveBeenCalledWith({ shopKey: 7, shopDomain: "a.myshopify.com", productId: 1 });
    expect(result).toMatchObject({ ok: true, check: { product_id: 1, checked_at: now.toISOString(), shopify_url: "https://a.myshopify.com/admin/products/1", money: { currency: "USD", loses: false } } });
    const shop = result.ok ? result.check.shop! : null;
    expect(shop!.checks.map((one) => one.key)).toEqual(["economics", "product_page", "market", "stock", "images", "description", "compare_at_price", "returns", "tracking"]);
    // The engine's advice does not travel: the page has its own words for it.
    expect(shop!.checks.every((one) => !("fix" in one) && !("label" in one))).toBe(true);
  });

  it("looks at nothing without a connected shop", async () => {
    for (const workspace of [null, { status: "suspended", shop_domain: "a.myshopify.com" }, { status: "active", shop_domain: null }]) {
      m.workspace.mockResolvedValue(workspace);
      expect(await check()).toEqual({ ok: false, reason: "shop_not_connected" });
    }
    expect(m.reads).not.toHaveBeenCalled();
  });

  it("keeps apart: not in this shop, nothing to work out from, and a failure", async () => {
    m.economics.mockRejectedValueOnce(new Error("runAndRecordEconomics: none of the products exist"));
    expect(await check()).toEqual({ ok: false, reason: "product_not_found" });
    m.reads.mockReturnValueOnce(reads(null));
    expect(await check()).toEqual({ ok: false, reason: "product_not_found" });
    m.economics.mockRejectedValueOnce(new Error("runAndRecordEconomics: the shop's currency is not known"));
    expect(await check()).toMatchObject({ ok: true, check: { money: null, shop: null } });
    m.economics.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(check()).rejects.toThrow("database unavailable");
  });
});
