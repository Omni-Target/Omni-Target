/**
 * Real Postgres tests of what the merchant decides about a line the photo may contradict (owner decision D24): the real routes and
 * repository, with the database's own commit, triggers and finalise. Only the session, the rate limit and the HTTP layer in
 * front of Postgres are stand-ins. The reader's finding is given: no model is called or judged here. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { TSHIRT_COPY, TSHIRT_FACTS, TSHIRT_HOOKS, TSHIRT_TITLE, WAISTBAND_SENTENCE } from "@/modules/creative/__fixtures__/tshirt";
import { activeRuleset, assess, retireActiveRuleset } from "../../../supabase/tests/policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const m = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), user: { id: "" } }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: m.from, rpc: m.rpc } }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: m.user.id }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));

import { POST as decide } from "@/app/api/campaigns/[id]/photo-review/route";
import { POST as exportPdf } from "@/app/api/campaigns/pdf/route";
import { photoReview, savedBrief, type PhotoDecisionRequest } from "@/lib/photo-review";
import { captureEvidencePackage } from "@/modules/briefs/evidence-package/capture";
import { changeBriefVersion, finalizeBriefVersion, getBriefVersion, getBriefVersions, getCampaign, tenantFor } from "./repository";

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
const OPINION = { line: "description", quote: "the tee fits true to size", kind: "customer_opinion", certain: "no", why: "It may read as a customer's words." };
const PLACE = { field: "primaryText", text: WAISTBAND_SENTENCE };
const PRODUCT = 7001;

/** A saved brief of a shop of its own, committed as the brief route commits it. The session is its creator's from then on. */
async function saved(doubts: unknown[] = [FINDING, OPINION], copy: Partial<typeof TSHIRT_COPY> = {}) {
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
  const ad = { ...TSHIRT_COPY, ...copy };
  const { data, error } = await rpc("commit_brief_generation", {
    p_workspace: workspace, p_user_id: actor, p_request_id: randomUUID(), p_request_hash: `h-${tag}`, p_campaign_id: null,
    p_campaign: { product_name: TSHIRT_TITLE, product_description: "d", campaign_goal: "sales", product_price: "20.00", brand_name: "Test shop" },
    p_copy: { headline: ad.headline, primary_text: ad.primaryText, description: ad.description, cta: "Shop Now", copywriter_note: ad.copywriterNote },
    p_context: { schemaVersion: 2, policy: { decision: "allow_with_constraints", constraints: [] }, aiInsights: { creative_hooks: TSHIRT_HOOKS },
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
  return { campaign, version, ...savedBrief(campaign, version), review: photoReview(savedBrief(campaign, version)) };
}
const answer = async ({ campaignId, versionId }: Saved, change: Partial<PhotoDecisionRequest> | Record<string, unknown> = {}) => {
  const response = await decide(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ versionId, finding: FINDING, decision: "keep", place: PLACE, text: null, ...change }) }), { params: Promise.resolve({ id: campaignId }) });
  return { status: response.status, body: await response.json() };
};
/** The browser sends the text it was given first, as a page left open would. */
const pdf = async ({ campaignId, versionId }: Saved, query = "?embed=1", ids: Record<string, unknown> = { campaignId, versionId }) => {
  const response = await exportPdf(new Request(`http://localhost/api/campaigns/pdf${query}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
    brandName: "Test shop", productName: TSHIRT_TITLE, campaignGoal: "Sales", copy: TSHIRT_COPY, creative_hooks: TSHIRT_HOOKS, budget: { currency: "USD" }, timing: { peak_days: [] }, warnings: [], generatedAt: "2026-12-29T01:00:00.000Z", ...ids }) }));
  return { status: response.status, text: await response.text() };
};
const balance = async ({ workspace }: Saved) => (await q("select balance from public.credit_accounts where workspace_id = $1", [workspace]))[0].balance;

describe("an uncertain contradiction with the photo", () => {
  it("is saved with the brief and read back as an open question; another kind of doubt is not", async () => {
    const { ad, review } = await read(await saved());
    expect(review.open).toEqual([{ findings: [FINDING], place: PLACE, choices: [] }]);
    expect(ad.primaryText).toBe(TSHIRT_COPY.primaryText);
    expect((await read(await saved([OPINION]))).review.open).toEqual([]);
  });

  it("holds back every form of the export, also when the version is not named, until it is answered", async () => {
    const brief = await saved();
    for (const query of ["?embed=1", "", "?format=pdf"]) {
      for (const ids of [undefined, { campaignId: brief.campaignId }]) {
        const { status, text } = await pdf(brief, query, ids);
        expect([status, JSON.parse(text).code]).toEqual([409, "photo_review_needed"]);
      }
    }
    expect((await answer(brief)).status).toBe(200);
    const { status, text } = await pdf(brief);
    expect(status).toBe(200);
    expect(text).toContain(WAISTBAND_SENTENCE);
  });

  it("changes nothing for a brief that has none", async () => {
    const brief = await saved([]);
    expect((await pdf(brief)).status).toBe(200);
    expect(await answer(brief)).toMatchObject({ status: 409, body: { code: "not_open" } });
  });
});

describe("the merchant's decision", () => {
  it("to keep the text is recorded, and the text, the reader's finding and the credits stay as they were", async () => {
    const brief = await saved();
    const before = { ...(await read(brief)), balance: await balance(brief) };
    expect(await answer(brief)).toMatchObject({ status: 200, body: { ok: true } });
    const { ad, data, review, campaign } = await read(brief);
    expect(ad).toEqual(before.ad);
    expect(data.corrections).toEqual(before.data.corrections);
    expect(review).toMatchObject({ open: [], decisions: [{ finding: FINDING, decision: "keep", field: "primaryText", original: WAISTBAND_SENTENCE, text: null, by: brief.actor }] });
    expect(Date.parse(review.decisions[0].at)).toBeGreaterThan(Date.now() - 60_000);
    expect(campaign.brief_data.photo_review).toEqual(data.photo_review);
    expect(await balance(brief)).toBe(before.balance);
  });

  it("to edit it changes that sentence alone, on the version, on the campaign and in the export", async () => {
    const brief = await saved();
    const text = "Your tee has a hem that hits below the natural waist.";
    const expected = TSHIRT_COPY.primaryText.replace(WAISTBAND_SENTENCE, text);
    const { status, body } = await answer(brief, { decision: "edit", text });
    expect([status, body.saved?.copy.primaryText]).toEqual([200, expected]);
    const { ad, campaign, version, review } = await read(brief);
    expect(ad).toEqual({ headline: TSHIRT_COPY.headline, primaryText: expected, description: TSHIRT_COPY.description, copywriterNote: TSHIRT_COPY.copywriterNote, hooks: TSHIRT_HOOKS });
    expect([version.cta, campaign.primary_text, campaign.brief_data.generatedCopy.primaryText]).toEqual(["Shop Now", expected, expected]);
    expect(review).toMatchObject({ open: [], decisions: [{ decision: "edit", original: WAISTBAND_SENTENCE, text }] });
    const exported = await pdf(brief);
    expect(exported.status).toBe(200);
    expect(exported.text).toContain(text);
    expect(exported.text).not.toContain(WAISTBAND_SENTENCE);
  });

  it("to edit it is held to the ad's rules, and a refused wording saves nothing", async () => {
    const brief = await saved();
    const before = await read(brief);
    const { status, body } = await answer(brief, { decision: "edit", text: "Your tee is waterproof and made in Portugal." });
    expect([status, body.code]).toEqual([422, "wording_refused"]);
    expect(body.messages.join(" ")).toContain("waterproof");
    expect((await read(brief)).version).toEqual(before.version);
  });

  it("to remove it takes out that sentence alone", async () => {
    const brief = await saved();
    expect((await answer(brief, { decision: "remove" })).status).toBe(200);
    const { ad, review } = await read(brief);
    expect(ad).toMatchObject({ headline: TSHIRT_COPY.headline, primaryText: TSHIRT_COPY.primaryText.replace(`${WAISTBAND_SENTENCE} `, ""), description: TSHIRT_COPY.description });
    expect(review).toMatchObject({ open: [], decisions: [{ decision: "remove", original: WAISTBAND_SENTENCE, text: null }] });
  });

  it("of a hook is saved, and the question stays open when its words are not in one place", async () => {
    const hook = { ...FINDING, line: "hook_2.on_screen_text", quote: "Come on, toast" };
    const lost = { ...FINDING, quote: "a belt you can see" };
    const brief = await saved([hook, lost]);
    expect((await answer(brief, { finding: hook, place: { field: hook.line, text: "Come on, toast." }, decision: "remove" })).status).toBe(200);
    const { ad, review } = await read(brief);
    expect(ad.hooks.map((one) => one.on_screen_text)).toEqual([TSHIRT_HOOKS[0].on_screen_text, "Any day now.", TSHIRT_HOOKS[2].on_screen_text]);
    expect(review.open).toMatchObject([{ findings: [lost], place: null }]);
    expect((await pdf(brief)).status).toBe(409);
    expect(await answer(brief, { finding: lost, place: PLACE, decision: "remove" })).toMatchObject({ status: 200 });
    expect((await pdf(brief)).status).toBe(200);
  });
});

describe("a decision that meets another save", () => {
  it("is made once: a second click finds it, and a different answer is refused", async () => {
    const brief = await saved();
    expect((await Promise.all([answer(brief), answer(brief)])).map(({ status }) => status)).toEqual([200, 200]);
    expect((await read(brief)).review.decisions).toHaveLength(1);
    expect(await answer(brief, { decision: "remove" })).toMatchObject({ status: 409, body: { code: "not_open" } });
  });

  it("is never overwritten by a change that was made from an earlier reading", async () => {
    const other = { ...FINDING, line: "headline", quote: "below your natural waist" };
    const brief = await saved([FINDING, other]);
    const tenant = (await tenantFor(brief.actor))!;
    const earlier = await getBriefVersion(tenant, brief.campaignId, brief.versionId);
    expect((await answer(brief)).status).toBe(200);
    const change = { headline: "H", primary_text: "P", description: "D", copywriter_note: null, brief_data: earlier.brief_data };
    expect(await changeBriefVersion(tenant, earlier, change)).toBe(false);
    expect((await read(brief)).ad.headline).toBe(TSHIRT_COPY.headline);
    // Two answers at once to two questions: both are there afterwards.
    const two = await saved([FINDING, other]);
    const place = { field: "headline", text: TSHIRT_COPY.headline };
    expect((await Promise.all([answer(two), answer(two, { finding: other, place })])).map(({ status }) => status)).toEqual([200, 200]);
    expect((await read(two)).review).toMatchObject({ open: [], decisions: [{}, {}] });
  });

  it("stays through a later finalise, whatever the browser sends", async () => {
    const brief = await saved();
    await answer(brief, { decision: "remove" });
    const tenant = (await tenantFor(brief.actor))!;
    await finalizeBriefVersion(tenant, brief.campaignId, brief.versionId, { selectedDuration: 7, photo_review: { decisions: [] } }, {}, "complete");
    const { ad, review, campaign } = await read(brief);
    expect(ad.primaryText).not.toContain(WAISTBAND_SENTENCE);
    expect([review.open, review.decisions.length, campaign.primary_text]).toEqual([[], 1, ad.primaryText]);
  });

  it("is recorded again, as what it was, when a finalise under way put the earlier record back", async () => {
    const brief = await saved();
    const [{ brief_data: earlier }] = await q("select brief_data from public.campaign_brief_versions where id = $1", [brief.versionId]);
    m.rpc.mockImplementationOnce(rpc).mockImplementationOnce(async (fn: string, args: Record<string, unknown>) => {
      expect(fn).toBe("finalize_brief_version");
      await q("update public.campaign_brief_versions set brief_data = $2 where id = $1", [brief.versionId, JSON.stringify(earlier)]);
      return rpc(fn, args);
    });
    expect((await answer(brief, { decision: "remove" })).status).toBe(200);
    const { ad, review } = await read(brief);
    expect(ad.primaryText).toBe(TSHIRT_COPY.primaryText.replace(`${WAISTBAND_SENTENCE} `, ""));
    expect(review).toMatchObject({ open: [], decisions: [{ decision: "remove", original: WAISTBAND_SENTENCE }] });
  });
});

it("nobody but its creator can decide about a brief or export it", async () => {
  const brief = await saved();
  await saved(); // another merchant's session from here on
  expect((await answer(brief)).status).toBe(404);
  expect((await pdf(brief)).status).toBe(404);
  expect((await pdf(brief, "?embed=1", {})).status).toBe(404);
  m.user.id = brief.actor;
  expect((await read(brief)).review.open).toHaveLength(1);
});
