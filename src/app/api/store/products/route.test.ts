import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), workspace: vi.fn(), computedAt: vi.fn(), read: vi.fn(), limit: vi.fn(), refresh: vi.fn(), recalculate: vi.fn(), after: vi.fn(), stored: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: m.after }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.limit }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: m.workspace }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: async (domain: string) => ({ "a.myshopify.com": 7, "b.myshopify.com": 8 })[domain] ?? null }));
vi.mock("@/modules/insights/repository", () => ({ shopInsightsComputedAt: m.computedAt, readShopInsights: m.read, insightProducts: m.stored }));
vi.mock("@/modules/insights/refresh", () => ({ refreshProduct: m.refresh, recalculate: m.recalculate }));

import { GET as list } from "./route";
import { GET as one } from "./[id]/route";
import { POST as refresh } from "./[id]/refresh/route";

const product = (id: number, over: Record<string, unknown> = {}) => ({ id: String(id), name: `Mug ${String(id).padStart(2, "0")}`, price: id, in_stock: id % 2 === 0, image_url: "x", description: "Long words", product_type: "Mugs", collection: "", unit_cost: 1, ...over });
const shop = (products: unknown[]) => ({ store: { currency: "USD", total_products: products.length }, orders: { order_count: 50 }, products, customers: {}, data_quality: { schema_version: 10, confirmed: { products: true, stock: true, orders: true, customers: true } } });
const ask = async (query: string) => { const response = await list(new Request(`https://x.test/api/store/products?${query}`)); return { status: response.status, body: await response.json() }; };
const params = (id: string) => ({ params: Promise.resolve({ id }) });
let time = 0;

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.requireUser.mockResolvedValue({ ok: true, userId: "u1" });
  m.limit.mockResolvedValue({ ok: true });
  m.stored.mockResolvedValue([]);
  m.workspace.mockResolvedValue({ status: "active", shop_domain: "a.myshopify.com" });
  time += 1;
  m.computedAt.mockResolvedValue(`t${time}`);
  m.read.mockImplementation(async (key: number) => ({ computedAt: `t${time}`, data: shop(key === 7 ? Array.from({ length: 30 }, (_, i) => product(i + 1)) : [product(99, { name: "Another shop's" })]) }));
});

describe("GET /api/store/products", () => {
  it("answers one page, already searched, filtered and in order, with no more of a product than a list shows", async () => {
    const { body } = await ask("show=in-stock&sort=price-high&page=2&size=4");
    expect(body).toMatchObject({ matches: 15, page: 2, pages: 4, counts: { all: 30, "in-stock": 15, "sold-out": 15 }, total: 30, stored: 30 });
    expect(body.rows.map((row: { product: { id: string } }) => row.product.id)).toEqual(["22", "20", "18", "16"]);
    expect(JSON.stringify(body)).not.toContain("Long words");
    expect((await ask("q=mug%2003")).body).toMatchObject({ matches: 1, rows: [{ product: { id: "3" } }] });
  });

  it("never sends more than a page may hold, and refuses a filter it does not know", async () => {
    expect((await ask("size=5000")).body.rows).toHaveLength(30);
    m.read.mockResolvedValue({ computedAt: "many", data: shop(Array.from({ length: 300 }, (_, i) => product(i + 1))) });
    m.computedAt.mockResolvedValue("many");
    expect((await ask("size=5000")).body.rows).toHaveLength(48);
    expect((await ask("show=secret")).status).toBe(400);
  });

  it("reads the stored snapshot once while it stays the same, and again when there is a newer one", async () => {
    await ask("page=1"); await ask("page=2"); await ask("show=sold-out");
    expect(m.read).toHaveBeenCalledTimes(1);
    m.computedAt.mockResolvedValue("newer"); m.read.mockResolvedValue({ computedAt: "newer", data: shop([product(1)]) });
    expect((await ask("page=1")).body.matches).toBe(1);
    expect(m.read).toHaveBeenCalledTimes(2);
  });

  it("answers only from the shop of the user's own workspace, whatever is asked for", async () => {
    await ask("page=1");
    m.workspace.mockResolvedValue({ status: "active", shop_domain: "b.myshopify.com" });
    expect((await ask("page=1")).body).toMatchObject({ matches: 1, rows: [{ product: { id: "99" } }] });
    expect((await ask("ids=1,2,99")).body.products.map((each: { id: string }) => each.id)).toEqual(["99"]);
    expect((await one(new Request("https://x.test"), params("1"))).status).toBe(404);
    m.workspace.mockResolvedValue({ status: "suspended", shop_domain: "a.myshopify.com" });
    expect((await ask("page=1")).status).toBe(409);
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await list(new Request("https://x.test/api/store/products"))).status).toBe(401);
  });

  it("gives one product in full", async () => {
    expect(await (await one(new Request("https://x.test"), params("3"))).json()).toMatchObject({ product: { id: "3", description: "Long words" } });
    expect((await one(new Request("https://x.test"), params("x"))).status).toBe(404);
  });
});

describe("GET /api/store/products/:id, after an edit in Shopify", () => {
  const stored = (over: Record<string, unknown> = {}) => ({ id: 3, title: "Mug three, renamed", handle: "mug-3", description: "<p>New   words</p>", tags: ["gift"], product_type: "Mugs", vendor: null, status: "active", created_at: null, variants: [], metafields: [], image_url: "https://cdn.shopify.com/new.jpg", fields_version: 3, ...over });

  it("puts the product's present words and picture over the snapshot, and leaves its figures alone", async () => {
    m.stored.mockResolvedValue([stored()]);
    const body = await (await one(new Request("https://x.test"), params("3"))).json();
    expect(m.stored).toHaveBeenCalledWith(7, [3]);
    expect(body.product).toMatchObject({ id: "3", name: "Mug three, renamed", description: "New words", tags: ["gift"], product_type: "Mugs", collection: "Mugs", image_url: "https://cdn.shopify.com/new.jpg", price: 3, in_stock: false });
  });

  it("keeps what the snapshot has where the stored copy has nothing, and the snapshot itself when the copy cannot be read", async () => {
    m.stored.mockResolvedValue([stored({ description: null, image_url: null })]);
    expect((await (await one(new Request("https://x.test"), params("3"))).json()).product).toMatchObject({ name: "Mug three, renamed", description: "Long words", image_url: "x" });
    m.stored.mockRejectedValue(new Error("down"));
    expect((await (await one(new Request("https://x.test"), params("3"))).json()).product).toMatchObject({ name: "Mug 03", description: "Long words" });
  });
});

describe("POST /api/store/products/:id/refresh", () => {
  const post = (id: string) => refresh(new Request("https://x.test", { method: "POST" }), params(id));
  it("reads the product again in the user's own shop, answers, and then has the figures worked out", async () => {
    m.refresh.mockResolvedValue({ product: "read", shop: "read", changed: true });
    m.recalculate.mockResolvedValue("done");
    expect(await (await post("3")).json()).toEqual({ product: "read", shop: "read", changed: true });
    expect(m.refresh).toHaveBeenCalledExactlyOnceWith({ shopDomain: "a.myshopify.com", shopKey: 7, productId: 3 });
    expect(m.recalculate).not.toHaveBeenCalled();
    await m.after.mock.calls[0][0]();
    expect(m.recalculate).toHaveBeenCalledExactlyOnceWith("a.myshopify.com", 7);
  });
  it("works nothing out when nothing was read, and asks nobody without a shop or past the limit", async () => {
    m.refresh.mockResolvedValue({ product: "fresh", shop: "fresh", changed: false });
    await post("3");
    expect(m.after).not.toHaveBeenCalled();
    m.workspace.mockResolvedValue(null);
    expect((await post("3")).status).toBe(409);
    m.limit.mockResolvedValue({ ok: false, response: new Response(null, { status: 429 }) });
    expect((await post("3")).status).toBe(429);
    expect(m.refresh).toHaveBeenCalledTimes(1);
  });
});
