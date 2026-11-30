/**
 * Real Postgres tests for interest research end to end (Phase 5, task 7): the application's own orchestration
 * (researchProductInterests) with database ports that call migration 0063's functions as service_role, as the app does,
 * and Meta's API mocked. Stored runs are reused from the database, recompute exactly from what jsonb returns, are verified
 * again after 30 days, and are deleted with the shop. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { researchProductInterests, type InterestResearchPorts } from "./interest-research";
import { normaliseInterestEvidence, normaliseStoredResearch, recomputesExactly } from "./interests";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 4 });
afterAll(() => pool.end());
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[];

async function asService<T>(fn: string, ...args: unknown[]): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const { rows } = await client.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args);
    await client.query("commit");
    return rows[0].result as T;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
async function shop() {
  const domain = `i-${tag()}.myshopify.com`;
  await q("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop')", [Math.floor(Math.random() * 9e12) + 1e12, domain, `user_${tag()}`]);
  const [{ shop_key: key }] = await q<{ shop_key: number }>("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q(`insert into public.products (shop_key, shopify_id, title, status, product_type) values
    ($1, 1, 'Freeride Mountain Snowboard #027781', 'active', 'Snowboards'), ($1, 2, 'Selling Plans Ski Wax', 'active', 'accessories')`, [key]);
  await q("insert into public.product_variants (shop_key, shopify_id, product_shopify_id, price) values ($1, 11, 1, 699.95), ($1, 21, 2, 24.95)", [key]);
  return { key, domain };
}

/** Meta's interest search, mocked (ILLUSTRATIVE interests in Meta's JSON shapes). */
const item = (id: string, name: string, lower: number, topic: string | null = "Sports and outdoors") =>
  ({ id, name, audience_size_lower_bound: lower, audience_size_upper_bound: Math.round(lower * 1.18), path: ["Interests", name], topic });
const SEARCH: Record<string, unknown[]> = {
  snowboards: [item("6003071930229", "Snowboard", 8_879_634)],
  "ski wax": [item("6003000000001", "Ski wax", 450_000, "Hobbies and activities")],
  snowboarding: [item("6003512053894", "Snowboarding (skiing and snowboarding)", 109_337_720)],
};
let metaCalls = 0;
const fetchImpl = (async (input: RequestInfo | URL) => {
  metaCalls += 1;
  const u = new URL(String(input));
  const data = u.searchParams.get("type") === "adinterest" ? SEARCH[(u.searchParams.get("q") ?? "").toLowerCase()] ?? []
    : u.searchParams.get("interest_list") === '["Snowboard"]' ? [{ id: "6003512053894", name: "Snowboarding (skiing and snowboarding)", audience_size: 426_030_669, path: [] }] : [];
  return new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } });
}) as typeof fetch;

function ports(clock: { now: Date }): InterestResearchPorts {
  return {
    evidence: async (key, ids) => normaliseInterestEvidence(await asService("product_interest_evidence", key, ids)),
    latest: async (key, ids) => (await asService<Record<string, unknown>[]>("latest_product_interest_research", key, ids, false)).map(normaliseStoredResearch),
    record: async (key, research, by) => asService<string>("record_product_interest_research", key, JSON.stringify(research), by),
    tokens: async () => [{ kind: "app", token: "1|test-app-secret" }],
    fetchImpl,
    now: () => new Date(clock.now),
  };
}

describe("interest research stored in Postgres", () => {
  it("records verified interests, reuses them from the database, recomputes them exactly, re-verifies after 30 days, and deletes them with the shop", async () => {
    const { key, domain } = await shop();
    const clock = { now: new Date("2026-11-30T09:00:00Z") };
    const first = await researchProductInterests(ports(clock), key, [1, 2], { requestedBy: "test" });
    expect(first.map((r) => [r.product_id, r.reason, r.presentation.status, r.presentation.interests.map((i) => i.meta_id)])).toEqual([
      [1, "missing", "verified", ["6003071930229", "6003512053894"]], [2, "missing", "verified", ["6003000000001"]]]);
    const asked = metaCalls;

    const rows = await q<{ outcome: string; meta_id: string | null; api_version: string; verified_at: Date | null }>(
      "select outcome, meta_id, api_version, verified_at from public.product_interests where shop_key = $1 order by product_shopify_id, position", [key]);
    expect(rows.filter((r) => r.outcome === "verified").map((r) => [r.meta_id, r.api_version, r.verified_at?.toISOString()])).toEqual([
      ["6003071930229", "v25.0", "2026-11-30T09:00:00.000Z"], ["6003512053894", "v25.0", "2026-11-30T09:00:00.000Z"], ["6003000000001", "v25.0", "2026-11-30T09:00:00.000Z"]]);
    expect(rows.filter((r) => r.outcome === "not_found").length).toBeGreaterThan(0);

    clock.now = new Date("2026-12-15T09:00:00Z");
    const second = await researchProductInterests(ports(clock), key, [1, 2], { requestedBy: "test" });
    expect(second.map((r) => [r.reused, r.research_id])).toEqual(first.map((r) => [true, r.research_id]));
    expect(second.map((r) => r.presentation.interests)).toEqual(first.map((r) => r.presentation.interests));
    expect(metaCalls).toBe(asked);

    const stored = (await asService<Record<string, unknown>[]>("latest_product_interest_research", key, [1, 2], true)).map(normaliseStoredResearch);
    expect(stored.map((s) => [s.token_kind, s.api_version, s.answers!.length > 0, recomputesExactly(s)])).toEqual([["app", "v25.0", true, true], ["app", "v25.0", true, true]]);

    clock.now = new Date("2026-12-30T09:00:01Z");
    const third = await researchProductInterests(ports(clock), key, [1], { requestedBy: "test" });
    expect(third[0]).toMatchObject({ reused: false, reason: "stale", presentation: { status: "verified" } });
    expect(metaCalls).toBeGreaterThan(asked);
    expect((await q("select id from public.product_interest_research where shop_key = $1", [key])).length).toBe(3);

    await q("select public.delete_shop_synced_data($1)", [domain]);
    const [{ research, interests }] = await q<{ research: string; interests: string }>(
      "select (select count(*) from public.product_interest_research where shop_key = $1) as research, (select count(*) from public.product_interests where shop_key = $1) as interests", [key]);
    expect([Number(research), Number(interests)]).toEqual([0, 0]);
  });
});
