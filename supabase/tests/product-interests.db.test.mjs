/**
 * Real Postgres tests for Meta interest research (Phase 5, task 7; migration 0063): the evidence seeds come from (title,
 * type, category, specifications with metaobject references resolved, prices), recorded research runs and their terms,
 * the constraints that keep an unverified term from being stored as an interest, isolation and function-only access.
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 4 });
afterAll(() => pool.end());
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
async function as(role, sql, params) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return rows;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const service = async (sql, params) => (await as("service_role", sql, params))[0];
const evidence = async (key, ids) => (await service("select public.product_interest_evidence($1, $2) as e", [key, ids])).e;
const latest = async (key, ids, withAnswers = false) =>
  (await service("select public.latest_product_interest_research($1, $2, $3) as r", [key, ids, withAnswers])).r;
const record = async (key, research) => (await service("select public.record_product_interest_research($1, $2, 'test') as id", [key, JSON.stringify(research)])).id;

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function shop() {
  const domain = `c-${tag()}.myshopify.com`;
  await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop')", [Math.floor(Math.random() * 9e12) + 1e12, domain, `user_${tag()}`]);
  const { shop_key: key } = await one("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q(`insert into public.products (shop_key, shopify_id, title, status, product_type, category, is_gift_card) values
    ($1, 1, 'Freeride Mountain Snowboard', 'active', 'Snowboards', 'Sporting Goods > Outdoor Recreation > Winter Sports & Activities > Skiing & Snowboarding > Snowboards', false),
    ($1, 2, 'Ski Wax', 'active', 'accessories', null, false),
    ($1, 3, 'Gift Card', 'active', 'giftcard', null, true),
    ($1, 4, 'Prototype Board', 'draft', 'Snowboards', null, false)`, [key]);
  await q(`insert into public.product_variants (shop_key, shopify_id, product_shopify_id, price) values
    ($1, 11, 1, 699.95), ($1, 12, 1, 649.95), ($1, 13, 1, 0), ($1, 21, 2, 24.95), ($1, 31, 3, 50), ($1, 41, 4, 1000)`, [key]);
  return key;
}

const term = (o) => ({ outcome: "verified", term: "Snowboards", seed: { term: "Snowboards", source: "product_type" }, found_by: "search",
  interest: { id: "6003071930229", name: "Snowboard", path: ["Interests", "Additional interests", "Snowboard"], topic: "Sports and outdoors",
    disambiguation_category: null, audience_size_lower_bound: 8879634, audience_size_upper_bound: 10442450, audience_size: null },
  api_version: "v25.0", verified_at: "2026-11-30T09:00:00.000Z", reason: null, ...o });
const research = (product, o = {}) => ({ product_id: product, rules_version: 1, api_version: "v25.0", token_kind: "app", status: "complete",
  researched_at: "2026-11-30T09:00:00.000Z", inputs: { product_id: product, seeds: [{ term: "Snowboards", source: "product_type" }] },
  answers: [{ request: { kind: "search", q: "Snowboards" }, ok: true, data: [] }],
  output: { rules_version: 1, product_id: product, status: "complete", terms: [term(),
    term({ outcome: "not_found", term: "Mountain Snowboard", seed: { term: "Mountain Snowboard", source: "title" }, found_by: null, interest: null, reason: "Not found in Meta's targeting options" }),
    term({ outcome: "unchecked", term: "Snowboarding", seed: { term: "Snowboard", source: "meta_suggestion" }, found_by: "suggestion", interest: null, verified_at: null, reason: "Not checked" })] },
  ...o });

describe("product interest evidence (0063)", () => {
  it("reads title, type, category, lowest price and product specifications with references resolved, and the shop's median price", async () => {
    const key = await shop();
    await q(`insert into public.metaobjects (shop_key, shopify_id, type, display_name, fields) values
      ($1, 501, 'shopify--activity', 'Snowboarding', '{}'), ($1, 502, 'shopify--activity', 'Skiing', '{}')`, [key]);
    await q("insert into public.metafield_definitions (shop_key, owner_type, namespace, key, shopify_id, name, type) values ($1, 'product', 'custom', 'fabric', 9, 'Fabric', 'single_line_text_field')", [key]);
    await q(`insert into public.metafields (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt, value_truncated) values
      ($1, 'product', 1, 'shopify', 'activity', 'list.metaobject_reference', '["gid://shopify/Metaobject/502","gid://shopify/Metaobject/501","gid://shopify/Metaobject/999"]', false),
      ($1, 'product', 1, 'custom', 'fabric', 'single_line_text_field', 'Merino wool', false),
      ($1, 'product', 1, 'custom', 'notes', 'multi_line_text_field', 'cut off…', true),
      ($1, 'variant', 11, 'custom', 'colour', 'single_line_text_field', 'Black', false)`, [key]);
    const e = await evidence(key, [1, 2, 3]);
    expect(Number(e.store_median_price)).toBeCloseTo((649.95 + 24.95) / 2, 6);   // active, not gift cards; zero prices ignored
    expect(e.products.map((p) => [p.product_id, p.title, p.product_type, p.is_gift_card, Number(p.price)])).toEqual([
      [1, "Freeride Mountain Snowboard", "Snowboards", false, 649.95], [2, "Ski Wax", "accessories", false, 24.95], [3, "Gift Card", "giftcard", true, 50]]);
    expect(e.products[0].category).toMatch(/> Snowboards$/);
    expect(e.products[0].specifications).toEqual([
      { namespace: "custom", key: "fabric", type: "single_line_text_field", name: "Fabric", value: "Merino wool", references: [] },
      { namespace: "shopify", key: "activity", type: "list.metaobject_reference", name: null, value: null, references: ["Skiing", "Snowboarding"] },
    ]);   // the truncated field and the variant's are not read; an unresolved reference is left out
    expect(e.products[1].specifications).toEqual([]);
  });
});

describe("recorded interest research (0063)", () => {
  it("records a run with one row per term, and returns each product's latest run", async () => {
    const key = await shop();
    const first = await record(key, research(1));
    const rows = await q("select position, outcome, term, seed_term, seed_source, found_by, meta_id, name, path, topic, audience_lower, api_version, verified_at, reason from public.product_interests where research_id = $1 order by position", [first]);
    expect(rows.map((r) => [r.position, r.outcome, r.term, r.seed_source, r.meta_id, r.api_version, r.verified_at?.toISOString() ?? null])).toEqual([
      [1, "verified", "Snowboards", "product_type", "6003071930229", "v25.0", "2026-11-30T09:00:00.000Z"],
      [2, "not_found", "Mountain Snowboard", "title", null, "v25.0", "2026-11-30T09:00:00.000Z"],
      [3, "unchecked", "Snowboarding", "meta_suggestion", null, "v25.0", null]]);
    expect(rows[0]).toMatchObject({ name: "Snowboard", path: ["Interests", "Additional interests", "Snowboard"], topic: "Sports and outdoors", audience_lower: "8879634" });

    const second = await record(key, research(1, { researched_at: "2026-12-31T09:00:00.000Z", token_kind: "merchant" }));
    await record(key, research(2));
    const runs = await latest(key, [1, 2]);
    expect(runs.map((r) => [r.product_id, r.id, r.token_kind, r.answers])).toEqual([[1, second, "merchant", null], [2, runs[1].id, "app", null]]);
    expect(runs[0].output.terms).toHaveLength(3);
    expect((await latest(key, [1], true))[0].answers).toEqual([{ request: { kind: "search", q: "Snowboards" }, ok: true, data: [] }]);
  });

  it("refuses another shop's product, a verified term without Meta's ID or time, and a malformed API version", async () => {
    const a = await shop();
    const b = await shop();
    await q("delete from public.products where shop_key = $1 and shopify_id = 2", [b]);
    await expect(record(b, research(2))).rejects.toThrow(/interest_research_invalid: the product is not the shop's/);
    await expect(record(a, research(1, { output: { terms: [term({ interest: { ...term().interest, id: null } })] } }))).rejects.toThrow(/check constraint/);
    await expect(record(a, research(1, { output: { terms: [term({ verified_at: null })] } }))).rejects.toThrow(/check constraint/);
    await expect(record(a, research(1, { output: { terms: [term({ outcome: "not_found", interest: null, found_by: null, verified_at: null })] } }))).rejects.toThrow(/check constraint/);
    await expect(record(a, research(1, { api_version: "25" }))).rejects.toThrow(/check constraint/);
    await expect(record(a, research(1, { token_kind: "system" }))).rejects.toThrow(/check constraint/);
    expect(Number((await one("select count(*) as n from public.product_interest_research where shop_key = $1", [a])).n)).toBe(0);   // all or none
  });

  it("isolates shops and is reachable by the service role only", async () => {
    const a = await shop();
    const b = await shop();
    await record(a, research(1));
    expect(await latest(b, [1])).toEqual([]);
    expect((await evidence(b, [99])).products).toEqual([]);
    for (const sql of ["select public.product_interest_evidence(1, '{1}')", "select public.latest_product_interest_research(1, '{1}', true)",
      "select public.record_product_interest_research(1, '{}', 'x')"]) {
      await expect(as("authenticated", sql)).rejects.toThrow(/permission denied/);
      await expect(as("anon", sql)).rejects.toThrow(/permission denied/);
    }
    await expect(as("service_role", "insert into public.product_interest_research (shop_key, product_shopify_id, rules_version, api_version, token_kind, status, researched_at, inputs, answers, output) values (1, 1, 1, 'v25.0', 'app', 'complete', now(), '{}', '[]', '{}')"))
      .rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "select * from public.product_interests")).rejects.toThrow(/permission denied/);
  });
});
