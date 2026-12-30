/**
 * Real Postgres tests of what a merchant changes on a saved brief (Phase 7): one line in their own words, and what the test may cost. The
 * real routes and repository, with the database's own commit, triggers and finalise. Only the session, the rate limit, the calculation of
 * the figures and the HTTP layer in front of Postgres are stand-ins. No model is called. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { TSHIRT_COPY, TSHIRT_FACTS, TSHIRT_HOOKS, TSHIRT_TITLE } from "@/modules/creative/__fixtures__/tshirt";
import { activeRuleset, assess, retireActiveRuleset } from "../../../supabase/tests/policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const m = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), economics: vi.fn(), assessment: vi.fn(), rewrite: vi.fn(), user: { id: "" } }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: m.from, rpc: m.rpc } }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: m.user.id }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));

vi.mock("@/modules/economics/brief-run", () => ({ economicsForBrief: m.economics }));
vi.mock("@/modules/intelligence/assessment-service", () => ({ assessmentForBrief: m.assessment }));
// Asking the writer: what is tested here is the count in the database. The gate and the writer have their own tests (lines/rewrite/route.test.ts).
vi.mock("@/platform/ai/gateway", async (original) => ({ ...await original<object>(), modelAccessConfigured: () => true }));
vi.mock("@/modules/meta-gate/gate", async (original) => ({ ...await original<object>(), passMetaGateForVersion: async () => ({ ok: true, pass: {} }), adRules: () => ({ textRules: [], minimumAge: null }) }));
vi.mock("@/lib/insights-engine", async (original) => ({ ...await original<object>(), rewriteLine: m.rewrite }));

import { POST as acknowledge } from "@/app/api/campaigns/[id]/acknowledge/route";
import { POST as changeLine } from "@/app/api/campaigns/[id]/lines/route";
import { POST as askWriter } from "@/app/api/campaigns/[id]/lines/rewrite/route";
import { PUT as save } from "@/app/api/campaigns/[id]/route";
import { POST as exportPdf } from "@/app/api/campaigns/pdf/route";
import { lineEditsIn } from "@/lib/line-edit";
import { rewritesIn } from "@/lib/line-rewrite";
import { savedBrief } from "@/lib/photo-review";
import { captureEvidencePackage } from "@/modules/briefs/evidence-package/capture";
import { finalizeBriefVersion, getBriefVersions, getCampaign, tenantFor } from "./repository";

const pool = new pg.Pool({ connectionString: url, max: 4 });
const q = async (sql: string, params: unknown[] = []) => (await pool.query(sql, params)).rows;
const param = (value: unknown) => (value !== null && typeof value === "object" ? JSON.stringify(value) : value);

/** One statement as the service role, answered in the client's shape. */
async function asService(sql: string, params: unknown[]) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query("set local role service_role");
    const { rows } = await client.query(sql, params.map(param));
    await client.query("commit");
    return { data: rows.map(({ result }) => result), error: null };
  } catch (error) {
    await client.query("rollback").catch(() => {});
    return { data: null, error };
  } finally {
    client.release();
  }
}
/** What the repositories use of the client, as the SQL it stands for. */
function from(table: string) {
  const where: string[] = [];
  const params: unknown[] = [];
  const bind = (value: unknown) => `$${params.push(value)}`;
  let columns = "*", change: Record<string, unknown> | null = null, order = "";
  const run = () => {
    const filter = where.length ? `where ${where.join(" and ")}` : "";
    if (!change) return asService(`select to_jsonb(r) as result from (select ${columns} from public.${table} ${filter} ${order}) r`, params);
    const set = Object.entries(change).map(([column, value]) => `${column} = ${bind(value)}`).join(", ");
    return asService(`with r as (update public.${table} set ${set} ${filter} returning ${columns}) select to_jsonb(r) as result from r`, params);
  };
  const query = {
    select: (wanted: string) => { columns = wanted; return query; },
    update: (values: Record<string, unknown>) => { change = values; return query; },
    eq: (column: string, value: unknown) => { where.push(`${column} = ${bind(value)}`); return query; },
    order: (column: string) => { order = `order by ${column}`; return query; },
    maybeSingle: async () => { const { data, error } = await run(); return { data: data?.[0] ?? null, error }; },
    then: (done: (value: unknown) => unknown, failed: (reason: unknown) => unknown) => run().then(done, failed),
  };
  return query;
}
async function rpc(fn: string, args: Record<string, unknown>) {
  const { data, error } = await asService(`select to_jsonb(public.${fn}(${Object.keys(args).map((name, index) => `${name} => $${index + 1}`).join(", ")})) as result`, Object.values(args));
  return { data: data?.[0] ?? null, error };
}

let ruleset: unknown;
beforeAll(async () => {
  m.from.mockImplementation(from);
  m.rpc.mockImplementation(rpc);
  ruleset = await activeRuleset(q);
});
afterAll(async () => { await retireActiveRuleset(q); await pool.end(); });

const FINDING = { line: "primaryText", quote: "Your tee meets your waistband", kind: "contradicts_photo", certain: "no", why: "The photo shows bare skin between the hem and the waistband." };
const PRODUCT = 7001;

/** A saved brief of a shop of its own, committed as the brief route commits it. The session is its creator's from then on. */
async function saved({ doubts = [], checks = [], context = {} }: { doubts?: unknown[]; checks?: string[]; context?: Record<string, unknown> } = {}) {
  const tag = randomUUID().slice(0, 13);
  const actor = `user_${tag}`;
  const domain = `pr-${tag}.myshopify.com`;
  const [{ r }] = await q("select public.bind_shop_for_install($1, $2, $3, null, 'Test shop') as r", [Math.floor(Math.random() * 9e12) + 1e12, domain, actor]);
  const workspace: string = r.workspace_id;
  const [{ shop_key: key }] = await q("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q("select public.adjust_workspace_credits($1, 5, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [workspace, randomUUID()]);
  await q(`insert into public.products (shop_key, shopify_id, title, status, product_type, description_excerpt, shopify_updated_at) values ($1, $2, $3, 'active', 'T-Shirts', $4, now())`,
    [key, PRODUCT, TSHIRT_TITLE, TSHIRT_FACTS]);
  const captured = await captureEvidencePackage({ workspaceId: workspace, userId: actor, productId: PRODUCT, snapshot: { shopKey: null, data: null }, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const [evidence] = await q("select sha256, canonical from public.brief_evidence_packages where sha256 = $1", [captured!.sha256]);
  const policy = await assess(q, { key, workspace, actor }, ruleset, evidence, { product: PRODUCT });
  const ad = TSHIRT_COPY;
  const { data, error } = await rpc("commit_brief_generation", {
    p_workspace: workspace, p_user_id: actor, p_request_id: randomUUID(), p_request_hash: `h-${tag}`, p_campaign_id: null,
    p_campaign: { product_name: TSHIRT_TITLE, product_description: "d", campaign_goal: "sales", product_price: "20.00", brand_name: "Test shop" },
    p_copy: { headline: ad.headline, primary_text: ad.primaryText, description: ad.description, cta: "Shop Now", copywriter_note: ad.copywriterNote },
    p_context: { schemaVersion: 2, productShopifyId: PRODUCT, ...context, policy: { decision: "allow_with_constraints", constraints: [], ...(checks.length ? { merchant_checks: checks.map((text, i) => ({ rule: `r${i}`, text })) } : {}) }, aiInsights: { creative_hooks: TSHIRT_HOOKS },
      corrections: { corrected: [], omitted: [], titleWords: [], read: { version: 2, photo: true, removed: [], doubts } } },
    p_response: { ok: true }, p_evidence: evidence, p_policy: policy,
  });
  if (error) throw error;
  m.user.id = actor;
  const { campaignId, versionId } = data as { campaignId: string; versionId: string };
  return { actor, workspace, campaignId, versionId };
}
type Saved = Awaited<ReturnType<typeof saved>>;

/** As the brief page reads it: the version, and the campaign's own copy beside it. */
async function read({ actor, campaignId }: Saved) {
  const tenant = await tenantFor(actor);
  const [campaign, [version]] = await Promise.all([getCampaign(tenant!, campaignId), getBriefVersions(tenant!, campaignId)]);
  return { campaign, version, ...savedBrief(campaign, version) };
}
const change = async ({ campaignId, versionId }: Saved, body: Record<string, unknown>) => {
  const response = await changeLine(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ versionId, ...body }) }), { params: Promise.resolve({ id: campaignId }) });
  return { status: response.status, body: await response.json() };
};
const put = async ({ campaignId, versionId }: Saved, briefData: Record<string, unknown>) => {
  const response = await save(new Request("http://localhost/", { method: "PUT", body: JSON.stringify({ versionId, briefData }) }), { params: Promise.resolve({ id: campaignId }) });
  return { status: response.status, body: await response.json() };
};
/** The browser sends the text it was given first, as a page left open would. */
const pdf = async ({ campaignId, versionId }: Saved, query = "?embed=1", ids: Record<string, unknown> = { campaignId, versionId }) => {
  const response = await exportPdf(new Request(`http://localhost/api/campaigns/pdf${query}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    brandName: "Test shop", productName: TSHIRT_TITLE, campaignGoal: "Sales", copy: TSHIRT_COPY, creative_hooks: TSHIRT_HOOKS, budget: { currency: "USD" }, timing: { peak_days: [] }, warnings: [], generatedAt: "2026-12-29T01:00:00.000Z", ...ids }) }));
  return { status: response.status, text: await response.text() };
};
const balance = async ({ workspace }: Saved) => (await q("select balance from public.credit_accounts where workspace_id = $1", [workspace]))[0].balance;

const HEADLINE = { field: "headline", before: TSHIRT_COPY.headline, text: "A tee you reach for first" };

describe("one line in the merchant's own words", () => {
  it("changes that line alone, on the version, on the campaign and in the export, with its record and without a credit", async () => {
    const brief = await saved(), before = await balance(brief);
    expect(await change(brief, HEADLINE)).toMatchObject({ status: 200, body: { ok: true, saved: { copy: { headline: HEADLINE.text, primaryText: TSHIRT_COPY.primaryText } } } });
    const { ad, data, campaign, version } = await read(brief);
    expect(ad).toEqual({ headline: HEADLINE.text, primaryText: TSHIRT_COPY.primaryText, description: TSHIRT_COPY.description, copywriterNote: TSHIRT_COPY.copywriterNote, hooks: TSHIRT_HOOKS });
    expect([version.headline, campaign.headline, campaign.brief_data.generatedCopy.headline]).toEqual([HEADLINE.text, HEADLINE.text, HEADLINE.text]);
    expect(lineEditsIn(data)).toEqual([{ field: "headline", before: TSHIRT_COPY.headline, after: HEADLINE.text, by: brief.actor, at: expect.any(String) }]);
    expect(await balance(brief)).toBe(before);
    const exported = await pdf(brief);
    expect([exported.status, exported.text.includes(HEADLINE.text)]).toEqual([200, true]);
  });

  it("changes an opening wherever the brief holds it", async () => {
    const brief = await saved();
    expect((await change(brief, { field: "hook_2.primary_text_hook", before: TSHIRT_HOOKS[1].primary_text_hook, text: "This one goes with everything." })).status).toBe(200);
    const { ad, data } = await read(brief);
    expect(ad.hooks.map((one) => one.primary_text_hook)).toEqual([TSHIRT_HOOKS[0].primary_text_hook, "This one goes with everything.", TSHIRT_HOOKS[2].primary_text_hook]);
    expect((data.aiInsights as { creative_hooks: unknown }).creative_hooks).toEqual(ad.hooks);
  });

  it("is held to the ad's rules, and a refused wording saves nothing", async () => {
    const brief = await saved(), before = await read(brief), { status, body } = await change(brief, { ...HEADLINE, text: "Waterproof, and made in Portugal" });
    expect([status, body.code]).toEqual([422, "wording_refused"]);
    expect(body.messages.join(" ").toLowerCase()).toContain("waterproof");
    expect((await read(brief)).version).toEqual(before.version);
  });

  it("is refused over words that are no longer there, and for a line the photo still asks about", async () => {
    const brief = await saved({ doubts: [FINDING] });
    expect(await change(brief, { ...HEADLINE, before: "Something else" })).toMatchObject({ status: 409, body: { code: "text_changed" } });
    expect(await change(brief, { field: "primaryText", before: TSHIRT_COPY.primaryText, text: "New words." })).toMatchObject({ status: 409, body: { code: "has_question" } });
    expect(await change(brief, { ...HEADLINE, text: "  " })).toMatchObject({ status: 422, body: { code: "text_missing" } });
  });

  it("is made once by two clicks, and keeps both of two changes made at the same moment", async () => {
    const brief = await saved();
    expect((await Promise.all([change(brief, HEADLINE), change(brief, HEADLINE)])).map(({ status }) => status)).toEqual([200, 200]);
    expect(lineEditsIn((await read(brief)).data)).toHaveLength(1);
    const two = await saved();
    expect((await Promise.all([change(two, HEADLINE), change(two, { field: "description", before: TSHIRT_COPY.description, text: "Soft from the first wear" })])).map(({ status }) => status)).toEqual([200, 200]);
    const { ad, data } = await read(two);
    expect([ad.headline, ad.description, lineEditsIn(data).length]).toEqual([HEADLINE.text, "Soft from the first wear", 2]);
  });

  it("stays through a later save, whatever the browser sends", async () => {
    const brief = await saved(), tenant = (await tenantFor(brief.actor))!;
    await change(brief, HEADLINE);
    await finalizeBriefVersion(tenant, brief.campaignId, brief.versionId, { selectedDuration: 7, line_edits: null }, {}, "complete");
    const { ad, data, campaign } = await read(brief);
    expect([ad.headline, campaign.headline, lineEditsIn(data).length, campaign.status]).toEqual([HEADLINE.text, HEADLINE.text, 1, "complete"]);
  });

  it("asks for a new look at Meta's points when the merchant had confirmed them for the earlier words", async () => {
    const brief = await saved({ checks: ["Nothing in the ad makes people feel bad about their body."] });
    expect((await change(brief, HEADLINE)).status).toBe(200); // not confirmed yet: that is still to come for the whole ad
    expect((await acknowledge(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ versionId: brief.versionId }) }), { params: Promise.resolve({ id: brief.campaignId }) })).status).toBe(200);
    const again = { field: "headline", before: HEADLINE.text, text: "The tee you keep" };
    expect(await change(brief, again)).toMatchObject({ status: 409, body: { code: "confirm_first" } });
    expect((await change(brief, { ...again, confirmed: true })).status).toBe(200);
    expect(lineEditsIn((await read(brief)).data).at(-1)).toMatchObject({ after: "The tee you keep", confirmed: true });
  });

  it("belongs to the brief's creator alone", async () => {
    const brief = await saved();
    await saved(); // another merchant's session from here on
    expect((await change(brief, HEADLINE)).status).toBe(404);
    m.user.id = brief.actor;
    expect((await read(brief)).ad.headline).toBe(TSHIRT_COPY.headline);
  });
});

describe("asking the writer for a line", () => {
  const ask = async ({ campaignId, versionId }: Saved) => (await askWriter(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ versionId, field: "headline", before: TSHIRT_COPY.headline, text: TSHIRT_COPY.headline, how: "warmer" }) }), { params: Promise.resolve({ id: campaignId }) })).status;

  it("is counted three times at most, when tapped together too, without a credit or a change of the ad", async () => {
    const brief = await saved(), before = await balance(brief);
    m.rewrite.mockResolvedValue("New words");
    expect((await Promise.all([ask(brief), ask(brief), ask(brief), ask(brief)])).sort()).toEqual([200, 200, 200, 409]);
    const { ad, data } = await read(brief);
    expect([rewritesIn(data).length, ad.headline, await balance(brief)]).toEqual([3, TSHIRT_COPY.headline, before]);
  });

  it("is given back when it gave nothing, and a browser can neither clear the count nor lose it by saving", async () => {
    const brief = await saved();
    m.rewrite.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("broken")).mockResolvedValue("New words");
    expect([await ask(brief), await ask(brief), await ask(brief)]).toEqual([422, 503, 200]);
    m.economics.mockResolvedValue({ run_id: "x" }); m.assessment.mockResolvedValue({ made: "x" });
    expect((await put(brief, { selectedDuration: 7, line_rewrites: { asked: [] } })).status).toBe(200);
    expect((await change(brief, HEADLINE)).status).toBe(200);
    expect(rewritesIn((await read(brief)).data)).toHaveLength(1);
  });
});

describe("what the test may cost", () => {
  it("replaces the figures on the version and on the campaign, and keeps the words", async () => {
    const brief = await saved({ context: { economics: { run_id: "first" }, assessment: { made: "first" } } });
    m.economics.mockResolvedValue({ run_id: "second" }); m.assessment.mockResolvedValue({ made: "second" });
    expect(await put(brief, { selectedDuration: 7, maxTestBudget: 140 })).toMatchObject({ status: 200, body: { economics: { run_id: "second" } } });
    expect(m.economics).toHaveBeenLastCalledWith(expect.objectContaining({ productId: PRODUCT, testDays: 7, testLimit: 140 }));
    const { data, campaign, ad } = await read(brief);
    expect(data).toMatchObject({ economics: { run_id: "second" }, assessment: { made: "second" }, selectedDuration: 7, figures_saved_at: expect.any(String) });
    expect(campaign.brief_data).toMatchObject({ economics: { run_id: "second" }, assessment: { made: "second" }, selectedDuration: 7 });
    expect(ad.headline).toBe(TSHIRT_COPY.headline);
  });

  it("refuses an amount that is none, and never takes figures from the browser", async () => {
    const brief = await saved({ context: { economics: { run_id: "first" } } });
    expect((await put(brief, { maxTestBudget: "a lot" })).status).toBe(400);
    m.economics.mockResolvedValue({ run_id: "ours" }); m.assessment.mockResolvedValue({ made: "ours" });
    await put(brief, { selectedDuration: 14, economics: { run_id: "theirs" }, figures_saved_at: "x" });
    expect((await read(brief)).data).toMatchObject({ economics: { run_id: "ours" }, figures_saved_at: expect.stringMatching(/^20/) });
  });
});
