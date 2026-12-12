/**
 * Real Postgres tests for the commerce mirror (Phase 1, task 8): migrations
 * 0024 (commerce model) and 0025 (sync runs, checkpoints, webhook inbox,
 * metrics), as changed by 0029 (shop key) and 0030 (monthly summaries).
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 10 });
afterAll(() => pool.end());
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];

/** Statements as service_role, in one transaction, as the ingestion worker runs them. */
async function asService(statements) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const results = [];
    for (const [sql, params] of statements) results.push((await client.query(sql, params)).rows);
    await client.query("commit");
    return results;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const service = async (sql, params) => (await asService([[sql, params]]))[0];
const call = async (fn, ...args) =>
  (await service(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args))[0].result;
const dbNow = async () => (await one("select clock_timestamp()::text as t")).t;

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const domain = () => `c-${tag()}.myshopify.com`;
const shopifyId = () => String(Math.floor(Math.random() * 9e12) + 1e12);
async function newShop(shop = domain()) {
  const shopify = shopifyId();
  const { id } = await one("insert into public.shops (shopify_shop_id, myshopify_domain) values ($1, $2) returning shop_key as id", [shopify, shop]);
  return { id, shop, shopify };
}

/** Monthly summaries (0030): written only by refresh_monthly_aggregates, read by service_role. */
const SUMMARIES = [
  "product_monthly_metrics", "store_monthly_metrics", "cohort_monthly_outcomes",
  // Summary maintenance (0036): adjustments and changed months, written only by its functions and triggers.
  "product_monthly_adjustments", "store_monthly_adjustments", "summary_dirty_months",
  // Late arrivals in history months (0042): what was applied, written only by apply_history_arrivals.
  "history_arrivals",
  // The read path (0043): the stored store snapshot, written only by save_shop_insights.
  "shop_insights",
  // Shop context (0048), written only by save_shop_context.
  "shop_context",
  // The merchant's economics inputs (0052), written only by save_economics_inputs.
  "merchant_economics_inputs",
  // Recorded economics runs and recommendations (0054), written only by record_economics_run.
  "economics_runs", "product_recommendations",
  // Tracked campaigns and their daily results (0055), written only by save_ad_campaign(_results).
  "ad_campaigns", "ad_campaign_results",
  // Manual reviews of a campaign's counts and recorded campaign evaluations (0058), written only by their functions.
  "ad_campaign_reviews", "ad_campaign_evaluations",
  // Meta interest research runs and their terms (0063), written only by record_product_interest_research.
  "product_interest_research", "product_interests",
  // Recorded product assessments (0064), written only by record_product_assessment.
  "product_assessments",
  // Brief evidence packages (0066), written only by commit_brief_generation and deleted only by compliance deletion.
  "brief_evidence_packages",
  // Policy evidence extensions, assessments, owner answers and authorisation records (0067), written only by their
  // functions and deleted only by compliance deletion. The two global policy tables hold no shop key and are kept.
  "policy_evidence_extensions", "product_policy_assessments", "policy_review_answers", "policy_authorisation_records",
];
/** Every table that mirrors or is derived from one shop's Shopify data. */
const SYNCED = [
  "products", "product_variants", "inventory_locations", "inventory_levels", "customers", "orders", "order_line_items",
  "refunds", "refund_line_items", "returns", "return_line_items", "metafields", "metafield_definitions", "metaobject_definitions", "metaobjects", "shop_settings",
  "shop_access", "sync_runs", "sync_checkpoints", "webhook_events", "product_metrics", "store_metrics", ...SUMMARIES,
];
/** Tables that name a shop but hold ownership, billing, credentials or history, which redaction handles separately. */
const NOT_SYNCED = [
  "shop_bindings", "shop_credentials", "workspace_events", "ownership_transfers", "legacy_shop_claims",
  "credit_ledger", "provider_purchases", "purchase_intents", "billing_sync_state",
  // Capacity reservation history (0033) and import records (0034).
  "capacity_reservations", "shop_imports",
];

/** One row in every synced table for this shop, written as service_role. */
async function seed({ id, shop }) {
  await asService([
    ["insert into public.products (shop_key, shopify_id, title, status) values ($1, 10, 'Lamp', 'active')", [id]],
    ["insert into public.product_variants (shop_key, shopify_id, product_shopify_id, price, inventory_item_id) values ($1, 11, 10, 25, 12)", [id]],
    ["insert into public.inventory_locations (shop_key, shopify_id, name, country_code) values ($1, 13, 'Warehouse', 'GB')", [id]],
    ["insert into public.inventory_levels (shop_key, inventory_item_id, location_shopify_id, available) values ($1, 12, 13, 4)", [id]],
    ["insert into public.customers (shop_key, shopify_id, orders_count) values ($1, 14, 1)", [id]],
    ["insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, total_price, customer_shopify_id) values ($1, 15, now(), now(), 'GBP', 25, 14)", [id]],
    ["insert into public.order_line_items (shop_key, shopify_id, order_shopify_id, product_shopify_id, quantity, unit_price) values ($1, 16, 15, 10, 1, 25)", [id]],
    ["insert into public.refunds (shop_key, shopify_id, order_shopify_id, shopify_created_at, processed_at, total_refunded, currency) values ($1, 17, 15, now(), now(), 25, 'GBP')", [id]],
    ["insert into public.refund_line_items (shop_key, shopify_id, refund_shopify_id, line_item_shopify_id, quantity, restock_type) values ($1, 23, 17, 16, 1, 'return')", [id]],
    ["insert into public.returns (shop_key, shopify_id, order_shopify_id, status) values ($1, 18, 15, 'closed')", [id]],
    ["insert into public.return_line_items (shop_key, shopify_id, return_shopify_id, line_item_shopify_id, quantity, return_reason) values ($1, 19, 18, 16, 1, 'defective')", [id]],
    ["insert into public.metafields (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt) values ($1, 'product', 10, 'specs', 'wattage', 'number_integer', '40')", [id]],
    ["insert into public.metafield_definitions (shop_key, owner_type, namespace, key, shopify_id, name, type) values ($1, 'product', 'specs', 'wattage', 22, 'Wattage', 'number_integer')", [id]],
    ["insert into public.metaobject_definitions (shop_key, shopify_id, type) values ($1, 20, 'material')", [id]],
    ["insert into public.metaobjects (shop_key, shopify_id, type, fields) values ($1, 21, 'material', '{\"name\": \"Brass\"}')", [id]],
    ["insert into public.shop_settings (shop_key, currency, timezone) values ($1, 'GBP', 'Europe/London')", [id]],
    ["insert into public.shop_access (shop_key, granted_scopes) values ($1, '{read_products}')", [id]],
    ["insert into public.sync_runs (shop_key, domain, kind) values ($1, 'catalog', 'initial')", [id]],
    ["insert into public.sync_checkpoints (shop_key, domain, committed_line) values ($1, 'catalog', 500)", [id]],
    ["insert into public.webhook_events (shop_domain, shop_key, webhook_id, topic, payload) values ($2, $1, $3, 'orders/paid', '{\"id\": 15}')", [id, shop, randomUUID()]],
    ["insert into public.product_metrics (shop_key, product_shopify_id, window_days, calc_version, window_end, currency, units) values ($1, 10, 30, 1, now(), 'GBP', 1)", [id]],
    ["insert into public.store_metrics (shop_key, window_days, calc_version, window_end, currency, orders) values ($1, 30, 1, now(), 'GBP', 1)", [id]],
  ]);
  // The summaries are not writable by service_role; the table owner stands in for the refresh function.
  await q("insert into public.product_monthly_metrics (shop_key, product_shopify_id, month, calc_version, currency, orders, units) values ($1, 10, date_trunc('month', now()), 1, 'GBP', 1, 1)", [id]);
  await q("insert into public.store_monthly_metrics (shop_key, month, calc_version, currency, orders) values ($1, date_trunc('month', now()), 1, 'GBP', 1)", [id]);
  await q("insert into public.cohort_monthly_outcomes (shop_key, cohort_month, calc_version, currency, first_time_customers, observed_through) values ($1, date_trunc('month', now()), 1, 'GBP', 1, now())", [id]);
  await q("insert into public.product_monthly_adjustments (shop_key, product_shopify_id, month, calc_version, currency, reason, refunded_units) values ($1, 10, date_trunc('month', now()), 1, 'GBP', 'refund', 1)", [id]);
  await q("insert into public.store_monthly_adjustments (shop_key, month, calc_version, currency, reason, total_refunded) values ($1, date_trunc('month', now()), 1, 'GBP', 'refund', 5)", [id]);
  // summary_dirty_months already holds the orders' month, marked by the order insert above.
  await q("insert into public.shop_insights (shop_key, schema_version, data) values ($1, 9, jsonb_build_object('orders', 1))", [id]);
  // shop_context is written only by save_shop_context (0048); the table owner stands in for it.
  await q("insert into public.shop_context (shop_key, fields_version) values ($1, 1)", [id]);
  // merchant_economics_inputs is written only by save_economics_inputs (0052); the table owner stands in for it.
  await q("insert into public.merchant_economics_inputs (shop_key, key, value, state, entered_by) values ($1, 'payment_rate', 0.02, 'merchant_entered', 'user_test')", [id]);
  // economics_runs and product_recommendations are written only by record_economics_run (0054); the owner stands in.
  const { id: run } = await one("insert into public.economics_runs (shop_key, as_of, calc_version, policy_version, trigger, products) values ($1, now(), 'econ-1.0.0', 1, 'check', 1) returning id", [id]);
  await q("insert into public.product_recommendations (run_id, shop_key, product_shopify_id, verdict, budget_status, inputs, outputs) values ($1, $2, 10, 'PILOT', 'awaiting_authority', '{}', '{}')", [run, id]);
  // ad_campaigns and ad_campaign_results are written only by their save functions (0055); the owner stands in.
  const { id: campaign } = await one("insert into public.ad_campaigns (shop_key, name, product_ids, status, currency, created_by) values ($1, 'Test', '{10}', 'active', 'GBP', 'user_test') returning id", [id]);
  await q("insert into public.ad_campaign_results (campaign_id, shop_key, day, spend, conversions, fx_to_shop, fx_source, fx_from, fx_to, fx_as_of, source, entered_by) values ($1, $2, current_date - 1, 10, 1, 1, 'same currency', 'GBP', 'GBP', now(), 'merchant_entered', 'user_test')", [campaign, id]);
  // ad_campaign_reviews and ad_campaign_evaluations are written only by their functions (0058); the owner stands in.
  await q("insert into public.ad_campaign_reviews (shop_key, campaign_id, through_day, outcome, note, reviewed_by) values ($1, $2, current_date - 1, 'confirmed', 'Checked counts.', 'user_test')", [id, campaign]);
  await q("insert into public.ad_campaign_evaluations (shop_key, campaign_id, as_of, policy_version, calc_version, action, inputs, output) values ($1, $2, now(), 1, 'econ-1.0.0', 'CONTINUE', '{}', '{}')", [id, campaign]);
  // product_interest_research and product_interests are written only by record_product_interest_research (0063); the owner stands in.
  const { id: research } = await one("insert into public.product_interest_research (shop_key, product_shopify_id, rules_version, api_version, token_kind, status, researched_at, inputs, answers, output) values ($1, 10, 1, 'v25.0', 'app', 'complete', now(), '{}', '[]', '{}') returning id", [id]);
  await q("insert into public.product_interests (research_id, shop_key, product_shopify_id, position, outcome, term, seed_term, seed_source, api_version, verified_at) values ($1, $2, 10, 1, 'not_found', 'Lamp', 'Lamp', 'title', 'v25.0', now())", [research, id]);
  // product_assessments is written only by record_product_assessment (0064); the owner stands in.
  await q("insert into public.product_assessments (shop_key, product_shopify_id, economics_run_id, interest_research_id, version, rules, assessed_at, verdict, readiness, holds_budget, guidance_given, inputs, output) values ($1, 10, $2, $3, 1, '{}', now(), 'PILOT', 'READY', false, true, '{}', '{}')", [id, run, research]);
  await q("insert into public.history_arrivals (shop_key, subject, digest, month) values ($1, 'order', decode(repeat('ab', 32), 'hex'), date_trunc('month', now()))", [id]);
  // brief_evidence_packages is written only by commit_brief_generation (0066); the owner stands in, for a workspace of its own.
  const { id: workspace } = await one("insert into public.workspaces (owner_clerk_user_id) values ($1) returning id", [`user_commerce_${tag()}`]);
  const { sha256: evidence } = await one(`insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
           select encode(sha256(convert_to(c, 'UTF8')), 'hex'), $1::uuid, $2::integer, 10, 1, now(), c
             from (select jsonb_build_object('schema_version', 1, 'workspace', jsonb_build_object('id', $1::text),
                     'shop', jsonb_build_object('shop_key', $2::integer), 'product', jsonb_build_object('shopify_id', 10))::text as c) p
           returning sha256`, [workspace, id]);
  // The four shop policy tables (0067) are written only by their functions; the owner stands in, naming a global ruleset.
  const rules = await policyRuleset();
  const { sha256: extension } = await one(`insert into public.policy_evidence_extensions (sha256, shop_key, product_shopify_id, schema_version,
             evidence_package_sha256, ruleset_sha256, product_synced_at, product_shopify_updated_at, canonical)
           select encode(sha256(convert_to(c, 'UTF8')), 'hex'), $1::integer, 10, 1, $2::text, $3::text, '2026-12-01T00:00:00Z', null, c
             from (select jsonb_build_object('schema_version', 1, 'evidence_package_sha256', $2::text, 'ruleset_sha256', $3::text,
                     'shop', jsonb_build_object('shop_key', $1::integer),
                     'product', jsonb_build_object('shopify_id', 10, 'synced_at', '2026-12-01T00:00:00Z', 'shopify_updated_at', null))::text as c) e
           returning sha256`, [id, evidence, rules.sha256]);
  await q(`insert into public.product_policy_assessments (shop_key, product_shopify_id, channel, channel_mode, assessment_key, evidence_package_sha256,
             extension_sha256, ruleset_sha256, registry_sha256, taxonomy_sha256, answers_sha256, authorisations_sha256, engine_version,
             ruleset_freshness, time_state, coverage, areas, requirements, constraints, decision, primary_reason, reasons, inputs, output, assessed_at)
           values ($1, 10, 'meta', 'required', $2, $3, $4, $5, $6, $6, $6, $6, 1, 'fresh', '{}', 'covered',
             '{"alcohol": {"outcome": "unresolved", "evidence": "missing"}}', '[]', '[]', 'withhold', 'unresolved', '[]', '{}', '{}', now())`,
    [id, "c".repeat(64), evidence, extension, rules.sha256, "d".repeat(64)]);
  await q(`insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, fact_keys, fact_fingerprint,
             evidence_package_sha256, answer, answered_by, valid_until)
           values ($1, 10, 'alcohol_content', 1, 'answer', '{product.title}', $2, $3, '["no"]', 'user_test', now() + interval '30 days')`,
    [id, "e".repeat(64), evidence]);
  await q(`insert into public.policy_authorisation_records (shop_key, requirement_type, holder_type, state, recorded_by)
           values ($1, 'alcohol_licence', 'advertiser_entity', 'missing', 'user_test')`, [id]);
}
/** One global ruleset (0067) for the seeded policy rows to name; the table owner stands in for policy_register_ruleset. */
let rulesetRow;
function policyRuleset() {
  rulesetRow ??= (async () => {
    const channel = `commerce_${tag()}`;
    const content = JSON.stringify({ channel, version: 1, taxonomy: { snapshot_sha256: "a".repeat(64) }, sources: [] });
    return one(`insert into public.policy_rulesets (channel, version, content, content_sha256, commit_sha, path, taxonomy_sha256, author)
                values ($1, 1, $2::text, encode(sha256(convert_to($2::text, 'UTF8')), 'hex'), $3, $4, $5, 'author_test')
                returning id, content_sha256 as sha256`, [channel, content, "b".repeat(40), `${channel}/v1.json`, "a".repeat(64)]);
  })();
  return rulesetRow;
}
const syncedRows = async (shop) => Number((await one("select public.shop_synced_row_count($1) as n", [shop])).n);

describe("commerce mirror: access and shape", () => {
  it("classifies every shop-keyed table: each is synced (and deleted with the shop) or explicitly not", async () => {
    const keyedBy = async (column) =>
      (await q("select table_name from information_schema.columns where table_schema = 'public' and column_name = $1", [column])).map((row) => row.table_name).sort();
    // Synced tables carry the integer shop key (0029); ownership, billing and history keep the shop's UUID.
    expect((await keyedBy("shop_key")).filter((name) => name !== "shops")).toEqual([...SYNCED].sort());
    expect(await keyedBy("shop_id")).toEqual([...NOT_SYNCED].sort());
  });

  it("locks every synced table to service_role, with RLS on, and keeps the deletion helpers internal", async () => {
    for (const table of SYNCED) {
      const row = await one(
        `select c.relrowsecurity as rls,
                has_table_privilege('service_role', c.oid, 'select') as read,
                has_table_privilege('service_role', c.oid, 'insert') or has_table_privilege('service_role', c.oid, 'update')
                  or has_table_privilege('service_role', c.oid, 'delete') as write,
                has_table_privilege('service_role', c.oid, 'truncate') as truncate,
                has_table_privilege('anon', c.oid, 'select') or has_table_privilege('authenticated', c.oid, 'select') as public_read
           from pg_class c where c.oid = $1::regclass`, [`public.${table}`]);
      // The summaries are read-only to the application: only the refresh function writes them.
      expect(row, table).toEqual({ rls: true, read: true, write: !SUMMARIES.includes(table), truncate: false, public_read: false });
    }
    for (const fn of ["delete_shop_synced_data(text)", "shop_synced_row_count(text)"]) {
      const row = await one(
        `select has_function_privilege('service_role', $1, 'execute') as service, has_function_privilege('anon', $1, 'execute') as anon,
                has_function_privilege('authenticated', $1, 'execute') as authed`, [`public.${fn}`]);
      expect(row, fn).toEqual({ service: false, anon: false, authed: false });
    }
  });

  it("keys rows by shop and Shopify ID: a replay updates in place and two shops never collide", async () => {
    const a = await newShop();
    const b = await newShop();
    const upsert = "insert into public.products (shop_key, shopify_id, title, status) values ($1, 99, $2, 'active') on conflict (shop_key, shopify_id) do update set title = excluded.title";
    await asService([[upsert, [a.id, "First"]], [upsert, [a.id, "Replayed"]], [upsert, [b.id, "Other shop"]]]);
    expect(await q("select shop_key, title from public.products where shopify_id = 99 and shop_key in ($1, $2) order by title", [a.id, b.id]))
      .toEqual([{ shop_key: b.id, title: "Other shop" }, { shop_key: a.id, title: "Replayed" }]);
  });

  it("removes children with their parent, refuses orphaned line items, and accepts a return before its order", async () => {
    const s = await newShop();
    await seed(s);
    await service("delete from public.products where shop_key = $1 and shopify_id = 10", [s.id]);
    expect((await one("select count(*)::int as n from public.product_variants where shop_key = $1", [s.id])).n).toBe(0);
    await service("delete from public.orders where shop_key = $1 and shopify_id = 15", [s.id]);
    expect(await one("select (select count(*)::int from public.order_line_items where shop_key = $1) as lines, (select count(*)::int from public.refunds where shop_key = $1) as refunds", [s.id]))
      .toEqual({ lines: 0, refunds: 0 });
    await expect(service("insert into public.order_line_items (shop_key, shopify_id, order_shopify_id, quantity, unit_price) values ($1, 50, 999, 1, 1)", [s.id]))
      .rejects.toThrow(/foreign key/);
    await service("insert into public.returns (shop_key, shopify_id, order_shopify_id, status) values ($1, 51, 777, 'requested')", [s.id]);
  });

  it("stores a new Shopify enumeration value but rejects malformed and oversized data", async () => {
    const s = await newShop();
    await service("insert into public.products (shop_key, shopify_id, title, status) values ($1, 1, 'Future', 'some_future_status')", [s.id]);
    await service("insert into public.products (shop_key, shopify_id, title, status) values ($1, 7, 'Parent', 'active')", [s.id]);
    const rejected = [
      ["insert into public.products (shop_key, shopify_id, title, status) values ($1, 2, 'Upper case', 'ACTIVE')", [s.id]],
      ["insert into public.products (shop_key, shopify_id, title, status, tags) values ($1, 3, 'Too many tags', 'active', $2)", [s.id, Array.from({ length: 251 }, (_, i) => `t${i}`)]],
      ["insert into public.metaobjects (shop_key, shopify_id, type, fields) values ($1, 4, 'big', $2)", [s.id, { blob: "x".repeat(9000) }]],
      ["insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, total_price) values ($1, 5, now(), now(), 'gbp', 1)", [s.id]],
      ["insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, total_price, ship_country_code) values ($1, 6, now(), now(), 'GBP', 1, 'United Kingdom')", [s.id]],
      ["insert into public.product_variants (shop_key, shopify_id, product_shopify_id, price, unit_cost) values ($1, 8, 7, 1, 1)", [s.id]],
      // 0029: a metric row records activity; duplicates of the main field are not stored; metafield values stop at 1,000 characters.
      ["insert into public.product_metrics (shop_key, product_shopify_id, window_days, calc_version, window_end, currency) values ($1, 7, 30, 1, now(), 'GBP')", [s.id]],
      ["insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, total_price, ship_city, ship_city_raw) values ($1, 9, now(), now(), 'GBP', 1, 'Leeds', 'Leeds')", [s.id]],
      ["insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, presentment_currency, total_price) values ($1, 10, now(), now(), 'GBP', 'GBP', 1)", [s.id]],
      ["insert into public.metafields (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt) values ($1, 'product', 7, 'custom', 'long', 'multi_line_text_field', $2)", [s.id, "x".repeat(1001)]],
    ];
    for (const [sql, params] of rejected) {
      await expect(service(sql, params), sql).rejects.toThrow(/check constraint/);
    }
  });

  it("holds no customer personal data, and accepts orders whose customer and destination Shopify withheld", async () => {
    const columns = (await q("select column_name from information_schema.columns where table_schema = 'public' and table_name = 'customers'")).map((row) => row.column_name);
    expect(columns.filter((name) => /email|phone|name|address|zip|city/.test(name))).toEqual([]);
    const s = await newShop();
    await service("insert into public.orders (shop_key, shopify_id, shopify_created_at, processed_at, currency, total_price) values ($1, 1, now(), now(), 'USD', 10)", [s.id]);
    expect(await one("select customer_shopify_id, ship_country_code, ship_city from public.orders where shop_key = $1", [s.id]))
      .toEqual({ customer_shopify_id: null, ship_country_code: null, ship_city: null });
  });
});

describe("sync runs and the webhook inbox", () => {
  it("allows one queued or running full import per shop and domain, alongside incremental runs", async () => {
    const s = await newShop();
    const run = (kind, dataDomain = "orders") =>
      service("insert into public.sync_runs (shop_key, domain, kind) values ($1, $2, $3) returning id", [s.id, dataDomain, kind]);
    const [first] = await run("initial");
    await expect(run("full")).rejects.toThrow(/sync_runs_one_full_idx/);
    await run("incremental");
    await run("full", "catalog");
    await expect(service("update public.sync_runs set status = 'succeeded' where id = $1", [first.id])).rejects.toThrow(/check constraint/);
    await service("update public.sync_runs set status = 'succeeded', started_at = now(), finished_at = now() where id = $1", [first.id]);
    await run("full");
  });

  it("records each delivery once and keeps its payload only until it is handled", async () => {
    const s = await newShop();
    const webhook = randomUUID();
    const record = () => service(
      "insert into public.webhook_events (shop_domain, shop_key, webhook_id, topic, payload) values ($1, $2, $3, 'orders/paid', '{\"id\": 1}') on conflict (shop_domain, webhook_id) do nothing returning id",
      [s.shop, s.id, webhook]);
    const [first] = await record();
    expect(await record()).toEqual([]);
    await expect(service("update public.webhook_events set status = 'processed', processed_at = now() where id = $1", [first.id])).rejects.toThrow(/check constraint/);
    await service("update public.webhook_events set status = 'processed', processed_at = now(), payload = null where id = $1", [first.id]);
    const [dead] = await service(
      "insert into public.webhook_events (shop_domain, webhook_id, topic, payload, status, attempts) values ($1, $2, 'orders/paid', '{\"id\": 2}', 'dead', 8) returning payload",
      [s.shop, randomUUID()]);
    expect(dead.payload).toEqual({ id: 2 });
    await expect(service("insert into public.webhook_events (shop_domain, webhook_id, topic, payload) values ($1, $2, 'orders/paid', $3)", [s.shop, randomUUID(), { blob: "x".repeat(600_000) }]))
      .rejects.toThrow(/check constraint/);
  });
});

describe("shop/redact deletes the shop's mirrored data", () => {
  it("deletes every synced row of a bound shop, verifies none is left, and leaves other shops alone", async () => {
    const actor = `user_commerce_${tag()}`;
    const shop = domain();
    const shopify = shopifyId();
    const installed = (await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as r", [shopify, shop, actor])).r;
    const s = { shop, id: (await one("select shop_key as id from public.shops where myshopify_domain = $1", [shop])).id };
    const other = await newShop();
    await seed(s);
    await seed(other);
    expect(await syncedRows(shop)).toBe(SYNCED.length);

    await call("begin_uninstall", shopify, shop, randomUUID(), await dbNow());
    const started = await call("record_shop_redact", shopify, shop, randomUUID(), await dbNow());
    expect(started).toMatchObject({ outcome: "deletion_started", workspace_id: installed.workspace_id });
    const done = await call("process_workspace_deletion", started.deletion_id);
    expect(done).toMatchObject({ outcome: "completed", verification: { shop_synced_rows: 0 } });
    expect(await syncedRows(shop)).toBe(0);
    expect(await syncedRows(other.shop)).toBe(SYNCED.length);
  });

  it("keeps both global policy tables unchanged: the shop's policy records go, and no ruleset or freshness review does", async () => {
    const shop = domain();
    const shopify = shopifyId();
    await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as r", [shopify, shop, `user_commerce_${tag()}`]);
    const s = { shop, id: (await one("select shop_key as id from public.shops where myshopify_domain = $1", [shop])).id };
    await seed(s);
    const rules = await policyRuleset();
    // policy_ruleset_reviews is written only by policy_record_ruleset_review (0067); the owner stands in.
    await q(`insert into public.policy_ruleset_reviews (ruleset_id, ruleset_sha256, reviewer, approver, approval_reference, sources, outcome)
             values ($1, $2, 'reviewer_test', 'approver_test', 'review-1', '[{"source_id": "s1", "retrieved_at": "2026-12-01T00:00:00Z", "version_label": "v1"}]', 'no_change')`,
      [rules.id, rules.sha256]);
    const globalTables = async () => one(`select (select jsonb_agg(to_jsonb(r) order by r.id) from public.policy_rulesets r) as rulesets,
                                                 (select jsonb_agg(to_jsonb(v) order by v.id) from public.policy_ruleset_reviews v) as reviews`);
    const before = await globalTables();
    expect(before.rulesets.map((r) => String(r.id))).toContain(rules.id);
    expect(before.reviews.map((r) => String(r.ruleset_id))).toContain(rules.id);

    await call("begin_uninstall", shopify, shop, randomUUID(), await dbNow());
    const started = await call("record_shop_redact", shopify, shop, randomUUID(), await dbNow());
    expect(await call("process_workspace_deletion", started.deletion_id)).toMatchObject({ outcome: "completed", verification: { shop_synced_rows: 0 } });
    expect(await syncedRows(shop)).toBe(0);
    expect(await globalTables()).toEqual(before);
  });

  it("deletes the mirror of a shop with no workspace, including inbox rows for a shop never modelled", async () => {
    const s = await newShop();
    await seed(s);
    const unmodelled = { shop: domain(), shopify: shopifyId() };
    await service("insert into public.webhook_events (shop_domain, webhook_id, topic) values ($1, $2, 'app/uninstalled')", [unmodelled.shop, randomUUID()]);
    expect(await syncedRows(unmodelled.shop)).toBe(1);

    for (const target of [s, unmodelled]) {
      const started = await call("record_shop_redact", target.shopify, target.shop, randomUUID(), await dbNow());
      expect(started.outcome).toBe("no_workspace");
      expect(await call("process_unbound_shop_redact", started.compliance_request_id)).toEqual({ outcome: "completed" });
      expect(await syncedRows(target.shop)).toBe(0);
    }
  });
});
