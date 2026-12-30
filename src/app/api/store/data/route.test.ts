import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  auth: vi.fn(),
  loadStoreInsights: vi.fn(),
  refreshShop: vi.fn(),
  enforceRateLimit: vi.fn(),
  getValidShopifyToken: vi.fn(),
  after: vi.fn(),
  canCalculate: vi.fn(),
}));
vi.mock("next/server", () => ({ after: m.after }));
vi.mock("@clerk/nextjs/server", () => ({ auth: m.auth }));
vi.mock("@/modules/insights/import-status", () => ({ canCalculate: m.canCalculate }));
vi.mock("@/modules/insights/read", () => ({ loadStoreInsights: m.loadStoreInsights }));
vi.mock("@/modules/insights/refresh", () => ({ refreshShop: m.refreshShop }));
vi.mock("@/modules/insights/repository", () => ({}));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: vi.fn() }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: vi.fn() }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.enforceRateLimit }));
vi.mock("@/lib/shopify-token", () => ({ getValidShopifyToken: m.getValidShopifyToken }));

import { GET } from "./route";

const snapshot = (label: string, schema_version = 10) => ({ label, data_quality: { schema_version }, store: { currency: "USD" }, orders: { orders_last_30_days: 1 }, products: [] });
const stored = (label: string, ageMs = 0, grantedScopes: string[] = []) => ({
  connected: true, shopDomain: "s.myshopify.com", shopKey: 2, data: snapshot(label), computedAt: new Date(Date.now() - ageMs).toISOString(), grantedScopes,
});
const call = (force = false) => GET(new Request(`https://app.test/api/store/data${force ? "?force=true" : ""}`));
const cacheControl = (res: Response) => res.headers.get("cache-control") ?? "";
const readAgain = async () => {
  for (const [fn] of m.after.mock.calls) await (fn as () => Promise<unknown>)();
  return m.refreshShop.mock.calls;
};

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.auth.mockResolvedValue({ userId: "user_1" });
  m.loadStoreInsights.mockResolvedValue(stored("current"));
  m.getValidShopifyToken.mockResolvedValue({ status: "ok", accessToken: "t", shopUrl: "s.myshopify.com" });
  m.refreshShop.mockResolvedValue(undefined);
  m.enforceRateLimit.mockResolvedValue({ ok: true });
  m.canCalculate.mockResolvedValue(true);
});

describe("the store snapshot is read, never synced, in the request (task 11)", () => {
  it("answers a fresh snapshot as stored, without asking Shopify", async () => {
    const res = await call(false);
    expect(await res.json()).toMatchObject({ connected: true, data: { label: "current" }, refreshing: false });
    expect(m.getValidShopifyToken).not.toHaveBeenCalled();
    expect(await readAgain()).toEqual([]);
  });

  it("has the shop read again after the answer when the stored snapshot is stale, missing or a refresh is forced", async () => {
    m.loadStoreInsights.mockResolvedValueOnce(stored("old", 2 * 3_600_000));
    expect(await (await call(false)).json()).toMatchObject({ data: { label: "old" }, refreshing: true });
    m.loadStoreInsights.mockResolvedValueOnce({ ...stored("none"), data: null, computedAt: null });
    expect(await (await call(false)).json()).toMatchObject({ connected: true, data: null, refreshing: true });
    expect(await (await call(true)).json()).toMatchObject({ data: { label: "current" }, refreshing: true });
    expect(await readAgain()).toEqual([["s.myshopify.com", 2], ["s.myshopify.com", 2], ["s.myshopify.com", 2]]);
  });

  it("reads the shop again once, however often the pages ask while they wait", async () => {
    m.loadStoreInsights.mockResolvedValue(stored("old", 2 * 3_600_000));
    m.enforceRateLimit.mockResolvedValueOnce({ ok: true }).mockResolvedValue({ ok: false });
    for (let i = 0; i < 3; i++) expect(await (await call(false)).json()).toMatchObject({ refreshing: true });
    expect(await readAgain()).toHaveLength(1);
  });

  it("sends the products the pages lead with, and the numbers of all of them", async () => {
    const products = Array.from({ length: 80 }, (_, i) => ({ id: String(i + 1), name: `P${i}`, price: 10, in_stock: true, image_url: "x", description: "d", unit_cost: null }));
    m.loadStoreInsights.mockResolvedValue({ ...stored("big"), data: { ...snapshot("big"), products } });
    const { data } = await (await call(false)).json();
    expect(data.products.length).toBeLessThan(30);
    expect(data.catalogue).toMatchObject({ stored: 80, counts: { all: 80, "no-cost": 80 } });
  });

  it("asks the merchant to reconnect when the session is dead, and reports a store not connected", async () => {
    m.getValidShopifyToken.mockResolvedValueOnce({ status: "reauth_required", shopUrl: "s" });
    expect(await (await call(true)).json()).toMatchObject({ connected: false, reauthRequired: true });
    m.loadStoreInsights.mockResolvedValueOnce({ connected: false, shopDomain: null, shopKey: null, data: null, computedAt: null, grantedScopes: [] });
    expect(await (await call(false)).json()).toMatchObject({ connected: false });
    expect(await readAgain()).toEqual([]);
  });

  it("asks for no figures while the first import has brought in nothing to work them out from (Phase 7)", async () => {
    m.loadStoreInsights.mockResolvedValue({ ...stored("none"), data: null, computedAt: null });
    m.canCalculate.mockResolvedValue(false);
    expect(await (await call(false)).json()).toMatchObject({ connected: true, data: null, refreshing: false });
    expect(await (await call(true)).json()).toMatchObject({ connected: true, data: null, refreshing: false });
    expect(await readAgain()).toEqual([]);
    // A dead session is still said.
    m.getValidShopifyToken.mockResolvedValueOnce({ status: "reauth_required", shopUrl: "s" });
    expect(await (await call(false)).json()).toMatchObject({ connected: false, reauthRequired: true });
  });

  it("never answers an older snapshot shape as the current one: a schema 9 snapshot is rebuilt (OT-ONEOFF-01 PR A, R-OT1)", async () => {
    m.loadStoreInsights.mockResolvedValueOnce({ ...stored("before-coverage"), data: snapshot("before-coverage", 9) });
    expect(await (await call(false)).json()).toMatchObject({ connected: true, data: null, refreshing: true });
    expect(await readAgain()).toEqual([["s.myshopify.com", 2]]);
  });

  it("flags missing scopes only once the shop's granted scopes are known", async () => {
    expect(await (await call(false)).json()).toMatchObject({ needsShopifyReauthorization: false, missingShopifyScopes: [] });
    m.loadStoreInsights.mockResolvedValueOnce(stored("current", 0, ["read_products"]));
    const body = await (await call(false)).json();
    expect(body.needsShopifyReauthorization).toBe(true);
    expect(body.missingShopifyScopes).toContain("read_all_orders");
  });
});

describe("cache headers (fix 8.2)", () => {
  it("marks a forced refresh private and no-store, at the browser and the CDN, whatever happens", async () => {
    const res = await call(true);
    expect(cacheControl(res)).toBe("private, no-store, max-age=0");
    expect(res.headers.get("cdn-cache-control")).toBe("no-store");
    expect(res.headers.get("vercel-cdn-cache-control")).toBe("no-store");
    m.getValidShopifyToken.mockResolvedValueOnce({ status: "reauth_required", shopUrl: "s" });
    expect(cacheControl(await call(true))).toBe("private, no-store, max-age=0");
    m.auth.mockResolvedValueOnce({ userId: null });
    const signedOut = await call(true);
    expect(signedOut.status).toBe(401);
    expect(cacheControl(signedOut)).toBe("private, no-store, max-age=0");
  });

  it("lets an ordinary read be stored privately but revalidated, and never cached by the CDN", async () => {
    const res = await call(false);
    expect(cacheControl(res)).toBe("private, no-cache");
    expect(res.headers.get("cdn-cache-control")).toBe("no-store");
  });
});
