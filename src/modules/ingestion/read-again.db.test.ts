/**
 * Real Postgres test of a product that is read again because the merchant is looking at it (Phase 7): a cost added in Shopify does not
 * always move the product's own `updatedAt`, and has to be stored all the same. Shopify is a stand-in; the writes are the real functions.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { afterAll, expect, it, vi } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { rpc: m.rpc } }));

import type { Gql } from "./bulk";
import { readProductAgain, type SyncDeps } from "./sync";
import * as writes from "./writes";

const pool = new pg.Pool({ connectionString: url, max: 2 });
const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;
afterAll(async () => { await pool.end(); });
m.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
  try {
    const rows = await q(`select to_jsonb(public.${fn}(${Object.keys(args).map((name, i) => `${name} => $${i + 1}`).join(", ")})) as result`, Object.entries(args).map(([name, value]) => (value !== null && typeof value === "object" && !/_items$/.test(name) ? JSON.stringify(value) : value)));
    return { data: rows[0]?.result ?? null, error: null };
  } catch (error) { return { data: null, error }; }
});

const conn = (nodes: unknown[]) => ({ pageInfo: { hasNextPage: false, endCursor: null }, edges: nodes.map((node) => ({ node })) });
const AT = "2026-12-30T10:00:00Z";

it("stores a cost and a category that were added in Shopify, also when the product's own date did not move", async () => {
  const tag = randomUUID().slice(0, 12), shopifyShopId = Math.floor(Math.random() * 9e12) + 1e12;
  await q("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop')", [shopifyShopId, `ra-${tag}.myshopify.com`, `user_${tag}`]);
  const [{ shop_key }] = await q("select shop_key from public.shops where shopify_shop_id = $1", [shopifyShopId]), shopKey = Number(shop_key);
  let cost: unknown = null, category: unknown = null;
  const gql = (async (query: string) => {
    if (query.includes("ProductById")) return { node: { id: "gid://shopify/Product/7", title: "Mug", handle: "mug", status: "ACTIVE", updatedAt: AT, category, variants: conn([{ id: "gid://shopify/ProductVariant/71", title: "Blue", price: "12.00", updatedAt: AT, inventoryItem: { id: "gid://shopify/InventoryItem/81", tracked: true, unitCost: cost } }]), metafields: conn([]) } };
    if (query.includes("InventoryItemById")) return { node: { id: "gid://shopify/InventoryItem/81", inventoryLevels: conn([]) } };
    throw new Error("unexpected query");
  }) as unknown as Gql;
  const deps = { shop: async () => ({ shopKey, shopifyShopId, shopId: "s" }), gql: async () => gql, repo: {}, writes } as unknown as SyncDeps;
  const stored = async () => (await q("select p.category_id, v.unit_cost::float as cost, v.unit_cost_currency as currency from public.products p join public.product_variants v on v.shop_key = p.shop_key and v.product_shopify_id = p.shopify_id where p.shop_key = $1", [shopKey]))[0];

  expect(await readProductAgain("x", 7, deps)).toBe("read");
  expect(await stored()).toEqual({ category_id: null, cost: null, currency: null });
  cost = { amount: "4.50", currencyCode: "GBP" }; category = { id: "gid://shopify/TaxonomyCategory/hg-11-10", fullName: "Home & Garden > Kitchen & Dining > Mugs" };
  expect(await readProductAgain("x", 7, deps)).toBe("read");
  expect(await stored()).toMatchObject({ category_id: "hg-11-10", cost: 4.5, currency: "GBP" });
});
