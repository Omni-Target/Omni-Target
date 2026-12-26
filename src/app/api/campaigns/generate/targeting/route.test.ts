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
vi.mock("@/modules/briefs/evidence-package/repository", () => ({ loadStoredEvidencePackage: async (sha: string) => stored.load(sha), loadEvidenceSource: vi.fn(), storeEvidencePackage: vi.fn() }));
// The policy gate runs as it is (OT-ONEOFF-01, PR F), over a scripted policy service.
const policy = vi.hoisted(() => ({ readiness: { kind: "ready" } as unknown, result: null as unknown, assessments: [] as Record<string, unknown>[], home: "NG" as string | null }));
vi.mock("@/modules/policy/service", () => ({
  defaultPolicyServiceDeps: () => ({}),
  policyChannelReadiness: async () => policy.readiness,
  assessProductPolicy: async (input: Record<string, unknown>) => { policy.assessments.push(input); return policy.result; },
}));
vi.mock("@/modules/intelligence/repository", () => ({ shopAssessmentContext: async () => ({ context: { shop_country: policy.home } }) }));

import { POST } from "./route";
import { assessed, excluded, minAge, recommendations } from "@/modules/meta-gate/__fixtures__/policy";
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
const hooks = (creative_hooks: unknown[], stop_reason = "tool_use") => ({
  id: "msg", type: "message", role: "assistant", model: STEP_CONFIG.hooks_recovery.model, stop_reason, stop_sequence: null, usage,
  content: [{ type: "tool_use", id: "tool", name: "generate_product_hooks", input: { target_product_title: PRODUCT, creative_hooks } }],
});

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
const versionOf = (sha: string, change: Record<string, unknown> = {}, briefData: Record<string, unknown> = {}) => ({
  id: "v-1", evidence_package_sha256: sha, policy_assessment_key: "e".repeat(64),
  brief_data: { evidencePackage: { sha256: sha }, aiInsights: recommendations([18, 44]), assessment: null, policy: { constraints: CONSTRAINTS }, ...briefData }, ...change,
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
  const sealed = packageFor(WORKSPACE);
  versions.list = [versionOf(sealed.sha256)];
  Object.assign(policy, { readiness: { kind: "ready" }, result: assessed({ constraints: CONSTRAINTS }), assessments: [], home: "NG" });
  campaign.row = { id: "c-1", product_name: PRODUCT, product_description: "Wide-leg linen pants with hand-beaded cowrie details.", product_price: "10000" };
  stored.load.mockReset().mockImplementation(async (sha: string) => (sha === sealed.sha256 ? parseStoredPackage(sealed.canonical) : null));
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("hooks recovery", () => {
  it("saves three verified hooks and records the attempt against the workspace", async () => {
    const result = await recover([hooks(HOOKS)]);
    expect(result.status).toBe(200);
    expect(result.body.creative_hooks).toHaveLength(3);
    expect(save).toHaveBeenCalledTimes(1);
    expect(trail()).toEqual([["hooks_recovery", 1, "ok"]]);
    expect(records.rows[0]).toMatchObject({ workspace_id: WORKSPACE, user_id: "user_test", model_requested: STEP_CONFIG.hooks_recovery.model });
    expect(model.calls[0].options).toEqual({ timeout: STEP_CONFIG.hooks_recovery.timeoutMs, maxRetries: 0 });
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

  it("a package that was erased, or is another workspace's, is product_not_found (404) before any model call", async () => {
    versions.list = [versionOf("f".repeat(64), { evidence_package_sha256: null })];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    const other = packageFor("8fe41d08-0000-4000-8000-000000000999");
    stored.load.mockResolvedValue(parseStoredPackage(other.canonical));
    versions.list = [versionOf(other.sha256)];
    expectCoded(await recover([hooks(HOOKS)]), "product_not_found", 404);
    expect(model.calls).toHaveLength(0);
  });
});

describe("hooks recovery passes the advertising policy gate (OT-ONEOFF-01, PR F)", () => {
  /** Refused with no model call, no generation record and nothing saved. */
  async function expectRefused(code: string, status: number) {
    expectCoded(await recover([hooks(HOOKS)]), code, status);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  }

  it("assesses the version's own package first, and saves the hooks with that assessment", async () => {
    expect((await recover([hooks(HOOKS)])).status).toBe(200);
    expect(policy.assessments).toEqual([{ workspaceId: WORKSPACE, actorId: "user_test", productId: 1001, channel: "meta", packageSha256: versions.list[0].evidence_package_sha256 }]);
    expect(save).toHaveBeenCalledWith({ userId: "user_test", workspaceId: WORKSPACE }, "c-1", "v-1", expect.any(Array), {
      assessment_id: expect.any(String), assessment_key: "e".repeat(64), constraints: CONSTRAINTS, answer_ids: ["answer-1"], authorisation_ids: [],
    });
  });

  it("refuses a brief that records no assessment: a legacy one, or one saved before the gate", async () => {
    const sha = String(versions.list[0].evidence_package_sha256);
    for (const version of [{ id: "v-1", evidence_package_sha256: null, brief_data: {} }, versionOf(sha, { policy_assessment_key: null }), versionOf(sha, {}, { policy: undefined })]) {
      versions.list = [version];
      await expectRefused("policy_brief_predates_checks", 409);
    }
    expect(policy.assessments).toHaveLength(0);
  });

  it.each<[string, number, () => unknown]>([
    ["policy_withheld", 409, () => assessed({ decision: "withhold", constraints: CONSTRAINTS })],
    ["policy_brief_predates_checks", 409, () => assessed({ constraints: [minAge(21), excluded("NO")] })],
    ["product_changed_since_brief", 409, () => ({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["evidence_inconsistent"] })],
    ["policy_unavailable", 503, () => ({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["the workspace could not be read"] })],
  ])("refuses %s (%i)", async (code, status, result) => {
    policy.result = result();
    await expectRefused(code, status);
  });

  it("refuses while the ruleset is not ready, without assessing", async () => {
    policy.readiness = { kind: "refused", channel: "meta", code: "policy_ruleset_missing", problems: [] };
    await expectRefused("policy_ruleset_missing", 503);
    expect(policy.assessments).toHaveLength(0);
  });

  it("refuses when the home market has moved to one the limits exclude, or whose minimum age the saved audience does not reach", async () => {
    policy.home = "NO";
    await expectRefused("policy_target_market_excluded", 422);
    const constraints = [minAge(50, "US")];
    policy.home = "US";
    policy.result = assessed({ constraints });
    versions.list = [versionOf(String(versions.list[0].evidence_package_sha256), {}, { policy: { constraints } })];
    await expectRefused("policy_age_range_incompatible", 422);
  });

  it.each([["policy_gate_changed", 409], ["policy_gate_busy", 503], ["policy_brief_predates_checks", 409]] as const)("reports the save's own refusal, %s", async (code, status) => {
    save.mockRejectedValue(new Error(code));
    const result = await recover([hooks(HOOKS)]);
    expect(result).toMatchObject({ status, body: { code, charged: false } });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
