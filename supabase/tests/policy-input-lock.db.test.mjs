/**
 * Real Postgres tests for the policy-input lock (migration 0071): nothing a brief rests on changes while the brief is
 * committed, and nothing the commit or a writer waits for can leave two of them waiting for each other.
 *
 *   1. The reconnect's lock on the shop, and the index that keeps it: a foreign-key check passes, domains stay unique.
 *   2. A commit against a reconnect with a page queued, in both arrival orders.
 *   3. Every writer of an input against a commit: whichever comes second waits, and a changed input refuses the brief.
 *   4. C1 to C6, each changed on its own.
 *   5. Timeout, deadlock, cancellation and replay: a brief is saved and charged once, or not at all.
 *   6. Redaction, workspace deletion and an ownership transfer.
 *
 * Transactions are stopped at held rows or held open, and seen waiting through pg_blocking_pids. Only the timeout tests
 * wait for time to pass. The `meta` ruleset here is synthetic and is retired at the end. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildPolicyEvidenceExtension } from "../../src/modules/policy/extension.ts";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 16 });

/** Fixtures and inspection, as the database owner. */
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const json = (value) => JSON.stringify(value);
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const canonicalJson = (v) => (Array.isArray(v) ? `[${v.map(canonicalJson).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${json(k)}:${canonicalJson(v[k])}`).join(",")}}` : json(v));
const fromNow = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();
const DAY = 86_400;

// ── Transactions that wait, and transactions held open ───────────────────────

const statement = ([fn, ...args]) => [`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args];
const failure = (error) => ({ ok: false, code: error.code, message: error.message, detail: error.detail });

/** Begins one function in its own transaction, as the application does unless `role` is another role or null (the owner). */
async function begin(call, role, setup) {
  const client = await pool.connect();
  const { pid } = (await client.query("select pg_backend_pid() as pid")).rows[0];
  await client.query("begin");
  if (setup) await client.query(setup);
  if (role) await client.query(`set local role ${role}`);
  return { client, pid, query: client.query(...statement(call)) };
}
/** Runs it to its end without waiting for it. */
async function start(call, role = "service_role", setup) {
  const { client, pid, query } = await begin(call, role, setup);
  const tx = { pid, settled: false };
  tx.result = query
    .then(async ({ rows }) => { await client.query("commit"); return { ok: true, value: rows[0].result }; })
    .catch(async (error) => { await client.query("rollback"); return failure(error); })
    .finally(() => { tx.settled = true; client.release(); });
  return tx;
}
/** Runs it and keeps its transaction open. */
async function open(call, role = "service_role") {
  const { client, query } = await begin(call, role);
  let ended = false;
  const end = (how) => async () => { if (!ended) { ended = true; await client.query(how); client.release(); } };
  try {
    return { value: (await query).rows[0].result, commit: end("commit"), rollback: end("rollback") };
  } catch (error) {
    await end("rollback")();
    throw error;
  }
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
/** Holds what one statement locks until released. */
async function hold(sql, ...params) {
  const client = await pool.connect();
  await client.query("begin");
  let held = true;
  const release = async () => { if (held) { held = false; await client.query("rollback"); client.release(); } };
  const { rowCount } = await client.query(sql, params).catch(async (error) => { await release(); throw error; });
  if (!rowCount) { await release(); throw new Error(`nothing to hold: ${sql}`); }
  return Object.assign(release, { client });
}
/** Whether a lock clause on the shop's row would be granted now. */
async function grants(s, clause) {
  try {
    await (await hold(`select 1 from public.shops where id = $1 ${clause} nowait`, s.uuid))();
    return true;
  } catch (error) {
    if (error.code === "55P03") return false;
    throw error;
  }
}
/** The policy-input lock as a page holds it. Naming the class here pins that writers and the commit use the same one. */
const holdPolicyInputs = (s) => hold("select pg_advisory_xact_lock_shared(1347374921, $1)", s.key);

// ── The active Meta ruleset ──────────────────────────────────────────────────

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TAXONOMY = "a".repeat(64);
let active;
async function approvedRuleset() {
  const version = Math.floor(Math.random() * 999_999) + 1;
  const content = canonicalJson({
    schema_version: 1, channel: "meta", version, status: "draft", taxonomy: { release: "2026-08", snapshot_sha256: TAXONOMY },
    freshness: { hard_limit_days: 90, review_warning_days: 60 }, sources: [{ id: "synthetic", retrieved_at: fromNow(-10 * DAY), dated_version: "2026-12-01" }],
  });
  const r = { version, sha256: sha(content) };
  await run(["policy_register_ruleset", "meta", version, content, r.sha256, COMMIT, `meta/v${version}.json`, TAXONOMY, "author_a"], "policy_operator");
  await run(["policy_approve_ruleset", "meta", version, r.sha256, "approver_b", "SYNTHETIC-1"], "policy_operator");
  return r;
}
const activate = (r) => ["policy_activate_ruleset", "meta", r.version, r.sha256, COMMIT, "approver_b", "Synthetic."];
const retire = (r) => ["policy_retire_ruleset", "meta", r.version, r.sha256, "approver_b"];

beforeAll(async () => {
  active = await approvedRuleset();
  await run(activate(active), "policy_operator");
});
afterAll(async () => {
  const [row] = await q("select version, content_sha256 as sha256 from public.policy_rulesets where channel = 'meta' and status = 'active'");
  if (row) await run(retire(row), "policy_operator");
  await pool.end();
});

// ── A shop, its catalogue, and an assessed product ───────────────────────────

const gid = (id) => `gid://shopify/Metaobject/${id}`;
/** Product 1 has a variant, a metafield that references metaobjects 51 (stored) and 59 (not), and no `absent` metafield. */
const page = (s, { ns = [1, 2], fields = [["ref", `["${gid(51)}","${gid(59)}"]`]], variants = [1] } = {}) => ["ingest_catalog", s.key,
  json(ns.map((n) => ({ shopify_id: n, title: `P${n}`, status: "active", shopify_updated_at: "2026-11-01T00:00:00Z" }))),
  json(ns.flatMap((n) => variants.map((v) => ({ shopify_id: n * 10 + v, product_shopify_id: n, title: `V${v}`, price: "5.00", inventory_item_id: 1000 + n * 10 + v, shopify_updated_at: "2026-11-01T00:00:00Z" })))),
  json(ns.flatMap((n) => fields.map(([key, value]) => ({ owner_type: "product", owner_shopify_id: n, product_shopify_id: n, namespace: "custom", key, type: "list.metaobject_reference", value_excerpt: value }))))];
const objects = (s, ids = [51], deleted = []) => ["ingest_metaobjects", s.key, json(ids.map((id) => ({ shopify_id: id, type: "t", handle: `h${id}`, display_name: "x", fields: { f: "v" } }))), deleted];
const removeProduct = (s) => ["delete_synced_records", s.key, "product", [1]];

const NAMED = [
  { owner_type: "product", namespace: "custom", key: "absent", metaobject: null },
  { owner_type: "product", namespace: "custom", key: "ref", metaobject: { type: "t", fields: ["f"] } },
];
const answer = (s, question = "alcohol_content", value = ["no"]) =>
  ["policy_record_answer", s.workspace, s.actor, 1, question, 1, ["product.title"], "f".repeat(64), s.package.sha256, json(value), fromNow(30 * DAY)];
const revoke = (s) => ["policy_revoke_answer", s.workspace, s.actor, 1, "alcohol_content"];
const authorise = (s) => ["policy_record_authorisation", s.workspace, s.actor, json({ requirement_type: "alcohol_licence", holder_type: "advertiser_entity", state: "missing" }), null];

const sealed = (s, { product = 1, title = "P1", economics = null } = {}) => {
  const canonical = canonicalJson({
    schema_version: 1, captured_at: "2026-12-01T10:00:00.000Z", workspace: { id: s.workspace }, shop: { shop_key: s.key }, product: { shopify_id: product, title },
    facts: [], calculated: { economics, assessment: null },
  });
  return { sha256: sha(canonical), canonical };
};

let counter = 0;
async function install(s) {
  const lease = await run(["acquire_shop_lease", `install:${s.domain}`, "install", s.actor, 60]);
  const part = { ciphertext: Buffer.from("synthetic").toString("base64"), nonce: Buffer.alloc(12).toString("base64"), tag: Buffer.alloc(16).toString("base64") };
  return { lease, call: ["commit_shop_install_under_lease", s.domain, lease, s.id, s.domain, s.actor, null, "Test shop", null, json({ key_version: 1, scopes: "", access: part })] };
}
/** An installed shop with two products, credits and one answer. */
async function shop() {
  const tag = `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = { id: String(Math.floor(Math.random() * 9e12) + 1e12), domain: `pi-${tag}.myshopify.com`, actor: `user_${tag}` };
  const { lease, call } = await install(s);
  s.workspace = (await run(call)).workspace_id;
  await run(["release_shop_lease", `install:${s.domain}`, lease]);
  ({ id: s.uuid, shop_key: s.key } = await one("select id, shop_key from public.shops where myshopify_domain = $1", [s.domain]));
  await run(page(s)); await run(objects(s));
  await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspace, randomUUID()]);
  s.package = sealed(s);
  await run(["store_evidence_package", s.workspace, s.actor, 1, json(s.package)]);
  await run(answer(s));
  return s;
}

/**
 * A positive assessment of product 1 as the service records it, from the catalogue as it is now, and the p_policy it
 * gives a commit. The extension is built by the module's own builder.
 */
async function assess(s, { assessedAt = fromNow(0), hardLimit = fromNow(80 * DAY), answers = [], authorisations = [], counted = {}, decision = "allow_with_constraints", product = 1 } = {}) {
  const scope = [s.key, product];
  const pkg = product === 1 ? s.package : sealed(s, { product, title: `P${product}` });
  if (product !== 1) await run(["store_evidence_package", s.workspace, s.actor, product, json(pkg)]);
  const built = buildPolicyEvidenceExtension({
    packageSha256: pkg.sha256, rulesetSha256: active.sha256, taxonomy: { release: "2026-08", sha256: TAXONOMY }, shopKey: s.key, named: NAMED,
    mirror: {
      product: await one("select * from public.products where shop_key = $1 and shopify_id = $2", scope),
      variants: await q("select * from public.product_variants where shop_key = $1 and product_shopify_id = $2", scope),
      metafields: await q("select * from public.metafields where shop_key = $1 and owner_type = 'product' and owner_shopify_id = $2", scope),
      metaobjects: await q("select * from public.metaobjects where shop_key = $1", [s.key]),
    },
  });
  await run(["policy_record_evidence_extension", s.workspace, s.actor, product, json({ sha256: built.sha256, canonical: built.canonical })]);
  const withhold = decision === "withhold";
  const constraints = withhold ? [] : [{ type: "min_age", value: 21, rule_id: "synthetic" }];
  const key = sha(randomUUID());
  const recorded = await run(["policy_record_assessment", s.workspace, s.actor, product, json({
    assessment_key: key, channel: "meta", channel_mode: "required", evidence_package_sha256: pkg.sha256, extension_sha256: built.sha256, ruleset_sha256: active.sha256,
    registry_sha256: "1".repeat(64), taxonomy_sha256: TAXONOMY, answers_sha256: "2".repeat(64), authorisations_sha256: "3".repeat(64), engine_version: 1, ruleset_freshness: "fresh",
    time_state: { ruleset: { status: "fresh", hard_limit_at: hardLimit }, answers: answers.map((a) => ({ question_id: a.question_id, valid: counted[a.question_id] ?? true })), authorisations: [] },
    coverage: "covered", areas: { alcohol: { outcome: withhold ? "unresolved" : "restricted", evidence: withhold ? "missing" : "sufficient" } }, requirements: [], constraints,
    decision, primary_reason: withhold ? "unresolved" : "restricted", reasons: [], inputs: { channel: "meta", assessed_at: assessedAt, answers, authorisations }, output: { decision }, assessed_at: assessedAt,
  })]);
  const ids = async (table, where) => (await q(`select id from public.${table} where shop_key = $1 ${where} order by id`, [s.key])).map((r) => r.id);
  return {
    assessment_id: recorded.id, assessment_key: key, constraints,
    answer_ids: await ids("policy_review_answers", `and product_shopify_id = ${product}`), authorisation_ids: await ids("policy_authorisation_records", ""),
  };
}

// ── Commits ──────────────────────────────────────────────────────────────────

/** One request: a new brief, or a variation of `campaign`. The committed package has the economics run that sealing adds. */
function brief(s, { campaign = null, policy, evidence = sealed(s, { economics: { run_id: "r1" } }), request = randomUUID() } = {}) {
  return ["commit_brief_generation", s.workspace, s.actor, request, `h-${request}`, campaign,
    json({ product_name: "P1", product_description: "d", campaign_goal: "sales", product_price: "5.00" }),
    json({ headline: "H", primary_text: "P", description: "D", cta: "Shop now", copywriter_note: "n" }),
    json({ schemaVersion: 2, storeInsights: { store: { myshopify_domain: s.domain } } }), json({ ok: true }), json(evidence), ...(policy === undefined ? [] : [json(policy)])];
}
/** What a commit can write or charge, for the whole workspace. */
const saved = (s) => one(`select (select balance from public.credit_accounts where workspace_id = $1) as balance,
  (select count(*)::int from public.credit_ledger where workspace_id = $1 and entry_type = 'consumption') as debits,
  (select count(*)::int from public.campaigns where workspace_id = $1) as campaigns,
  (select count(*)::int from public.campaign_brief_versions v join public.campaigns c on c.id = v.campaign_id where c.workspace_id = $1) as versions,
  (select count(*)::int from public.brief_generation_receipts where clerk_user_id = $2) as receipts,
  (select count(*)::int from public.brief_evidence_packages where workspace_id = $1) as packages`, [s.workspace, s.actor]);
const CHANGED = (detail) => ({ ok: false, message: "policy_gate_changed", detail });
/** A new brief, or a variation of one that is already saved. */
const KINDS = {
  "a new brief": async () => ({}),
  "a regeneration": async (s) => ({ campaign: (await run(brief(s))).campaignId }),
};
const after = (before, kind) => kind === "a new brief"
  ? { balance: before.balance - 1, debits: before.debits + 1, campaigns: before.campaigns + 1, versions: before.versions + 1, receipts: before.receipts + 1, packages: before.packages + 1 }
  : { ...before, versions: before.versions + 1, receipts: before.receipts + 1 };

// ── 1. The reconnect's lock, and the index that keeps it ─────────────────────

describe("the reconnect's lock on the shop", () => {
  const renamed = (s) => ["record_shop_update", s.id, `new-${s.domain}`, "Renamed"];
  it.each([
    ["an install", (s) => ["bind_shop_for_install", s.id, s.domain, s.actor, null, "Test shop"], null],
    ["an install that finds a new domain", (s) => ["bind_shop_for_install", s.id, `new-${s.domain}`, s.actor, null, "Test shop"], null],
    ["a shop update that changes the domain", renamed, "service_role"],
  ])("%s lets a foreign-key check through and keeps other writers of the shop out", async (_name, call, role) => {
    const s = await shop();
    const holder = await open(call(s), role);
    try {
      expect(await grants(s, "for key share")).toBe(true);
      expect(await grants(s, "for no key update")).toBe(false);
      await q("select public.log_workspace_event(null, $1, 'connected', null, 'oauth', null, '{}')", [s.uuid]);
    } finally {
      await holder.commit();
    }
  });

  it("the domain's index has a predicate, and only then does PostgreSQL not treat a domain change as a key change", async () => {
    expect((await one("select indexdef from pg_indexes where indexname = 'shops_myshopify_domain_key'")).indexdef).toMatch(/^CREATE UNIQUE INDEX .*\(myshopify_domain\) WHERE \(myshopify_domain IS NOT NULL\)$/);
    expect(await q(`select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any (i.indkey)
      where i.indrelid = 'public.shops'::regclass and i.indisunique and i.indpred is null and a.attname = 'myshopify_domain'`)).toEqual([]);
  });

  it("two shops cannot have one domain, one after the other or at once", async () => {
    const [a, b] = [await shop(), await shop()];
    await expect(q("update public.shops set myshopify_domain = $1 where id = $2", [a.domain, b.uuid])).rejects.toMatchObject({ code: "23505", constraint: "shops_myshopify_domain_key" });
    expect(await run(["record_shop_update", b.id, a.domain, null])).toEqual({ outcome: "conflict" });
    const first = await hold("update public.shops set myshopify_domain = $1 where id = $2", `x-${a.domain}`, a.uuid);
    const second = q("update public.shops set myshopify_domain = $1 where id = $2", [`x-${a.domain}`, b.uuid]).then(() => "ok", (error) => error.code);
    await first.client.query("commit; begin");
    expect(await second).toBe("23505");
    await first();
  });
});

// ── 2. A commit, a reconnect and a queued page ───────────────────────────────

describe("a commit against a reconnect with a page queued", () => {
  it.each(Object.keys(KINDS))("%s: the commit has the inputs, the page waits for them, the reconnect for the page", async (kind) => {
    const s = await shop();
    const request = await KINDS[kind](s);
    const before = await saved(s);
    const { call } = await install(s);
    const release = await hold("select 1 from public.policy_rulesets where channel = 'meta' and status = 'active' for update");
    const commit = await start(brief(s, request));
    expect(await waiting(commit)).toBe(true);
    const queued = await start(page(s));
    expect(await waiting(queued)).toBe(true);
    const reconnect = await start(call);
    expect(await waiting(reconnect)).toBe(true);
    await release();
    for (const tx of [commit, queued, reconnect]) expect(await tx.result).toMatchObject({ ok: true });
    expect(await saved(s)).toEqual(after(before, kind));
  });

  it.each(Object.keys(KINDS))("%s: the page has the inputs, the reconnect waits for the page, then the commit arrives", async (kind) => {
    const s = await shop();
    const request = await KINDS[kind](s);
    const before = await saved(s);
    const { call } = await install(s);
    const release = await hold("select 1 from public.products where shop_key = $1 for update", s.key);
    const running = await start(page(s));
    expect(await waiting(running)).toBe(true);
    const reconnect = await start(call);
    expect(await waiting(reconnect)).toBe(true);
    const commit = await start(brief(s, request));
    expect(await waiting(commit)).toBe(true);
    await release();
    for (const tx of [running, reconnect, commit]) expect(await tx.result).toMatchObject({ ok: true });
    expect(await saved(s)).toEqual(after(before, kind));
  });
});

// ── 3. Every writer of an input, against a commit ────────────────────────────

/** An open shop/redact request that names no workspace, though the shop has one by now. */
async function unboundRequest(s) {
  const { id } = await one("insert into public.shop_lifecycle_events (topic, event_key, shopify_shop_id, shop_domain) values ('shop/redact', $1, $2, $3) returning id", [randomUUID(), s.id, s.domain]);
  s.request = (await one("insert into public.compliance_requests (lifecycle_event_id, topic, shopify_shop_id, shop_domain, received_at, due_at) values ($1, 'shop/redact', $2, $3, now(), now() + interval '30 days') returning id", [id, s.id, s.domain])).id;
}
const redactUnbound = (s) => ["process_unbound_shop_redact", s.request];
const swap = async (s) => { s.next = await approvedRuleset(); };

const WRITERS = {
  "a product page": { call: (s) => page(s), check: "c4_evidence" },
  "a metaobject page": { call: (s) => objects(s), check: "c4_evidence" },
  "a product deletion": { call: removeProduct, check: "c4_evidence" },
  "an answer": { call: (s) => answer(s, "alcohol_content", ["yes"]), check: "c5_answers" },
  "a revoked answer": { call: revoke, check: "c5_answers" },
  "an authorisation": { call: authorise, check: "c6_authorisations" },
  "a ruleset activation": { prepare: swap, call: (s) => activate(s.next), role: "policy_operator", check: "c2_ruleset", committed: (s) => { active = s.next; } },
  "a redaction that names no workspace": { prepare: unboundRequest, call: redactUnbound, check: "c1_assessment" },
};

describe.each(Object.entries(WRITERS))("%s and a commit", (_name, { prepare, call, role, check, committed }) => {
  it("the writer first: the commit waits, and refuses once the input has changed", async () => {
    const s = await shop();
    await prepare?.(s);
    const policy = await assess(s);
    const before = await saved(s);
    const writer = await open(call(s), role);
    const commit = await start(brief(s, { policy }));
    try {
      expect(await waiting(commit)).toBe(true);
    } finally {
      await writer.commit();
    }
    committed?.(s);
    expect(await commit.result).toMatchObject(CHANGED(check));
    const now = await saved(s);
    expect({ ...now, packages: 0, receipts: 0 }).toEqual({ ...before, packages: 0, receipts: 0 }); // a redaction erases those
    expect(now.packages).toBeLessThanOrEqual(before.packages);
    expect(now.receipts).toBeLessThanOrEqual(before.receipts);
  });

  it("the writer first, rolled back: the commit saves the brief and charges once", async () => {
    const s = await shop();
    await prepare?.(s);
    const policy = await assess(s);
    const before = await saved(s);
    const writer = await open(call(s), role);
    const commit = await start(brief(s, { policy }));
    try {
      expect(await waiting(commit)).toBe(true);
    } finally {
      await writer.rollback();
    }
    expect(await commit.result).toMatchObject({ ok: true });
    expect(await saved(s)).toEqual(after(before, "a new brief"));
  });

  it("the commit first: the writer waits for it to end", async () => {
    const s = await shop();
    await prepare?.(s);
    const commit = await open(brief(s, { policy: await assess(s) }));
    const writer = await start(call(s), role);
    try {
      expect(await waiting(writer)).toBe(true);
    } finally {
      await commit.commit();
    }
    expect(await writer.result).toMatchObject({ ok: true });
    committed?.(s);
  });
});

it("a retired ruleset refuses the brief, and a source review does not", async () => {
  const s = await shop();
  const policy = await assess(s);
  const sources = json([{ source_id: "synthetic", retrieved_at: fromNow(-DAY), version_label: "unchanged" }]);
  await run(["policy_record_ruleset_review", "meta", active.version, active.sha256, "reviewer_c", "approver_b", "SYNTHETIC-2", sources, "no_change"], "policy_operator");
  await run(brief(s, { policy }));
  const before = await saved(s);
  const writer = await open(retire(active), "policy_operator");
  const commit = await start(brief(s, { policy }));
  try {
    expect(await waiting(commit)).toBe(true);
  } finally {
    await writer.commit();
  }
  expect(await commit.result).toMatchObject(CHANGED("c2_ruleset"));
  expect(await saved(s)).toEqual(before);
  await run(brief(s)); // with no active ruleset and nothing to compare, the commit is as before 0071
  active = await approvedRuleset();
  await run(activate(active), "policy_operator");
});

it("writers do not wait for each other, and one shop's commit does not hold up another's page", async () => {
  const [s, other] = [await shop(), await shop()];
  const release = await holdPolicyInputs(s);
  await run(page(s)); await run(answer(s)); await run(objects(s));
  await release();
  const commit = await open(brief(s));
  await run(page(other)); await run(brief(other));
  await commit.commit();
});

// ── 4. C1 to C6 ──────────────────────────────────────────────────────────────

describe("the assessment the brief was generated under", () => {
  const alter = (table, set, where) => (s) => q(`update public.${table} set ${set} where shop_key = $1 and ${where}`, [s.key]);
  const record = (question_id, valid_until, status = "active") => ({ question_id, question_version: 1, answer: ["no"], status, valid_until });
  const licence = (valid_until, state = "attested") => ({ template: "alcohol_licence", holder_type: "advertiser_entity", holder_reference: null, state, valid_until });
  const HOUR_AGO = { assessedAt: fromNow(-3600) };

  it.each([
    ["nothing changed", {}],
    ["an answer that did not count has expired", { with: { ...HOUR_AGO, answers: [record("other", fromNow(-60))], counted: { other: false } } }],
    ["an authorisation had expired before the assessment", { with: { ...HOUR_AGO, authorisations: [licence(fromNow(-7200)), licence(null, "missing")] } }],
  ])("accepts: %s", async (_name, { with: options }) => {
    const s = await shop();
    const policy = await assess(s, options);
    const before = await saved(s);
    await run(brief(s, { policy }));
    expect(await saved(s)).toEqual(after(before, "a new brief"));
  });

  it.each([
    ["c1_assessment", "nothing expected at all", { policy: () => ({}) }],
    ["c1_assessment", "another assessment's ID", { policy: (p) => ({ ...p, assessment_id: randomUUID() }) }],
    ["c1_assessment", "other constraints than were applied", { policy: (p) => ({ ...p, constraints: [] }) }],
    ["c1_assessment", "an assessment of another product", { with: { product: 2 } }],
    ["c1_assessment", "a withheld product", { with: { decision: "withhold" } }],
    ["c2_ruleset", "the ruleset passed its hard limit", { with: { hardLimit: fromNow(-1) } }],
    ["c3_package", "another package of the same product", { evidence: (s) => sealed(s, { title: "Another title" }) }],
    ["c4_evidence", "the product's Shopify time", { change: alter("products", "shopify_updated_at = shopify_updated_at + interval '1 second'", "shopify_id = 1") }],
    ["c4_evidence", "the product's sync time", { change: alter("products", "synced_at = synced_at + interval '1 second'", "shopify_id = 1") }],
    ["c4_evidence", "a variant's sync time", { change: alter("product_variants", "synced_at = synced_at + interval '1 second'", "shopify_id = 11") }],
    ["c4_evidence", "a new variant", { change: (s) => q("insert into public.product_variants (shop_key, shopify_id, product_shopify_id, title, price) values ($1, 12, 1, 'V2', 5)", [s.key]) }],
    ["c4_evidence", "a named metafield", { change: alter("metafields", "synced_at = synced_at + interval '1 second'", "owner_shopify_id = 1") }],
    ["c4_evidence", "a named metafield that was missing", { change: (s) => q("insert into public.metafields (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt) values ($1, 'product', 1, 'custom', 'absent', 'single_line_text_field', 'x')", [s.key]) }],
    ["c4_evidence", "a referenced metaobject", { change: alter("metaobjects", "synced_at = synced_at + interval '1 second'", "shopify_id = 51") }],
    ["c4_evidence", "a referenced metaobject that was missing", { change: (s) => run(objects(s, [59])) }],
    ["c5_answers", "an answer the assessment did not read", { policy: (p) => ({ ...p, answer_ids: [] }) }],
    ["c5_answers", "answer IDs left out", { policy: (p) => ({ ...p, answer_ids: undefined }) }],
    ["c5_answers", "a counted answer that has expired since", { with: { ...HOUR_AGO, answers: [record("alcohol_content", fromNow(-60))] } }],
    ["c6_authorisations", "authorisation IDs left out", { policy: (p) => ({ ...p, authorisation_ids: undefined }) }],
    ["c6_authorisations", "a counted authorisation that has expired since", { with: { ...HOUR_AGO, authorisations: [licence(fromNow(-60))] } }],
  ])("%s refuses: %s", async (detail, _name, { with: options, policy = (p) => p, evidence, change }) => {
    const s = await shop();
    const expected = policy(await assess(s, options));
    await change?.(s);
    for (const kind of Object.keys(KINDS)) {
      const request = await KINDS[kind](s);
      const before = await saved(s);
      expect(await (await start(brief(s, { ...request, policy: expected, ...(evidence && { evidence: evidence(s) }) }))).result).toMatchObject(CHANGED(detail));
      expect(await saved(s)).toEqual(before);
    }
  });

  it("a page of another product leaves it valid", async () => {
    const s = await shop();
    const policy = await assess(s);
    await run(page(s, { ns: [2] }));
    await run(brief(s, { policy }));
  });
});

// ── 5. Timeout, deadlock, cancellation, replay ───────────────────────────────

describe("a commit that cannot finish", () => {
  const BUSY = { ok: false, code: "55P03", message: "policy_gate_busy" };
  /** Refused with nothing written; then the same request saves the brief and charges once, and again returns its receipt. */
  async function savesOnce(s, call, before, kind = "a new brief") {
    expect(await saved(s)).toEqual(before);
    const receipt = await run(call);
    expect(await saved(s)).toEqual(after(before, kind));
    expect(await run(call)).toEqual(receipt);
    expect(await saved(s)).toEqual(after(before, kind));
  }

  it("is policy_gate_busy after 2 s at any of its locks, writes nothing, and the same request then succeeds once", async () => {
    const at = {
      "the credit account": (s) => hold("select 1 from public.credit_accounts where workspace_id = $1 for update", s.workspace),
      "the workspace": (s) => hold("select 1 from public.workspaces where id = $1 for update", s.workspace),
      "the policy inputs": holdPolicyInputs,
      "the shop, for a foreign key": (s) => hold("select 1 from public.shops where id = $1 for update", s.uuid),
      "the campaign": (s) => hold("select 1 from public.campaigns where workspace_id = $1 for update", s.workspace),
    };
    await Promise.all(Object.entries(at).map(async ([name, take]) => {
      const kind = name === "the campaign" ? "a regeneration" : "a new brief";
      const s = await shop();
      const call = brief(s, { ...(await KINDS[kind](s)), policy: await assess(s) });
      const before = await saved(s);
      const release = await take(s);
      const from = Date.now();
      const result = await (await start(call)).result;
      const took = Date.now() - from;
      await release();
      expect([name, result]).toEqual([name, expect.objectContaining(BUSY)]);
      expect(took).toBeGreaterThanOrEqual(1900);
      expect(took).toBeLessThan(6000);
      await savesOnce(s, call, before, kind);
    }));
  });

  it("the ruleset's row too", async () => {
    const s = await shop();
    const call = brief(s);
    const before = await saved(s);
    const release = await hold("select 1 from public.policy_rulesets where channel = 'meta' and status = 'active' for update");
    const result = await (await start(call)).result;
    await release();
    expect(result).toMatchObject(BUSY);
    await savesOnce(s, call, before);
  });

  it("the 2 s are for each wait, not for their sum", async () => {
    const s = await shop();
    const before = await saved(s);
    const account = await hold("select 1 from public.credit_accounts where workspace_id = $1 for update", s.workspace);
    const inputs = await holdPolicyInputs(s);
    const commit = await start(brief(s));
    const pause = () => new Promise((resolve) => setTimeout(resolve, 1300));
    await pause(); await account();
    await pause(); await inputs();
    expect(await commit.result).toMatchObject({ ok: true });
    expect(await saved(s)).toEqual(after(before, "a new brief"));
  });

  it("the timeout is the commit's alone: a page waits as long as it has to, and the setting ends with the call", async () => {
    const s = await shop();
    const commit = await open(brief(s));
    const queued = await start(page(s));
    await new Promise((resolve) => setTimeout(resolve, 2300));
    expect(await waiting(queued)).toBe(true);
    await commit.commit();
    expect(await queued.result).toMatchObject({ ok: true });
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(...statement(brief(s)));
      expect((await client.query("show lock_timeout")).rows).toEqual([{ lock_timeout: "0" }]);
    } finally {
      await client.query("rollback");
      client.release();
    }
  });

  it("a deadlock is 40P01, not policy_gate_busy, and also writes nothing", async () => {
    const s = await shop();
    const call = brief(s);
    const before = await saved(s);
    const other = await holdPolicyInputs(s);
    const commit = await start(call); // holds the credit account, waits for the policy inputs
    expect(await waiting(commit)).toBe(true);
    await other.client.query("set local deadlock_timeout = '30s'"); // so PostgreSQL ends the commit, not this one
    const taken = other.client.query("select 1 from public.credit_accounts where workspace_id = $1 for update", [s.workspace]);
    const result = await commit.result;
    await taken;
    await other();
    expect(result).toMatchObject({ ok: false, code: "40P01" });
    expect(result.message).not.toBe("policy_gate_busy");
    await savesOnce(s, call, before);
  });

  it("a cancelled commit writes nothing and keeps no lock", async () => {
    const s = await shop();
    const call = brief(s);
    const before = await saved(s);
    const release = await holdPolicyInputs(s);
    const commit = await start(call);
    expect(await waiting(commit)).toBe(true);
    await q("select pg_cancel_backend($1)", [commit.pid]);
    expect(await commit.result).toMatchObject({ ok: false, code: "57014" });
    await (await hold("select 1 from public.workspaces where id = $1 for update nowait", s.workspace))();
    await (await hold("select 1 from public.credit_accounts where workspace_id = $1 for update nowait", s.workspace))();
    await release();
    await savesOnce(s, call, before);
  });

  it("a request that was saved returns its receipt, whatever has changed and whoever holds the inputs", async () => {
    const s = await shop();
    const call = brief(s, { policy: await assess(s) });
    const receipt = await run(call);
    const before = await saved(s);
    await run(page(s));
    const release = await holdPolicyInputs(s);
    expect(await run(call)).toEqual(receipt);
    await release();
    expect(await saved(s)).toEqual(before);
  });

  it("other refusals keep their own code", async () => {
    const s = await shop();
    await q("select public.adjust_workspace_credits($1, -5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspace, randomUUID()]);
    expect(await (await start(brief(s))).result).toMatchObject({ ok: false, code: "P0001", message: "no_credits" });
  });
});

// ── 6. Redaction, workspace deletion and ownership transfer ──────────────────

describe("a redaction, a deletion or a transfer", () => {
  const redact = (s) => ["record_shop_redact", s.id, s.domain, randomUUID(), new Date().toISOString()];
  const NOTHING = { campaigns: 0, versions: 0, packages: 0 };

  describe.each(Object.keys(KINDS))("%s", (kind) => {
    it("the commit first: shop/redact waits, and the deletion then removes what was saved", async () => {
      const s = await shop();
      const commit = await open(brief(s, await KINDS[kind](s)));
      const redaction = await start(redact(s));
      expect(await waiting(redaction)).toBe(true);
      await commit.commit();
      const { value } = await redaction.result;
      expect(await run(["process_workspace_deletion", value.deletion_id])).toMatchObject({ outcome: "completed" });
      expect(await saved(s)).toMatchObject(NOTHING);
    });

    it("shop/redact first: the commit waits, and is refused", async () => {
      const s = await shop();
      const call = brief(s, await KINDS[kind](s));
      const before = await saved(s);
      const redaction = await open(redact(s));
      const commit = await start(call);
      expect(await waiting(commit)).toBe(true);
      await redaction.commit();
      expect(await commit.result).toMatchObject({ ok: false, message: "workspace_inactive" });
      expect(await saved(s)).toEqual(before);
    });

    it("the commit first: a redaction that names no workspace waits, and then removes what was saved", async () => {
      const s = await shop();
      await unboundRequest(s);
      const commit = await open(brief(s, await KINDS[kind](s)));
      const redaction = await start(redactUnbound(s));
      expect(await waiting(redaction)).toBe(true);
      await commit.commit();
      expect(await redaction.result).toMatchObject({ ok: true, value: { outcome: "completed" } });
      expect(await saved(s)).toMatchObject(NOTHING);
    });
  });

  it("a redaction that names no workspace first: a regeneration is refused even with nothing to compare", async () => {
    const s = await shop();
    await unboundRequest(s);
    const call = brief(s, await KINDS["a regeneration"](s));
    const redaction = await open(redactUnbound(s));
    const commit = await start(call);
    expect(await waiting(commit)).toBe(true);
    await redaction.commit();
    expect(await commit.result).toMatchObject({ ok: false, message: "invalid_regeneration" });
    expect(await saved(s)).toMatchObject(NOTHING);
  });

  it("a workspace deletion waits for a commit of another shop whose packages it erases", async () => {
    const [s, other] = [await shop(), await shop()];
    const canonical = canonicalJson({ schema_version: 1, captured_at: "2026-12-01T10:00:00.000Z", workspace: { id: s.workspace }, shop: { shop_key: other.key }, product: { shopify_id: 1 } });
    await q("insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical) values ($1, $2, $3, 1, 1, now(), $4)", [sha(canonical), s.workspace, other.key, canonical]);
    const { deletion_id: id } = await run(redact(s));
    const commit = await open(brief(other));
    const deletion = await start(["process_workspace_deletion", id]);
    expect(await waiting(deletion)).toBe(true);
    await (await hold("select 1 from public.brief_evidence_packages where workspace_id = $1 for update nowait", s.workspace))(); // it holds no row yet
    await commit.commit();
    expect(await deletion.result).toMatchObject({ ok: true, value: { outcome: "completed" } });
  });

  it.each([
    ["a workspace deletion", async (s) => ["process_workspace_deletion", (await run(redact(s))).deletion_id]],
    ["a redaction that names no workspace", async (s) => { await unboundRequest(s); return redactUnbound(s); }],
  ])("%s takes the shop, as an install does, before the workspace and before any input", async (_name, prepare) => {
    const s = await shop();
    const call = await prepare(s);
    const release = await hold("select 1 from public.shops where id = $1 for no key update", s.uuid);
    const tx = await start(call);
    try {
      expect(await waiting(tx)).toBe(true);
      await (await hold("select 1 from public.workspaces where id = $1 for update nowait", s.workspace))();
      expect((await one("select pg_try_advisory_xact_lock(1347374921, $1) as free", [s.key])).free).toBe(true);
    } finally {
      await release();
    }
    expect(await tx.result).toMatchObject({ ok: true, value: { outcome: "completed" } });
  });

  it("a workspace deletion whose shop moved while it waited deletes nothing, and completes when it is run again", async () => {
    const s = await shop();
    const { deletion_id: id } = await run(redact(s));
    const before = await saved(s);
    const release = await hold("select 1 from public.shops where id = $1 for no key update", s.uuid);
    const deletion = await start(["process_workspace_deletion", id]);
    expect(await waiting(deletion)).toBe(true);
    await q("update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred' where workspace_id = $1 and released_at is null", [s.workspace]);
    await release();
    expect(await deletion.result).toMatchObject({ ok: false, message: "workspace_binding_changed" });
    expect(await saved(s)).toEqual(before);
    expect(await run(["process_workspace_deletion", id])).toMatchObject({ outcome: "completed" });
  });

  it("an owner's answer that waited for shop/redact is refused", async () => {
    const s = await shop();
    const redaction = await open(redact(s));
    const writer = await start(answer(s, "alcohol_content", ["yes"]));
    expect(await waiting(writer)).toBe(true);
    await redaction.commit();
    expect(await writer.result).toMatchObject({ ok: false, message: "workspace_access_denied" });
  });

  it("an ownership transfer between the commit's locks: refused, nothing written", async () => {
    const s = await shop();
    const to = `user_to_${randomUUID().slice(0, 8)}`;
    const { transfer_id: transfer } = await run(["request_ownership_transfer", s.domain, to, null, "test"]);
    await run(["verify_ownership_transfer", transfer, to, s.domain]);
    await run(["approve_ownership_transfer", transfer, s.actor]);
    const before = await saved(s);
    const release = await holdPolicyInputs(s);
    const commit = await start(brief(s));
    expect(await waiting(commit)).toBe(true);
    await run(["complete_ownership_transfer", transfer, to, s.id], null);
    await release();
    expect(await commit.result).toMatchObject({ ok: false, message: "evidence_package_scope" });
    expect(await saved(s)).toEqual(before);
  });
});

it("no application or browser role can call the helpers, and only service_role the commit", async () => {
  const callable = await q(`select p.oid::regprocedure::text as f, r from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r
    where p.pronamespace = 'public'::regnamespace and p.proname in ('lock_policy_inputs', 'lock_policy_writer', 'policy_gate_check', 'commit_brief_generation') and has_function_privilege(r, p.oid, 'execute')`);
  expect(callable).toEqual([{ f: "commit_brief_generation(uuid,text,uuid,text,uuid,jsonb,jsonb,jsonb,jsonb,jsonb,jsonb)", r: "service_role" }]);
});
