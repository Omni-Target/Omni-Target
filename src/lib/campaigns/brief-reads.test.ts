// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";

/** What a brief starts reading, and for whom. The reads themselves run as they are down to the database, which is replaced. */
const db = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), insights: vi.fn(), economics: vi.fn(), readiness: vi.fn(), guidance: vi.fn() }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { rpc: db.rpc, from: db.from } }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("@/modules/insights/repository", () => ({ readShopInsights: db.insights }));
vi.mock("@/modules/economics/service", () => ({ readEconomics: db.economics }));
vi.mock("@/modules/intelligence/assessment-service", () => ({ startReadinessReads: db.readiness, startGuidanceReads: db.guidance }));

import { startProductReads, startStoreReads } from "./brief-reads";

const WORKSPACE = { workspace_id: "w-1", status: "active", shop_domain: "kasa.myshopify.com" };
const context = { country: "NG" };
/** A table's one row, for any filter. */
const row = (data: unknown) => { const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data, error: null }) }; return query; };

beforeEach(() => {
  for (const mock of Object.values(db)) mock.mockReset();
  db.from.mockImplementation((table: string) => row(table === "shops" ? { shop_key: 7 } : { granted_scopes: ["read_products"] }));
  db.rpc.mockResolvedValue({ data: { balance: 3, unlimited_until: null, is_unlimited: false }, error: null });
  db.insights.mockResolvedValue({ data: { products: [] }, computedAt: "2026-12-27T00:00:00Z" });
  db.economics.mockResolvedValue({});
  db.readiness.mockReturnValue({ shop: Promise.resolve({ context, policies: null }) });
  db.guidance.mockReturnValue({});
});

describe("what a brief reads", () => {
  it("of the store: the snapshot and the credits of the one workspace it was given, which is not looked up again", async () => {
    const store = startStoreReads("user_test", WORKSPACE);
    expect(await store.insights).toMatchObject({ connected: true, shopDomain: "kasa.myshopify.com", shopKey: 7, data: { products: [] }, grantedScopes: ["read_products"] });
    expect(await store.credits).toMatchObject({ workspaceId: "w-1", shopDomain: "kasa.myshopify.com", balance: 3, isUnlimited: false });
    expect(await store.shopKey).toBe(7);
    expect(db.rpc.mock.calls).toEqual([["workspace_credit_status", { p_workspace: "w-1", p_actor: "user_test" }]]);
    expect(db.from.mock.calls.map(([table]) => table)).toEqual(["shops", "shop_access"]);
    expect(db.insights.mock.calls).toEqual([[7]]);
  });

  it("of the product: its economics and assessment in that shop, from the store's own snapshot and markets", async () => {
    const store = startStoreReads("user_test", WORKSPACE);
    const reads = (await startProductReads(store, 42))!;
    expect(reads).toMatchObject({ shopKey: 7, shopDomain: "kasa.myshopify.com" });
    expect(db.readiness).toHaveBeenCalledWith({ shopKey: 7, shopDomain: "kasa.myshopify.com", productId: 42 }, store.insights);
    const [asked] = db.economics.mock.calls[0];
    expect(asked).toMatchObject({ shopKey: 7, productIds: [42] });
    expect(asked.asOf).toBe(reads.assessment.asOf);
    expect(await asked.market).toBe(context);
  });

  it.each([
    ["no workspace", null],
    ["a workspace that is not active", { ...WORKSPACE, status: "uninstalled" }],
    ["a workspace without a shop", { ...WORKSPACE, shop_domain: null }],
  ])("is nothing of any shop with %s", async (_what, workspace) => {
    const store = startStoreReads("user_test", workspace);
    expect(await store.insights).toMatchObject({ connected: false, shopKey: null, data: null });
    expect((await store.credits).workspaceId).toBe(workspace?.workspace_id ?? null);
    expect(await startProductReads(store, 42)).toBeNull();
    for (const read of [db.from, db.insights, db.economics, db.readiness, db.guidance]) expect(read).not.toHaveBeenCalled();
  });

  it("is nothing of the product when the shop has never been synced", async () => {
    db.from.mockImplementation(() => row(null));
    const store = startStoreReads("user_test", WORKSPACE);
    expect(await store.insights).toMatchObject({ connected: true, shopDomain: "kasa.myshopify.com", shopKey: null, data: null });
    expect(await startProductReads(store, 42)).toBeNull();
    expect(db.economics).not.toHaveBeenCalled();
  });
});
