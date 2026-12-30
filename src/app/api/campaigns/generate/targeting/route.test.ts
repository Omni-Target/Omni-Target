// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIConnectionTimeoutError } from "@anthropic-ai/sdk";

/**
 * Hooks recovery under fault injection (Phase 6, task 3). The route, the gateway and the hook validator run as they
 * are; the model answers from a script, generation records and the save are captured. Recovery is credit-free, and
 * every failure is still coded with `charged: false` and the request ID. The Meta gate runs as it is too (OT-ONEOFF-01), over
 * a scripted policy service.
 */
type Sent = { body: Record<string, unknown>; options: Record<string, unknown> };
// The final read is answered apart from the script, with nothing found unless a test sets `read`, and is kept apart in `reads`
// and by `trail`: most tests here are about what is written. "The final read", below, is about the read.
const model = vi.hoisted(() => ({ script: [] as unknown[], calls: [] as Sent[], reads: [] as Sent[], read: null as unknown }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class Scripted {
    messages = {
      create: async (body: Record<string, unknown>, options: Record<string, unknown>) => {
        const reading = "findings" in (body as { output_config: { format: { schema: { properties: object } } } }).output_config.format.schema.properties;
        (reading ? model.reads : model.calls).push({ body, options });
        const nothingFound = { type: "message", role: "assistant", content: [{ type: "text", text: '{"findings":[],"rewrites":[]}' }], stop_reason: "end_turn", usage: { input_tokens: 0, output_tokens: 0 } };
        const next = reading ? model.read ?? nothingFound : model.script.shift();
        if (!next) throw new Error("no scripted answer");
        if (next instanceof Error) throw next;
        return next;
      },
    };
  }
  return { ...actual, default: Scripted };
});
const records = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock("@/platform/ai/records", () => ({
  insertAttempt: async (row: Record<string, unknown>) => { records.rows.push({ ...row }); return `record-${records.rows.length}`; },
  settleAttempt: async (id: string | null, outcome: string) => {
    const row = records.rows[Number(String(id).replace("record-", "")) - 1];
    if (row && row.outcome === "ok") row.outcome = outcome;
  },
}));
const save = vi.hoisted(() => vi.fn());
const WORKSPACE = "8fe41d08-0000-4000-8000-000000000001";
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: "user_test" }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));
vi.mock("@/modules/campaigns/repository", () => ({
  tenantFor: async () => ({ userId: "user_test", workspaceId: WORKSPACE }),
  getCampaign: async () => campaign.row,
  getBriefVersions: async () => versions.list,
  saveRecoveredCreativeHooks: save,
}));
const versions = vi.hoisted(() => ({ list: [] as Record<string, unknown>[] }));
const campaign = vi.hoisted(() => ({ row: {} as Record<string, unknown> }));
const brand = vi.hoisted(() => ({ voice: vi.fn<(workspace: string) => Promise<unknown>>() }));
vi.mock("@/modules/workspaces/brand-voice", () => ({ brandVoiceFor: brand.voice }));
vi.mock("@/modules/insights/read", () => ({
  // The pre-task-4 read, kept so the same tests can be run against the earlier route.
  loadStoreSnapshot: async () => snapshot,
  loadStoreInsights: async () => ({ connected: true, shopDomain: "kasa.myshopify.com", shopKey: 7, data: snapshot, computedAt: null, grantedScopes: [] }),
}));
const stored = vi.hoisted(() => ({ load: vi.fn() }));
// The mirror as it is now: offers and policies are read from it (task 6).
const mirror = vi.hoisted(() => ({ source: vi.fn() }));
vi.mock("@/modules/briefs/evidence-package/repository", () => ({
  loadStoredEvidencePackage: async (sha: string) => stored.load(sha),
  loadEvidenceSource: async (...args: unknown[]) => mirror.source(...args),
  storeEvidencePackage: vi.fn(),
}));
const policy = vi.hoisted(() => ({
  readiness: { kind: "ready" } as unknown, results: [] as unknown[], assessments: [] as Array<Record<string, unknown> & { modelCalls: number }>, home: "NG" as string | null,
}));
vi.mock("@/modules/policy/service", () => ({
  defaultPolicyServiceDeps: () => ({}),
  policyChannelReadiness: async () => policy.readiness,
  assessProductPolicy: async (input: Record<string, unknown>) => {
    policy.assessments.push({ ...input, modelCalls: model.calls.length });
    return policy.results.length > 1 ? policy.results.shift() : policy.results[0];
  },
}));
vi.mock("@/modules/intelligence/repository", () => ({ shopAssessmentContext: async () => ({ context: { shop_country: policy.home } }) }));

import { POST } from "./route";
import { STEP_CONFIG } from "@/platform/ai/models";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { assessed, excluded, minAge, recommendations, textRule } from "@/modules/meta-gate/__fixtures__/policy";

const PRODUCT = "Ego Pants (Noir)";
const snapshot = {
  store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
  orders: {
    total_revenue: 30000, order_count: 3, average_order_value: 10000,
    top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
    peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0, revenue_last_30_days: 30000, orders_last_30_days: 3,
  },
  products: [{
    id: "pants-1", name: PRODUCT, revenue: 30000, units_sold: 3, in_stock: true, price: 10000, collection: "Pants", image_url: "",
    should_advertise: true, description: "Wide-leg linen pants with hand-beaded cowrie details.", tags: ["linen"], product_type: "Pants",
    has_partial_stock: false, in_stock_variant_count: 1, total_variant_count: 1,
  }],
  customers: { total_count: 3, new_count: 3, returning_count: 0 },
  generated_at: "2026-09-26T00:00:00.000Z",
};
const HOOKS = [
  { angle: "Problem / Friction", visual_cue: "Open on the wide-leg cut in motion.", on_screen_text: "Room in every step.", primary_text_hook: `See how the wide-leg cut moves on ${PRODUCT}.` },
  { angle: "Material / Craftsmanship", visual_cue: "Macro shot of the hand-beaded cowrie details.", on_screen_text: "Hand-beaded cowrie details.", primary_text_hook: "A closer view of the hand-beaded cowrie details." },
  { angle: "Identity / Status", visual_cue: "Style the pants with two different tops.", on_screen_text: "One pair. Two looks.", primary_text_hook: `Build a look around ${PRODUCT}.` },
];
/** What a saved brief records of its product: allowed to be advertised, unless a test says otherwise. ILLUSTRATIVE figures. */
const DECIDED = {
  economics: { version: 1, status: "computed", currency: "NGN", verdict: "PILOT", reasons: [], notes: [], confidence: { economics: "low", acquisition: "unproven", overall: "low", why: [] },
    unit: { contribution: 4004, break_even_cpa: 4004, target_cpa: 3007 }, lines: [], budget: { status: "recommended", kind: "pilot", test_budget: 42098, daily_budget: 3019, test_days: 14, binding: "policy" } },
  assessment: { version: 1, status: "assessed", verdict: "PILOT", market: null, readiness: { status: "READY", holds_budget: false, explanation: "Ready to advertise: every check passes.", checks: [] }, guidance: { given: true } },
};
const usage = { input_tokens: 45, output_tokens: 110, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const text = (value: string, stop_reason = "end_turn") => ({
  id: "msg", type: "message", role: "assistant", model: STEP_CONFIG.hooks_recovery.model, stop_reason, stop_sequence: null, usage,
  content: [{ type: "text", text: value, citations: null }],
});
const hooks = (creative_hooks: unknown[], stop_reason = "end_turn") => text(JSON.stringify({ creative_hooks }), stop_reason);

/** The answer to the one correction: the new text of each field, by its ID. */
const corrected = (fields: Record<string, string>) => text(JSON.stringify({ corrections: Object.entries(fields).map(([id, value]) => ({ id, keep: "no", quote: "", text: value })) }));

const SIBLING = "Sahara Crop Top";
function packageFor(workspace: string) {
  const source = {
    workspace_id: workspace,
    shop: { shop_key: 7, shopify_shop_id: 555, myshopify_domain: "kasa.myshopify.com" },
    product: {
      shopify_id: 1001, title: PRODUCT, handle: null, status: "ACTIVE", product_type: "Pants", vendor: null, category: null, category_id: null,
      tags: ["linen"], description_excerpt: "Wide-leg linen pants with hand-beaded cowrie details.", description_truncated: false,
      is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: null, synced_at: "2026-09-25T00:00:00Z",
      fields_version: 3, online_store_url: null,
    },
    variants: [], metafields: [], metaobjects: [],
    settings: null, context: null, sibling_titles: [SIBLING],
  };
  const draft = buildEvidencePackage({
    source: source as unknown as EvidenceSource, snapshot: null, capturedAt: "2026-10-01T00:00:00.000Z",
    merchantDescription: null, versions: { copySystemPrompt: "sha256:x", modelRouting: "x" },
  });
  return sealEvidencePackage(draft, { economics: null, assessment: null });
}

const CONSTRAINTS = [minAge(18), excluded("NO")];
/** The saved version, as the commit writes it since migration 0072. */
const versionOf = (sha: string | null, briefData: Record<string, unknown> = {}, change: Record<string, unknown> = {}) => ({
  id: "v-1", evidence_package_sha256: sha, policy_assessment_key: "e".repeat(64),
  brief_data: { ...DECIDED, evidencePackage: { sha256: sha }, aiInsights: recommendations([18, 44]), policy: { constraints: CONSTRAINTS }, ...briefData }, ...change,
});

async function recover(script: unknown[], extra: Record<string, unknown> = {}) {
  model.script = [...script];
  const response = await POST(new Request("http://test.invalid/api/campaigns/generate/targeting", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productName: PRODUCT, campaignId: "c-1", versionId: "v-1", ...extra }),
  }));
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}
const trail = () => records.rows.filter((row) => row.step !== "final_read").map((row) => [row.step, row.attempt, row.outcome]);

function expectCoded(result: { status: number; body: Record<string, unknown> }, code: string, status: number) {
  expect(result.status).toBe(status);
  expect(result.body).toMatchObject({ code, charged: false });
  expect(result.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(result.body.error).toBe(result.body.message);
  expect(save).not.toHaveBeenCalled();
}

beforeEach(() => {
  Object.assign(model, { reads: [], read: null });
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  model.calls = [];
  records.rows = [];
  save.mockReset().mockResolvedValue(undefined);
  const sealed = packageFor(WORKSPACE);
  versions.list = [versionOf(sealed.sha256)];
  Object.assign(policy, { readiness: { kind: "ready" }, results: [assessed({ constraints: CONSTRAINTS })], assessments: [], home: "NG" });
  campaign.row = { id: "c-1", product_name: PRODUCT, product_description: "Wide-leg linen pants with hand-beaded cowrie details.", product_price: "10000" };
  stored.load.mockReset().mockImplementation(async (sha: string) => (sha === sealed.sha256 ? parseStoredPackage(sealed.canonical) : null));
  mirror.source.mockReset().mockResolvedValue(null);
  brand.voice.mockReset().mockResolvedValue({ emDashesAllowed: false, avoidedWords: [], defaultTone: null });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("hooks recovery", () => {
  it("saves three usable hooks and records the attempt against the workspace", async () => {
    const result = await recover([hooks(HOOKS)]);
    expect(result.status).toBe(200);
    expect(result.body.creative_hooks).toHaveLength(3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(trail()).toEqual([["hooks_recovery", 1, "ok"]]);
    expect(records.rows[0]).toMatchObject({ workspace_id: WORKSPACE, user_id: "user_test", model_requested: STEP_CONFIG.hooks_recovery.model });
    expect(model.calls[0].options).toEqual({ timeout: STEP_CONFIG.hooks_recovery.timeoutMs, maxRetries: 0 });
    expect(model.calls[0].body).toMatchObject({ output_config: { format: { type: "json_schema" } } });
    expect(model.calls[0].body).not.toHaveProperty("tools");
  });

  it("the final read sees the hooks once: what it is certain of is left out and recorded, and without it nothing is saved", async () => {
    model.read = text(JSON.stringify({ findings: [{ line: "hook_1.on_screen_text", quote: HOOKS[0].on_screen_text, kind: "customer_opinion", certain: "yes", why: "Nobody said this." }], rewrites: [] }));
    expect((await recover([hooks(HOOKS)])).body.creative_hooks).toEqual(HOOKS.slice(1));
    expect(model.reads).toHaveLength(1);
    expect(save.mock.calls[0][4]).toMatchObject({ read: { removed: [{ field: "hook_1.on_screen_text" }], doubts: [] }, omitted: [{ field: "hook_1", what: "hook" }] });
    save.mockClear();
    model.read = new APIConnectionTimeoutError();
    expectCoded(await recover([hooks(HOOKS)]), "model_timeout", 503);
  });

  it("a timeout is model_timeout (503), recorded, nothing saved", async () => {
    expectCoded(await recover([new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["hooks_recovery", 1, "model_timeout"]]);
  });

  it("a refusal is model_refused (422)", async () => {
    expectCoded(await recover([{ ...hooks([]), content: [], stop_reason: "refusal" }]), "model_refused", 422);
    expect(trail()).toEqual([["hooks_recovery", 1, "model_refused"]]);
  });

  it("no usable hook after the one correction is hooks_unusable (502), with the copy-is-safe message", async () => {
    const result = await recover([hooks([]), corrected({}), hooks(HOOKS)]);
    expectCoded(result, "hooks_unusable", 502);
    expect(result.body.message).toBe("Creative hooks could not be generated. Your ad copy is safe; retry hooks only.");
    expect(trail()).toEqual([["hooks_recovery", 1, "hooks_unusable"], ["copy_retry", 1, "hooks_unusable"]]);
  });

  it.each([
    ["text that is not JSON", text("Here are three hooks.")],
    ["a missing property", hooks(HOOKS.map((hook) => ({ ...hook, visual_cue: undefined })))],
    ["an extra property", text(JSON.stringify({ target_product_title: PRODUCT, creative_hooks: HOOKS }))],
    ["an answer that stopped for a tool", hooks(HOOKS, "tool_use")],
  ])("%s is output_invalid (502), after one attempt", async (_label, answer) => {
    expectCoded(await recover([answer, hooks(HOOKS)]), "output_invalid", 502);
    expect(trail()).toEqual([["hooks_recovery", 1, "output_invalid"]]);
  });

  it("a hook over a text limit is corrected alone; without a correction the other two are saved", async () => {
    const over = [{ ...HOOKS[0], on_screen_text: "Room in every single step you take all day" }, HOOKS[1], HOOKS[2]];
    const fixed = await recover([hooks(over), corrected({ "hook_1.on_screen_text": HOOKS[0].on_screen_text })]);
    expect(fixed.body.creative_hooks).toEqual(HOOKS);
    expect(trail()).toEqual([["hooks_recovery", 1, "style_rules_failed"], ["copy_retry", 1, "ok"]]);
    for (const answer of [corrected({}), new APIConnectionTimeoutError()]) {
      save.mockClear();
      const result = await recover([hooks(over), answer]);
      expect(result.status).toBe(200);
      expect(result.body.creative_hooks).toEqual(HOOKS.slice(1));
      expect(save).toHaveBeenCalledTimes(1);
    }
  });

  it("a line the correction keeps is saved as written, with the reason; a restricted one is not kept (performance step 3)", async () => {
    const keep = (creative: typeof HOOKS) => recover([hooks(creative), text(JSON.stringify({ corrections: [{ id: "hook_1.primary_text_hook", keep: "about_another_thing", quote: "denim", text: "" }] }))]);
    const plain = [{ ...HOOKS[0], primary_text_hook: "Tired of stiff denim by noon?" }, HOOKS[1], HOOKS[2]];
    expect((await keep(plain)).body.creative_hooks).toEqual(plain);
    expect(save.mock.calls[0][4]).toMatchObject({ omitted: [], kept: [{ field: "primary_text_hook", reason: "about_another_thing", claims: [{ claim: "denim" }] }] });
    save.mockClear();
    const restricted = [{ ...HOOKS[0], primary_text_hook: "Certified softer than denim." }, HOOKS[1], HOOKS[2]];
    expect((await keep(restricted)).body.creative_hooks).toEqual(HOOKS.slice(1));
    expect(save.mock.calls[0][4]).toMatchObject({ kept: [] });
  });

  it("tells the model what the merchant wants and what the brief already decided, from the saved brief", async () => {
    campaign.row = { ...campaign.row, brand_name: "KASA", campaign_goal: "Grow Brand Awareness", target_audience: "Women 30 to 50", tone_preference: "Bold & Direct" };
    await recover([hooks(HOOKS)]);
    const prompt = JSON.stringify(model.calls[0].body.messages);
    for (const part of ["Goal: Grow Brand Awareness", "Intended audience: Women 30 to 50", "Tone: Bold & Direct", "Commercial verdict (calculated by Omnitarget): PILOT: a small, limited test", "There is room for a small test only."]) expect(prompt).toContain(part);
    // In words: none of the brief's recorded figures (owner decision 2026-12-27).
    expect(prompt).not.toMatch(/4,?004|3,?007|42,?098|3,?019/);
  });

  it("follows the workspace's brand voice (task 9)", async () => {
    brand.voice.mockResolvedValueOnce({ emDashesAllowed: false, avoidedWords: ["everyday"], defaultTone: "Bold & Direct" });
    const result = await recover([
      hooks([{ ...HOOKS[0], on_screen_text: "Everyday room \u2014 every step.", visual_cue: "Open wide \u2014 the cut in motion." }, ...HOOKS.slice(1)]),
      corrected({ "hook_1.on_screen_text": "Room in every step." }),
    ]);
    expect(result.status).toBe(200);
    expect(brand.voice).toHaveBeenLastCalledWith(WORKSPACE);
    for (const call of model.calls) {
      expect(JSON.stringify(call.body.messages)).toContain("use no em-dash");
      expect(JSON.stringify(call.body.messages)).toContain("Tone: Bold & Direct (short, punchy sentences");
    }
    expect(JSON.stringify(result.body.creative_hooks)).not.toMatch(/\u2014|everyday/i);
  });

  it("writes hooks for a brief whose guidance or recording failed: its readiness stands, and the model is told what is missing", async () => {
    const { economics, assessment } = DECIDED;
    for (const [failed_steps, guidance] of [[["guidance"], { given: false, reason: "Could not be worked out." }], [["recording"], { given: true }]] as const) {
      versions.list = [versionOf(packageFor(WORKSPACE).sha256, { economics, assessment: { ...assessment, failed_steps, guidance } })];
      model.calls = [];
      expect((await recover([hooks(HOOKS)])).status).toBe(200);
      const prompt = JSON.stringify(model.calls[0].body.messages);
      expect(prompt).toContain("- Readiness ");
      expect(prompt.includes("- Not available ")).toBe(failed_steps[0] === "guidance");
    }
  });

  it("writes none for a brief whose recorded verdict or readiness rules out a paid ad, or which recorded none: no model call (owner decision 2026-12-27)", async () => {
    const { economics, assessment } = DECIDED;
    for (const verdict of ["BLOCKED", "INSUFFICIENT_DATA"]) {
      const reasons = verdict === "INSUFFICIENT_DATA" ? [{ code: "PRICE_UNKNOWN", text: "The product has no variant with a price." }] : [];
      versions.list = [{ id: "v-1", evidence_package_sha256: null, brief_data: { economics: { ...economics, verdict, reasons }, assessment } }];
      expectCoded(await recover([hooks(HOOKS)]), "product_not_eligible", 422);
    }
    versions.list = [{ id: "v-1", evidence_package_sha256: null, brief_data: { economics, assessment: { ...assessment, readiness: { ...assessment.readiness, status: "NOT_READY", holds_budget: true } } } }];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_eligible", 422);
    for (const brief_data of [{}, { economics }, { economics: "GO", assessment }]) {
      versions.list = [{ id: "v-1", evidence_package_sha256: null, brief_data }];
      const result = await recover([hooks(HOOKS)]);
      expectCoded(result, "eligibility_unavailable", 503);
      expect(result.body.message).toContain("Create a new brief to check it.");
    }
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  });

  it("without model access answers model_unavailable (503) before any call or record", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expectCoded(await recover([hooks(HOOKS)]), "model_unavailable", 503);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  });
});

describe("hooks recovery reads the product from the server (Phase 6, task 4)", () => {
  it("a brief recovers from its own package, never from a description or price the browser sends, with no sibling title in the prompt", async () => {
    const result = await recover([hooks(HOOKS)], { productDescription: "Made of pure silk.", productPrice: "1" });
    expect(result.status).toBe(200);
    const prompt = JSON.stringify(model.calls[0].body.messages);
    expect(prompt).toContain("Wide-leg linen pants with hand-beaded cowrie details.");
    expect(prompt).not.toContain("pure silk");
    expect(prompt).not.toContain(SIBLING);
  });

  it("leaves out a hook that states what the merchant did not, and saves nothing when none is left (task 6)", async () => {
    const silk = { visual_cue: "Overlay: pure silk." };
    const one = await recover([hooks([{ ...HOOKS[0], ...silk }, HOOKS[1], HOOKS[2]]), corrected({ "hook_1.visual_cue": "Overlay: pure silk, close up." })]);
    expect(one.status).toBe(200);
    expect(one.body.creative_hooks).toEqual(HOOKS.slice(1));
    save.mockClear();
    records.rows = [];
    const none = await recover([hooks(HOOKS.map((hook) => ({ ...hook, ...silk }))), corrected({}), hooks(HOOKS)]);
    expectCoded(none, "claims_unsupported", 422);
    expect(none.body.message).toMatch(/"pure silk".*Your ad copy is safe; retry hooks only\.$/);
    expect(none.body.claims).toContainEqual(expect.objectContaining({ surface: "hook_visual_direction", claim: "pure silk", category: "materials" }));
    expect(trail()).toEqual([["hooks_recovery", 1, "claims_unsupported"], ["copy_retry", 1, "claims_unsupported"]]);
  });

  it("saves and returns what it left out, so that the brief can say so (owner decision 2026-12-27)", async () => {
    const result = await recover([hooks([HOOKS[0], HOOKS[1], { ...HOOKS[2], on_screen_text: "Selling fast." }]), corrected({})]);
    expect(result.body.creative_hooks).toEqual(HOOKS.slice(0, 2));
    expect(result.body.omitted).toMatchObject([{ field: "hook_3", angle: HOOKS[2].angle, what: "hook", claims: [{ category: "demand" }] }]);
    expect(save.mock.calls[0][4]).toMatchObject({ omitted: result.body.omitted });
  });

  it("accepts what the merchant typed for the brief as their own statement (task 6)", async () => {
    versions.list = [versionOf(packageFor(WORKSPACE).sha256, { merchantDescription: "Handmade, with a pure silk lining." })];
    const silk = [{ ...HOOKS[0], visual_cue: "Close-up of the pure silk lining." }, HOOKS[1], HOOKS[2]];
    expect((await recover([hooks(silk)])).body.creative_hooks).toEqual(silk);
    expect(JSON.stringify(model.calls[0].body.messages)).toContain("Merchant's notes for this brief: Handmade, with a pure silk lining.");
  });

  it("checks an offer against the store as it is now, and saves what the hooks rest on (task 6)", async () => {
    const offer = [HOOKS[0], HOOKS[1], { ...HOOKS[2], on_screen_text: "Take 20% off." }];
    expect((await recover([hooks(offer), corrected({})])).body.creative_hooks).toEqual(HOOKS.slice(0, 2));   // the mirror could not be read

    mirror.source.mockResolvedValue({
      workspace_id: WORKSPACE, shop: { shop_key: 7 }, product: { shopify_id: 1001 }, variants: [], settings: null,
      context: { fields_version: 2, marketing: [], synced_at: new Date().toISOString(), discounts: [{
        id: "gid://shopify/DiscountAutomaticNode/1", title: "20%", summary: "", status: "ACTIVE", type: "DiscountAutomaticBasic", starts_at: null,
        ends_at: "2099-01-31T00:00:00Z", value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
      }] },
    });
    expect((await recover([hooks(offer)])).status).toBe(200);
    expect(mirror.source).toHaveBeenLastCalledWith(WORKSPACE, "user_test", 1001);
    expect(save).toHaveBeenCalledWith(expect.anything(), "c-1", "v-1", offer, expect.objectContaining({ claimRulesVersion: 4, offerValidUntil: "2099-01-31T00:00:00.000Z" }), { paused: true } /* META_POLICY_GATE_PAUSED: expect.objectContaining({ constraints: CONSTRAINTS }) */);
  });

  it("a package that was erased, or is another workspace's, is product_not_found (404) before any model call", async () => {
    versions.list = [versionOf("f".repeat(64), {}, { evidence_package_sha256: null })];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    const other = packageFor("8fe41d08-0000-4000-8000-000000000999");
    stored.load.mockResolvedValue(parseStoredPackage(other.canonical));
    versions.list = [versionOf(other.sha256)];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    expect(model.calls).toHaveLength(0);
  });
});

describe("hooks recovery passes the Meta gate (OT-ONEOFF-01; owner decisions RA-2, RA-5 and RA-7)", () => {
  /** Refused with no model call, no generation record and nothing saved. */
  async function expectRefused(code: string, status: number) {
    expectCoded(await recover([hooks(HOOKS)]), code, status);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  }

  // META_POLICY_GATE_PAUSED
  it.skip("assesses the version's own package before the model and again after it, and saves the hooks with the last assessment", async () => {
    policy.results = [assessed({ constraints: CONSTRAINTS, id: "00000000-0000-4000-8000-000000000001" }), assessed({ constraints: CONSTRAINTS, id: "00000000-0000-4000-8000-000000000002" })];
    expect((await recover([hooks(HOOKS)])).status).toBe(200);
    const input = { workspaceId: WORKSPACE, actorId: "user_test", productId: 1001, channel: "meta", packageSha256: versions.list[0].evidence_package_sha256 };
    expect(policy.assessments).toEqual([{ ...input, modelCalls: 0 }, { ...input, modelCalls: 1 }]);
    expect(save).toHaveBeenCalledWith({ userId: "user_test", workspaceId: WORKSPACE }, "c-1", "v-1", expect.any(Array), expect.any(Object), {
      assessment_id: "00000000-0000-4000-8000-000000000002", assessment_key: "e".repeat(64), constraints: CONSTRAINTS, answer_ids: ["answer-1"], authorisation_ids: [],
    });
  });

  // META_POLICY_GATE_PAUSED
  it.skip("refuses a brief that records no assessment: one saved before packages, or before the gate", async () => {
    const sha = String(versions.list[0].evidence_package_sha256);
    for (const version of [{ id: "v-1", evidence_package_sha256: null, brief_data: DECIDED }, versionOf(sha, {}, { policy_assessment_key: null }), versionOf(sha, { policy: undefined })]) {
      versions.list = [version];
      await expectRefused("policy_brief_predates_checks", 409);
    }
    expect(policy.assessments).toHaveLength(0);
  });

  // META_POLICY_GATE_PAUSED
  it.skip.each<[string, number, () => unknown]>([
    ["policy_withheld", 409, () => assessed({ decision: "withhold", constraints: CONSTRAINTS })],
    ["policy_brief_predates_checks", 409, () => assessed({ constraints: [minAge(21), excluded("NO")] })],
    ["product_changed_since_brief", 409, () => ({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["evidence_inconsistent"] })],
    ["policy_unavailable", 503, () => ({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["the workspace could not be read"] })],
  ])("refuses %s (%i)", async (code, status, result) => {
    policy.results = [result()];
    await expectRefused(code, status);
  });

  // META_POLICY_GATE_PAUSED
  it.skip("refuses while the rules are not ready, without assessing", async () => {
    policy.readiness = { kind: "refused", channel: "meta", code: "policy_ruleset_missing", problems: [] };
    await expectRefused("policy_ruleset_missing", 503);
    expect(policy.assessments).toHaveLength(0);
  });

  // META_POLICY_GATE_PAUSED
  it.skip("refuses when the home market has moved to one the limits exclude, or whose minimum age the saved audience does not reach", async () => {
    policy.home = "NO";
    await expectRefused("policy_target_market_excluded", 422);
    const constraints = [minAge(50, "US")];
    policy.home = "US";
    policy.results = [assessed({ constraints })];
    versions.list = [versionOf(String(versions.list[0].evidence_package_sha256), { policy: { constraints } })];
    await expectRefused("policy_age_range_incompatible", 422);
  });

  // META_POLICY_GATE_PAUSED
  it.skip("saves nothing when the product may no longer be advertised by the time the hooks are written", async () => {
    policy.results = [assessed({ constraints: CONSTRAINTS }), assessed({ decision: "withhold", constraints: CONSTRAINTS })];
    expectCoded(await recover([hooks(HOOKS)]), "policy_changed_during_generation", 409);
    expect(model.calls).toHaveLength(1);
  });

  // META_POLICY_GATE_PAUSED
  it.skip("holds the hooks to the wording rules, in the same one correction", async () => {
    const constraints = [textRule("no_wearable_only_weight_claims")];
    policy.results = [assessed({ constraints })];
    versions.list = [versionOf(String(versions.list[0].evidence_package_sha256), { policy: { constraints } })];
    const bad = { ...HOOKS[0], primary_text_hook: "Lose weight just by wearing these pants." };
    expect((await recover([hooks([bad, HOOKS[1], HOOKS[2]]), corrected({})])).body.creative_hooks).toEqual(HOOKS.slice(1));
    expect(model.calls).toHaveLength(2);
    for (const call of model.calls) expect(JSON.stringify(call.body.messages)).toContain("wearing the product is enough to lose weight");
  });

  it.each([["policy_gate_changed", 409], ["policy_gate_busy", 503], ["policy_brief_predates_checks", 409]] as const)("reports the save's own refusal, %s", async (code, status) => {
    save.mockRejectedValue(new Error(code));
    const result = await recover([hooks(HOOKS)]);
    expect(result).toMatchObject({ status, body: { code, charged: false } });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
