/**
 * Real Postgres tests for the owner's policy questions, answers and authorisation records (Phase 6.5, task 6.5-5): the
 * owner module with database ports that read as service_role and write only through 0067's policy_record_answer,
 * policy_revoke_answer and policy_record_authorisation, as the app does. Each test uses its own isolated test channel
 * (t_<tag>) with a ruleset derived from meta v1, registered, approved and activated in this throwaway database only. The
 * real Meta ruleset is never registered. Synthetic rows only. (supabase/tests/policy.db.test.mjs covers the functions'
 * SQL on its own; this file covers the module through them.)
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { buildEvidencePackage, parseStoredPackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { MetaEligibility } from "@/lib/meta-eligibility";
import { checkMetaEligibility, type EligibilityDeps } from "@/modules/meta-gate/eligibility";
import type { MirrorReads } from "./extension";
import {
  policyAuthorisations, policyQuestions, recordPolicyAnswer, recordPolicyAuthorisation, revokePolicyAnswer, revokePolicyAuthorisation,
  type OwnerResult, type OwnerSession, type PolicyOwnerDeps,
} from "./owner";
import { prepareRegistry } from "./registry";
import { PolicyDatabaseError, type ActiveRulesetRow, type AnswerRow, type AuthorisationRow, type PolicyOwnerRepository, type StoredAuthorisationRow } from "./repository";
import { assessProductPolicy, policyChannelReadiness, prepareLock, type PolicyGovernance, type PolicyServiceResult } from "./service";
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
const through = async <T>(work: () => Promise<T>): Promise<T> => {
  try {
    return await work();
  } catch (error) {
    const raised = error instanceof Error ? RAISED.exec(error.message)?.[1] : undefined;
    throw raised ? new PolicyDatabaseError(raised, raised) : error;
  }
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

interface TestRuleset { channel: string; path: string; content: Json; sha256: string }

/** meta v1 for an isolated test channel, fresh, registered, approved and activated in this database only. */
async function testRuleset(): Promise<TestRuleset> {
  const channel = `t_${tag()}`.slice(0, 32);
  const content = structuredClone(V1);
  content.channel = channel;
  const now = Date.now();
  const day = (days: number) => iso(now + days * DAY).slice(0, 10);
  for (const source of content.sources) source.retrieved_at = iso(now - 5 * DAY);
  content.freshness.register_next_review = day(55);
  content.freshness.register_hard_limit = day(85);
  for (const entry of content.interpretation_register) {
    if (entry.next_review) entry.next_review = day(55);
    if (entry.hard_limit) entry.hard_limit = day(85);
  }
  const text = canonicalJson(content);
  const sha256 = sha256Hex(text);
  const path = `${channel}/v1.json`;
  await operate("policy_register_ruleset", channel, 1, text, sha256, COMMIT, path, TAXONOMY_SHA, "test author");
  await operate("policy_approve_ruleset", channel, 1, sha256, "test approver", "TEST-APPROVAL-1");
  await operate("policy_activate_ruleset", channel, 1, sha256, COMMIT, "test approver", "Test limitations statement.");
  return { channel, path, content, sha256 };
}

function governanceFor(r: TestRuleset): PolicyGovernance {
  return {
    registry: prepareRegistry({ ...CHANNELS, channels: [...CHANNELS.channels, { channel: r.channel, mode: "required", ruleset: r.path, meaning: "Test channel." }] }),
    taxonomy,
    lock: prepareLock({ schema_version: 1, note: "test lock", activated: [{ channel: r.channel, version: 1, path: r.path, commit_sha: COMMIT, sha256: r.sha256 }] }),
    rulesetFile: (path) => (path === r.path ? r.content : undefined),
  };
}

// ---------------------------------------------------------------------------------------------- shop and products

const UPDATED = "2026-12-01T10:00:00.000Z";
const SYNCED = "2026-12-02T08:00:00.000Z";
const TEE = { title: "Plain cotton crew-neck tee", category_id: "aa-1-13-8", vendor: "Example Outfitters" };
const CBD = { title: "CBD tincture 500 mg", category_id: "hb-1-9-6-10", vendor: "Fictional Wellness Supply" };

async function shop() {
  const actor = `user_${tag()}`;
  const domain = `p-${tag()}.myshopify.com`;
  const bound = await q<{ result: { workspace_id: string } }>("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as result", [Math.floor(Math.random() * 9e12) + 1e12, domain, actor]);
  const [{ shop_key: shopKey }] = await q<{ shop_key: number }>("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  const session: OwnerSession = { workspaceId: bound[0].result.workspace_id, actorId: actor };
  return { session, shopKey, domain };
}
type Shop = Awaited<ReturnType<typeof shop>>;

/** A synthetic product in the mirror, and a stored Task 4 package for it (written here as the test's owner role). Again: a later sync with another title. */
async function product(s: Shop, id: number, p: { title: string; category_id: string; vendor: string }, capturedAt = iso(Date.now() - DAY)) {
  await q(`insert into public.products (shop_key, shopify_id, title, status, vendor, category_id, option_names, is_bundle, description_truncated, shopify_updated_at, synced_at)
           values ($1, $2, $3, 'active', $4, $5, '{Title}', false, false, $6, $7)
           on conflict (shop_key, shopify_id) do update set title = excluded.title`, [s.shopKey, id, p.title, p.vendor, p.category_id, UPDATED, SYNCED]);
  await q(`insert into public.product_variants (shop_key, shopify_id, product_shopify_id, title, price, selected_options, requires_components, shopify_updated_at, synced_at)
           values ($1, $2, $3, 'Default Title', 20, '[{"name":"Title","value":"Default Title"}]', false, $4, $5)
           on conflict do nothing`, [s.shopKey, id * 10 + 1, id, UPDATED, SYNCED]);
  const source: EvidenceSource = {
    workspace_id: s.session.workspaceId,
    shop: { shop_key: s.shopKey, shopify_shop_id: null, myshopify_domain: s.domain },
    product: {
      shopify_id: id, title: p.title, handle: null, status: "active", product_type: null, vendor: p.vendor, category: null, category_id: p.category_id, tags: [],
      description_excerpt: null, description_truncated: false, is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: UPDATED,
      synced_at: SYNCED, fields_version: null, online_store_url: null,
    },
    variants: [{ shopify_id: id * 10 + 1, title: "Default Title", position: 1, selected_options: [{ name: "Title", value: "Default Title" }], price: "20",
      compare_at_price: null, available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED }],
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [],
  };
  const pkg = buildEvidencePackage({ source, snapshot: null, capturedAt, merchantDescription: null, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const canonical = canonicalJson(pkg);
  await q(`insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
           values ($1, $2, $3, $4, $5, $6, $7)`, [sha256Hex(canonical), s.session.workspaceId, s.shopKey, id, pkg.schema_version, pkg.captured_at, canonical]);
  return id;
}

// --------------------------------------------------------------------------------------------------- the ports

const AUTHORISATION_COLUMNS =
  "id, supersedes, requirement_type, issuer, holder_type, holder_reference, activity_scope, product_scope, jurisdiction_scope, campaign_scope, valid_from, valid_until, state, recorded_at";

const repository: PolicyOwnerRepository = {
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
  authorisations: (shopKey) => asService<AuthorisationRow>(`select ${AUTHORISATION_COLUMNS} from public.policy_authorisation_records where shop_key = $1 order by recorded_at, id`, [shopKey]),
  authorisationHistory: (shopKey) =>
    asService<StoredAuthorisationRow>(`select ${AUTHORISATION_COLUMNS}, reference from public.policy_authorisation_records where shop_key = $1 order by recorded_at, id`, [shopKey]),
  recordExtension: (workspaceId, actorId, productId, extension) => through(() => call("policy_record_evidence_extension", workspaceId, actorId, productId, JSON.stringify(extension))),
  recordAssessment: (workspaceId, actorId, productId, assessment) => through(() => call("policy_record_assessment", workspaceId, actorId, productId, JSON.stringify(assessment))),
  recordAnswer: (workspaceId, actorId, a) => through(() => call("policy_record_answer", workspaceId, actorId, a.productId, a.questionId, a.questionVersion, [...a.factKeys],
    a.factFingerprint, a.evidencePackageSha256, JSON.stringify(a.answer), a.validUntil)),
  revokeAnswer: (workspaceId, actorId, productId, questionId) => through(() => call("policy_revoke_answer", workspaceId, actorId, productId, questionId)),
  recordAuthorisation: (workspaceId, actorId, record, supersedes) => through(() => call("policy_record_authorisation", workspaceId, actorId, JSON.stringify(record), supersedes)),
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
const depsFor = (r: TestRuleset): PolicyOwnerDeps => ({ repository, mirror, governance: async () => governanceFor(r), logger: silent });
const ok = <T>(result: OwnerResult<T>): T => {
  if (!result.ok) throw new Error(`refused: ${result.code} ${result.message}`);
  return result.value;
};
const code = (result: OwnerResult<unknown>) => (result.ok ? "ok" : result.code);

async function answer(deps: PolicyOwnerDeps, s: Shop, r: TestRuleset, productId: number, questionId: string, values: string[]) {
  const shown = ok(await policyQuestions(s.session, { productId, channel: r.channel }, deps));
  const question = shown.questions.find((x) => x.question_id === questionId)!;
  return recordPolicyAnswer(s.session, {
    productId, channel: r.channel, questionId, questionVersion: question.question_version, answer: values,
    evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: question.fact_fingerprint,
  }, deps);
}

type Assessed = Extract<PolicyServiceResult, { kind: "assessed" }>;
async function assess(deps: PolicyOwnerDeps, s: Shop, r: TestRuleset, productId: number): Promise<Assessed> {
  const result = await assessProductPolicy({ workspaceId: s.session.workspaceId, actorId: s.session.actorId, productId, channel: r.channel }, deps);
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
}

const attestation = (over: Json = {}): Json => ({
  requirement_type: "meta_authorisation_and_certification", holder_type: "advertiser_entity", holder_reference: "Synthetic Advertiser Ltd", issuer: "LegitScript",
  reference: "LS-TEST-0001", activity_scope: ["cbd"], product_scope: [], jurisdiction_scope: ["GB"], valid_from: iso(Date.now() - 30 * DAY),
  valid_until: iso(Date.now() + 200 * DAY), state: "attested", ...over,
});

// ------------------------------------------------------------------------------------------------------- tests

describe("owner answers recorded in Postgres (Phase 6.5, task 6.5-5)", () => {
  it("records, supersedes and revokes answers append-only through the 0067 functions, and each change gives the next assessment a new key", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const s = await shop();
    const tee = await product(s, 2001, TEE);
    const before = await assess(deps, s, r, tee);
    expect(before.result).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });

    const composition = ok(await answer(deps, s, r, tee, "composition_origin", ["none"]));
    const design = ok(await answer(deps, s, r, tee, "design_depiction", ["none"]));
    expect(composition).toMatchObject({ supersedes: null, valid: true, reason: null });
    const cleared = await assess(deps, s, r, tee);
    expect(cleared.result).toMatchObject({ decision: "allow", primary_reason: "clear" });

    const [stored] = await q<Json>("select * from public.policy_review_answers where id = $1", [design.id]);
    expect(stored).toMatchObject({ shop_key: s.shopKey, action: "answer", answered_by: s.session.actorId, answer: ["none"], question_version: 1 });
    const keys = (V1.questions as Json[]).find((x) => x.id === "design_depiction")!.fact_keys;
    expect(stored.fact_keys).toEqual([...keys].sort());
    // The validity never exceeds the question's 12 months from the database's own answer time, and falls short by little.
    const [bound] = await q<{ within: boolean; long: boolean }>(
      "select valid_until <= answered_at + interval '12 months' as within, valid_until > answered_at + interval '12 months' - interval '1 day' as long from public.policy_review_answers where id = $1",
      [design.id]);
    expect(bound).toEqual({ within: true, long: true });

    // Allowed now, so no question is actionable (OT-ONEOFF-01 PR C; RA-6): a changed answer is refused, nothing is written.
    const rows = async () => (await q<{ n: string }>("select count(*)::text as n from public.policy_review_answers where shop_key = $1", [s.shopKey]))[0].n;
    const count = await rows();
    const direct = (await policyQuestions(s.session, { productId: tee, channel: r.channel }, deps));
    expect(direct.ok && direct.value.not_asked).toEqual(["not_withheld"]);
    expect(code(await recordPolicyAnswer(s.session, {
      productId: tee, channel: r.channel, questionId: "design_depiction", questionVersion: 1, answer: ["political"],
      evidencePackageSha256: direct.ok ? direct.value.evidence_package_sha256 : "", factFingerprint: "0".repeat(64),
    }, deps))).toBe("policy_question_not_actionable");
    expect(await rows()).toBe(count);

    // Revocation always stands; then the question is asked again and a new answer supersedes the revocation.
    const withdrawn = ok(await revokePolicyAnswer(s.session, { productId: tee, questionId: "design_depiction" }, deps));
    expect(withdrawn.supersedes).toBe(design.id);
    const superseding = ok(await answer(deps, s, r, tee, "design_depiction", ["political"]));
    expect(superseding.supersedes).toBe(withdrawn.id);
    const changed = await assess(deps, s, r, tee);
    const revoked = ok(await revokePolicyAnswer(s.session, { productId: tee, questionId: "design_depiction" }, deps));
    expect(revoked.supersedes).toBe(superseding.id);
    expect(code(await revokePolicyAnswer(s.session, { productId: tee, questionId: "design_depiction" }, deps))).toBe("policy_answer_already_revoked");
    const after = await assess(deps, s, r, tee);
    expect(after.result).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });

    expect(new Set([before, cleared, changed, after].map((x) => x.assessment.assessment_key)).size).toBe(4);
    const chain = await q<{ action: string; supersedes: string | null }>(
      "select action, supersedes from public.policy_review_answers where shop_key = $1 and question_id = 'design_depiction' order by answered_at, id", [s.shopKey]);
    expect(chain.map((row) => [row.action, row.supersedes])).toEqual([["answer", null], ["revocation", design.id], ["answer", withdrawn.id], ["revocation", superseding.id]]);
    const [unchanged] = await q<Json>("select * from public.policy_review_answers where id = $1", [design.id]);
    expect(unchanged).toEqual(stored);
  });

  it("checks the owner and the shop in the function itself, whatever the caller does", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const a = await shop();
    const b = await shop();
    const tee = await product(a, 2001, TEE);
    await product(b, 2001, TEE);
    const shown = ok(await policyQuestions(a.session, { productId: tee, channel: r.channel }, deps));
    const question = shown.questions[0];
    const args = (workspace: string, actor: string) => [workspace, actor, tee, question.question_id, 1, question.fact_keys, question.fact_fingerprint, shown.evidence_package_sha256,
      JSON.stringify(["none"]), iso(Date.now() + 100 * DAY)];
    // Another actor on A's workspace, and B's own workspace with A's package: refused by the function.
    await expect(call("policy_record_answer", ...args(a.session.workspaceId, b.session.actorId))).rejects.toThrow(/workspace_access_denied/);
    await expect(call("policy_record_answer", ...args(b.session.workspaceId, b.session.actorId))).rejects.toThrow(/policy_package_not_found/);
    await expect(call("policy_revoke_answer", a.session.workspaceId, "user_intruder", tee, question.question_id)).rejects.toThrow(/workspace_access_denied/);
    // Through the module, B never reaches A's answers or records.
    ok(await answer(deps, a, r, tee, question.question_id, ["none"]));
    ok(await recordPolicyAuthorisation(a.session, { channel: r.channel, record: attestation(), supersedes: null }, deps));
    expect(code(await revokePolicyAnswer(b.session, { productId: tee, questionId: question.question_id }, deps))).toBe("policy_answer_not_found");
    expect(ok(await policyAuthorisations(b.session, deps)).records).toEqual([]);
    const [aRecord] = await q<{ id: string }>("select id from public.policy_authorisation_records where shop_key = $1", [a.shopKey]);
    expect(code(await revokePolicyAuthorisation(b.session, { id: aRecord.id }, deps))).toBe("policy_authorisation_not_found");
    await expect(call("policy_record_authorisation", b.session.workspaceId, b.session.actorId, JSON.stringify({ ...attestation(), state: "revoked" }), aRecord.id))
      .rejects.toThrow(/policy_authorisation_not_found/);
    // A product ID the owner's shop does not have, in a record's scope, is refused by the function.
    expect(code(await recordPolicyAuthorisation(b.session, { channel: r.channel, record: attestation({ product_scope: ["987654321"] }), supersedes: null }, deps))).toBe("product_not_found");
    const [{ n }] = await q<{ n: string }>("select count(*) as n from public.policy_review_answers where shop_key = $1", [b.shopKey]);
    expect(Number(n)).toBe(0);
    const [{ m }] = await q<{ m: string }>("select count(*) as m from public.policy_authorisation_records where shop_key = $1", [b.shopKey]);
    expect(Number(m)).toBe(0);
  });

  it("leaves service_role no direct write path to answers or records: only the functions append", async () => {
    const s = await shop();
    await expect(asService(`insert into public.policy_review_answers (shop_key, product_shopify_id, question_id, question_version, action, answered_by, supersedes)
      values ($1, 1, 'composition_origin', 1, 'revocation', 'x', gen_random_uuid())`, [s.shopKey])).rejects.toThrow(/permission denied/);
    await expect(asService(`insert into public.policy_authorisation_records (shop_key, requirement_type, holder_type, state, recorded_by)
      values ($1, 'meta_authorisation', 'meta_ad_account', 'missing', 'x')`, [s.shopKey])).rejects.toThrow(/permission denied/);
    await expect(asService("update public.policy_authorisation_records set state = 'verified' where shop_key = $1", [s.shopKey])).rejects.toThrow(/permission denied/);
    await expect(asService("delete from public.policy_review_answers where shop_key = $1", [s.shopKey])).rejects.toThrow(/permission denied/);
  });
});

describe("owner authorisation records in Postgres (Phase 6.5, task 6.5-5)", () => {
  it("records, lists and revokes an attestation through the function; it never satisfies the requirement, and each change gives a new key", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const s = await shop();
    const cbd = await product(s, 3001, CBD);
    const requirement = (x: Assessed) => x.result.assessment.requirements.find((req) => req.kind === "external_authorisation" && req.template === "meta_authorisation_and_certification");
    const before = await assess(deps, s, r, cbd);
    expect(requirement(before)).toMatchObject({ status: "required" });

    const recorded = ok(await recordPolicyAuthorisation(s.session, { channel: r.channel, record: attestation({ product_scope: [String(cbd), "hb-1-9-6"] }), supersedes: null }, deps));
    expect(recorded).toMatchObject({ state: "attested", status: "attested", satisfies_requirement: false });
    const [row] = await q<Json>("select * from public.policy_authorisation_records where id = $1", [recorded.id]);
    expect(row).toMatchObject({
      shop_key: s.shopKey, state: "attested", holder_type: "advertiser_entity", product_scope: [String(cbd), "hb-1-9-6"], jurisdiction_scope: ["GB"],
      campaign_scope: null, recorded_by: s.session.actorId, reference: "LS-TEST-0001",
    });
    const attested = await assess(deps, s, r, cbd);
    expect(requirement(attested)).toMatchObject({ status: "attested" });
    expect(attested.result.decision).toBe("withhold");

    const revoked = ok(await revokePolicyAuthorisation(s.session, { id: recorded.id }, deps));
    const [revocation] = await q<Json>("select * from public.policy_authorisation_records where id = $1", [revoked.id]);
    expect(revocation).toMatchObject({ state: "revoked", supersedes: recorded.id, requirement_type: row.requirement_type, holder_reference: row.holder_reference, product_scope: row.product_scope });
    const listed = ok(await policyAuthorisations(s.session, deps));
    expect(listed.records.map((x) => [x.state, x.current, x.status])).toEqual([["attested", false, "attested"], ["revoked", true, "revoked"]]);
    const after = await assess(deps, s, r, cbd);
    expect(requirement(after)).toMatchObject({ status: "revoked" });
    expect(after.result.decision).toBe("withhold");
    expect(new Set([before, attested, after].map((x) => x.assessment.assessment_key)).size).toBe(3);
    expect(code(await revokePolicyAuthorisation(s.session, { id: revoked.id }, deps))).toBe("policy_authorisation_already_revoked");
  });

  it("refuses 'verified' in the module, in the function and by the table's V1 check", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const s = await shop();
    expect(code(await recordPolicyAuthorisation(s.session, { channel: r.channel, record: attestation({ state: "verified" }), supersedes: null }, deps)))
      .toBe("policy_authorisation_verified_not_accepted_v1");
    await expect(call("policy_record_authorisation", s.session.workspaceId, s.session.actorId, JSON.stringify(attestation({ state: "verified" })), null))
      .rejects.toThrow(/policy_authorisation_verified_not_accepted_v1/);
    // Even the table's owner cannot store one: the no_verified_v1 check.
    await expect(q(`insert into public.policy_authorisation_records (shop_key, requirement_type, issuer, holder_type, holder_reference, reference, valid_until, state, recorded_by)
      values ($1, 'meta_authorisation', 'Meta', 'meta_ad_account', 'act_1', 'ref', now() + interval '1 day', 'verified', 'x')`, [s.shopKey])).rejects.toThrow(/no_verified_v1/);
    const [{ n }] = await q<{ n: string }>("select count(*) as n from public.policy_authorisation_records where shop_key = $1", [s.shopKey]);
    expect(Number(n)).toBe(0);
  });
});

describe("the merchant's Meta check, from the question to the reassessment (OA-5)", () => {
  /** The check with its ports on this database: the same service and owner functions the endpoint uses, for the test channel. */
  const checkPorts = (deps: PolicyOwnerDeps, s: Shop, r: TestRuleset): EligibilityDeps => ({
    readiness: () => policyChannelReadiness(r.channel, deps),
    assess: (productId, packageSha256) => assessProductPolicy({ workspaceId: s.session.workspaceId, actorId: s.session.actorId, productId, channel: r.channel, packageSha256 }, deps),
    capture: async () => { throw new Error("the evidence is stored already"); },
    questions: (productId) => policyQuestions(s.session, { productId, channel: r.channel }, deps),
    shopCountry: async () => "GB",
    rulesetContent: async () => r.content,
  });
  const eligibilityOf = async (ports: EligibilityDeps, productId: number) => {
    const result = await checkMetaEligibility(productId, ports);
    if (!result.ok) throw new Error(result.code);
    return result.eligibility;
  };
  const design = (check: MetaEligibility) => check.questions.find((x) => x.question_id === "design_depiction");
  /** Answers every question shown the way the page does: against what the check returned, nothing read again. */
  const answerAll = async (deps: PolicyOwnerDeps, s: Shop, r: TestRuleset, productId: number, check: MetaEligibility) => {
    const shown = check.questions.filter((x) => !x.ask_when && x.current.length === 0);
    for (const question of shown) {
      ok(await recordPolicyAnswer(s.session, {
        productId, channel: r.channel, questionId: question.question_id, questionVersion: question.question_version, answer: ["none"],
        evidencePackageSha256: check.evidence_package_sha256!, factFingerprint: question.fact_fingerprint,
      }, deps));
    }
    return shown.length;
  };

  it("records who answered and when, lets the brief through after the answers, and holds it again when the product changes", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const s = await shop();
    const tee = await product(s, 2001, TEE);
    const ports = checkPorts(deps, s, r);
    const first = await eligibilityOf(ports, tee);
    expect(first).toMatchObject({ outcome: "needs_answer", answers: [] });

    const started = Date.now();
    const answered = await answerAll(deps, s, r, tee, first);
    expect(answered).toBeGreaterThan(0);
    const rows = await q<{ answered_by: string; answered_at: Date }>("select answered_by, answered_at from public.policy_review_answers where shop_key = $1", [s.shopKey]);
    expect(rows).toHaveLength(answered);
    for (const row of rows) {
      expect(row.answered_by).toBe(s.session.actorId);
      expect(Math.abs(row.answered_at.getTime() - started)).toBeLessThan(60_000); // the database's own clock
    }
    const allowed = await eligibilityOf(ports, tee);
    expect(allowed).toMatchObject({ outcome: "allowed", next: null, questions: [] });
    expect(allowed.answers.map((a) => a.counts)).toEqual(rows.map(() => true));

    // The product's title changes in the store, and new evidence describes it: the answers no longer count.
    await product(s, 2001, { ...TEE, title: "Printed cotton crew-neck tee" }, iso(Date.now()));
    const changed = await eligibilityOf(ports, tee);
    expect(changed.outcome).toBe("needs_answer");
    expect(changed.questions.filter((x) => !x.ask_when).map((x) => x.note)).toEqual(rows.map(() => "Your earlier answer no longer counts, because the product has changed. Please answer again."));
    expect(changed.answers.map((a) => a.counts)).toEqual(rows.map(() => false));
    await answerAll(deps, s, r, tee, changed);
    expect((await eligibilityOf(ports, tee)).outcome).toBe("allowed");
  });

  it("asks again when an answer is withdrawn, and when the question itself has changed", async () => {
    const r = await testRuleset();
    const deps = depsFor(r);
    const s = await shop();
    const tee = await product(s, 2001, TEE);
    const ports = checkPorts(deps, s, r);
    await answerAll(deps, s, r, tee, await eligibilityOf(ports, tee));
    expect((await eligibilityOf(ports, tee)).outcome).toBe("allowed");

    ok(await revokePolicyAnswer(s.session, { productId: tee, questionId: "design_depiction" }, deps));
    const withdrawn = await eligibilityOf(ports, tee);
    expect(withdrawn.outcome).toBe("needs_answer");
    expect(design(withdrawn)).toMatchObject({ note: "You withdrew your earlier answer.", current: [] });
    // The other answer still counts, and is shown as given.
    expect(withdrawn.questions.find((x) => x.question_id === "composition_origin")).toMatchObject({ note: null, current: ["none"] });
    await answerAll(deps, s, r, tee, withdrawn);
    expect((await eligibilityOf(ports, tee)).outcome).toBe("allowed");

    // A later version of the rules changes the question, and is activated in its place.
    const content = structuredClone(r.content);
    content.version = 2;
    content.questions.find((x: Json) => x.id === "design_depiction").version = 2;
    const text = canonicalJson(content);
    const sha256 = sha256Hex(text);
    const path = `${r.channel}/v2.json`;
    await operate("policy_register_ruleset", r.channel, 2, text, sha256, COMMIT, path, TAXONOMY_SHA, "test author");
    await operate("policy_approve_ruleset", r.channel, 2, sha256, "test approver", "TEST-APPROVAL-2");
    await operate("policy_activate_ruleset", r.channel, 2, sha256, COMMIT, "test approver", "Test limitations statement.");
    const r2: TestRuleset = { channel: r.channel, path, content, sha256 };
    const lock = prepareLock({ schema_version: 1, note: "test lock", activated: [{ channel: r.channel, version: 2, path, commit_sha: COMMIT, sha256 }] });
    const later: PolicyOwnerDeps = { ...deps, governance: async () => ({ ...governanceFor(r2), lock }) };
    const asked = await eligibilityOf(checkPorts(later, s, r2), tee);
    expect(asked.outcome).toBe("needs_answer");
    expect(design(asked)).toMatchObject({ question_version: 2, note: "Your earlier answer no longer counts, because the question has changed. Please answer again." });
    await answerAll(later, s, r2, tee, asked);
    expect((await eligibilityOf(checkPorts(later, s, r2), tee)).outcome).toBe("allowed");
  });
});
