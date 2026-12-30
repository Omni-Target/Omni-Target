/**
 * Real Postgres tests for the brief's policy gate (migration 0072): no brief is saved without a package and a policy
 * assessment that holds; a version records its assessment, and nothing but compliance deletion changes that record;
 * recovered hooks are saved under the same locks and the same check; the rules no computer checked are confirmed once, by
 * the brief's creator. The commit's locks, races and C1 to C6 are in
 * policy-input-lock.db.test.mjs. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { activate, activeRuleset, approvedRuleset, assess, briefInputs, canonicalJson, fromNow, retireActiveRuleset, sha } from "./policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 8 });
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
const json = (value) => JSON.stringify(value);

/** One function in its own transaction, as the application calls it. */
async function run([fn, ...args], role = "service_role") {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args);
    await client.query("commit");
    return rows[0].result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
/** Holds what one statement locks until released. */
async function hold(sql, ...params) {
  const client = await pool.connect();
  await client.query("begin");
  await client.query(sql, params);
  return async () => { await client.query("rollback"); client.release(); };
}

let ruleset;
beforeAll(async () => { ruleset = await activeRuleset(q); });
afterAll(async () => { await retireActiveRuleset(q); await pool.end(); });

let counter = 0;
const PRODUCT = 9001;
/** An installed shop with credits, a stored package of one product and its assessment. */
async function shop() {
  const tag = `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const s = { id: String(Math.floor(Math.random() * 9e12) + 1e12), domain: `bg-${tag}.myshopify.com`, actor: `user_${tag}` };
  s.workspace = (await one("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as r", [s.id, s.domain, s.actor])).r.workspace_id;
  s.key = (await one("select shop_key from public.shops where myshopify_domain = $1", [s.domain])).shop_key;
  await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspace, randomUUID()]);
  return Object.assign(s, await briefInputs(q, s, ruleset, PRODUCT));
}
const POLICY = { decision: "allow_with_constraints", constraints: [{ type: "min_age", value: 21 }] };
const commit = (s, { campaign = null, evidence = s.evidence, policy = s.policy, context = { schemaVersion: 2, policy: POLICY }, request = randomUUID() } = {}) =>
  ["commit_brief_generation", s.workspace, s.actor, request, `h-${request}`, campaign,
    json({ product_name: "Lamp", product_description: "d", campaign_goal: "sales", product_price: "5.00" }),
    json({ headline: "H", primary_text: "P", description: "D", cta: "Shop now", copywriter_note: "n" }), json(context), json({ ok: true }), json(evidence), json(policy)];
const version = (id) => one("select policy_assessment_id, policy_assessment_key, policy_decision, policy_acknowledgement, evidence_package_sha256, brief_data from public.campaign_brief_versions where id = $1", [id]);
const saved = (s) => one(`select (select balance from public.credit_accounts where workspace_id = $1) as balance,
  (select count(*)::int from public.campaigns where workspace_id = $1) as campaigns,
  (select count(*)::int from public.campaign_brief_versions v join public.campaigns c on c.id = v.campaign_id where c.workspace_id = $1) as versions,
  (select count(*)::int from public.brief_generation_receipts where clerk_user_id = $2) as receipts`, [s.workspace, s.actor]);
const resync = (s) => q("update public.products set synced_at = synced_at + interval '1 second' where shop_key = $1 and shopify_id = $2", [s.key, PRODUCT]);
/** A version saved before 0072: no assessment, and here with or without a package. */
async function olderVersion(s, { sha256 = null } = {}) {
  const { id: campaign } = await one("insert into public.campaigns (clerk_user_id, workspace_id, status, product_name) values ($1, $2, 'draft', 'Lamp') returning id", [s.actor, s.workspace]);
  const { id } = await one(`insert into public.campaign_brief_versions (campaign_id, clerk_user_id, attempt_number, is_selected, evidence_package_sha256, brief_data)
                            values ($1, $2, 1, true, $3, '{"schemaVersion":2}') returning id`, [campaign, s.actor, sha256]);
  return { campaign, version: id };
}

describe("the commit", () => {
  it("saves a brief with its package and assessment, and records the assessment on the version", async () => {
    const s = await shop();
    const before = await saved(s);
    const { versionId } = await run(commit(s));
    expect(await version(versionId)).toMatchObject({ policy_assessment_id: s.policy.assessment_id, policy_assessment_key: s.policy.assessment_key,
      policy_decision: "allow_with_constraints", evidence_package_sha256: s.evidence.sha256, brief_data: { policy: POLICY } });
    expect(await saved(s)).toEqual({ balance: before.balance - 1, campaigns: before.campaigns + 1, versions: before.versions + 1, receipts: before.receipts + 1 });
  });

  it("refuses a brief without a package or without an assessment, and cannot be called without naming both", async () => {
    const s = await shop();
    const before = await saved(s);
    await expect(run(commit(s, { evidence: null }))).rejects.toMatchObject({ message: "evidence_package_invalid" });
    await expect(run(commit(s, { policy: null }))).rejects.toMatchObject({ message: "policy_gate_changed", detail: "c1_assessment" });
    await expect(run(commit(s).slice(0, -1))).rejects.toMatchObject({ code: "42883" }); // undefined_function: no default
    await expect(run(commit(s).slice(0, -2))).rejects.toMatchObject({ code: "42883" });
    expect(await saved(s)).toEqual(before);
  });

  it("returns the receipt of a request that was saved, even when its assessment no longer holds", async () => {
    const s = await shop();
    const request = randomUUID();
    const receipt = await run(commit(s, { request }));
    await resync(s);
    const before = await saved(s);
    expect(await run(commit(s, { request, evidence: null, policy: null }))).toEqual(receipt);
    expect(await saved(s)).toEqual(before);
  });

  it("refuses a variation of a brief that has no package", async () => {
    const s = await shop();
    const { campaign } = await olderVersion(s);
    await q("update public.campaigns set product_description = 'd', campaign_goal = 'sales', product_price = '5.00' where id = $1", [campaign]);
    await expect(run(commit(s, { campaign }))).rejects.toMatchObject({ message: "regeneration_product_changed" });
  });

  // META_POLICY_GATE_PAUSED (0076): explicit {"paused": true} sentinel saves a brief with its package and null policy columns, and allows hook recovery.
  it("saves a brief and recovered hooks without an assessment when given the explicit paused sentinel (0076)", async () => {
    const s = await shop();
    const before = await saved(s);
    const brief = await run(commit(s, { policy: { paused: true }, context: { schemaVersion: 2 } }));
    expect(await version(brief.versionId)).toEqual({
      policy_assessment_id: null, policy_assessment_key: null, policy_decision: null, policy_acknowledgement: null,
      evidence_package_sha256: s.evidence.sha256, brief_data: { schemaVersion: 2 },
    });
    expect(await saved(s)).toEqual({ balance: before.balance - 1, campaigns: before.campaigns + 1, versions: before.versions + 1, receipts: before.receipts + 1 });
    await run(["save_recovered_hooks", s.workspace, s.actor, brief.campaignId, brief.versionId, json([{ angle: "a", hook: "h" }]), json({ omitted: [] }), json({ paused: true })]);
    expect((await version(brief.versionId)).brief_data.recovered_creative_hooks).toEqual([{ angle: "a", hook: "h" }]);
  });
});

describe("the version's policy record", () => {
  it("cannot be changed, cleared or added, and leaves the version's other columns free", async () => {
    const s = await shop();
    const { versionId } = await run(commit(s));
    const older = await olderVersion(s);
    const other = await assess(q, s, ruleset, s.evidence, { product: PRODUCT });
    const recorded = await version(versionId);
    const set = (id, change, ...params) => q(`update public.campaign_brief_versions set ${change} where id = $1`, [id, ...params]);
    for (const [id, change, ...params] of [
      [versionId, "policy_assessment_id = $2", other.assessment_id],
      [versionId, "policy_assessment_id = null"],
      [versionId, "policy_assessment_key = $2", other.assessment_key],
      [versionId, "policy_decision = 'allow'"],
      [versionId, "policy_assessment_id = null, policy_assessment_key = null, policy_decision = null"],
      [versionId, "brief_data = brief_data - 'policy'"],
      [versionId, "brief_data = jsonb_set(brief_data, '{policy,constraints}', '[]')"],
      [versionId, "brief_data = null"],
      [older.version, "policy_assessment_id = $2, policy_assessment_key = $3, policy_decision = 'allow'", other.assessment_id, other.assessment_key],
      [older.version, `brief_data = brief_data || '{"policy":{"decision":"allow"}}'`],
    ]) {
      await expect(set(id, change, ...params), change).rejects.toThrow(/version_policy_record_immutable/);
    }
    expect(await version(versionId)).toEqual(recorded);
    await set(versionId, `is_selected = false, brief_data = brief_data || '{"selectedDuration":7}'`);
    expect(await version(versionId)).toEqual({ ...recorded, brief_data: { ...recorded.brief_data, selectedDuration: 7 } });
  });

  it("is whole or absent, and only positive", async () => {
    const s = await shop();
    const { campaign } = await olderVersion(s);
    const insert = (key, decision) => q(`insert into public.campaign_brief_versions (campaign_id, clerk_user_id, attempt_number, policy_assessment_key, policy_decision)
      values ($1, $2, 2, $3, $4)`, [campaign, s.actor, key, decision]);
    for (const [key, decision] of [["k", null], [null, "allow"], ["k", "withhold"], ["k", "not_assessed"]]) {
      await expect(insert(key, decision)).rejects.toThrow(/campaign_brief_versions_policy_record/);
    }
    await expect(q("insert into public.campaign_brief_versions (campaign_id, clerk_user_id, attempt_number, policy_acknowledgement) values ($1, $2, 2, '{}')", [campaign, s.actor]))
      .rejects.toThrow(/campaign_brief_versions_policy_record/);
  });

  it("survives a save from the browser: what the browser sends as the policy, the targeting or the assessment is ignored", async () => {
    const s = await shop();
    const generated = { schemaVersion: 2, policy: POLICY, aiInsights: { targeting: { demographics: { age_min: 21 } } }, assessment: { guidance: null } };
    const { campaignId, versionId } = await run(commit(s, { context: generated }));
    const forged = { policy: { decision: "allow", constraints: [] }, aiInsights: { targeting: { demographics: { age_min: 13 } } }, assessment: { guidance: {} }, selectedDuration: 7 };
    await run(["finalize_brief_version", s.actor, campaignId, versionId, json(forged), "{}", "complete"]);
    expect((await version(versionId)).brief_data).toMatchObject({ ...generated, selectedDuration: 7 });
    expect((await one("select brief_data from public.campaigns where id = $1", [campaignId])).brief_data).toMatchObject({ ...generated, selectedDuration: 7 });

    const older = await olderVersion(s);
    await expect(run(["finalize_brief_version", s.actor, older.campaign, older.version, json(forged), "{}", "complete"])).rejects.toThrow(/version_policy_record_immutable/);
    expect((await version(older.version)).brief_data).toEqual({ schemaVersion: 2 });
    await run(["finalize_brief_version", s.actor, older.campaign, older.version, json({ selectedDuration: 7 }), "{}", "complete"]);
  });

  it("loses only the assessment's ID when compliance deletion erases the assessment", async () => {
    const s = await shop();
    const { versionId } = await run(commit(s));
    await q("update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred' where workspace_id = $1 and released_at is null", [s.workspace]);
    const { compliance_request_id: request } = await run(["record_shop_redact", s.id, s.domain, randomUUID(), fromNow(0)]);
    expect(await run(["process_unbound_shop_redact", request])).toEqual({ outcome: "completed" });
    expect(await q("select 1 from public.product_policy_assessments where shop_key = $1", [s.key])).toEqual([]);
    expect(await version(versionId)).toMatchObject({ policy_assessment_id: null, policy_assessment_key: s.policy.assessment_key, policy_decision: "allow_with_constraints", evidence_package_sha256: null });
  });
});

describe("save_recovered_hooks", () => {
  const HOOKS = [{ angle: "a", hook: "h" }];
  const EVIDENCE = { mapping: [], omitted: [] };
  const hooks = (s, brief, { policy = s.policy, actor = s.actor, workspace = s.workspace, value = HOOKS, evidence = EVIDENCE } = {}) =>
    ["save_recovered_hooks", workspace, actor, brief.campaignId, brief.versionId, json(value), json(evidence), json(policy)];
  const refuses = async (s, brief, call, expected) => {
    const before = [await version(brief.versionId), await saved(s)];
    await expect(run(call)).rejects.toMatchObject(expected);
    expect([await version(brief.versionId), await saved(s)]).toEqual(before);
  };

  it("adds the hooks to the version and changes nothing else, for a package that was sealed with its runs", async () => {
    const s = await shop();
    const pkg = JSON.parse(s.evidence.canonical);
    const canonical = canonicalJson({ ...pkg, calculated: { economics: { run_id: "r1" }, assessment: { id: "a1" } } });
    const brief = await run(commit(s, { evidence: { sha256: sha(canonical), canonical } }));
    const [recorded, before] = [await version(brief.versionId), await saved(s)];
    await run(hooks(s, brief));
    expect(await version(brief.versionId)).toEqual({ ...recorded, brief_data: { ...recorded.brief_data, recovered_creative_hooks: HOOKS, recovered_hooks_evidence: EVIDENCE } });
    expect(await saved(s)).toEqual(before);
    // An assessment of the version's own, sealed package serves as well as the draft's.
    await run(hooks(s, brief, { policy: await assess(q, s, ruleset, { sha256: sha(canonical), canonical }, { product: PRODUCT }), value: [] }));
    expect((await version(brief.versionId)).brief_data.recovered_creative_hooks).toEqual([]);
  });

  it("makes the commit's check: no assessment, a changed product, an unread answer, an expired or replaced ruleset", async () => {
    const s = await shop();
    const brief = await run(commit(s));
    const changed = (detail) => ({ message: "policy_gate_changed", detail });
    await refuses(s, brief, hooks(s, brief, { policy: null }), changed("c1_assessment"));
    const expired = await assess(q, s, ruleset, s.evidence, { product: PRODUCT, hardLimit: fromNow(-1) });
    await refuses(s, brief, hooks(s, brief, { policy: expired }), changed("c2_ruleset"));
    const another = await briefInputs(q, s, ruleset, PRODUCT + 1);
    await refuses(s, brief, hooks(s, brief, { policy: another.policy }), changed("c1_assessment"));
    await refuses(s, brief, hooks(s, brief, { policy: { ...s.policy, answer_ids: [randomUUID()] } }), changed("c5_answers"));
    await resync(s);
    await refuses(s, brief, hooks(s, brief), changed("c4_evidence"));
    const current = await assess(q, s, ruleset, s.evidence, { product: PRODUCT });
    ruleset = await approvedRuleset(q);
    await run(activate(ruleset), "policy_operator");
    await refuses(s, brief, hooks(s, brief, { policy: current }), changed("c2_ruleset"));
  });

  it("refuses a version that records no assessment, and one that is not the actor's, the campaign's or the shop's", async () => {
    const [s, other] = [await shop(), await shop()];
    const brief = await run(commit(s));
    const second = await run(commit(s));
    const older = await olderVersion(s, { sha256: s.evidence.sha256 });
    await expect(run(hooks(s, { campaignId: older.campaign, versionId: older.version }))).rejects.toThrow(/policy_brief_predates_checks/);
    await refuses(s, brief, hooks(s, { ...brief, campaignId: second.campaignId }), { message: "version_not_found" });
    await refuses(s, brief, hooks(other, brief), { message: "version_not_found" });
    await refuses(s, brief, hooks(s, brief, { actor: other.actor }), { message: "workspace_access_denied" });
    await refuses(s, brief, hooks(s, brief, { value: { hook: "h" } }), { message: "hooks_invalid" });
    await refuses(s, brief, hooks(s, brief, { value: null }), { message: "hooks_invalid" });
    await refuses(s, brief, hooks(s, brief, { evidence: null }), { message: "hooks_invalid" });
    await q("update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred' where workspace_id = $1 and released_at is null", [s.workspace]);
    await refuses(s, brief, hooks(s, brief), { message: "evidence_package_scope" });
  });

  it("is policy_gate_busy after 2 s behind a page of the shop, writes nothing, and then succeeds", async () => {
    const s = await shop();
    const brief = await run(commit(s));
    const release = await hold("select pg_advisory_xact_lock_shared(1347374921, $1)", s.key);
    const from = Date.now();
    await refuses(s, brief, hooks(s, brief), { message: "policy_gate_busy", code: "55P03" });
    expect(Date.now() - from).toBeGreaterThanOrEqual(1900);
    await release();
    await run(hooks(s, brief));
  });
});

describe("acknowledge_brief_rules", () => {
  const CHECKS = [{ rule: "no_inferiority_statements", text: "Nothing in the ad makes people feel bad about their body, looks or hygiene." }];
  const context = { schemaVersion: 2, policy: { ...POLICY, merchant_checks: CHECKS } };
  const confirm = (s, brief, actor = s.actor, workspace = s.workspace) => ["acknowledge_brief_rules", workspace, actor, brief.campaignId, brief.versionId];

  it("records the version's own rules, who confirmed them and when, once", async () => {
    const s = await shop();
    const brief = await run(commit(s, { context }));
    const recorded = await version(brief.versionId);
    expect(recorded.policy_acknowledgement).toBeNull();
    const first = await run(confirm(s, brief));
    expect(first).toEqual({ checks: CHECKS, by: s.actor, at: expect.any(String) });
    expect(await run(confirm(s, brief))).toEqual(first);
    expect(await version(brief.versionId)).toEqual({ ...recorded, policy_acknowledgement: first });
    for (const change of ["policy_acknowledgement = null", `policy_acknowledgement = '{"by":"another"}'`]) {
      await expect(q(`update public.campaign_brief_versions set ${change} where id = $1`, [brief.versionId])).rejects.toThrow(/version_policy_record_immutable/);
    }
    // Finishing the brief keeps it.
    await run(["finalize_brief_version", s.actor, brief.campaignId, brief.versionId, json({ selectedDuration: 7 }), "{}", "complete"]);
    expect((await version(brief.versionId)).policy_acknowledgement).toEqual(first);
  });

  it("is asked for again once hooks nobody has looked at are added, and not for the same hooks", async () => {
    const s = await shop();
    const brief = await run(commit(s, { context }));
    const add = (value) => run(["save_recovered_hooks", s.workspace, s.actor, brief.campaignId, brief.versionId, json(value), json({}), json(s.policy)]);
    await run(confirm(s, brief));
    await add([{ hook: "h" }]);
    expect((await version(brief.versionId)).policy_acknowledgement).toBeNull();
    const again = await run(confirm(s, brief));
    await add([{ hook: "h" }]);
    expect((await version(brief.versionId)).policy_acknowledgement).toEqual(again);
  });

  it("refuses a version with nothing to confirm, and one that is not the actor's", async () => {
    const [s, other] = [await shop(), await shop()];
    const [plain, brief] = [await run(commit(s)), await run(commit(s, { context }))];
    const older = await olderVersion(s);
    await expect(run(confirm(s, plain))).rejects.toThrow(/acknowledgement_not_needed/);
    await expect(run(confirm(s, { campaignId: older.campaign, versionId: older.version }))).rejects.toThrow(/acknowledgement_not_needed/);
    await expect(run(confirm(s, { ...brief, campaignId: plain.campaignId }))).rejects.toThrow(/version_not_found/);
    await expect(run(confirm(other, brief))).rejects.toThrow(/version_not_found/);
    await expect(run(confirm(s, brief, other.actor))).rejects.toThrow(/workspace_access_denied/);
    expect((await version(brief.versionId)).policy_acknowledgement).toBeNull();
  });
});

it("gives the application the three functions, the browser roles nothing, and nobody the trigger", async () => {
  expect(await q(`select p.proname as f, r from pg_proc p, unnest(array['anon', 'authenticated', 'service_role']) r where p.pronamespace = 'public'::regnamespace
    and p.proname in ('acknowledge_brief_rules', 'commit_brief_generation', 'save_recovered_hooks', 'guard_version_policy_record') and has_function_privilege(r, p.oid, 'execute') order by 1`))
    .toEqual(["acknowledge_brief_rules", "commit_brief_generation", "save_recovered_hooks"].map((f) => ({ f, r: "service_role" })));
});

it("cannot be reverted once a version records an assessment", async () => {
  const s = await shop();
  await run(commit(s));
  const client = await pool.connect();
  try {
    await client.query("begin");
    await expect(client.query(readFileSync(new URL("../migrations/0072_brief_policy_gate.down.sql", import.meta.url), "utf8"))).rejects.toThrow(/0072 cannot be reverted/);
  } finally {
    await client.query("rollback");
    client.release();
  }
});
