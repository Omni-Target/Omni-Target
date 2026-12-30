/**
 * Real Postgres tests for stopping a brief (Phase 7, incremental generation; architecture/generation-stream.md). A stop takes the
 * one receipt its request may have (`cancelGeneration` in src/modules/campaigns/repository.ts), and commit_brief_generation
 * writes that receipt in the transaction that saves and charges. So exactly one of them happens, whatever the order and
 * however close together. No migration was needed: these tests hold the table's primary key and the commit to it.
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { activeRuleset, briefInputs, retireActiveRuleset } from "./policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 8 });
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const json = (value) => JSON.stringify(value);
const PRODUCT = 9001;
let ruleset;
beforeAll(async () => { ruleset = await activeRuleset(q); });
afterAll(async () => { await retireActiveRuleset(q); await pool.end(); });

let counter = 0;
/** An installed shop with five credits, a stored package of one product and its assessment. */
async function shop() {
  const tag = `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = { id: String(Math.floor(Math.random() * 9e12) + 1e12), domain: `gc-${tag}.myshopify.com`, actor: `user_${tag}` };
  s.workspace = (await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as r", [s.id, s.domain, s.actor])).r.workspace_id;
  s.key = (await one("select shop_key from public.shops where myshopify_domain = $1", [s.domain])).shop_key;
  await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspace, randomUUID()]);
  return Object.assign(s, await briefInputs(q, s, ruleset, PRODUCT));
}
const COMMIT = `select public.commit_brief_generation(${Array.from({ length: 11 }, (_, i) => `$${i + 1}`).join(", ")}) as result`;
const commitArgs = (s, request) => [s.workspace, s.actor, request, `h-${request}`, null,
  json({ product_name: "Lamp", product_description: "d", campaign_goal: "sales", product_price: "5.00" }),
  json({ headline: "H", primary_text: "P", description: "D", cta: "Shop now", copywriter_note: "n" }), json({ schemaVersion: 2, policy: {} }), json({ ok: true }), json(s.evidence), json(s.policy)];
/** The row `cancelGeneration` inserts. */
const STOP = "insert into public.brief_generation_receipts (clerk_user_id, request_id, request_hash, response, workspace_id) values ($1, $2, 'cancelled', '{\"status\":\"cancelled\"}', $3)";
const stopArgs = (s, request) => [s.actor, request, s.workspace];

/** One statement in its own transaction, as the application's role. */
async function run(sql, params, { beforeCommit = async () => {} } = {}) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const { rows } = await client.query(sql, params);
    await beforeCommit();
    await client.query("commit");
    return rows[0]?.result ?? null;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
const settled = (work) => work.then((value) => ({ value }), (error) => ({ error }));
const saved = (s) => one(`select (select balance from public.credit_accounts where workspace_id = $1) as balance,
  (select count(*)::int from public.credit_ledger where workspace_id = $1 and entry_type = 'consumption') as debits,
  (select count(*)::int from public.campaigns where workspace_id = $1) as campaigns,
  (select count(*)::int from public.campaign_brief_versions v join public.campaigns c on c.id = v.campaign_id where c.workspace_id = $1) as versions,
  (select count(*)::int from public.brief_generation_receipts where clerk_user_id = $2) as receipts`, [s.workspace, s.actor]);
const NOTHING = { balance: 5, debits: 0, campaigns: 0, versions: 0, receipts: 1 }; // the one receipt is the stop's
const ONE_BRIEF = { balance: 4, debits: 1, campaigns: 1, versions: 1, receipts: 1 };
const waiting = async (blocked) => {
  for (let i = 0; i < 200; i += 1) {
    if ((await one("select count(*)::int as n from pg_stat_activity where wait_event_type = 'Lock' and query like $1", [blocked])).n > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("nothing waited");
};

describe("a stop and a save of the same request", () => {
  it("a stop that came first: the commit refuses, nothing is saved or charged, and trying again changes nothing", async () => {
    const s = await shop();
    const request = randomUUID();
    await run(STOP, stopArgs(s, request));
    for (let i = 0; i < 2; i += 1) await expect(run(COMMIT, commitArgs(s, request))).rejects.toMatchObject({ message: "idempotency_conflict" });
    expect(await saved(s)).toEqual(NOTHING);
  });

  it("a save that came first: the stop is refused by the key, and the brief keeps its one charge", async () => {
    const s = await shop();
    const request = randomUUID();
    await run(COMMIT, commitArgs(s, request));
    await expect(run(STOP, stopArgs(s, request))).rejects.toMatchObject({ code: "23505" });
    expect(await saved(s)).toEqual(ONE_BRIEF);
  });

  it("a stop during the save waits for it, and is then refused", async () => {
    const s = await shop();
    const request = randomUUID();
    let stop;
    await run(COMMIT, commitArgs(s, request), { beforeCommit: async () => { stop = settled(run(STOP, stopArgs(s, request))); await waiting("insert into public.brief_generation_receipts%"); } });
    expect((await stop).error).toMatchObject({ code: "23505" });
    expect(await saved(s)).toEqual(ONE_BRIEF);
  });

  it("a stop that lands after the commit looked for a receipt still wins: the whole save rolls back", async () => {
    const s = await shop();
    const request = randomUUID();
    let commit;
    // The stop is written but not yet committed, so the commit does not see it, goes through every step and meets it at the end.
    await run(STOP, stopArgs(s, request), { beforeCommit: async () => { commit = settled(run(COMMIT, commitArgs(s, request))); await waiting("select public.commit_brief_generation%"); } });
    expect((await commit).error).toBeDefined();
    expect(await saved(s)).toEqual(NOTHING);
  });

  it("whichever wins a dead heat, there is one brief with one charge, or none with none", async () => {
    const shops = await Promise.all(Array.from({ length: 12 }, shop));
    const ends = [];
    for (const [index, s] of shops.entries()) {
      const request = randomUUID();
      const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const [stop, commit] = await Promise.all([
        settled(pause(index % 4).then(() => run(STOP, stopArgs(s, request)))), settled(run(COMMIT, commitArgs(s, request))),
      ]);
      expect(Boolean(stop.error)).toBe(!commit.error); // exactly one succeeds
      expect(await saved(s)).toEqual(stop.error ? ONE_BRIEF : NOTHING);
      ends.push(stop.error ? "saved" : "stopped");
    }
    expect(ends).toHaveLength(12);
  });

  it("stops only its creator's own request", async () => {
    const [s, other] = [await shop(), await shop()];
    const request = randomUUID();
    await run(STOP, stopArgs(other, request));
    await run(COMMIT, commitArgs(s, request));
    expect(await saved(s)).toEqual(ONE_BRIEF);
    expect(await saved(other)).toEqual(NOTHING);
  });

  it("a duplicate save of the same request returns the first and charges once", async () => {
    const s = await shop();
    const request = randomUUID();
    const [a, b] = await Promise.all([run(COMMIT, commitArgs(s, request)), run(COMMIT, commitArgs(s, request))]);
    expect(b).toEqual(a);
    expect(await saved(s)).toEqual(ONE_BRIEF);
  });
});
