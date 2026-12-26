/**
 * Real Postgres tests for the row-lock order (migration 0070a): the functions that write one shop's rows lock the rows
 * they share in one order, so two of them wait for each other instead of deadlocking. Three kinds of proof, all with held
 * rows and pg_blocking_pids, never with sleeps:
 *
 *   1. Each function, stopped at the first row of its order, holds none of the later ones.
 *   2. The pairs that deadlocked before, in both arrival orders, both finish.
 *   3. A call that is cancelled or fails half way leaves nothing behind.
 *
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { activeRuleset, briefInputs, retireActiveRuleset } from "./policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 8 });

/** Fixtures and inspection, as the database owner. */
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const json = (value) => JSON.stringify(value);

let ruleset; // for the one case that saves a brief
beforeAll(async () => { ruleset = await activeRuleset(q); });
afterAll(async () => { await retireActiveRuleset(q); await pool.end(); });

// ── Transactions that wait ───────────────────────────────────────────────────

/** Runs one function in its own transaction, as the application does unless `role` is null (the owner). Does not wait for it. */
async function start([fn, ...args], role = "service_role") {
  const client = await pool.connect();
  const { pid } = (await client.query("select pg_backend_pid() as pid")).rows[0];
  await client.query("begin");
  if (role) await client.query(`set local role ${role}`);
  const tx = { pid, settled: false };
  tx.result = client.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args)
    .then(async ({ rows }) => { await client.query("commit"); return { ok: true, value: rows[0].result }; })
    .catch(async (error) => { await client.query("rollback"); return { ok: false, code: error.code, message: error.message }; })
    .finally(() => { tx.settled = true; client.release(); });
  return tx;
}
async function run(call, role) {
  const result = await (await start(call, role)).result;
  if (!result.ok) throw new Error(`${call[0]}: ${result.message}`);
  return result.value;
}
/** True once the transaction is seen waiting for a lock; false if it ended first. */
async function waiting(tx) {
  for (let i = 0; i < 2000; i++) {
    if (tx.settled) return false;
    if ((await one("select cardinality(pg_blocking_pids($1)) as n", [tx.pid])).n > 0) return true;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("the transaction neither ended nor waited");
}
/** Holds rows FOR UPDATE until released. The selection must name at least one row. */
async function hold([sql, ...params]) {
  const client = await pool.connect();
  await client.query("begin");
  const { rowCount } = await client.query(`${sql} for update`, params);
  let open = true;
  const release = async () => { if (open) { open = false; await client.query("rollback"); client.release(); } };
  if (!rowCount) { await release(); throw new Error(`nothing to hold: ${sql}`); }
  return release;
}
/** "free" when no transaction holds any of these rows. The selection must name at least one row. */
async function state([sql, ...params]) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const { rowCount } = await client.query(`${sql} for update nowait`, params);
    return rowCount ? "free" : "no such row";
  } catch (error) {
    if (error.code === "55P03") return "held";
    throw error;
  } finally {
    await client.query("rollback");
    client.release();
  }
}

// ── A shop whose rows lie in the reverse of their key order ──────────────────

const at = (n, day = 0) => new Date(Date.now() - ((n % 2 ? 5 : 45) + day) * 86_400_000).toISOString(); // odd records this month or last, even ones earlier
const [OLD, NEW] = ["2026-01-01T00:00:00Z", "2026-02-01T00:00:00Z"];
const ALL = [1, 2, 3, 4, 5];
const DOWN = [...ALL].reverse();

const products = (s, ns, title = "new", updated = NEW) => ["ingest_catalog", s.key,
  json(ns.map((n) => ({ shopify_id: n, title: `${title} ${n}`, status: "active", shopify_updated_at: updated }))),
  json(ns.map((n) => ({ shopify_id: 10 + n, product_shopify_id: n, title: "Default", price: "5.00", inventory_item_id: 1000 + n, shopify_updated_at: updated }))),
  json(ns.map((n) => ({ owner_type: "product", owner_shopify_id: n, product_shopify_id: n, namespace: "custom", key: "k", type: "single_line_text_field", value_excerpt: title })))];
const metaobjects = (s, ns, deleted = []) => ["ingest_metaobjects", s.key,
  json(ns.map((n) => ({ shopify_id: 50 + n, type: "t", handle: `h${n}`, display_name: "x", fields: {} }))), deleted.map((n) => 50 + n)];
const inventory = (s, ns) => ["ingest_inventory", s.key, json([{ shopify_id: 1, name: "Main" }]),
  json(ns.map((n) => ({ inventory_item_id: 1000 + n, location_shopify_id: 1, available: 5 }))), null];
const definitions = (s, keys) => ["replace_catalog_definitions", s.key,
  json(keys.map((key) => ({ owner_type: "product", namespace: "custom", key, shopify_id: 100 + key.charCodeAt(0), name: key, type: "single_line_text_field" }))),
  json(keys.map((key) => ({ shopify_id: 200 + key.charCodeAt(0), type: key, name: key, field_definitions: [] })))];
const customers = (s, ns) => ["ingest_customers", s.key, json(ns.map((n) => ({ shopify_id: 700 + n, orders_count: 1, amount_spent: "5", amount_spent_currency: "USD", shopify_created_at: at(n) })))];
const orders = (s, ns, { total = "20.00", updated = NEW, refunded = "2.00" } = {}) => ["ingest_orders", s.key,
  json(ns.map((n) => ({ shopify_id: 500 + n, name: `#${n}`, processed_at: s.at[n], shopify_created_at: s.at[n], shopify_updated_at: updated, currency: "USD", subtotal: total, total_price: total, customer_shopify_id: 700 + n }))),
  json(ns.map((n) => ({ shopify_id: 900 + n, order_shopify_id: 500 + n, product_shopify_id: n, quantity: 1, current_quantity: 1, unit_price: "10.00" }))),
  json(ns.map((n) => ({ shopify_id: 300 + n, order_shopify_id: 500 + n, shopify_created_at: s.at[n], processed_at: s.at[n], total_refunded: refunded, currency: "USD" })))];
const returns = (s, ns, status = "closed") => ["ingest_returns", s.key,
  json(ns.map((n) => ({ shopify_id: 400 + n, order_shopify_id: 500 + n, name: `R${n}`, status, total_quantity: 1, shopify_created_at: s.at[n] }))),
  json(ns.map((n) => ({ shopify_id: 450 + n, return_shopify_id: 400 + n, line_item_shopify_id: 900 + n, quantity: 1, return_reason: "other", processed_quantity: status === "closed" ? 1 : 0 }))),
  json(ns.map((n) => ({ return_shopify_id: 400 + n, refund_shopify_id: 300 + n })))];
const refundLines = (s, ns) => ["ingest_refund_lines", s.key, json(ns.map((n) => ({ shopify_id: 300 + n, return_shopify_id: null }))),
  json(ns.map((n) => ({ shopify_id: 350 + n, refund_shopify_id: 300 + n, line_item_shopify_id: 900 + n, quantity: 1, restock_type: "return", subtotal: "2.00" })))];
const remove = (s, kind, ids) => ["delete_synced_records", s.key, kind, ids];
const summary = (s, n) => ["refresh_summary_month", s.key, `${s.at[n].slice(0, 7)}-01`, 1];
const redactCustomer = (s, n, named) => ["record_customer_compliance", "customers/redact", s.id, s.domain, randomUUID(), new Date().toISOString(), 700 + n, named.map((m) => 500 + m), Buffer.alloc(32, n), null];
const redactShop = (s) => ["record_shop_redact", s.id, s.domain, randomUUID(), new Date().toISOString()];

const part = { ciphertext: Buffer.from("synthetic").toString("base64"), nonce: Buffer.alloc(12).toString("base64"), tag: Buffer.alloc(16).toString("base64") };
const credential = json({ key_version: 1, scopes: "", access: part });
async function install(s) {
  const lease = await run(["acquire_shop_lease", `install:${s.domain}`, "install", s.actor, 60]);
  return { lease, call: ["commit_shop_install_under_lease", s.domain, lease, s.id, s.domain, s.actor, null, "Test shop", null, credential] };
}

let counter = 0;
/** An installed shop with five of everything, stored one at a time from 5 down to 1, both months summarised. */
async function shop({ records = true } = {}) {
  const tag = `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = { id: String(Math.floor(Math.random() * 9e12) + 1e12), domain: `rl-${tag}.myshopify.com`, actor: `user_${tag}`, at: Object.fromEntries(ALL.map((n) => [n, at(n)])) };
  const { lease, call } = await install(s);
  s.workspace = (await run(call)).workspace_id;
  await run(["release_shop_lease", `install:${s.domain}`, lease]);
  ({ id: s.uuid, shop_key: s.key } = await one("select id, shop_key from public.shops where myshopify_domain = $1", [s.domain]));
  if (!records) return s;
  for (const n of DOWN) {
    for (const call of [products(s, [n], "old", OLD), metaobjects(s, [n]), inventory(s, [n]), customers(s, [n]), orders(s, [n], { total: "10.00", updated: OLD, refunded: "1.00" }), returns(s, [n], "open")]) await run(call);
  }
  await run(summary(s, 1)); await run(summary(s, 2));
  return s;
}
const rows = (s, table, where) => [`select 1 from public.${table} where shop_key = $1 and ${where}`, s.key];
const workspace = (s) => ["select 1 from public.workspaces where id = $1", s.workspace];

/** Sync events of the shop, claimed by run "w": `s.events` in ascending order of ID, stored in descending order. */
async function events(s, count = 8) {
  await run(["record_sync_events", s.domain, json(Array.from({ length: count }, () => ({ webhook_id: randomUUID(), topic: "customers/update", triggered_at: new Date().toISOString(), payload: { id: 703 } })))]);
  await q("select 1 from public.claim_sync_events($1, 'w', 100, 900)", [s.key]);
  s.events = (await q("select id from public.webhook_events where shop_key = $1 order by id", [s.key])).map((r) => r.id);
  for (const id of [...s.events].reverse()) await q("update public.webhook_events set claimed_at = claimed_at where id = $1", [id]);
}
const finish = (s) => ["finish_sync_events", "w", [...s.events].reverse(), "[]"];
const event = (s, i) => ["select 1 from public.webhook_events where id = $1", s.events[i]];
const otherEvents = (s) => ["select 1 from public.webhook_events where id = any ($1)", s.events.slice(1)];

/** An open shop/redact request that names no workspace, as for a shop that was never bound. */
async function unboundRequest(s) {
  const { id } = await one("insert into public.shop_lifecycle_events (topic, event_key, shopify_shop_id, shop_domain) values ('shop/redact', $1, $2, $3) returning id", [randomUUID(), s.id, s.domain]);
  s.request = (await one("insert into public.compliance_requests (lifecycle_event_id, topic, shopify_shop_id, shop_domain, received_at, due_at) values ($1, 'shop/redact', $2, $3, now(), now() + interval '30 days') returning id", [id, s.id, s.domain])).id;
}
const redactUnbound = (s) => ["process_unbound_shop_redact", s.request];

const canonicalJson = (v) => (Array.isArray(v) ? `[${v.map(canonicalJson).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${json(k)}:${canonicalJson(v[k])}`).join(",")}}` : json(v));
function pkg(workspaceId, shopKey, n, title) {
  const canonical = canonicalJson({ schema_version: 1, captured_at: "2026-12-01T10:00:00.000Z", workspace: { id: workspaceId }, shop: { shop_key: shopKey }, product: { shopify_id: n, title }, facts: [] });
  return { sha256: createHash("sha256").update(canonical, "utf8").digest("hex"), canonical };
}
/** Five captured packages: `s.packages` in ascending order of their key, stored in descending order. */
async function capture(s) {
  const captured = ALL.map((n) => ({ n, ...pkg(s.workspace, s.key, n, `P${n}`) })).sort((a, b) => (a.sha256 < b.sha256 ? -1 : 1));
  for (const { n, sha256, canonical } of [...captured].reverse()) await run(["store_evidence_package", s.workspace, s.actor, n, json({ sha256, canonical })]);
  s.packages = captured.map((p) => p.sha256);
}
const packages = (list) => ["select 1 from public.brief_evidence_packages where sha256 = any ($1)", list];

const meta = { fields: ["select 1 from public.workspace_meta_credentials where workspace_id = $1"], connection: json({ ad_accounts: [], pages: [] }) };
const storeMeta = (s) => ["store_meta_connection", s.workspace, s.actor, json({ subject_id: "u", key_version: 1, ...part }), json({ subject_id: "p", key_version: 1, ...part }), meta.connection];
const metaCredentials = (s) => [...meta.fields, s.workspace];

const legacy = async (s) => {
  await q("insert into public.user_integrations (clerk_user_id, shop_domain, shopify_store_url) values ($1, $2, $2)", [s.actor, s.domain]);
  await run(["acquire_refresh_lock", s.actor, 60]);
};
const refreshLock = (s) => ["select 1 from public.shopify_refresh_locks where user_id = $1", s.actor];

const credentialRow = (s) => ["select 1 from public.shop_credentials where shop_id = $1", s.uuid];
const refreshing = async (s) => {
  s.lease = await run(["acquire_shop_lease", `refresh:${s.uuid}`, "refresh", s.actor, 60]);
  s.version = (await one("select version from public.shop_credentials where shop_id = $1", [s.uuid])).version;
};
const refreshed = (s) => ["store_refreshed_shop_credential", s.uuid, s.lease, s.version, credential];

const ask = (s) => ["request_ownership_transfer", s.domain, s.to, null, "test"];
/** An ownership transfer taken as far as the named step. */
const transfer = (step) => async (s) => {
  s.to = `user_to_${randomUUID().slice(0, 8)}`;
  s.transfer = (await run(ask(s))).transfer_id;
  if (step === "expired") await q("update public.ownership_transfers set expires_at = now() - interval '1 hour' where id = $1", [s.transfer]);
  if (step === "verified" || step === "approved") await run(["verify_ownership_transfer", s.transfer, s.to, s.domain]);
  if (step === "approved") await run(["approve_ownership_transfer", s.transfer, s.actor]);
};
const transferRow = (s) => ["select 1 from public.ownership_transfers where id = $1", s.transfer];

const brief = async (s) => {
  await q("select public.adjust_workspace_credits($1, 50, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspace, randomUUID()]);
  const { evidence, policy } = await briefInputs(q, s, ruleset);
  const id = randomUUID();
  s.campaign = (await run(["commit_brief_generation", s.workspace, s.actor, id, `h-${id}`, null, json({ product_name: "P", product_description: "d", campaign_goal: "sales", product_price: "5.00" }),
    json({ headline: "H", primary_text: "P", description: "D", cta: "Shop now", copywriter_note: "n" }), json({ schemaVersion: 2 }), json({ ok: true }), json(evidence), json(policy)])).campaignId;
  s.version = (await one("select id from public.campaign_brief_versions where campaign_id = $1", [s.campaign])).id;
};
const purchase = async (s) => {
  const charge = `charge-${randomUUID()}`;
  await run(["create_purchase_intent", s.workspace, s.actor, "shopify", "starter", "one_time", 10, 0, 9, "USD", charge]);
  await run(["record_shop_purchase", s.uuid, charge, "one_time", "starter", 10, "active", false, true, 9, "USD", new Date().toISOString(), "{}"]);
  s.entry = (await one("select id from public.credit_ledger where workspace_id = $1 and entry_type = 'purchase'", [s.workspace])).id;
};
const importing = async (s) => {
  s.run = `run-${randomUUID().slice(0, 8)}`;
  await run(["request_shop_import", s.key, null]);
  s.import = (await one("select id from public.shop_imports where shop_id = $1", [s.uuid])).id;
  await run(["claim_shop_import", s.import, s.run, 900]);
};
const history = (s, ns) => ["stage_history_orders", s.import, s.run,
  json(ns.map((n) => ({ shopify_id: 800 + n, processed_at: "2020-05-05T00:00:00Z", currency: "USD", total_price: "1.00", customer_shopify_id: 700 + n, customer_digest: String(n).repeat(64) }))), "[]"];

// ── 1. Stopped at the first row, a function holds none of the later ones ─────

const rest = (from) => ALL.filter((n) => n > from);
const ids = (base, ns) => `(${ns.map((n) => base + n).join(", ")})`;
const CASES = {
  ingest_catalog: { call: (s) => products(s, DOWN), at: (s) => rows(s, "products", "shopify_id = 1"), free: (s) => [rows(s, "products", `shopify_id in ${ids(0, rest(1))}`)] },
  ingest_metaobjects: { call: (s) => metaobjects(s, [5, 4], [2, 1]), at: (s) => rows(s, "metaobjects", "shopify_id = 51"), free: (s) => [rows(s, "metaobjects", "shopify_id in (52, 54, 55)")] },
  ingest_inventory: { call: (s) => inventory(s, DOWN), at: (s) => rows(s, "inventory_levels", "inventory_item_id = 1001"), free: (s) => [rows(s, "inventory_levels", "inventory_item_id > 1001")] },
  replace_catalog_definitions: { prepare: async (s) => { await run(definitions(s, ["c", "b", "a"])); }, call: (s) => definitions(s, ["c", "b"]), at: (s) => rows(s, "metafield_definitions", "key = 'a'"),
    free: (s) => [rows(s, "metafield_definitions", "key in ('b', 'c')"), rows(s, "metaobject_definitions", "true")] },
  "summarise_detail_month (through refresh_summary_month)": { call: (s) => summary(s, 1), at: (s) => rows(s, "products", "shopify_id = 1"), free: (s) => [rows(s, "products", "shopify_id in (3, 5)")] },
  "delete_synced_records (products)": { call: (s) => remove(s, "product", DOWN), at: (s) => rows(s, "products", "shopify_id = 1"), free: (s) => [rows(s, "products", "shopify_id > 1"), rows(s, "inventory_levels", "true")] },
  "delete_synced_records (orders)": { call: (s) => remove(s, "order", DOWN.map((n) => 500 + n)), at: (s) => rows(s, "orders", "shopify_id = 501"),
    free: (s) => [rows(s, "orders", "shopify_id > 501"), rows(s, "returns", "true"), rows(s, "refunds", "true")] },
  "delete_synced_records (customers)": { call: (s) => remove(s, "customer", DOWN.map((n) => 700 + n)), at: (s) => rows(s, "customers", "shopify_id = 701"), free: (s) => [rows(s, "customers", "shopify_id > 701")] },
  ingest_orders: { call: (s) => orders(s, DOWN), at: (s) => rows(s, "orders", "shopify_id = 501"), free: (s) => [rows(s, "orders", "shopify_id > 501"), rows(s, "refunds", "true")] },
  ingest_returns: { call: (s) => returns(s, DOWN), at: (s) => rows(s, "returns", "shopify_id = 401"), free: (s) => [rows(s, "returns", "shopify_id > 401"), rows(s, "refunds", "true")] },
  ingest_refund_lines: { call: (s) => refundLines(s, DOWN), at: (s) => rows(s, "refunds", "shopify_id = 301"), free: (s) => [rows(s, "refunds", "shopify_id > 301")] },
  ingest_customers: { call: (s) => customers(s, DOWN), at: (s) => rows(s, "customers", "shopify_id = 701"), free: (s) => [rows(s, "customers", "shopify_id > 701")] },
  derive_customer_order_facts: { call: (s) => ["derive_customer_order_facts", s.key, 0, 2000], at: (s) => rows(s, "customers", "shopify_id = 701"), free: (s) => [rows(s, "customers", "shopify_id > 701")] },
  stage_history_orders: { prepare: importing, call: (s) => history(s, DOWN), at: (s) => rows(s, "customers", "shopify_id = 701"), free: (s) => [rows(s, "customers", "shopify_id > 701")] },
  "record_customer_compliance (the workspace first)": { call: (s) => redactCustomer(s, 3, []), at: workspace, free: (s) => [rows(s, "customers", "shopify_id = 703"), rows(s, "orders", "shopify_id = 503")] },
  "record_customer_compliance (orders)": { call: (s) => redactCustomer(s, 1, [5, 3]), at: (s) => rows(s, "orders", "shopify_id = 501"), free: (s) => [rows(s, "orders", "shopify_id in (503, 505)")] },
  "record_customer_compliance (inbox)": { prepare: events, call: (s) => redactCustomer(s, 3, []), at: (s) => event(s, 0), free: (s) => [otherEvents(s)] },
  finish_sync_events: { prepare: events, call: finish, at: (s) => event(s, 0), free: (s) => [otherEvents(s)] },
  "delete_shop_synced_data (through an unbound redaction)": { prepare: async (s) => { await events(s); await unboundRequest(s); }, call: redactUnbound, at: (s) => event(s, 0), free: (s) => [otherEvents(s)] },
  "erase_brief_evidence_packages (through an unbound redaction)": { prepare: async (s) => { await capture(s); await unboundRequest(s); }, call: redactUnbound,
    at: (s) => packages(s.packages.slice(0, 1)), free: (s) => [packages(s.packages.slice(1))] },
  process_workspace_deletion: { prepare: async (s) => { await capture(s); s.deletion = (await run(redactShop(s))).deletion_id; }, call: (s) => ["process_workspace_deletion", s.deletion],
    at: (s) => packages(s.packages.slice(0, 1)), free: (s) => [packages(s.packages.slice(1)), rows(s, "products", "true")] },
  disconnect_shop_installation: { prepare: legacy, call: (s) => ["disconnect_shop_installation", s.domain], at: refreshLock, free: (s) => [["select 1 from public.user_integrations where clerk_user_id = $1", s.actor]] },
  clear_meta_connection: { prepare: async (s) => { await run(storeMeta(s)); }, call: (s) => ["clear_meta_connection", s.workspace, s.actor], at: workspace, free: (s) => [metaCredentials(s)] },
  store_meta_connection: { prepare: async (s) => { await run(storeMeta(s)); }, call: storeMeta, at: workspace, free: (s) => [metaCredentials(s)] },
  finalize_brief_version: { prepare: brief, call: (s) => ["finalize_brief_version", s.actor, s.campaign, s.version, "{}", "{}", "complete"], at: workspace, free: (s) => [["select 1 from public.campaigns where id = $1", s.campaign]] },
  reverse_credit_entry: { prepare: purchase, call: (s) => ["reverse_credit_entry", s.entry, randomUUID(), "op", "reverse"], at: (s) => ["select 1 from public.provider_purchases where ledger_entry_id = $1", s.entry],
    free: (s) => [["select 1 from public.credit_accounts where workspace_id = $1", s.workspace]] },
  store_refreshed_shop_credential: { prepare: refreshing, call: refreshed, at: workspace, free: (s) => [credentialRow(s)] },
  record_shop_refresh_failure: { prepare: refreshing, call: (s) => ["record_shop_refresh_failure", s.uuid, s.version, true, "dead"], at: workspace, free: (s) => [credentialRow(s)] },
  "request_ownership_transfer (closing an expired one)": { prepare: transfer("expired"), call: ask, at: workspace, free: (s) => [transferRow(s)] },
  verify_ownership_transfer: { prepare: transfer("requested"), call: (s) => ["verify_ownership_transfer", s.transfer, s.to, s.domain], at: workspace, free: (s) => [transferRow(s)] },
  approve_ownership_transfer: { prepare: transfer("verified"), call: (s) => ["approve_ownership_transfer", s.transfer, s.actor], at: workspace, free: (s) => [transferRow(s)] },
  cancel_ownership_transfer: { prepare: transfer("requested"), call: (s) => ["cancel_ownership_transfer", s.transfer, s.actor], at: workspace, free: (s) => [transferRow(s)] },
  complete_ownership_transfer: { prepare: transfer("approved"), call: (s) => ["complete_ownership_transfer", s.transfer, s.to, s.id], role: null, at: workspace, free: (s) => [transferRow(s)] },
};

describe("each function takes its rows in the one order", () => {
  it.each(Object.entries(CASES))("%s", async (_name, { prepare, call, role, at: first, free }) => {
    const s = await shop();
    await prepare?.(s);
    const release = await hold(first(s));
    const tx = await start(call(s), role);
    try {
      expect(await waiting(tx)).toBe(true);
      for (const later of free(s)) expect([later[0], await state(later)]).toEqual([later[0], "free"]);
    } finally {
      await release();
    }
    expect(await tx.result).toMatchObject({ ok: true });
  });
});

// ── 2. The pairs that deadlocked, in both arrival orders ─────────────────────

const RACES = {
  "two product pages in opposite order": { at: (s) => rows(s, "products", "shopify_id = 3"), a: (s) => products(s, ALL), b: (s) => products(s, DOWN, "other") },
  "a product page and a deletion of several of its products": { at: (s) => rows(s, "products", "shopify_id = 3"), a: (s) => products(s, ALL), b: (s) => remove(s, "product", [4, 3, 2]) },
  "two deletions of the same products": { at: (s) => rows(s, "products", "shopify_id = 3"), a: (s) => remove(s, "product", [2, 3, 4]), b: (s) => remove(s, "product", [4, 3, 2]) },
  "an inventory page and a product deletion": { at: (s) => rows(s, "inventory_levels", "inventory_item_id = 1003"), a: (s) => inventory(s, ALL), b: (s) => remove(s, "product", [4, 3, 2]) },
  "a product page and a summary refresh": { at: (s) => rows(s, "products", "shopify_id = 3"), a: (s) => products(s, ALL), b: (s) => summary(s, 1) },
  "two metaobject pages in opposite order": { at: (s) => rows(s, "metaobjects", "shopify_id = 53"), a: (s) => metaobjects(s, ALL), b: (s) => metaobjects(s, DOWN) },
  "two order pages in opposite order": { at: (s) => rows(s, "orders", "shopify_id = 503"), a: (s) => orders(s, ALL), b: (s) => orders(s, DOWN, { total: "30.00" }) },
  "an order page and a deletion of several of its orders": { at: (s) => rows(s, "orders", "shopify_id = 503"), a: (s) => orders(s, ALL), b: (s) => remove(s, "order", [504, 503, 502]) },
  "an order page and a return page": { at: (s) => rows(s, "refunds", "shopify_id = 303"), a: (s) => orders(s, ALL), b: (s) => returns(s, DOWN) },
  "two customer pages in opposite order": { at: (s) => rows(s, "customers", "shopify_id = 703"), a: (s) => customers(s, ALL), b: (s) => customers(s, DOWN) },
  "an order page and a customer's redaction": { at: (s) => rows(s, "orders", "shopify_id = 503"), a: (s) => orders(s, ALL), b: (s) => redactCustomer(s, 3, [4, 2]) },
  "finished sync events and a customer's redaction": { prepare: events, at: (s) => event(s, 4), a: finish, b: (s) => redactCustomer(s, 3, []) },
  "finished sync events and an unbound shop redaction": { prepare: async (s) => { await events(s); await unboundRequest(s); }, at: (s) => event(s, 4), a: finish, b: redactUnbound },
  // The request is refused once the redaction has the shop; it must still not deadlock.
  "a transfer request that closes an expired one, and shop/redact": { prepare: transfer("expired"), at: transferRow, a: ask, b: redactShop, refused: /shop_not_transferable|shop_not_bound/ },
  "a Meta disconnect and shop/redact": { prepare: async (s) => { await run(storeMeta(s)); }, at: (s) => ["select 1 from public.workspace_meta_connections where workspace_id = $1", s.workspace], a: (s) => ["clear_meta_connection", s.workspace, s.actor], b: redactShop },
  "a legacy disconnect and an unbound shop redaction": { prepare: async (s) => { await legacy(s); await unboundRequest(s); }, at: refreshLock, a: (s) => ["disconnect_shop_installation", s.domain], b: redactUnbound },
  "a credential refresh and a reconnect": { prepare: async (s) => { await refreshing(s); s.install = (await install(s)).call; }, at: credentialRow, a: refreshed, b: (s) => s.install },
};

describe("the pairs that deadlocked before", () => {
  const both = Object.entries(RACES).flatMap(([name, race]) => [[`${name}: first, then second`, race, "a", "b"], [`${name}: second, then first`, race, "b", "a"]]);
  it.each(both)("%s", async (_name, race, one1, two) => {
    const s = await shop();
    await race.prepare?.(s);
    const release = await hold(race.at(s));
    const first = await start(race[one1](s));
    await waiting(first);
    const second = await start(race[two](s));
    await waiting(second);
    await release();
    for (const result of [await first.result, await second.result]) {
      if (!result.ok) expect(result.message).toMatch(race.refused ?? /^never refused$/);
    }
  });

  it("two workspace deletions whose packages name each other's shop", async () => {
    const [x, y, z] = [await shop({ records: false }), await shop({ records: false }), await shop({ records: false })];
    const add = async (owner, key, title) => {
      const p = pkg(owner.workspace, key, 1, title);
      await q("insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical) values ($1, $2, $3, 1, 1, now(), $4)", [p.sha256, owner.workspace, key, p.canonical]);
      return p.sha256;
    };
    for (let i = 0; i < 4; i++) { await add(x, y.key, `x${i}`); await add(y, x.key, `y${i}`); }
    const held = await add(z, x.key, "z"); // only x's deletion reaches this one
    const deletions = [];
    for (const s of [x, y]) deletions.push((await run(redactShop(s))).deletion_id);
    const release = await hold(packages([held]));
    const first = await start(["process_workspace_deletion", deletions[0]]);
    expect(await waiting(first)).toBe(true);
    const second = await start(["process_workspace_deletion", deletions[1]]);
    await waiting(second);
    await release();
    expect([(await first.result).value?.outcome, (await second.result).value?.outcome]).toEqual(["completed", "completed"]);
    expect(await q("select 1 from public.brief_evidence_packages where workspace_id = any ($1) or shop_key = any ($2)", [[x.workspace, y.workspace], [x.key, y.key]])).toEqual([]);
  });
});

// ── 3. Nothing is left behind, and nothing else changed ──────────────────────

describe("atomicity and results", () => {
  const dirty = (s) => q("select month from public.summary_dirty_months where shop_key = $1", [s.key]);

  it("a page cancelled while it waits writes nothing and keeps no lock", async () => {
    const s = await shop();
    const release = await hold(rows(s, "products", "shopify_id = 3"));
    const page = await start(products(s, DOWN));
    expect(await waiting(page)).toBe(true);
    await q("select pg_cancel_backend($1)", [page.pid]);
    expect(await page.result).toMatchObject({ ok: false, code: "57014" });
    expect(await state(rows(s, "products", "shopify_id <> 3"))).toBe("free");
    await release();
    expect((await q("select title from public.products where shop_key = $1 order by shopify_id", [s.key])).map((r) => r.title)).toEqual(ALL.map((n) => `old ${n}`));
  });

  it("an order batch that fails at its last statement leaves no order change and no summary mark", async () => {
    const s = await shop();
    expect(await dirty(s)).toEqual([]);
    expect(await (await start(orders(s, DOWN, { refunded: "not a number" }))).result).toMatchObject({ ok: false, code: "22P02" });
    expect((await q("select distinct total_price::text as total from public.orders where shop_key = $1", [s.key])).map((r) => Number(r.total))).toEqual([10]);
    expect(await dirty(s)).toEqual([]);
  });

  it("an order batch marks the months it changes, and an unchanged or stale one marks none", async () => {
    const s = await shop();
    await run(orders(s, [2, 4], { total: "10.00", updated: OLD, refunded: "1.00" }));
    await run(orders(s, [1, 3], { total: "99.00", updated: "2025-12-01T00:00:00Z" }));
    expect(await dirty(s)).toEqual([]);
    await run(orders(s, [4, 2]));
    expect(await dirty(s)).toHaveLength(1);
  });

  it("only the campaign lock is callable by the application, and none of the helpers by a browser role", async () => {
    const helpers = ["batch_row_ids(jsonb, text)", "mark_summary_months(integer, timestamptz[])", "order_batch_months(integer, jsonb, timestamptz)",
      "return_batch_months(integer, bigint[], jsonb)", "lock_shop_then_workspace(uuid, uuid)", "lock_campaign_workspace(text, uuid)"];
    const callable = await q(`select f, r from unnest($1::text[]) f, unnest(array['anon', 'authenticated', 'service_role']) r where has_function_privilege(r, 'public.' || f, 'execute')`, [helpers]);
    expect(callable).toEqual([{ f: "lock_campaign_workspace(text, uuid)", r: "service_role" }]);
  });
});
