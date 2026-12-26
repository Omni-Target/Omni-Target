// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIConnectionTimeoutError } from "@anthropic-ai/sdk";

/**
 * Hooks recovery under fault injection (Phase 6, task 3). The route, the gateway and the hook validator run as they
 * are; the model answers from a script, generation records and the save are captured. Recovery is credit-free, and
 * every failure is still coded with `charged: false` and the request ID.
 */
const model = vi.hoisted(() => ({ script: [] as unknown[], calls: [] as { body: Record<string, unknown>; options: Record<string, unknown> }[] }));
vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  class Scripted {
    messages = {
      create: async (body: Record<string, unknown>, options: Record<string, unknown>) => {
        model.calls.push({ body, options });
        const next = model.script.shift();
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
}));

import { POST } from "./route";
import { STEP_CONFIG } from "@/platform/ai/models";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";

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
const usage = { input_tokens: 45, output_tokens: 110, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const text = (value: string, stop_reason = "end_turn") => ({
  id: "msg", type: "message", role: "assistant", model: STEP_CONFIG.hooks_recovery.model, stop_reason, stop_sequence: null, usage,
  content: [{ type: "text", text: value, citations: null }],
});
const hooks = (creative_hooks: unknown[], stop_reason = "end_turn") => text(JSON.stringify({ creative_hooks }), stop_reason);

async function recover(script: unknown[], extra: Record<string, unknown> = {}) {
  model.script = [...script];
  const response = await POST(new Request("http://test.invalid/api/campaigns/generate/targeting", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ productName: PRODUCT, campaignId: "c-1", versionId: "v-1", ...extra }),
  }));
  return { status: response.status, body: await response.json() as Record<string, unknown> };
}
const trail = () => records.rows.map((row) => [row.step, row.attempt, row.outcome]);

function expectCoded(result: { status: number; body: Record<string, unknown> }, code: string, status: number) {
  expect(result.status).toBe(status);
  expect(result.body).toMatchObject({ code, charged: false });
  expect(result.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  expect(result.body.error).toBe(result.body.message);
  expect(save).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  model.calls = [];
  records.rows = [];
  save.mockReset().mockResolvedValue(undefined);
  versions.list = [{ id: "v-1", evidence_package_sha256: null, brief_data: {} }];
  campaign.row = { id: "c-1", product_name: PRODUCT, product_description: "Wide-leg linen pants with hand-beaded cowrie details.", product_price: "10000" };
  stored.load.mockReset().mockResolvedValue(null);
  mirror.source.mockReset().mockResolvedValue(null);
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

  it("a timeout is model_timeout (503), recorded, nothing saved", async () => {
    expectCoded(await recover([new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["hooks_recovery", 1, "model_timeout"]]);
  });

  it("a refusal is model_refused (422)", async () => {
    expectCoded(await recover([{ ...hooks([]), content: [], stop_reason: "refusal" }]), "model_refused", 422);
    expect(trail()).toEqual([["hooks_recovery", 1, "model_refused"]]);
  });

  it("hooks that fail validation are hooks_unusable (502), with the copy-is-safe message", async () => {
    const result = await recover([hooks([])]);
    expectCoded(result, "hooks_unusable", 502);
    expect(result.body.message).toBe("Creative hooks could not be generated. Your ad copy is safe; retry hooks only.");
    expect(trail()).toEqual([["hooks_recovery", 1, "hooks_unusable"]]);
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

  it("hooks over a text limit are style_rules_failed (422): not cut to fit, not saved, not tried again", async () => {
    for (const change of [{ on_screen_text: "Room in every single step you take all day" }, { visual_cue: "The wide-leg cut in motion. ".padEnd(301, "x") }]) {
      records.rows = [];
      const result = await recover([hooks([{ ...HOOKS[0], ...change }, HOOKS[1], HOOKS[2]]), hooks(HOOKS)]);
      expectCoded(result, "style_rules_failed", 422);
      expect(result.body.message).toBe("The creative hooks did not meet the writing rules. Your ad copy is safe; retry hooks only.");
      expect(trail()).toEqual([["hooks_recovery", 1, "style_rules_failed"]]);
    }
  });

  it("without model access answers model_unavailable (503) before any call or record", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expectCoded(await recover([hooks(HOOKS)]), "model_unavailable", 503);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  });
});

describe("hooks recovery reads the product from the server (Phase 6, task 4)", () => {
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

  it("a legacy brief recovers from what it saved, never from a description or price the browser sends", async () => {
    // Even with nothing saved, the browser's description is not used: the server's snapshot of the product is.
    campaign.row = { ...campaign.row, product_description: null, product_price: null };
    const result = await recover([hooks(HOOKS)], { productDescription: "Made of pure silk.", productPrice: "1" });
    expect(result.status).toBe(200);
    const prompt = JSON.stringify(model.calls[0].body.messages);
    expect(prompt).toContain("Wide-leg linen pants with hand-beaded cowrie details.");
    expect(prompt).not.toContain("pure silk");
  });

  it("a brief made from a package recovers from that package, with no sibling title in the prompt", async () => {
    const sealed = packageFor(WORKSPACE);
    stored.load.mockImplementation(async (sha: string) => (sha === sealed.sha256 ? parseStoredPackage(sealed.canonical) : null));
    versions.list = [{ id: "v-1", evidence_package_sha256: sealed.sha256, brief_data: { evidencePackage: { sha256: sealed.sha256 } } }];
    const result = await recover([hooks(HOOKS)]);
    expect(result.status).toBe(200);
    expect(stored.load).toHaveBeenCalledWith(sealed.sha256);
    const prompt = JSON.stringify(model.calls[0].body.messages);
    expect(prompt).toContain("Wide-leg linen pants with hand-beaded cowrie details.");
    expect(prompt).not.toContain(SIBLING);
  });

  it("refuses hooks whose claims the product's data does not support, naming them, and saves nothing (task 6)", async () => {
    const silk = [{ ...HOOKS[0], visual_cue: "Overlay: pure silk." }, HOOKS[1], HOOKS[2]];
    const result = await recover([hooks(silk), hooks(HOOKS)]);
    expectCoded(result, "claims_unsupported", 422);
    expect(result.body.message).toBe('Your Shopify data does not support: "pure silk". Your ad copy is safe; retry hooks only.');
    expect(result.body.claims).toEqual([expect.objectContaining({ surface: "hook_visual_direction", claim: "pure silk", category: "materials" })]);
    expect(trail()).toEqual([["hooks_recovery", 1, "claims_unsupported"]]);
  });

  it("checks an offer against the store as it is now, and saves what the hooks rest on (task 6)", async () => {
    const sealed = packageFor(WORKSPACE);
    stored.load.mockResolvedValue(parseStoredPackage(sealed.canonical));
    versions.list = [{ id: "v-1", evidence_package_sha256: sealed.sha256, brief_data: { evidencePackage: { sha256: sealed.sha256 } } }];
    const offer = [HOOKS[0], HOOKS[1], { ...HOOKS[2], on_screen_text: "Take 20% off." }];
    expectCoded(await recover([hooks(offer)]), "claims_unsupported", 422);   // the mirror could not be read

    const pkg = parseStoredPackage(sealed.canonical);
    mirror.source.mockResolvedValue({
      workspace_id: WORKSPACE, shop: { shop_key: 7 }, product: { shopify_id: pkg.product.shopify_id }, variants: [], settings: null,
      context: { fields_version: 2, marketing: [], synced_at: new Date().toISOString(), discounts: [{
        id: "gid://shopify/DiscountAutomaticNode/1", title: "20%", summary: "", status: "ACTIVE", type: "DiscountAutomaticBasic", starts_at: null,
        ends_at: "2099-01-31T00:00:00Z", value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
      }] },
    });
    expect((await recover([hooks(offer)])).status).toBe(200);
    expect(mirror.source).toHaveBeenLastCalledWith(WORKSPACE, "user_test", 1001);
    expect(save).toHaveBeenCalledWith(expect.anything(), "c-1", "v-1", offer, expect.objectContaining({ claimRulesVersion: 1, offerValidUntil: "2099-01-31T00:00:00.000Z" }));
  });

  it("a package that was erased, or is another workspace's, is product_not_found (404) before any model call", async () => {
    versions.list = [{ id: "v-1", evidence_package_sha256: null, brief_data: { evidencePackage: { sha256: "f".repeat(64) } } }];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    const other = packageFor("8fe41d08-0000-4000-8000-000000000999");
    stored.load.mockResolvedValue(parseStoredPackage(other.canonical));
    versions.list = [{ id: "v-1", evidence_package_sha256: other.sha256, brief_data: {} }];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    expect(model.calls).toHaveLength(0);
  });
});
