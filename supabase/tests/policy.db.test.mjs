/**
 * Real Postgres tests for the policy tables (Phase 6.5, task 6.5-3; migration 0067): six tables with RLS on and no
 * policies, service_role reading only and writing through security-definer functions; governed rulesets whose content
 * never changes and whose lifecycle only moves forward under a second person's approval, with one active per channel;
 * append-only freshness reviews; shop records (evidence extensions, assessments, owner answers, authorisation records)
 * that each function checks against the actor's own workspace and bound shop, that are never updated, and that are
 * deleted only by compliance deletion, while the global tables stay. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 6 });
afterAll(() => pool.end());

/** Fixtures and inspection, as the database owner (who also stands in for the operator). */
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
/** Statements in one transaction, as `role` (or the owner when null); the last statement's rows. */
async function tx(role, statements) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    if (role) await client.query(`set local role ${role}`);
    let rows = [];
    for (const [sql, params] of statements) rows = (await client.query(sql, params)).rows;
    await client.query("commit");
    return rows;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const invocation = (fn, args) => `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`;
const call = async (fn, ...args) => (await tx("service_role", [[invocation(fn, args), args]]))[0].result;
const asOwner = async (fn, ...args) => (await q(invocation(fn, args), args))[0].result;

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const shopId = () => String(Math.floor(Math.random() * 9e12) + 1e12);
const dbNow = async () => (await one("select clock_timestamp()::text as t")).t;
const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
const hex = (digit) => digit.repeat(64);
const daysFromNow = (days) => new Date(Date.now() + days * 86_400_000).toISOString();

/** Sorted keys, no whitespace: the text whose SHA-256 is the key, as the policy module canonicalises it. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const SHOP_TABLES = ["policy_evidence_extensions", "product_policy_assessments", "policy_review_answers", "policy_authorisation_records"];
const GLOBAL_TABLES = ["policy_rulesets", "policy_ruleset_reviews"];
const TAXONOMY = hex("a");
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const SOURCES = ["meta_advertising_standards", "meta_alcohol"];

// ── Rulesets, as the operator registers, approves and activates them ─────────

async function register({ channel = `t_${tag()}`, version = 1, author = "author_a", retrievedAt = daysFromNow(-10), taxonomy = TAXONOMY } = {}) {
  const content = canonicalJson({
    schema_version: 1, channel, version, status: "draft",
    taxonomy: { release: "2026-08", snapshot_sha256: taxonomy },
    freshness: { hard_limit_days: 90, review_warning_days: 60 },
    sources: SOURCES.map((id) => ({ id, retrieved_at: retrievedAt, dated_version: "2026-12-01" })),
  });
  const id = await asOwner("policy_register_ruleset", channel, version, content, sha(content), COMMIT, `${channel}/v${version}.json`, taxonomy, author);
  return { id: String(id), channel, version, content, sha256: sha(content), author };
}
const approve = (r, approver = "approver_b") => asOwner("policy_approve_ruleset", r.channel, r.version, r.sha256, approver, "APPROVAL-1");
const activate = (r, approver = "approver_b") =>
  asOwner("policy_activate_ruleset", r.channel, r.version, r.sha256, COMMIT, approver, "V1 assesses Meta only.");
async function activeRuleset(options) {
  const r = await register(options);
  await approve(r);
  await activate(r);
  return r;
}
const rulesetState = (r) => one("select status, approver, approval_reference, limitations_statement, retired_at from public.policy_rulesets where id = $1", [r.id]);
const review = (r, { reviewer = "reviewer_c", approver = "approver_b", sources = SOURCES.map((id) => ({ source_id: id, retrieved_at: daysFromNow(-1), version_label: "2026-12-10" })), outcome = "no_change" } = {}) =>
  asOwner("policy_record_ruleset_review", r.channel, r.version, r.sha256, reviewer, approver, "REVIEW-1", JSON.stringify(sources), outcome);

// ── Shops, packages and the policy records ───────────────────────────────────

/** An installed shop bound to a new workspace, with two products. */
async function install({ actor = `user_${tag()}` } = {}) {
  const domain = `p-${tag()}.myshopify.com`;
  const id = shopId();
  const bound = await asOwner("bind_shop_for_install", id, domain, actor, null, "Test shop");
  const { shop_key: key } = await one("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q(`insert into public.products (shop_key, shopify_id, title, status, shopify_updated_at, synced_at)
           values ($1, 1, 'Red Wine', 'active', '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z'),
                  ($1, 2, 'Corkscrew', 'active', '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')`, [key]);
  return { actor, id, domain, key, workspace: bound.workspace_id };
}
const release = (s) => q("update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred' where workspace_id = $1 and released_at is null", [s.workspace]);

/** A task 4 evidence package for one product; the owner stands in for commit_brief_generation. */
async function evidencePackage(s, product = 1) {
  const canonical = canonicalJson({ schema_version: 1, workspace: { id: s.workspace }, shop: { shop_key: s.key }, product: { shopify_id: product }, nonce: tag() });
  await q(`insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
           values ($1, $2, $3, $4, 1, now(), $5)`, [sha(canonical), s.workspace, s.key, product, canonical]);
  return sha(canonical);
}
function extensionOf(s, { pkg, rules, product = 1, shopKey = s.key }) {
  const canonical = canonicalJson({
    schema_version: 1, evidence_package_sha256: pkg, ruleset_sha256: rules.sha256, shop: { shop_key: shopKey },
    product: { shopify_id: product, synced_at: "2026-11-02T00:00:00.000Z", shopify_updated_at: "2026-11-01T00:00:00.000Z" }, fields: {},
  });
  return { sha256: sha(canonical), canonical };
}
const recordExtension = (s, product, ext, actor = s.actor) => call("policy_record_evidence_extension", s.workspace, actor, product, ext);

/** A required-channel assessment: a withhold for an unresolved area unless the fields say otherwise. */
function assessment({ key = sha(tag()), ext, pkg, rules, channel = rules.channel, decision = "withhold", primary = "unresolved", coverage = "covered",
  areas = { alcohol: { outcome: "unresolved", evidence: "missing" } }, requirements = [], constraints = [], freshness = "fresh", taxonomy = TAXONOMY,
  assessedAt = new Date().toISOString(), mode = "required" }) {
  return {
    assessment_key: key, channel, channel_mode: mode, evidence_package_sha256: pkg, extension_sha256: ext.sha256, ruleset_sha256: rules.sha256,
    registry_sha256: hex("1"), taxonomy_sha256: taxonomy, answers_sha256: hex("2"), authorisations_sha256: hex("3"), engine_version: 1,
    ruleset_freshness: freshness, time_state: { ruleset: freshness }, coverage, areas, requirements, constraints, decision, primary_reason: primary,
    reasons: [], inputs: { product: 1 }, output: { decision }, assessed_at: assessedAt,
  };
}
/** An unsupported_v1 channel: recorded as not_assessed, without running the engine. */
const notAssessed = (channel = "google") => ({
  assessment_key: sha(tag()), channel, channel_mode: "unsupported_v1", evidence_package_sha256: null, extension_sha256: null, ruleset_sha256: null,
  registry_sha256: hex("1"), taxonomy_sha256: null, answers_sha256: null, authorisations_sha256: null, engine_version: null, ruleset_freshness: null,
  time_state: {}, coverage: "not_assessed", areas: {}, requirements: [], constraints: [], decision: "not_assessed", primary_reason: null, reasons: [],
  inputs: {}, output: {}, assessed_at: new Date().toISOString(),
});
const recordAssessment = (s, product, a, actor = s.actor) => call("policy_record_assessment", s.workspace, actor, product, a);

const answer = (s, { pkg, product = 1, question = "alcohol_content", value = ["no"], validUntil = daysFromNow(30), actor = s.actor, workspace = s.workspace }) =>
  call("policy_record_answer", workspace, actor, product, question, 1, ["product.title", "product.tags"], hex("f"), pkg, JSON.stringify(value), validUntil);
const revoke = (s, question = "alcohol_content", product = 1) => call("policy_revoke_answer", s.workspace, s.actor, product, question);

const attested = {
  requirement_type: "alcohol_licence", holder_type: "advertiser_entity", state: "attested", issuer: "State Liquor Authority", holder_reference: "Acme Wines Ltd",
  reference: "LIC-123", valid_from: "2026-01-01T00:00:00Z", valid_until: "2027-12-31T00:00:00Z",
  activity_scope: ["alcohol:wine"], product_scope: ["1", "fb-1-2"], jurisdiction_scope: ["US", "US-CA"],
};
const authorisation = (s, record, supersedes = null, actor = s.actor) =>
  call("policy_record_authorisation", s.workspace, actor, { requirement_type: "alcohol_licence", holder_type: "advertiser_entity", state: "missing", ...record }, supersedes);

/** A shop with an active ruleset, a package and a recorded extension for product 1. */
async function ready() {
  const s = await install();
  const rules = await activeRuleset();
  const pkg = await evidencePackage(s);
  const ext = extensionOf(s, { pkg, rules });
  await recordExtension(s, 1, ext);
  return { s, rules, pkg, ext };
}
/** One row in each shop policy table. */
async function populate({ s, rules, pkg, ext }) {
  await recordAssessment(s, 1, assessment({ ext, pkg, rules }));
  await answer(s, { pkg });
  await authorisation(s, attested);
}
const policyRows = async (key) => one(`select (select count(*)::int from public.policy_evidence_extensions where shop_key = $1) as extensions,
                                              (select count(*)::int from public.product_policy_assessments where shop_key = $1) as assessments,
                                              (select count(*)::int from public.policy_review_answers where shop_key = $1) as answers,
                                              (select count(*)::int from public.policy_authorisation_records where shop_key = $1) as authorisations`, [key]);

describe("schema and access", () => {
  it("turns RLS on with no policies, lets service_role only read, and gives browser roles nothing", async () => {
    const all = "select,insert,update,delete,truncate,references,trigger";
    for (const table of [...GLOBAL_TABLES, ...SHOP_TABLES]) {
      const row = await one(
        `select c.relrowsecurity as rls,
                (select count(*)::int from pg_policies p where p.schemaname = 'public' and p.tablename = c.relname) as policies,
                has_table_privilege('service_role', c.oid, 'select') as service_read,
                has_table_privilege('service_role', c.oid, 'insert,update,delete,truncate,references,trigger') as service_write,
                has_table_privilege('anon', c.oid, $2) as anon, has_table_privilege('authenticated', c.oid, $2) as authenticated
           from pg_class c where c.oid = $1::regclass`, [`public.${table}`, all]);
      expect(row, table).toEqual({ rls: true, policies: 0, service_read: true, service_write: false, anon: false, authenticated: false });
    }
    for (const sequence of ["policy_rulesets_id_seq", "policy_ruleset_reviews_id_seq"]) {
      for (const role of ["service_role", "anon", "authenticated"]) {
        expect((await one("select has_sequence_privilege($1, $2, 'usage,select,update') as granted", [role, `public.${sequence}`])).granted, `${role} ${sequence}`).toBe(false);
      }
    }
    for (const role of ["anon", "authenticated"]) {
      await expect(tx(role, [["select * from public.policy_rulesets limit 1"]])).rejects.toThrow(/permission denied/);
      await expect(tx(role, [["select * from public.product_policy_assessments limit 1"]])).rejects.toThrow(/permission denied/);
    }
    await expect(tx("service_role", [["insert into public.policy_authorisation_records (shop_key, requirement_type, holder_type, state, recorded_by) values (1, 'x', 'product', 'missing', 'u')"]]))
      .rejects.toThrow(/permission denied/);
  });

  it("makes every write a security-definer function owned by the migration role, and lets service_role call only the runtime functions", async () => {
    const runtime = ["policy_record_evidence_extension", "policy_record_assessment", "policy_record_answer", "policy_revoke_answer",
      "policy_record_authorisation", "policy_ruleset_oldest_source_review"];
    const internal = ["erase_policy_shop_records", "policy_owner_shop", "policy_check_package", "policy_register_ruleset", "policy_ruleset_for_operation",
      "policy_approve_ruleset", "policy_activate_ruleset", "policy_retire_ruleset", "policy_record_ruleset_review"];
    const triggers = ["guard_policy_ruleset", "guard_policy_shop_record"];
    const rows = await q(
      `select p.proname as name, p.prosecdef as definer, p.proconfig as config,
              p.proowner = (select relowner from pg_class where oid = 'public.policy_rulesets'::regclass) as owned,
              has_function_privilege('service_role', p.oid, 'execute') as service, has_function_privilege('anon', p.oid, 'execute') as anon,
              has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
              exists (select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where a.grantee = 0) as public
         from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = any($1)`, [[...runtime, ...internal, ...triggers]]);
    expect(rows.map((r) => r.name).sort()).toEqual([...runtime, ...internal, ...triggers].sort());
    for (const row of rows) {
      expect(row, row.name).toEqual({ name: row.name, definer: !triggers.includes(row.name), config: ["search_path=public, pg_temp"], owned: true,
        service: runtime.includes(row.name), anon: false, authenticated: false, public: false });
    }
    // The ruleset lifecycle is an operator command, never a route: service_role may not run it.
    const r = await register();
    await expect(call("policy_approve_ruleset", r.channel, r.version, r.sha256, "approver_b", "APPROVAL-1")).rejects.toThrow(/permission denied/);
    await expect(call("policy_register_ruleset", "x", 1, "{}", hex("0"), COMMIT, "x/v1.json", TAXONOMY, "a")).rejects.toThrow(/permission denied/);
  });
});

describe("rulesets (global)", () => {
  it("registers a draft whose stored hash, identity and pinned taxonomy are those of its content", async () => {
    const r = await register();
    expect(await rulesetState(r)).toEqual({ status: "draft", approver: null, approval_reference: null, limitations_statement: null, retired_at: null });
    const text = r.content.replace(`"channel":"${r.channel}"`, `"channel":"${r.channel}x"`);
    await expect(asOwner("policy_register_ruleset", r.channel, 2, text, hex("0"), COMMIT, `${r.channel}/v2.json`, TAXONOMY, "author_a"))
      .rejects.toThrow(/policy_ruleset_hash_mismatch/);
    // The content's own channel, version and taxonomy must be the columns'.
    await expect(asOwner("policy_register_ruleset", r.channel, 2, text, sha(text), COMMIT, `${r.channel}/v2.json`, TAXONOMY, "author_a"))
      .rejects.toThrow(/policy_rulesets_identity/);
    await expect(asOwner("policy_register_ruleset", r.channel, 1, r.content, r.sha256, COMMIT, `${r.channel}/v1.json`, TAXONOMY, "author_a"))
      .rejects.toThrow(/duplicate key/);
  });

  it("approves and activates under a second person's name only, against the expected hash and commit and fresh sources, one active per channel", async () => {
    const v1 = await register();
    await expect(approve(v1, "author_a")).rejects.toThrow(/policy_ruleset_self_approval/);
    await expect(asOwner("policy_approve_ruleset", v1.channel, 1, hex("0"), "approver_b", "APPROVAL-1")).rejects.toThrow(/policy_ruleset_hash_mismatch/);
    await expect(activate(v1)).rejects.toThrow(/policy_ruleset_invalid_transition/);
    await approve(v1);
    await expect(approve(v1)).rejects.toThrow(/policy_ruleset_invalid_transition/);
    await expect(activate(v1, "author_a")).rejects.toThrow(/policy_ruleset_self_approval/);
    await expect(activate(v1, "someone_else")).rejects.toThrow(/policy_ruleset_approver_mismatch/);
    await expect(asOwner("policy_activate_ruleset", v1.channel, 1, v1.sha256, "f".repeat(40), "approver_b", "Limits.")).rejects.toThrow(/policy_ruleset_commit_mismatch/);
    expect(await activate(v1)).toMatchObject({ status: "active", sha256: v1.sha256, retired: null });
    expect(await rulesetState(v1)).toMatchObject({ status: "active", approver: "approver_b", approval_reference: "APPROVAL-1", limitations_statement: "V1 assesses Meta only." });

    // A later version replaces it in one transaction: the earlier one is retired, never deleted.
    const v2 = await register({ channel: v1.channel, version: 2 });
    await approve(v2);
    expect(await activate(v2)).toMatchObject({ status: "active", retired: Number(v1.id) });
    expect((await rulesetState(v1)).status).toBe("retired");
    expect(await q("select version from public.policy_rulesets where channel = $1 and status = 'active'", [v1.channel])).toEqual([{ version: 2 }]);
    await expect(q(`insert into public.policy_rulesets (channel, version, status, content, content_sha256, commit_sha, path, taxonomy_sha256, author, approver,
                      approval_reference, limitations_statement, approved_at, activated_at)
                    select channel, 3, 'active', replace(content, '"version":1', '"version":3'), encode(sha256(convert_to(replace(content, '"version":1', '"version":3'), 'UTF8')), 'hex'),
                           commit_sha, channel || '/v3.json', taxonomy_sha256, author, approver, approval_reference, limitations_statement, now(), now()
                      from public.policy_rulesets where id = $1`, [v1.id])).rejects.toThrow(/policy_rulesets_one_active/);
  });

  it("refuses to activate a ruleset whose sources are past the hard limit until a no-change review restores freshness", async () => {
    const r = await register({ retrievedAt: daysFromNow(-100) });
    await approve(r);
    await expect(activate(r)).rejects.toThrow(/policy_ruleset_stale/);
    const before = await call("policy_ruleset_oldest_source_review", r.id);
    await expect(review(r, { reviewer: "approver_b" })).rejects.toThrow(/policy_review_self_approval/);
    await expect(review(r, { sources: [{ source_id: SOURCES[0], retrieved_at: daysFromNow(-1), version_label: "v" }] })).rejects.toThrow(/policy_review_sources_mismatch/);
    await expect(review(r, { sources: SOURCES.map((id) => ({ source_id: id, retrieved_at: daysFromNow(-1), version_label: "v", note: "x" })) })).rejects.toThrow(/policy_review_sources_mismatch/);
    await expect(review(r, { sources: SOURCES.map((id) => ({ source_id: id, retrieved_at: daysFromNow(2), version_label: "v" })) })).rejects.toThrow(/policy_review_sources_mismatch/);
    await expect(review(r, { sources: [...SOURCES, SOURCES[0]].map((id) => ({ source_id: id, retrieved_at: daysFromNow(-1), version_label: "v" })) })).rejects.toThrow(/policy_review_sources_mismatch/);
    await expect(review(r, { sources: ["not an object"] })).rejects.toThrow(/policy_review_sources_mismatch/);
    // A changed review records that a new version is due; it does not restore freshness.
    await review(r, { outcome: "changed" });
    await expect(activate(r)).rejects.toThrow(/policy_ruleset_stale/);
    await review(r);
    expect((await call("policy_ruleset_oldest_source_review", r.id)).getTime()).toBeGreaterThan(before.getTime());
    expect(await activate(r)).toMatchObject({ status: "active" });
    const draft = await register();
    await expect(review(draft)).rejects.toThrow(/policy_ruleset_not_reviewable/);
  });

  it("never changes content or a recorded lifecycle fact, moves only forward, and deletes no ruleset or review", async () => {
    const r = await activeRuleset();
    await review(r);
    await expect(q("update public.policy_rulesets set content = content || ' ' where id = $1", [r.id])).rejects.toThrow(/policy_ruleset_content_immutable/);
    await expect(q("update public.policy_rulesets set commit_sha = $2 where id = $1", [r.id, "f".repeat(40)])).rejects.toThrow(/policy_ruleset_content_immutable/);
    await expect(q("update public.policy_rulesets set status = 'draft' where id = $1", [r.id])).rejects.toThrow(/policy_ruleset_invalid_transition/);
    await expect(q("update public.policy_rulesets set status = 'retired', retired_at = now(), limitations_statement = 'changed' where id = $1", [r.id]))
      .rejects.toThrow(/policy_ruleset_lifecycle_immutable/);
    await expect(q("delete from public.policy_rulesets where id = $1", [r.id])).rejects.toThrow(/policy_ruleset_not_deletable/);
    await expect(q("truncate public.policy_rulesets cascade")).rejects.toThrow(/append_only_table/);
    await expect(q("update public.policy_ruleset_reviews set outcome = 'changed' where ruleset_id = $1", [r.id])).rejects.toThrow(/append_only_table/);
    await expect(q("delete from public.policy_ruleset_reviews where ruleset_id = $1", [r.id])).rejects.toThrow(/append_only_table/);
    await expect(q("truncate public.policy_ruleset_reviews")).rejects.toThrow(/append_only_table/);
    // Retirement is by status, by the recorded approver.
    await expect(asOwner("policy_retire_ruleset", r.channel, r.version, r.sha256, "someone_else")).rejects.toThrow(/policy_ruleset_approver_mismatch/);
    expect(await asOwner("policy_retire_ruleset", r.channel, r.version, r.sha256, "approver_b")).toMatchObject({ status: "retired" });
    await expect(q("update public.policy_rulesets set status = 'active', retired_at = null where id = $1", [r.id])).rejects.toThrow(/policy_ruleset_invalid_transition/);
    expect(await one("select content, content_sha256 from public.policy_rulesets where id = $1", [r.id])).toEqual({ content: r.content, content_sha256: r.sha256 });
  });
});

describe("evidence extensions and assessments (shop)", () => {
  it("records an extension once per hash, for the owner's own product and package, under the active ruleset", async () => {
    const s = await install();
    const other = await install();
    const rules = await activeRuleset();
    const pkg = await evidencePackage(s);
    const ext = extensionOf(s, { pkg, rules });
    expect(await recordExtension(s, 1, ext)).toEqual({ sha256: ext.sha256, created: true });
    expect(await recordExtension(s, 1, ext)).toEqual({ sha256: ext.sha256, created: false });
    await expect(recordExtension(s, 1, { ...ext, sha256: hex("0") })).rejects.toThrow(/policy_extension_hash_mismatch/);
    await expect(recordExtension(s, 999, ext)).rejects.toThrow(/policy_product_not_found/);
    await expect(recordExtension(s, 1, extensionOf(s, { pkg: await evidencePackage(other), rules }))).rejects.toThrow(/policy_package_not_found/);
    await expect(recordExtension(s, 2, extensionOf(s, { pkg, rules, product: 2 }))).rejects.toThrow(/policy_package_not_found/);
    // The shop and product come from the session and the call, never from the document: a disagreeing one is refused.
    await expect(recordExtension(s, 1, extensionOf(s, { pkg, rules, shopKey: other.key }))).rejects.toThrow(/policy_evidence_extensions_identity/);
    await expect(recordExtension(s, 1, extensionOf(s, { pkg, rules, product: 2 }))).rejects.toThrow(/policy_evidence_extensions_identity/);
    await expect(recordExtension(s, 1, extensionOf(s, { pkg, rules: await register() }))).rejects.toThrow(/policy_ruleset_not_active/);
    await expect(recordExtension(s, 1, ext, other.actor)).rejects.toThrow(/workspace_access_denied/);
    expect(await one("select shop_key, product_shopify_id, evidence_package_sha256, ruleset_sha256 from public.policy_evidence_extensions where sha256 = $1", [ext.sha256]))
      .toEqual({ shop_key: s.key, product_shopify_id: "1", evidence_package_sha256: pkg, ruleset_sha256: rules.sha256 });
  });

  it("records an assessment once per shop and key: a retry or a race returns the first row, another shop may hold the key, a different result is refused", async () => {
    const a = await ready();
    const b = await ready();
    const key = sha(tag());
    const first = await recordAssessment(a.s, 1, assessment({ ...a, key }));
    expect(first).toMatchObject({ assessment_key: key, created: true });
    expect(await recordAssessment(a.s, 1, assessment({ ...a, key, assessedAt: new Date(Date.now() + 60_000).toISOString() }))).toEqual({ ...first, created: false });
    const elsewhere = await recordAssessment(b.s, 1, assessment({ ...b, key }));
    expect(elsewhere.created).toBe(true);
    expect(elsewhere.id).not.toBe(first.id);
    await expect(recordAssessment(a.s, 1, assessment({ ...a, key, decision: "allow", primary: "clear", areas: { alcohol: { outcome: "does_not_apply", evidence: "sufficient" } } })))
      .rejects.toThrow(/policy_assessment_key_conflict/);

    const raced = sha(tag());
    const results = await Promise.all(Array.from({ length: 8 }, () => recordAssessment(a.s, 1, assessment({ ...a, key: raced }))));
    expect(new Set(results.map((r) => r.id)).size).toBe(1);
    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect((await one("select count(*)::int as n from public.product_policy_assessments where shop_key = $1 and assessment_key = $2", [a.s.key, raced])).n).toBe(1);
  });

  it("checks the product, package, extension, ruleset and taxonomy against the owner's shop and the active ruleset", async () => {
    const a = await ready();
    const b = await ready();
    const base = { ext: a.ext, pkg: a.pkg, rules: a.rules };
    await expect(recordAssessment(a.s, 999, assessment(base))).rejects.toThrow(/policy_product_not_found/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, ext: b.ext }))).rejects.toThrow(/policy_extension_not_found/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, pkg: b.pkg }))).rejects.toThrow(/policy_package_not_found/);
    await expect(recordAssessment(a.s, 2, assessment(base))).rejects.toThrow(/policy_package_not_found/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, rules: b.rules }))).rejects.toThrow(/policy_extension_mismatch/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, taxonomy: hex("9") }))).rejects.toThrow(/policy_taxonomy_mismatch/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, channel: "tiktok" }))).rejects.toThrow(/policy_ruleset_not_active/);
    await expect(recordAssessment(a.s, 1, assessment({ ...base, assessedAt: daysFromNow(1) }))).rejects.toThrow(/policy_assessed_at_in_future/);
    await expect(recordAssessment(a.s, 1, assessment(base), b.s.actor)).rejects.toThrow(/workspace_access_denied/);
    await asOwner("policy_retire_ruleset", a.rules.channel, a.rules.version, a.rules.sha256, "approver_b");
    await expect(recordAssessment(a.s, 1, assessment(base))).rejects.toThrow(/policy_ruleset_not_active/);
    await release(b.s);
    await expect(recordAssessment(b.s, 1, assessment({ ext: b.ext, pkg: b.pkg, rules: b.rules }))).rejects.toThrow(/workspace_access_denied/);
    expect(await policyRows(a.s.key)).toMatchObject({ assessments: 0 });
  });

  it("allows a positive decision only when covered, with no prohibited or unresolved area, no outstanding requirement and a ruleset not past its limit", async () => {
    const { s, rules, pkg, ext } = await ready();
    const base = { ext, pkg, rules };
    const clear = { alcohol: { outcome: "does_not_apply", evidence: "sufficient" } };
    const restricted = { alcohol: { outcome: "restricted", evidence: "sufficient" } };
    const refused = [
      [{ decision: "allow", primary: "clear", areas: clear, coverage: "not_covered" }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: clear, freshness: "stale" }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: clear, requirements: [{ kind: "answer", question_id: "q" }] }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: { ...clear, weapons: { outcome: "unresolved", evidence: "missing" } } }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: { ...clear, tobacco: { outcome: "prohibited", evidence: "sufficient" } } }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: {} }, /"product_policy_assessments_positive"/],
      [{ decision: "allow_with_constraints", primary: "restricted", areas: restricted, freshness: "stale" }, /"product_policy_assessments_positive"/],
      [{ decision: "allow", primary: "clear", areas: restricted }, /"product_policy_assessments_allow"/],
      [{ decision: "allow", primary: "restricted", areas: clear }, /"product_policy_assessments_allow"/],
      [{ decision: "allow_with_constraints", primary: "restricted", areas: clear }, /"product_policy_assessments_allow_with_constraints"/],
      [{ decision: "allow_with_constraints", primary: "clear", areas: restricted }, /"product_policy_assessments_allow_with_constraints"/],
      [{ areas: { alcohol: { outcome: "maybe", evidence: "missing" } } }, /"product_policy_assessments_area_values"/],
      [{ areas: { alcohol: { outcome: 1, evidence: "missing" } } }, /"product_policy_assessments_area_values"/],
      [{ areas: { alcohol: { outcome: "unresolved" } } }, /"product_policy_assessments_area_values"/],
      [{ areas: { alcohol: "unresolved" } }, /"product_policy_assessments_area_values"/],
      [{ primary: null }, /"product_policy_assessments_inputs"/],
      [{ decision: "not_assessed", primary: null, coverage: "not_assessed" }, /"product_policy_assessments_not_assessed"/],
      [{ decision: "maybe" }, /"product_policy_assessments_decision_check"/],
    ];
    for (const [fields, error] of refused) {
      await expect(recordAssessment(s, 1, assessment({ ...base, ...fields })), JSON.stringify(fields)).rejects.toThrow(error);
    }
    expect((await recordAssessment(s, 1, assessment({ ...base, decision: "allow", primary: "clear", areas: clear }))).created).toBe(true);
    expect((await recordAssessment(s, 1, assessment({ ...base, decision: "allow_with_constraints", primary: "restricted", areas: restricted,
      constraints: [{ rule: "alcohol_age", kind: "minimum_age" }], freshness: "review_due" }))).created).toBe(true);
    // A stale ruleset withholds at step 8 and keeps the product's own reason.
    expect((await recordAssessment(s, 1, assessment({ ...base, decision: "withhold", primary: "clear", areas: clear, freshness: "stale" }))).created).toBe(true);
  });

  it("records an unsupported_v1 channel only as not_assessed, without an engine result, and no supported channel as not_assessed", async () => {
    const { s, rules, pkg, ext } = await ready();
    for (const channel of ["google", "tiktok", "pinterest"]) {
      expect((await recordAssessment(s, 1, notAssessed(channel))).created).toBe(true);
    }
    await expect(recordAssessment(s, 1, { ...notAssessed(), areas: { alcohol: { outcome: "restricted", evidence: "sufficient" } } }))
      .rejects.toThrow(/"product_policy_assessments_not_assessed_shape"/);
    await expect(recordAssessment(s, 1, { ...notAssessed(), primary_reason: "clear" })).rejects.toThrow(/"product_policy_assessments_not_assessed_shape"/);
    await expect(recordAssessment(s, 1, { ...notAssessed(), channel_mode: "not_advertising" })).rejects.toThrow(/product_policy_assessments_channel_mode_check/);
    await expect(recordAssessment(s, 1, assessment({ ext, pkg, rules, mode: "unsupported_v1" }))).rejects.toThrow(/"product_policy_assessments_not_assessed"/);
    expect(await q("select channel, decision, coverage from public.product_policy_assessments where shop_key = $1 order by channel", [s.key])).toEqual([
      { channel: "google", decision: "not_assessed", coverage: "not_assessed" },
      { channel: "pinterest", decision: "not_assessed", coverage: "not_assessed" },
      { channel: "tiktok", decision: "not_assessed", coverage: "not_assessed" },
    ]);
  });
});

describe("owner answers and authorisation records (shop)", () => {
  it("records the owner's answers; a later answer supersedes, a revocation adds a row, and nothing is overwritten", async () => {
    const s = await install();
    const pkg = await evidencePackage(s);
    const first = await answer(s, { pkg });
    expect(first.supersedes).toBeNull();
    const second = await answer(s, { pkg, value: ["yes"] });
    expect(second.supersedes).toBe(first.id);
    const revoked = await revoke(s);
    expect(revoked.supersedes).toBe(second.id);
    await expect(revoke(s)).rejects.toThrow(/policy_answer_already_revoked/);
    await expect(revoke(s, "another_question")).rejects.toThrow(/policy_answer_not_found/);
    const third = await answer(s, { pkg, value: ["no", "unsure"] });
    expect(third.supersedes).toBe(revoked.id);
    const rows = await q("select id, action, answer, answered_by from public.policy_review_answers where shop_key = $1", [s.key]);
    const byId = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect([first, second, revoked, third].map((r) => [byId[r.id].action, byId[r.id].answer, byId[r.id].answered_by])).toEqual([
      ["answer", ["no"], s.actor], ["answer", ["yes"], s.actor], ["revocation", null, s.actor], ["answer", ["no", "unsure"], s.actor],
    ]);
    // A chain has one root and each row is superseded once.
    await expect(q(`insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, supersedes, answered_by)
                    values ($1, 1, 'alcohol_content', 1, 'revocation', $2, 'x')`, [s.key, first.id])).rejects.toThrow(/policy_review_answers_superseded_once/);
    await expect(q(`insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, fact_keys, fact_fingerprint,
                      evidence_package_sha256, answer, answered_by, valid_until)
                    values ($1, 1, 'alcohol_content', 1, 'answer', '{a}', $2, $2, '["no"]', 'x', now() + interval '1 day')`, [s.key, hex("f")]))
      .rejects.toThrow(/policy_review_answers_one_root/);
  });

  it("refuses another actor, another workspace, a released shop, another product's or shop's package, and an answer that is not option values", async () => {
    const s = await install();
    const other = await install();
    const pkg = await evidencePackage(s);
    await expect(answer(s, { pkg, actor: other.actor })).rejects.toThrow(/workspace_access_denied/);
    await expect(answer(s, { pkg, workspace: other.workspace })).rejects.toThrow(/workspace_access_denied/);
    await expect(answer(s, { pkg: await evidencePackage(other) })).rejects.toThrow(/policy_package_not_found/);
    await expect(answer(s, { pkg, product: 2 })).rejects.toThrow(/policy_package_not_found/);
    await expect(answer(s, { pkg, product: 999 })).rejects.toThrow(/policy_product_not_found/);
    await expect(answer(s, { pkg, value: [1] })).rejects.toThrow(/policy_review_answers_shape/);
    await expect(answer(s, { pkg, value: [] })).rejects.toThrow(/policy_review_answers_shape/);
    await expect(answer(s, { pkg, value: { free: "text" } })).rejects.toThrow(/policy_review_answers_shape/);
    await expect(answer(s, { pkg, validUntil: daysFromNow(-1) })).rejects.toThrow(/policy_review_answers_shape/);
    await release(s);
    await expect(answer(s, { pkg })).rejects.toThrow(/workspace_access_denied/);
    expect(await policyRows(s.key)).toMatchObject({ answers: 0 });
  });

  it("records authorisation records: verified refused, holder type and scopes checked, products the shop's own, each record superseded once", async () => {
    const s = await install();
    const other = await install();
    await expect(authorisation(s, { ...attested, state: "verified" })).rejects.toThrow(/policy_authorisation_verified_not_accepted_v1/);
    await expect(q("insert into public.policy_authorisation_records (shop_key, requirement_type, holder_type, state, recorded_by) values ($1, 'x', 'product', 'verified', 'u')", [s.key]))
      .rejects.toThrow(/policy_authorisation_records_no_verified_v1/);
    await expect(authorisation(s, { holder_type: "reseller" })).rejects.toThrow(/policy_authorisation_records_holder_type/);
    await expect(authorisation(s, { ...attested, valid_until: null })).rejects.toThrow(/policy_authorisation_records_attested/);
    await expect(authorisation(s, { ...attested, issuer: null })).rejects.toThrow(/policy_authorisation_records_attested/);
    await expect(authorisation(s, { ...attested, product_scope: ["999"] })).rejects.toThrow(/policy_product_not_found/);
    await expect(authorisation(s, { holder_type: "product", holder_reference: "999" })).rejects.toThrow(/policy_product_not_found/);
    await expect(authorisation(s, { ...attested, jurisdiction_scope: ["gb"] })).rejects.toThrow(/policy_authorisation_records_jurisdictions/);
    await expect(authorisation(s, { ...attested, activity_scope: ["Alcohol"] })).rejects.toThrow(/policy_authorisation_records_activities/);
    await expect(authorisation(s, { ...attested, campaign_scope: { id: "1" } })).rejects.toThrow(/policy_authorisation_records_campaign_reserved/);
    await expect(authorisation(s, { state: "revoked" })).rejects.toThrow(/policy_authorisation_records_revoked/);
    await expect(authorisation(s, attested, null, other.actor)).rejects.toThrow(/workspace_access_denied/);

    const first = await authorisation(s, attested);
    expect(await one("select shop_key, state, recorded_by, product_scope, jurisdiction_scope, campaign_scope from public.policy_authorisation_records where id = $1", [first.id]))
      .toEqual({ shop_key: s.key, state: "attested", recorded_by: s.actor, product_scope: ["1", "fb-1-2"], jurisdiction_scope: ["US", "US-CA"], campaign_scope: null });
    await expect(authorisation(s, { requirement_type: "gambling_licence", state: "revoked" }, first.id)).rejects.toThrow(/policy_authorisation_mismatch/);
    const revoked = await authorisation(s, { state: "revoked" }, first.id);
    expect(revoked.supersedes).toBe(first.id);
    await expect(authorisation(s, { state: "revoked" }, first.id)).rejects.toThrow(/policy_authorisation_already_superseded/);
    await expect(authorisation(other, { state: "revoked" }, revoked.id)).rejects.toThrow(/policy_authorisation_not_found/);
    expect(await authorisation(s, { holder_type: "product", holder_reference: "2" })).toMatchObject({ supersedes: null });
  });

  it("keeps every shop record append-only, with no erasure scope but the shop's own and no application role able to delete", async () => {
    const r = await ready();
    await populate(r);
    const other = await install();
    for (const table of SHOP_TABLES) {
      await expect(q(`update public.${table} set shop_key = shop_key where shop_key = $1`, [r.s.key]), table).rejects.toThrow(/append_only_table/);
      await expect(q(`delete from public.${table} where shop_key = $1`, [r.s.key]), table).rejects.toThrow(/append_only_table/);
      await expect(q(`truncate public.${table} cascade`), table).rejects.toThrow(/append_only_table/);
      for (const scope of [`shop:${other.key}`, `workspace:${r.s.workspace}`, "shop:"]) {
        await expect(tx(null, [["select set_config('omnitarget.evidence_package_erasure', $1, true)", [scope]], [`delete from public.${table} where shop_key = $1`, [r.s.key]]]),
          `${table} ${scope}`).rejects.toThrow(/append_only_table/);
      }
      // The erasure scope is a session setting anyone can set, so it opens nothing to a role without DELETE.
      await expect(tx("service_role", [["select set_config('omnitarget.evidence_package_erasure', $1, true)", [`shop:${r.s.key}`]], [`delete from public.${table} where shop_key = $1`, [r.s.key]]]),
        table).rejects.toThrow(/permission denied/);
    }
    expect(await policyRows(r.s.key)).toEqual({ extensions: 1, assessments: 1, answers: 1, authorisations: 1 });
  });
});

describe("compliance deletion", () => {
  it("refuses erasure outside a shop/redact or workspace deletion, and no application role may call it", async () => {
    const s = await install();
    expect(await asOwner("erase_policy_shop_records", s.key)).toBe(0);
    await authorisation(s, attested);
    await expect(asOwner("erase_policy_shop_records", s.key)).rejects.toThrow(/policy_erasure_without_compliance_deletion/);
    await expect(asOwner("delete_shop_synced_data", s.domain)).rejects.toThrow(/policy_erasure_without_compliance_deletion/);
    await expect(call("erase_policy_shop_records", s.key)).rejects.toThrow(/permission denied/);
    await expect(asOwner("erase_policy_shop_records", null)).rejects.toThrow(/policy_erasure_scope/);
    expect(await policyRows(s.key)).toMatchObject({ authorisations: 1 });
  });

  it("shop/redact: the workspace deletion erases the shop's four policy tables, verifies none remain, and keeps other shops' records and the rulesets", async () => {
    const a = await ready();
    const b = await ready();
    await populate(a);
    await populate(b);
    await review(a.rules);
    const rulesets = () => q("select * from public.policy_rulesets where id = any($1) order by id", [[a.rules.id, b.rules.id]]);
    const reviews = () => q("select * from public.policy_ruleset_reviews where ruleset_id = $1 order by id", [a.rules.id]);
    const [rulesetsBefore, reviewsBefore] = [await rulesets(), await reviews()];

    await call("begin_uninstall", a.s.id, a.s.domain, randomUUID(), await dbNow());
    const started = await call("record_shop_redact", a.s.id, a.s.domain, randomUUID(), await dbNow());
    expect(started.outcome).toBe("deletion_started");
    expect(await call("process_workspace_deletion", started.deletion_id)).toMatchObject({ outcome: "completed", verification: { shop_synced_rows: 0 } });
    expect(await policyRows(a.s.key)).toEqual({ extensions: 0, assessments: 0, answers: 0, authorisations: 0 });
    expect(await policyRows(b.s.key)).toEqual({ extensions: 1, assessments: 1, answers: 1, authorisations: 1 });
    expect(await rulesets()).toEqual(rulesetsBefore);
    expect(await reviews()).toEqual(reviewsBefore);
  });

  it("shop/redact of a shop no workspace holds any longer erases that shop's policy records", async () => {
    const r = await ready();
    await populate(r);
    await release(r.s);
    const started = await call("record_shop_redact", r.s.id, r.s.domain, randomUUID(), await dbNow());
    expect(started.outcome).toBe("no_workspace");
    expect(await call("process_unbound_shop_redact", started.compliance_request_id)).toEqual({ outcome: "completed" });
    expect(await policyRows(r.s.key)).toEqual({ extensions: 0, assessments: 0, answers: 0, authorisations: 0 });
    expect((await rulesetState(r.rules)).status).toBe("active");
  });
});
