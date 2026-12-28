/**
 * Real Postgres tests for recorded product assessments (Phase 5, task 8; migrations 0064 and 0075): an assessment quotes the
 * verdict the economics engine recorded for its run, the order of authority is enforced by the table (no guidance,
 * and NOT_READY, for BLOCKED; the hold exactly when NOT_READY), interest research must be the product's,
 * the latest assessment per product, the full record for recomputation, isolation and function-only access.
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { readFileSync } from "node:fs";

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
const record = async (key, a) => (await service("select public.record_product_assessment($1, $2, 'test') as id", [key, JSON.stringify(a)])).id;

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function shop() {
  const domain = `c-${tag()}.myshopify.com`;
  await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop')", [Math.floor(Math.random() * 9e12) + 1e12, domain, `user_${tag()}`]);
  const { shop_key: key } = await one("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q("insert into public.products (shop_key, shopify_id, title, status) values ($1, 1, 'Board', 'active'), ($1, 2, 'Wax', 'active')", [key]);
  return { key, domain };
}
/** An economics run with the product's recorded verdict, as record_economics_run would leave it (the owner stands in). */
async function run(key, verdicts) {
  const { id } = await one("insert into public.economics_runs (shop_key, as_of, calc_version, policy_version, trigger, products) values ($1, now(), 'econ-1.2.0', 1, 'brief', $2) returning id",
    [key, Object.keys(verdicts).length]);
  for (const [product, verdict] of Object.entries(verdicts)) {
    await q("insert into public.product_recommendations (run_id, shop_key, product_shopify_id, verdict, budget_status, inputs, outputs) values ($1, $2, $3, $4, $5, '{}', $6)",
      [id, key, Number(product), verdict, verdict === "GO" || verdict === "PILOT" ? "recommended" : "zero", JSON.stringify({ verdict })]);
  }
  return id;
}
async function research(key, product) {
  return (await service("select public.record_product_interest_research($1, $2, 'test') as id", [key, JSON.stringify({ product_id: product, rules_version: 1,
    api_version: "v25.0", token_kind: "app", status: "complete", researched_at: "2026-11-30T09:00:00.000Z", inputs: {}, answers: [], output: { terms: [] } })])).id;
}
const assessment = (product, runId, o = {}) => ({ product_id: product, economics_run_id: runId, interest_research_id: null, version: 1,
  rules: { assessment: 1, serviceability: 1, readiness: 1, geography: 1, channels: 1, interests: 1 }, assessed_at: "2026-11-30T10:00:00.000Z",
  verdict: "PILOT", readiness: "READY", holds_budget: false, guidance_given: true, inputs: { product_id: product }, output: { product_id: product }, ...o });

describe("recorded product assessments (0064)", () => {
  it("records an assessment of the recorded run, returns each product's latest, and the full record for recomputation", async () => {
    const { key } = await shop();
    const first = await run(key, { 1: "PILOT", 2: "DO_NOT_LAUNCH" });
    const researched = await research(key, 1);
    const a = await record(key, assessment(1, first, { interest_research_id: researched }));
    await record(key, assessment(2, first, { verdict: "DO_NOT_LAUNCH", readiness: "NOT_READY", holds_budget: true, guidance_given: false }));
    const second = await run(key, { 1: "PILOT" });
    const b = await record(key, assessment(1, second, { assessed_at: "2026-12-01T10:00:00.000Z", readiness: "NOT_READY", holds_budget: true }));
    const latest = (await service("select public.latest_product_assessments($1, '{1,2}') as r", [key])).r;
    expect(latest.map((l) => [l.product_id, l.id, l.verdict, l.readiness, l.holds_budget])).toEqual([
      [1, b, "PILOT", "NOT_READY", true], [2, latest[1].id, "DO_NOT_LAUNCH", "NOT_READY", true]]);
    const full = (await service("select public.product_assessment($1, $2) as r", [key, a])).r;
    expect(full).toMatchObject({ id: a, product_shopify_id: 1, economics_run_id: first, interest_research_id: researched, inputs: { product_id: 1 }, requested_by: "test" });
    expect(full).not.toHaveProperty("shop_key");
  });

  it("quotes only the verdict the economics engine recorded, for that run and product", async () => {
    const { key } = await shop();
    const r = await run(key, { 1: "DO_NOT_LAUNCH" });
    await expect(record(key, assessment(1, r))).rejects.toThrow(/the verdict must be the one the economics engine recorded/);
    await expect(record(key, assessment(2, r, { verdict: "DO_NOT_LAUNCH", readiness: "NOT_READY", holds_budget: true, guidance_given: false })))
      .rejects.toThrow(/no recorded recommendation for the product in that run/);
    const other = await shop();
    await expect(record(other.key, assessment(1, r, { verdict: "DO_NOT_LAUNCH", readiness: "NOT_READY", holds_budget: true, guidance_given: false })))
      .rejects.toThrow(/no recorded recommendation/);
  });

  it("enforces the order of authority, and the product's own interest research", async () => {
    const { key } = await shop();
    const r = await run(key, { 1: "PILOT", 2: "BLOCKED" });
    // Guidance for a product the economics does not allow to test; READY with such a verdict; a hold without NOT_READY.
    await expect(record(key, assessment(2, r, { verdict: "BLOCKED", readiness: "NOT_READY", holds_budget: true, guidance_given: true }))).rejects.toThrow(/check constraint/);
    await expect(record(key, assessment(2, r, { verdict: "BLOCKED", readiness: "READY", holds_budget: false, guidance_given: false }))).rejects.toThrow(/check constraint/);
    await expect(record(key, assessment(1, r, { holds_budget: true }))).rejects.toThrow(/check constraint/);
    await expect(record(key, assessment(1, r, { readiness: "NOT_READY", holds_budget: false }))).rejects.toThrow(/check constraint/);
    const wax = await research(key, 2);
    await expect(record(key, assessment(1, r, { interest_research_id: wax }))).rejects.toThrow(/the interest research is not the product's/);
    expect(Number((await one("select count(*) as n from public.product_assessments where shop_key = $1", [key])).n)).toBe(0);
  });

  it("a product whose costs are not known yet, or that is expected to lose money, may be ready and get guidance; its reversal keeps what was recorded and refuses more (0075)", async () => {
    const { key } = await shop();
    const r = await run(key, { 1: "INSUFFICIENT_DATA", 2: "BLOCKED" });
    const losing = await run(key, { 1: "DO_NOT_LAUNCH" });
    const unknownCosts = assessment(1, r, { verdict: "INSUFFICIENT_DATA", readiness: "NEEDS_ATTENTION" });
    await record(key, unknownCosts);
    await record(key, { ...unknownCosts, readiness: "NOT_READY", holds_budget: true });
    const expectedLoss = assessment(1, losing, { verdict: "DO_NOT_LAUNCH", readiness: "NEEDS_ATTENTION" });
    await record(key, expectedLoss);
    for (const wrong of [{ guidance_given: true, readiness: "NOT_READY", holds_budget: true }, { guidance_given: false, readiness: "NEEDS_ATTENTION" }]) {
      await expect(record(key, assessment(2, r, { verdict: "BLOCKED", ...wrong }))).rejects.toThrow(/check constraint/);
    }
    const file = (name) => readFileSync(new URL(`../migrations/${name}`, import.meta.url), "utf8");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(file("0075_recommendations_every_stage.down.sql"));
      expect(Number((await client.query("select count(*) as n from public.product_assessments where shop_key = $1", [key])).rows[0].n)).toBe(3);
      expect((await client.query("select 1 from public.economics_input_keys where key = 'price_tax_rate'")).rows).toEqual([]);
      for (const refused of [unknownCosts, expectedLoss]) {
        await client.query("savepoint refused");
        await expect(client.query("select public.record_product_assessment($1, $2, 'test')", [key, JSON.stringify(refused)])).rejects.toThrow(/check constraint/);
        await client.query("rollback to savepoint refused");
      }
      await client.query(file("0075_recommendations_every_stage.sql"));
      await client.query("select public.record_product_assessment($1, $2, 'test')", [key, JSON.stringify(unknownCosts)]);
    } finally {
      await client.query("rollback").catch(() => {});
      client.release();
    }
  });

  it("isolates shops and is reachable by the service role only", async () => {
    const a = await shop();
    const b = await shop();
    const r = await run(a.key, { 1: "PILOT" });
    const id = await record(a.key, assessment(1, r));
    expect((await service("select public.latest_product_assessments($1, '{1}') as r", [b.key])).r).toEqual([]);
    expect((await service("select public.product_assessment($1, $2) as r", [b.key, id])).r).toBeNull();
    for (const sql of ["select public.latest_product_assessments(1, '{1}')", "select public.product_assessment(1, gen_random_uuid())",
      "select public.record_product_assessment(1, '{}', 'x')"]) {
      await expect(as("authenticated", sql)).rejects.toThrow(/permission denied/);
      await expect(as("anon", sql)).rejects.toThrow(/permission denied/);
    }
    await expect(as("service_role", "delete from public.product_assessments")).rejects.toThrow(/permission denied/);
    await expect(as("authenticated", "select * from public.product_assessments")).rejects.toThrow(/permission denied/);
  });

  it("is deleted with the shop, before the runs and research it references", async () => {
    const { key, domain } = await shop();
    const r = await run(key, { 1: "PILOT" });
    await record(key, assessment(1, r, { interest_research_id: await research(key, 1) }));
    await q("select public.delete_shop_synced_data($1)", [domain]);
    const left = await one(`select (select count(*) from public.product_assessments where shop_key = $1) as a,
      (select count(*) from public.product_interest_research where shop_key = $1) as r, (select count(*) from public.economics_runs where shop_key = $1) as e`, [key]);
    expect([Number(left.a), Number(left.r), Number(left.e)]).toEqual([0, 0, 0]);
  });
});
