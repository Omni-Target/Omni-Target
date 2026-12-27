/**
 * Real Postgres tests for the on-demand policy assessment service (Phase 6.5, task 6.5-4): the service's own
 * orchestration with database ports that read as service_role and write only through 0067/0068's
 * policy_record_evidence_extension and policy_record_assessment, as the app does. Each test uses its own isolated test
 * channel (t_<tag>) with a ruleset derived from meta v1, registered, approved and activated in this throwaway database
 * only, and a test registry and lock that name it. The real Meta ruleset is never registered: the one test that needs the
 * `meta` channel (the commit's check, 0071) registers the same derived content under a random version and retires it.
 * Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { applyPolicyConstraints, validatePolicyConstraints } from "@/modules/meta-gate/constraints";
import { commitPolicy, confirmPass, passMetaGate, passMetaGateForVersion, policyRecord, type GateDeps } from "@/modules/meta-gate/gate";
import { assessmentIn, recommendations } from "@/modules/meta-gate/__fixtures__/policy";
import type { AssessmentRequest } from "./contract";
import { buildPolicyEvidenceExtension, engineEvidence, type MirrorReads } from "./extension";
import { factFingerprint } from "./facts";
import { prepareRegistry } from "./registry";
import { PolicyDatabaseError, type ActiveRulesetRow, type AnswerRow, type AuthorisationRow, type PolicyRepository } from "./repository";
import { assessProductPolicy, prepareLock, recomputeAssessment, type PolicyGovernance, type PolicyServiceResult, type TimeState } from "./service";
import { prepareTaxonomy } from "./taxonomy";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 6 });
afterAll(() => pool.end());
const q = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows as T[];

/** One statement in its own transaction as `role`: service_role as the app runs, or policy_operator as the operator command does (0069). */
async function asRole<T = Record<string, unknown>>(role: "service_role" | "policy_operator", sql: string, params: unknown[] = []): Promise<T[]> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return rows as T[];
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const asService = <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => asRole<T>("service_role", sql, params);
const invoke = async <T>(role: "service_role" | "policy_operator", fn: string, args: unknown[]): Promise<T> =>
  (await asRole<{ result: T }>(role, `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args))[0].result;
/** A runtime function, as the app calls it. */
const call = async <T>(fn: string, ...args: unknown[]): Promise<T> => invoke<T>("service_role", fn, args);
/** A ruleset lifecycle function, as the operator command calls it: policy_operator alone may execute them since 0069. */
const operate = async <T>(fn: string, ...args: unknown[]): Promise<T> => invoke<T>("policy_operator", fn, args);
const RAISED = /\b(workspace_access_denied|policy_[a-z_]+)\b/;
const refused = (error: unknown) => {
  const code = error instanceof Error ? RAISED.exec(error.message)?.[1] : undefined;
  return code ? new PolicyDatabaseError(code, code) : error;
};

const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const V1 = read("rulesets/meta/v1.json") as Json;
const CHANNELS = read("rulesets/channels.json") as Json;
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
if (!taxonomy.ok) throw new Error("taxonomy");
const TAXONOMY_SHA = taxonomy.taxonomy.sha256;
const COMMIT = "c".repeat(40);
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;

// ------------------------------------------------------------------------------------------------ test rulesets

interface TestRuleset { channel: string; version: number; path: string; content: Json; sha256: string }

/** meta v1 for an isolated test channel, with source and register dates relative to now. */
function rulesetContent(channel: string, o: { sourcesAgeDays: number; registerNextReviewDays: number; registerHardLimitDays: number }): Json {
  const c = structuredClone(V1);
  c.channel = channel;
  const now = Date.now();
  const day = (days: number) => iso(now + days * DAY).slice(0, 10);
  for (const source of c.sources) source.retrieved_at = iso(now - o.sourcesAgeDays * DAY);
  c.freshness.register_next_review = day(o.registerNextReviewDays);
  c.freshness.register_hard_limit = day(o.registerHardLimitDays);
  for (const entry of c.interpretation_register) {
    if (entry.next_review) entry.next_review = day(o.registerNextReviewDays);
    if (entry.hard_limit) entry.hard_limit = day(o.registerHardLimitDays);
  }
  return c;
}

/** Registers a test ruleset in this database and takes it as far as the stage asked: draft, approved or active. */
async function testRuleset(stage: "draft" | "approved" | "active", o = { sourcesAgeDays: 5, registerNextReviewDays: 55, registerHardLimitDays: 85 },
  { channel, version } = { channel: `t_${tag()}`.slice(0, 32), version: 1 }): Promise<TestRuleset> {
  const content = { ...rulesetContent(channel, o), version };
  const text = canonicalJson(content);
  const sha256 = sha256Hex(text);
  const path = `${channel}/v${version}.json`;
  await operate("policy_register_ruleset", channel, version, text, sha256, COMMIT, path, TAXONOMY_SHA, "test author");
  if (stage !== "draft") await operate("policy_approve_ruleset", channel, version, sha256, "test approver", "TEST-APPROVAL-1");
  if (stage === "active") await operate("policy_activate_ruleset", channel, version, sha256, COMMIT, "test approver", "Test limitations statement.");
  return { channel, version, path, content, sha256 };
}

function governanceFor(rulesets: TestRuleset[], locked: TestRuleset[] = rulesets): PolicyGovernance {
  const registry = prepareRegistry({ ...CHANNELS, channels: [...CHANNELS.channels.filter((c: Json) => !rulesets.some((r) => r.channel === c.channel)), ...rulesets.map((r) => ({ channel: r.channel, mode: "required", ruleset: r.path, meaning: "Test channel." }))] });
  return {
    registry, taxonomy,
    lock: prepareLock({ schema_version: 1, note: "test lock", activated: locked.map((r) => ({ channel: r.channel, version: r.version, path: r.path, commit_sha: COMMIT, sha256: r.sha256 })) }),
    rulesetFile: (path) => rulesets.find((r) => r.path === path)?.content,
  };
}

// ---------------------------------------------------------------------------------------------- shop and products

const UPDATED = "2026-12-01T10:00:00.000Z";
const SYNCED = "2026-12-02T08:00:00.000Z";
const WINE = { title: "Tempranillo red wine 750 ml", category_id: "fb-1-1-7", vendor: "Synthetic Provisions" };
const TEE = { title: "Plain cotton crew-neck tee", category_id: "aa-1-13-8", vendor: "Example Outfitters" };

async function shop() {
  const actor = `user_${tag()}`;
  const domain = `p-${tag()}.myshopify.com`;
  const bound = await q<{ result: { workspace_id: string } }>("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as result", [Math.floor(Math.random() * 9e12) + 1e12, domain, actor]);
  const [{ shop_key: shopKey }] = await q<{ shop_key: number }>("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  return { actor, workspaceId: bound[0].result.workspace_id, shopKey, domain };
}
type Shop = Awaited<ReturnType<typeof shop>>;

/** A synthetic product in the mirror, and its stored Task 4 package for the shop's workspace. */
async function product(s: Shop, id: number, p: { title: string; category_id: string; vendor: string }) {
  await q(`insert into public.products (shop_key, shopify_id, title, status, vendor, category_id, option_names, is_bundle, description_truncated, shopify_updated_at, synced_at)
           values ($1, $2, $3, 'active', $4, $5, '{Title}', false, false, $6, $7)`, [s.shopKey, id, p.title, p.vendor, p.category_id, UPDATED, SYNCED]);
  await q(`insert into public.product_variants (shop_key, shopify_id, product_shopify_id, title, price, selected_options, requires_components, shopify_updated_at, synced_at)
           values ($1, $2, $3, 'Default Title', 20, '[{"name":"Title","value":"Default Title"}]', false, $4, $5)`, [s.shopKey, id * 10 + 1, id, UPDATED, SYNCED]);
  return { id, ...(await storePackage(s, id, p, { productSyncedAt: SYNCED, capturedAt: iso(Date.now() - DAY) })) };
}

/** A brief's stored Task 4 package for the product, as commit_brief_generation stores it (written here as the test's owner role). */
async function storePackage(s: Shop, id: number, p: { title: string; category_id: string; vendor: string }, at: { productSyncedAt: string; capturedAt: string }) {
  const source: EvidenceSource = {
    workspace_id: s.workspaceId,
    shop: { shop_key: s.shopKey, shopify_shop_id: null, myshopify_domain: s.domain },
    product: {
      shopify_id: id, title: p.title, handle: null, status: "active", product_type: null, vendor: p.vendor, category: null, category_id: p.category_id, tags: [],
      description_excerpt: null, description_truncated: false, is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: UPDATED,
      synced_at: at.productSyncedAt, fields_version: null, online_store_url: null,
    },
    variants: [{ shopify_id: id * 10 + 1, title: "Default Title", position: 1, selected_options: [{ name: "Title", value: "Default Title" }], price: "20",
      compare_at_price: null, available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED }],
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [],
  };
  const pkg = buildEvidencePackage({ source, snapshot: null, capturedAt: at.capturedAt, merchantDescription: null, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const canonical = canonicalJson(pkg);
  const sha256 = sha256Hex(canonical);
  await q(`insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
           values ($1, $2, $3, $4, $5, $6, $7)`, [sha256, s.workspaceId, s.shopKey, id, pkg.schema_version, pkg.captured_at, canonical]);
  return { sha256, pkg: parseStoredPackage(canonical) };
}

// --------------------------------------------------------------------------------------------------- the ports

const repository: PolicyRepository = {
  now: () => Date.now(),
  async ownedShop(workspaceId, actorId) {
    const rows = await asService<{ shop_key: number }>(`select s.shop_key from public.workspaces w
      join public.shop_bindings b on b.workspace_id = w.id and b.released_at is null join public.shops s on s.id = b.shop_id
      where w.id = $1 and w.owner_clerk_user_id = $2 and w.status = 'active'`, [workspaceId, actorId]);
    return rows[0] ? Number(rows[0].shop_key) : null;
  },
  async latestPackage(workspaceId, shopKey, productId) {
    const [row] = await asService<{ sha256: string; captured_at: Date; canonical: string }>(`select sha256, captured_at, canonical from public.brief_evidence_packages
      where workspace_id = $1 and shop_key = $2 and product_shopify_id = $3 order by captured_at desc, sha256 limit 1`, [workspaceId, shopKey, productId]);
    return row ? { sha256: row.sha256, captured_at: row.captured_at.toISOString(), pkg: parseStoredPackage(row.canonical) } : null;
  },
  async activeRulesets(channel) {
    const rows = await asService<ActiveRulesetRow>(`select id, channel, version, status, content, content_sha256, commit_sha, path, taxonomy_sha256
      from public.policy_rulesets where channel = $1 and status = 'active'`, [channel]);
    return rows.map((row) => ({ ...row, id: Number(row.id) }));
  },
  async oldestSourceReview(rulesetId) {
    const value = await call<string | null>("policy_ruleset_oldest_source_review", rulesetId);
    return value === null ? null : new Date(value).toISOString();
  },
  answers: (shopKey, productId) => asService<AnswerRow>(`select id, question_id, question_version, action, supersedes, fact_fingerprint, evidence_package_sha256, answer,
    answered_at, valid_until from public.policy_review_answers where shop_key = $1 and product_shopify_id = $2 order by answered_at, id`, [shopKey, productId]),
  authorisations: (shopKey) => asService<AuthorisationRow>(`select id, supersedes, requirement_type, issuer, holder_type, holder_reference, activity_scope, product_scope,
    jurisdiction_scope, campaign_scope, valid_from, valid_until, state, recorded_at from public.policy_authorisation_records where shop_key = $1 order by recorded_at, id`, [shopKey]),
  async recordExtension(workspaceId, actorId, productId, extension) {
    try {
      return await call("policy_record_evidence_extension", workspaceId, actorId, productId, JSON.stringify(extension));
    } catch (error) {
      throw refused(error);
    }
  },
  async recordAssessment(workspaceId, actorId, productId, assessment) {
    try {
      return await call("policy_record_assessment", workspaceId, actorId, productId, JSON.stringify(assessment));
    } catch (error) {
      throw refused(error);
    }
  },
};

const mirror: MirrorReads = {
  product: async (shopKey, productId) => (await asService(`select shopify_id, title, vendor, category, category_id, description_excerpt, description_truncated, is_bundle,
    combined_listing_role, option_names, shopify_updated_at, synced_at from public.products where shop_key = $1 and shopify_id = $2`, [shopKey, productId]))[0] as never ?? null,
  variants: async (shopKey, productId) => (await asService(`select shopify_id, title, selected_options, requires_components, shopify_updated_at, synced_at
    from public.product_variants where shop_key = $1 and product_shopify_id = $2 order by shopify_id`, [shopKey, productId])) as never,
  metafields: async () => [],
  metaobjects: async () => [],
};

const silent = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => silent };
const assess = (s: Shop, productId: number, channel: string, governance: PolicyGovernance, actor = s.actor, packageSha256?: string) =>
  assessProductPolicy({ workspaceId: s.workspaceId, actorId: actor, productId, channel, packageSha256 }, { repository, mirror, governance: async () => governance, logger: silent });
type Assessed = Extract<PolicyServiceResult, { kind: "assessed" }>;
const assessed = (result: PolicyServiceResult): Assessed => {
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
};
const rows = (s: Shop) => q<{ id: string; product_shopify_id: string; channel: string; decision: string; assessed_at: Date; assessment_key: string }>(
  "select id, product_shopify_id, channel, decision, assessed_at, assessment_key from public.product_policy_assessments where shop_key = $1 order by created_at, id", [s.shopKey]);

async function answer(s: Shop, p: Awaited<ReturnType<typeof product>>, r: TestRuleset, questionId: string, values: string[]) {
  const question = (r.content.questions as Array<{ id: string; version: number; fact_keys: string[] }>).find((x) => x.id === questionId)!;
  const extension = buildPolicyEvidenceExtension({
    packageSha256: p.sha256, rulesetSha256: r.sha256, taxonomy: { release: "2026-08", sha256: TAXONOMY_SHA }, shopKey: s.shopKey, named: [],
    mirror: { product: (await mirror.product(s.shopKey, p.id))!, variants: await mirror.variants(s.shopKey, p.id), metafields: [], metaobjects: [] },
  });
  const fingerprint = factFingerprint(engineEvidence(p.pkg, extension.extension), question.fact_keys);
  await call("policy_record_answer", s.workspaceId, s.actor, p.id, questionId, question.version, question.fact_keys, fingerprint, p.sha256, JSON.stringify(values), iso(Date.now() + 180 * DAY));
}

// ------------------------------------------------------------------------------------------------------- tests

describe("policy assessments recorded in Postgres", () => {
  it("records the extension and the assessment once per key, for retries and concurrent requests alike", async () => {
    const r = await testRuleset("active");
    const g = governanceFor([r]);
    const s = await shop();
    await product(s, 1001, WINE);
    const first = assessed(await assess(s, 1001, r.channel, g));
    expect(first.result).toMatchObject({ decision: "allow_with_constraints", freshness: { status: "fresh" } });
    expect(first.assessment.created).toBe(true);
    const concurrent = (await Promise.all([1, 2, 3, 4].map(() => assess(s, 1001, r.channel, g)))).map(assessed);
    expect(new Set(concurrent.map((c) => c.assessment.id))).toEqual(new Set([first.assessment.id]));
    expect(concurrent.every((c) => !c.assessment.created && c.assessment.assessed_at === first.assessment.assessed_at)).toBe(true);
    expect(await rows(s)).toHaveLength(1);
    const [extension] = await q<{ n: string }>("select count(*) as n from public.policy_evidence_extensions where shop_key = $1", [s.shopKey]);
    expect(Number(extension.n)).toBe(1);
  });

  it("refuses the same key with different results at the database, so no changed result reuses a row", async () => {
    const r = await testRuleset("active");
    const s = await shop();
    await product(s, 1001, WINE);
    const first = assessed(await assess(s, 1001, r.channel, governanceFor([r])));
    const [row] = await q<Json>("select * from public.product_policy_assessments where id = $1", [first.assessment.id]);
    const payload = { ...row, output: { ...row.output, decision: "withhold" }, assessed_at: new Date().toISOString() };
    await expect(call("policy_record_assessment", s.workspaceId, s.actor, 1001, JSON.stringify(payload))).rejects.toThrow(/policy_assessment_key_conflict/);
  });

  it("records a new assessment when inputs change and never rewrites the earlier one; each recomputes from what it stored", async () => {
    const r = await testRuleset("active");
    const g = governanceFor([r]);
    const s = await shop();
    const tee = await product(s, 2001, TEE);
    const before = assessed(await assess(s, 2001, r.channel, g));
    expect(before.result).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });
    const [earlier] = await q<Json>("select * from public.product_policy_assessments where id = $1", [before.assessment.id]);
    await answer(s, tee, r, "composition_origin", ["none"]);
    await answer(s, tee, r, "design_depiction", ["none"]);
    const after = assessed(await assess(s, 2001, r.channel, g));
    expect(after.result).toMatchObject({ decision: "allow", primary_reason: "clear" });
    expect(after.assessment.assessment_key).not.toBe(before.assessment.assessment_key);
    expect(await rows(s)).toHaveLength(2);
    const [unchanged] = await q<Json>("select * from public.product_policy_assessments where id = $1", [before.assessment.id]);
    expect(unchanged).toEqual(earlier);

    for (const id of [before.assessment.id, after.assessment.id]) {
      const [stored] = await q<{ inputs: AssessmentRequest; time_state: TimeState; output: unknown; assessed_at: Date; content: string; path: string; sha: string }>(
        `select a.inputs, a.time_state, a.output, a.assessed_at, p.content, p.path, p.content_sha256 as sha
           from public.product_policy_assessments a join public.policy_rulesets p on p.content_sha256 = a.ruleset_sha256 where a.id = $1`, [id]);
      expect(Date.parse(stored.inputs.assessed_at)).toBe(stored.assessed_at.getTime());
      const recomputed = recomputeAssessment({ inputs: stored.inputs, time_state: stored.time_state, ruleset: { path: stored.path, content: JSON.parse(stored.content), sha256: stored.sha } }, g);
      expect(JSON.parse(JSON.stringify(recomputed))).toEqual(stored.output);
    }
  });

  it("assesses products independently and keeps channels apart", async () => {
    const a = await testRuleset("active");
    const b = await testRuleset("active");
    const g = governanceFor([a, b]);
    const s = await shop();
    await product(s, 1001, WINE);
    const tee = await product(s, 2001, TEE);
    const wine = assessed(await assess(s, 1001, a.channel, g));
    await answer(s, tee, a, "composition_origin", ["none"]);
    const again = assessed(await assess(s, 1001, a.channel, g));
    expect(again.assessment).toMatchObject({ id: wine.assessment.id, created: false });
    assessed(await assess(s, 1001, b.channel, g));
    expect((await assess(s, 1001, "google", g)).kind).toBe("not_assessed");
    const recorded = await rows(s);
    expect(recorded.map((row) => row.channel).sort()).toEqual([a.channel, b.channel, "google"].sort());
    expect(recorded.every((row) => Number(row.product_shopify_id) === 1001)).toBe(true);
  });
});

describe("the commit's check of an assessment (0071, policy_gate_check)", () => {
  it("accepts what this service returned for Meta, with constraints or with answers, and refuses it once the product syncs again", async () => {
    const r = await testRuleset("active", undefined, { channel: "meta", version: Math.floor(Math.random() * 999_999) + 1 });
    try {
      const g = governanceFor([r]);
      const s = await shop();
      await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspaceId, tag()]);
      const wine = await product(s, 1001, WINE);
      const tee = await product(s, 2001, TEE);
      await answer(s, tee, r, "composition_origin", ["none"]);
      await answer(s, tee, r, "design_depiction", ["none"]);
      const commit = (p: typeof wine, a: Assessed) => {
        const pkg = sealEvidencePackage(p.pkg, { economics: null, assessment: null });
        const policy = { assessment_id: a.assessment.id, assessment_key: a.assessment.assessment_key, constraints: a.result.assessment.constraints, ...a.inputs };
        return call<{ campaignId: string }>("commit_brief_generation", s.workspaceId, s.actor, randomUUID(), "h", null, JSON.stringify({ product_name: "P" }), JSON.stringify({ headline: "H" }),
          JSON.stringify({}), JSON.stringify({}), JSON.stringify({ sha256: pkg.sha256, canonical: pkg.canonical }), JSON.stringify(policy));
      };
      const restricted = assessed(await assess(s, 1001, "meta", g));
      const clear = assessed(await assess(s, 2001, "meta", g));
      expect([restricted.result.decision, clear.result.decision, clear.inputs.answer_ids.length]).toEqual(["allow_with_constraints", "allow", 2]);
      expect((await commit(wine, restricted)).campaignId).toBeTruthy();
      expect((await commit(tee, clear)).campaignId).toBeTruthy();
      await expect(commit(wine, clear)).rejects.toMatchObject({ message: "policy_gate_changed", detail: "c1_assessment" });
      await q("update public.products set synced_at = now() where shop_key = $1 and shopify_id = 2001", [s.shopKey]);
      await expect(commit(tee, clear)).rejects.toMatchObject({ message: "policy_gate_changed", detail: "c4_evidence" });
    } finally {
      await operate("policy_retire_ruleset", r.channel, r.version, r.sha256, "test approver");
    }
  });
});

describe("the brief gate over this service and the database (OT-ONEOFF-01, PR F; 0070 to 0072)", () => {
  it("takes a brief from its draft to a saved version and its recovered hooks, and stops all of it once the product syncs again", async () => {
    const r = await testRuleset("active", undefined, { channel: "meta", version: Math.floor(Math.random() * 999_999) + 1 });
    try {
      const g = governanceFor([r]);
      const s = await shop();
      await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [s.workspaceId, tag()]);
      const wine = await product(s, 1001, WINE);
      const draft = { ...wine.pkg, captured_at: iso(Date.now()) };
      const deps: GateDeps = {
        readiness: async () => ({ kind: "ready" }) as Awaited<ReturnType<GateDeps["readiness"]>>,
        assess: (productId, sha) => assess(s, productId, "meta", g, s.actor, sha),
        store: async (pkg) => {
          const { sha256, canonical } = sealEvidencePackage(pkg, { economics: null, assessment: null });
          return call<{ sha256: string }>("store_evidence_package", s.workspaceId, s.actor, pkg.product.shopify_id, JSON.stringify({ sha256, canonical }));
        },
        shopCountry: async () => "GB",
      };
      const gate = await passMetaGate({ draft, rebuild: null }, deps);
      if (!gate.ok) throw new Error(JSON.stringify(gate.refusal));
      const { constraints } = gate.pass.policy.result.assessment;
      const original = recommendations([16, 65]);
      const applied = applyPolicyConstraints({ constraints, targetCountry: "GB", recommendations: original, assessment: assessmentIn("GB", ["Leeds:GB", "Oslo:NO"]) });
      if (!applied.ok) throw new Error(applied.code);
      const confirmed = await confirmPass(gate.pass, { productId: 1001, targetCountry: "GB" }, deps);
      if (!confirmed.ok) throw new Error(JSON.stringify(confirmed.refusal));
      const context = { aiInsights: applied.recommendations, assessment: applied.assessment, policy: policyRecord(confirmed.pass, applied.changes) };
      expect(validatePolicyConstraints({ constraints, targetCountry: "GB", original, saved: context })).toEqual([]);
      const sealed = sealEvidencePackage(gate.draft, { economics: null, assessment: null });
      const commit = () => call<{ campaignId: string; versionId: string }>("commit_brief_generation", s.workspaceId, s.actor, randomUUID(), "h", null, JSON.stringify({ product_name: "P", platform: "meta" }),
        JSON.stringify({ headline: "H" }), JSON.stringify(context), JSON.stringify({}), JSON.stringify({ sha256: sealed.sha256, canonical: sealed.canonical }), JSON.stringify(commitPolicy(confirmed.pass)));
      const { campaignId, versionId } = await commit();

      const version = async () => (await q<Json>("select * from public.campaign_brief_versions where id = $1", [versionId]))[0];
      const row = await version();
      expect(row).toMatchObject({ policy_assessment_id: confirmed.pass.policy.assessment.id, policy_assessment_key: confirmed.pass.policy.assessment.assessment_key, policy_decision: "allow_with_constraints" });
      expect(row.brief_data.policy).toEqual(JSON.parse(JSON.stringify(context.policy)));
      // The real v1 alcohol limits: Norway is excluded, and the minimum age is at least 18.
      expect(row.brief_data.policy.location_scope).toMatchObject({ mode: "all_except", countries: expect.arrayContaining(["NO"]) });
      expect(row.brief_data.assessment.guidance.geography.cities.map((c: Json) => c.name)).toEqual(["Leeds"]);
      expect(row.brief_data.aiInsights.targeting.age_min).toBeGreaterThanOrEqual(18);

      const again = () => passMetaGateForVersion({
        productId: 1001, packageSha256: row.evidence_package_sha256, shopKey: s.shopKey, policyAssessmentKey: row.policy_assessment_key, policy: row.brief_data.policy,
      }, deps);
      const hooksGate = await again();
      if (!hooksGate.ok) throw new Error(JSON.stringify(hooksGate.refusal));
      const save = () => call("save_recovered_hooks", s.workspaceId, s.actor, campaignId, versionId, JSON.stringify([{ angle: "A" }]), JSON.stringify({ omitted: [] }), JSON.stringify(commitPolicy(hooksGate.pass)));
      await save();
      expect((await version()).brief_data).toMatchObject({ recovered_creative_hooks: [{ angle: "A" }], recovered_hooks_evidence: { omitted: [] } });

      await q("update public.products set synced_at = now() where shop_key = $1 and shopify_id = 1001", [s.shopKey]);
      expect(await passMetaGate({ draft, rebuild: null }, deps)).toMatchObject({ ok: false, refusal: { code: "product_changed_since_brief" } });
      expect(await again()).toMatchObject({ ok: false, refusal: { code: "product_changed_since_brief" } });
      expect(await confirmPass(gate.pass, { productId: 1001, targetCountry: "GB" }, deps)).toMatchObject({ ok: false, refusal: { code: "policy_changed_during_generation" } });
      await expect(commit()).rejects.toMatchObject({ message: "policy_gate_changed", detail: "c4_evidence" });
      await expect(save()).rejects.toMatchObject({ message: "policy_gate_changed", detail: "c4_evidence" });
    } finally {
      await operate("policy_retire_ruleset", r.channel, r.version, r.sha256, "test approver");
    }
  });
});

describe("freshness at the database", () => {
  it("assesses review_due with a positive decision, and a no-change source review restores fresh", async () => {
    const r = await testRuleset("active", { sourcesAgeDays: 70, registerNextReviewDays: 55, registerHardLimitDays: 85 });
    const g = governanceFor([r]);
    const s = await shop();
    await product(s, 1001, WINE);
    const due = assessed(await assess(s, 1001, r.channel, g));
    expect(due.result).toMatchObject({ decision: "allow_with_constraints", freshness: { status: "review_due" } });
    const sources = (r.content.sources as Array<{ id: string }>).map((source) => ({ source_id: source.id, version_label: "unchanged", retrieved_at: iso(Date.now() - 3_600_000) }));
    await operate("policy_record_ruleset_review", r.channel, 1, r.sha256, "test reviewer", "test approver", "TEST-REVIEW-1", JSON.stringify(sources), "no_change");
    const fresh = assessed(await assess(s, 1001, r.channel, g));
    expect(fresh.result.freshness.status).toBe("fresh");
    expect(fresh.assessment.assessment_key).not.toBe(due.assessment.assessment_key);
    expect(fresh.assessment.provenance.ruleset?.sha256).toBe(r.sha256);
  });

  it("records a stale assessment as withhold with its restrictions, and the stale code", async () => {
    const r = await testRuleset("active", { sourcesAgeDays: 5, registerNextReviewDays: -10, registerHardLimitDays: -1 });
    const s = await shop();
    await product(s, 1001, WINE);
    const stale = assessed(await assess(s, 1001, r.channel, governanceFor([r])));
    expect(stale.result).toMatchObject({ decision: "withhold", route_code: "policy_ruleset_stale", freshness: { status: "stale" } });
    expect(stale.result.assessment.constraint_rules).toContain("alc.restricted");
    expect(stale).toMatchObject({ ruleset_stale: true, stale_code: "policy_ruleset_stale" });
    const [row] = await q<{ ruleset_freshness: string; decision: string; constraints: unknown[] }>(
      "select ruleset_freshness, decision, constraints from public.product_policy_assessments where id = $1", [stale.assessment.id]);
    expect(row).toMatchObject({ ruleset_freshness: "stale", decision: "withhold" });
    expect(row.constraints.length).toBeGreaterThan(0);
  });
});

describe("evidence consistency at the database (restricted: no rebuild before the brief-route gate, A1)", () => {
  it("refuses a product synced after its stored package and stores nothing; service_role cannot store a package; a later brief's package assesses", async () => {
    const r = await testRuleset("active");
    const g = governanceFor([r]);
    const s = await shop();
    await product(s, 1001, WINE);
    const resynced = "2026-12-03T08:00:00.000Z";
    await q("update public.products set synced_at = $3 where shop_key = $1 and shopify_id = $2", [s.shopKey, 1001, resynced]);
    expect(await assess(s, 1001, r.channel, g)).toEqual({ kind: "refused", channel: r.channel, code: "policy_unavailable", problems: ["evidence_inconsistent", "product synced_at"] });
    const counts = async () => (await q<{ packages: string; extensions: string }>(`select
        (select count(*) from public.brief_evidence_packages where shop_key = $1) as packages,
        (select count(*) from public.policy_evidence_extensions where shop_key = $1) as extensions`, [s.shopKey]))[0];
    expect(await counts()).toEqual({ packages: "1", extensions: "0" });
    expect(await rows(s)).toEqual([]);
    // Why the service cannot rebuild: the role it runs as may only read the package table (0066).
    await expect(asService("insert into public.brief_evidence_packages (sha256) values ('0')")).rejects.toThrow(/permission denied/);

    const later = await storePackage(s, 1001, WINE, { productSyncedAt: resynced, capturedAt: iso(Date.now()) });
    const result = assessed(await assess(s, 1001, r.channel, g));
    expect(result.assessment.provenance.evidence_package_sha256).toBe(later.sha256);
    expect(await counts()).toEqual({ packages: "2", extensions: "1" });
  });
});

describe("refusals at the database", () => {
  it("refuses a channel with no active ruleset (none, a draft or an approved one) and one the lock does not name, recording nothing", async () => {
    const draft = await testRuleset("draft");
    const approved = await testRuleset("approved");
    const unlocked = await testRuleset("active");
    const g = governanceFor([draft, approved, unlocked], [draft, approved]);
    const s = await shop();
    await product(s, 1001, WINE);
    expect(await assess(s, 1001, draft.channel, g)).toMatchObject({ kind: "refused", code: "policy_ruleset_missing" });
    expect(await assess(s, 1001, approved.channel, g)).toMatchObject({ kind: "refused", code: "policy_ruleset_missing" });
    expect(await assess(s, 1001, unlocked.channel, g)).toMatchObject({ kind: "refused", code: "policy_ruleset_invalid" });
    expect(await assess(s, 1001, "snapchat", g)).toMatchObject({ kind: "refused", code: "policy_channel_unknown" });
    expect(await rows(s)).toEqual([]);
  });

  it("records not_assessed for an unsupported channel once per key", async () => {
    const s = await shop();
    await product(s, 1001, WINE);
    const g = governanceFor([]);
    const first = await assess(s, 1001, "pinterest", g);
    const again = await assess(s, 1001, "pinterest", g);
    expect(first).toMatchObject({ kind: "not_assessed", assessment: { created: true } });
    expect(again).toMatchObject({ kind: "not_assessed", assessment: { created: false } });
    const [row] = await q<Json>("select * from public.product_policy_assessments where shop_key = $1", [s.shopKey]);
    expect(row).toMatchObject({ channel: "pinterest", channel_mode: "unsupported_v1", decision: "not_assessed", coverage: "not_assessed", extension_sha256: null, ruleset_sha256: null });
  });

  it("gives another workspace's owner product_not_found, and the database refuses the write for them too", async () => {
    const r = await testRuleset("active");
    const g = governanceFor([r]);
    const owner = await shop();
    const other = await shop();
    await product(owner, 1001, WINE);
    expect(await assess(owner, 1001, r.channel, g, other.actor)).toMatchObject({ kind: "refused", code: "product_not_found" });
    expect(await assess({ ...other }, 1001, r.channel, g)).toMatchObject({ kind: "refused", code: "product_not_found" });
    await expect(call("policy_record_assessment", owner.workspaceId, other.actor, 1001, JSON.stringify({}))).rejects.toThrow(/workspace_access_denied/);
    expect(await rows(owner)).toEqual([]);
  });
});
