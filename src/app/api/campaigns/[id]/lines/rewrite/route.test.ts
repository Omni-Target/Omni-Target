// @vitest-environment node
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { APIConnectionTimeoutError } from "@anthropic-ai/sdk";

/**
 * "Shorter", "Warmer" and "Another try" (owner decision 2026-12-30). The route, the count, the Meta gate, the wording rules and the gateway
 * run as they are; the model answers from a script and the brief is kept in memory, with a revision for each write as Postgres gives it.
 */
type Sent = { model: string; system: unknown; messages: Array<{ content: string }> };
const model = vi.hoisted(() => ({ writes: [] as unknown[], reads: [] as unknown[], asked: [] as Sent[], read: [] as Sent[] }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class Scripted {
    messages = { create: async (body: Sent & { output_config: { format: { schema: { properties: object } } } }) => {
      const reading = "findings" in body.output_config.format.schema.properties;
      (reading ? model.read : model.asked).push(body);
      const next = (reading ? model.reads : model.writes).shift() ?? { findings: [], rewrites: [] };
      if (next instanceof Error) throw next;
      return { type: "message", role: "assistant", model: body.model, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(next) }], usage: { input_tokens: 10, output_tokens: 10 } };
    } };
  }
  return { ...actual, default: Scripted };
});
const records = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock("@/platform/ai/records", () => ({
  insertAttempt: async (row: Record<string, unknown>) => { records.rows.push({ ...row }); return String(records.rows.length - 1); },
  settleAttempt: async (id: string, outcome: string) => { records.rows[Number(id)].outcome = outcome; },
}));
const WORKSPACE = "8fe41d08-0000-4000-8000-000000000001", CAMPAIGN = "8fe41d08-0000-4000-8000-0000000000c1", VERSION = "8fe41d08-0000-4000-8000-0000000000a1", OTHER = "8fe41d08-0000-4000-8000-0000000000a2";
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: "user_test" }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));
type Row = Record<string, unknown> & { id: string; xmin: string; brief_data: Record<string, unknown> };
const db = vi.hoisted(() => ({ versions: [] as unknown[], campaign: null as unknown }));
vi.mock("@/modules/campaigns/repository", () => ({
  tenantFor: async () => ({ userId: "user_test", workspaceId: WORKSPACE }),
  getCampaign: async () => db.campaign,
  getBriefVersions: async () => structuredClone(db.versions),
  getBriefVersion: async (_: unknown, __: string, id: string) => structuredClone((db.versions as Row[]).find((one) => one.id === id) ?? null),
  changeBriefVersion: async (_: unknown, version: Row, change: object) => {
    const row = (db.versions as Row[]).find((one) => one.id === version.id);
    if (!row || row.xmin !== version.xmin) return false;
    Object.assign(row, structuredClone(change), { xmin: String(Number(row.xmin) + 1) });
    return true;
  },
}));
vi.mock("@/modules/workspaces/brand-voice", () => ({ brandVoiceFor: async () => ({ emDashesAllowed: false, avoidedWords: ["cosy"], defaultTone: null }) }));
const stored = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock("@/modules/briefs/evidence-package/repository", () => ({ loadStoredEvidencePackage: async (sha: string) => stored.load(sha), loadEvidenceSource: async () => null, storeEvidencePackage: vi.fn() }));
const policy = vi.hoisted(() => ({ result: null as unknown }));
vi.mock("@/modules/policy/service", () => ({ defaultPolicyServiceDeps: () => ({}), policyChannelReadiness: async () => ({ kind: "ready" }), assessProductPolicy: async () => policy.result }));
vi.mock("@/modules/intelligence/repository", () => ({ shopAssessmentContext: async () => ({ context: { shop_country: "US" } }) }));

import { rewritesIn } from "@/lib/line-rewrite";
import { buildEvidencePackage, type EvidenceSource, parseStoredPackage, sealEvidencePackage } from "@/modules/briefs/evidence-package/build";
import { TSHIRT_COPY as AD, TSHIRT_FACTS, TSHIRT_HOOKS, TSHIRT_TITLE } from "@/modules/creative/__fixtures__/tshirt";
import { assessed } from "@/modules/meta-gate/__fixtures__/policy";
import { STEP_CONFIG } from "@/platform/ai/models";
import { POST } from "./route";

const sealed = sealEvidencePackage(buildEvidencePackage({
  source: {
    workspace_id: WORKSPACE, shop: { shop_key: 7, shopify_shop_id: 555, myshopify_domain: "shop.myshopify.com" },
    product: { shopify_id: 1001, title: TSHIRT_TITLE, handle: null, status: "ACTIVE", product_type: "T-Shirts", vendor: null, category: null, category_id: null, tags: [], description_excerpt: TSHIRT_FACTS, description_truncated: false,
      is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: null, synced_at: "2026-12-25T00:00:00Z", fields_version: 3, online_store_url: null },
    variants: [], metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [],
  } as unknown as EvidenceSource, snapshot: null, capturedAt: "2026-12-28T00:00:00.000Z", merchantDescription: null, versions: { copySystemPrompt: "x", modelRouting: "x" },
}), { economics: null, assessment: null });
const row = (id = VERSION, data: Record<string, unknown> = {}, change: Record<string, unknown> = {}) => ({
  id, campaign_id: CAMPAIGN, xmin: "1", headline: AD.headline, primary_text: AD.primaryText, description: AD.description, copywriter_note: AD.copywriterNote, evidence_package_sha256: sealed.sha256, policy_assessment_key: "e".repeat(64),
  brief_data: { aiInsights: { creative_hooks: TSHIRT_HOOKS }, policy: { constraints: [] }, ...data }, ...change,
});
const used = (count: number) => ({ line_rewrites: { version: 1, asked: Array.from({ length: count }, (_, i) => ({ id: `r${i}` })) } });
const ask = async (change: Record<string, unknown> = {}) => {
  const response = await POST(new Request("http://localhost/", { method: "POST", body: JSON.stringify({ versionId: VERSION, field: "headline", before: AD.headline, text: AD.headline, how: "shorter", ...change }) }), { params: Promise.resolve({ id: CAMPAIGN }) });
  return { status: response.status, body: await response.json() };
};
const now = (id = VERSION) => (db.versions as Row[]).find((one) => one.id === id)!;
const counted = () => (db.versions as Row[]).flatMap((one) => rewritesIn(one.brief_data)).length;
const SHORT = "Soft, stretchy cotton";

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  Object.assign(model, { writes: [], reads: [], asked: [], read: [] }); records.rows = [];
  db.versions = [row()]; db.campaign = { id: CAMPAIGN, brand_name: "Shop", campaign_goal: "Drive Website Sales" };
  policy.result = assessed({});
  stored.load.mockReset().mockImplementation(async (sha: string) => (sha === sealed.sha256 ? parseStoredPackage(sealed.canonical) : null));
  for (const level of ["log", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("asking the writer for a line", () => {
  it("answers with words and changes nothing of the ad but the count", async () => {
    model.writes = [{ versions: [SHORT, "Soft cotton", "A soft tee"] }];
    const before = structuredClone(now()), { status, body } = await ask();
    expect([status, body.text, body.line_rewrites.asked]).toEqual([200, SHORT, [{ id: expect.any(String), field: "headline", how: "shorter", by: "user_test", at: expect.any(String) }]]);
    expect({ ...now(), xmin: "1", brief_data: { ...now().brief_data, line_rewrites: undefined } }).toEqual({ ...before, brief_data: { ...before.brief_data, line_rewrites: undefined } });
    // The writer writes, and the stronger model reads the ad with the new line in it.
    expect(records.rows.map(({ step, outcome, model_requested }) => [step, outcome, model_requested])).toEqual([["copy_retry", "ok", STEP_CONFIG.copy_retry.model], ["final_read", "ok", STEP_CONFIG.final_read.model]]);
    expect(model.asked[0].messages[0].content).toContain("clearly fewer words");
    expect(JSON.stringify(model.read[0].messages)).toContain(SHORT);
    expect(JSON.stringify(model.read[0].messages)).not.toContain(AD.headline);
  });

  it("starts from the words in the editor, and takes the first version that keeps every rule and is really shorter", async () => {
    model.writes = [{ versions: ["Waterproof cotton", "A cosy tee", `${AD.headline}, every single day of the week`, SHORT] }];
    expect((await ask({ text: "The softest cotton you can reach for today" })).body.text).toBe(SHORT);
    expect(model.asked[0].messages[0].content).toContain("The softest cotton you can reach for today");
  });

  it("gives the try back when nothing keeps the rules, and does not ask the reader", async () => {
    model.writes = [{ versions: ["Waterproof cotton", "Clinically proven cotton"] }];
    expect(await ask()).toMatchObject({ status: 422, body: { code: "nothing_fits" } });
    expect([counted(), model.read.length, records.rows[0].outcome]).toEqual([0, 0, "claims_unsupported"]);
  });

  it("never offers what the reader found in it, but takes the reader's own words where those stand", async () => {
    const finding = { line: "headline", quote: SHORT, kind: "customer_opinion", certain: "yes", why: "Nobody said this." };
    model.writes = [{ versions: [SHORT] }, { versions: [SHORT] }];
    model.reads = [{ findings: [finding], rewrites: [] }, { findings: [finding], rewrites: [{ line: "headline", text: "Lightweight cotton" }] }];
    expect(await ask()).toMatchObject({ status: 422, body: { code: "nothing_fits" } });
    expect(counted()).toBe(0);
    expect(await ask()).toMatchObject({ status: 200, body: { text: "Lightweight cotton" } });
    // What it says about another line is not this line's doing.
    model.writes = [{ versions: [SHORT] }]; model.reads = [{ findings: [{ ...finding, line: "description", quote: AD.description }], rewrites: [] }];
    expect((await ask()).body.text).toBe(SHORT);
  });

  it.each([["the writer", { writes: [new APIConnectionTimeoutError()] }], ["the reader", { writes: [{ versions: [SHORT] }], reads: [new APIConnectionTimeoutError()] }]])("gives the try back when %s does not answer", async (_, script) => {
    Object.assign(model, script);
    expect(await ask()).toMatchObject({ status: 503, body: { code: "writer_unavailable" } });
    expect(counted()).toBe(0);
  });

  it("is free three times for a brief, over all its versions, and not once more when tapped together", async () => {
    db.versions = [row(VERSION, used(1)), row(OTHER, used(1))];
    model.writes = Array.from({ length: 4 }, () => ({ versions: [SHORT] }));
    const answers = await Promise.all([ask(), ask(), ask()]);
    expect(answers.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    expect([counted(), model.asked.length]).toEqual([3, 1]);
    expect(await ask()).toMatchObject({ status: 409, body: { code: "none_left" } });
  });

  // META_POLICY_GATE_PAUSED
  it.skip("asks nobody for a product that Meta's rules do not clear now, or for a brief that was never checked", async () => {
    policy.result = assessed({ decision: "withhold" });
    expect(await ask()).toMatchObject({ status: 409, body: { code: "not_cleared" } });
    policy.result = assessed({}); db.versions = [row(VERSION, {}, { policy_assessment_key: null })];
    expect(await ask()).toMatchObject({ status: 409, body: { code: "not_cleared" } });
    expect([model.asked.length, counted()]).toEqual([0, 0]);
  });

  it("asks nobody for a line that is not there any more, that the photo asks about, or that is empty", async () => {
    expect(await ask({ before: "Something else" })).toMatchObject({ status: 409, body: { code: "text_changed" } });
    expect(await ask({ text: "  " })).toMatchObject({ status: 422, body: { code: "text_missing" } });
    expect((await ask({ how: "longer" })).status).toBe(400);
    db.versions = [row(VERSION, { corrections: { read: { doubts: [{ line: "headline", quote: AD.headline, kind: "contradicts_photo", certain: "no", why: "It may not." }] } } })];
    expect(await ask()).toMatchObject({ status: 409, body: { code: "has_question" } });
    expect(model.asked).toEqual([]);
  });

  it("rewrites one paragraph of the main text, and says that the others stay", async () => {
    const [first, second] = ["Stretchy, lightweight cotton with a soft feel.", "Stitching along the sleeves and the hem."];
    db.versions = [row(VERSION, {}, { primary_text: `${first}\n\n${second}` })];
    model.writes = [{ versions: ["Soft, stretchy cotton."] }];
    expect((await ask({ field: "primaryText", before: first, text: first })).body.text).toBe("Soft, stretchy cotton.");
    expect(model.asked[0].messages[0].content).toContain("one paragraph of the primary text");
    expect(model.asked[0].messages[0].content).toContain(`another paragraph: "${second}"`);
  });
});
