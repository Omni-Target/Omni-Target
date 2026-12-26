// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APIConnectionTimeoutError, APIError } from "@anthropic-ai/sdk";

/**
 * The brief route under fault injection (Phase 6, task 3; AI-04, F6). The route, the gateway, the insights engine and
 * the copy validator run as they are; only I/O is substituted: the model answers from a script, generation records and
 * the commit are captured, and auth, credits, the stored snapshot, economics and the assessment are stubbed. Every
 * failure must be coded, with `charged: false` and the request ID, end before the commit, and leave one record per
 * model attempt.
 */
type Scripted = Record<string, unknown> | Error;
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
  settleAttempt: async (id: string | null, outcome: string, failedRuleIds: string[] | null) => {
    const row = records.rows[Number(String(id).replace("record-", "")) - 1];
    if (row && row.outcome === "ok") Object.assign(row, { outcome, failed_rule_ids: failedRuleIds });
  },
}));
const commit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({
  isBriefRegenerationCommitReady: async () => true,
  commitBriefGeneration: commit,
  getExchangeRateCache: async () => null,
}));
vi.mock("@/lib/api/require-user", () => ({ requireUser: async () => ({ ok: true, userId: "user_test" }) }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: async () => ({ ok: true }) }));
vi.mock("@/modules/credits/ledger", () => ({ creditStatusFor: async () => ({ workspaceId: "8fe41d08-0000-4000-8000-000000000001", isUnlimited: false, balance: 3 }) }));
const campaigns = vi.hoisted(() => ({ campaign: null as Record<string, unknown> | null, versions: [] as Record<string, unknown>[] }));
vi.mock("@/modules/campaigns/repository", () => ({
  getGenerationReceipt: async () => null,
  getCampaign: async () => campaigns.campaign,
  getBriefVersions: async () => campaigns.versions,
}));
// Each records how many model calls had been made when it ran (Phase 4/5: after the last one).
const runs = vi.hoisted(() => ({ economicsAt: -1, assessmentAt: -1, productIds: [] as unknown[] }));
vi.mock("@/modules/economics/brief-run", () => ({
  economicsForBrief: async (params: { productId: unknown }) => { runs.economicsAt = model.calls.length; runs.productIds.push(params.productId); return null; },
}));
vi.mock("@/modules/intelligence/assessment-service", () => ({
  assessmentForBrief: async () => { runs.assessmentAt = model.calls.length; return null; },
}));
const shop = vi.hoisted(() => ({ key: 7 as number | null }));
// The stored snapshot and when it was stored (shop_insights.computed_at): replaced per test, reset to the defaults below.
const current = vi.hoisted(() => ({ snapshot: null as unknown, computedAt: null as string | null }));
vi.mock("@/modules/insights/read", () => ({
  // The pre-task-4 read, kept so the same tests can be run against the earlier route.
  loadStoreSnapshot: async () => current.snapshot,
  loadStoreInsights: async () => ({ connected: true, shopDomain: "kasa.myshopify.com", shopKey: shop.key, data: current.snapshot, computedAt: current.computedAt, grantedScopes: [] }),
}));
// The mirror as brief_evidence_source returns it (migration 0066): one product, by Shopify ID, in the actor's workspace.
const mirror = vi.hoisted(() => ({
  lookups: [] as unknown[][],
  source: vi.fn(),
  stored: vi.fn(),
}));
vi.mock("@/modules/briefs/evidence-package/repository", () => ({
  loadEvidenceSource: async (...args: unknown[]) => { mirror.lookups.push(args); return mirror.source(...args); },
  loadStoredEvidencePackage: async (sha256: string) => mirror.stored(sha256),
}));
vi.mock("@/lib/exchange-rates", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/exchange-rates")>();
  return { ...actual, fetchExchangeRateSnapshot: async () => ({ rates: actual.FALLBACK_RATES, source: "fallback", fetched_at: null }) };
});

import { createHash } from "node:crypto";
import { POST } from "./route";
import { isDefinitiveGenerationResponse } from "@/lib/campaigns/pending-generation";
import { STEP_CONFIG } from "@/platform/ai/models";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { REMOVED_REQUEST_FIELDS } from "@/modules/briefs/evidence-package/request";

const PRODUCT = "Ego Pants (Noir)";
const SIBLING = "Sahara Crop Top";
const DESCRIPTION = "Wide-leg linen pants with hand-beaded cowrie details.";
const snapshot = {
  store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
  orders: {
    total_revenue: 30000, order_count: 3, average_order_value: 10000,
    top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
    peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0, revenue_last_30_days: 30000, orders_last_30_days: 3,
  },
  products: [{
    id: "1001", name: PRODUCT, revenue: 30000, units_sold: 3, in_stock: true, price: 10000, collection: "Pants", image_url: "",
    should_advertise: true, description: DESCRIPTION, tags: ["linen"], product_type: "Pants", has_partial_stock: false,
    in_stock_variant_count: 1, total_variant_count: 1,
  }, {
    id: "1002", name: SIBLING, revenue: 5000, units_sold: 1, in_stock: true, price: 5000, collection: "Tops", image_url: "",
    should_advertise: true, description: "A cropped top.", tags: [], product_type: "Tops", has_partial_stock: false,
    in_stock_variant_count: 1, total_variant_count: 1,
  }],
  customers: { total_count: 3, new_count: 3, returning_count: 0 },
  generated_at: "2026-09-26T00:00:00.000Z",
};
/** When the default snapshot was stored: after the time its figures describe (its generated_at), before any generation. */
const COMPUTED_AT = "2026-09-26T00:05:00.000Z";
const WORKSPACE = "8fe41d08-0000-4000-8000-000000000001";
const PRODUCT_ID = 1001;
/** The product as the mirror holds it, in the actor's workspace and its bound shop (shop_key 7). */
const SOURCE = {
  workspace_id: WORKSPACE,
  shop: { shop_key: 7, shopify_shop_id: 555, myshopify_domain: "kasa.myshopify.com" },
  product: {
    shopify_id: PRODUCT_ID, title: PRODUCT, handle: "ego-pants-noir", status: "ACTIVE", product_type: "Pants", vendor: "KASA",
    category: "Apparel & Accessories > Clothing > Pants", category_id: "aa-1-12", tags: ["linen"], description_excerpt: DESCRIPTION,
    description_truncated: false, is_gift_card: false, published_at: "2026-01-01T00:00:00Z", shopify_created_at: "2026-01-01T00:00:00Z",
    shopify_updated_at: "2026-09-01T00:00:00Z", synced_at: "2026-09-25T00:00:00Z", fields_version: 3, online_store_url: "https://example.com/products/ego-pants-noir",
  },
  variants: [{
    shopify_id: 2001, title: "Default Title", position: 1, selected_options: [], price: "10000.00", compare_at_price: null,
    available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: "2026-09-01T00:00:00Z", synced_at: "2026-09-25T00:00:00Z",
  }],
  metafields: [],
  metaobjects: [],
  settings: { country_code: "NG", currency: "NGN", policies: null, shopify_updated_at: null, synced_at: "2026-09-25T00:00:00Z" },
  context: { fields_version: 2, discounts: [], marketing: [], synced_at: "2026-09-25T00:00:00Z" },
  sibling_titles: [SIBLING],
};
const HOOKS = [
  { angle: "Problem / Friction", visual_cue: "Open on the wide-leg cut in motion.", on_screen_text: "Room in every step.", primary_text_hook: `See how the wide-leg cut moves on ${PRODUCT}.` },
  { angle: "Material / Craftsmanship", visual_cue: "Macro shot of the hand-beaded cowrie details.", on_screen_text: "Hand-beaded cowrie details.", primary_text_hook: "A closer view of the hand-beaded cowrie details." },
  { angle: "Identity / Status", visual_cue: "Style the pants with two different tops.", on_screen_text: "One pair. Two looks.", primary_text_hook: `Build a look around ${PRODUCT}.` },
];

const usage = { input_tokens: 1000, output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const answer = (content: unknown[], stop_reason = "end_turn") => ({ id: "msg", type: "message", role: "assistant", model: STEP_CONFIG.copy.model, content, stop_reason, stop_sequence: null, usage });
const text = (value: string, stop_reason = "end_turn") => answer([{ type: "text", text: value, citations: null }], stop_reason);
const json = (value: unknown, stop_reason = "end_turn") => text(JSON.stringify(value), stop_reason);

const COPY = {
  headline: "Wide-leg linen, made to move",
  primaryText: `${PRODUCT} are wide-leg linen pants. They are finished with hand-beaded cowrie details.`,
  description: "Wide-leg linen pants",
  cta: "Shop Now",
  copywriterNote: "Leads on the cut and the beadwork the description names." as string | null,
  angleUsed: "The wide-leg linen cut",
};
const copyWith = (changes: Record<string, unknown>) => json({ ...COPY, ...changes });
const GOOD_COPY = json(COPY);
const UNSUPPORTED_COPY = copyWith({
  headline: "Clinically proven comfort",
  primaryText: `${PRODUCT} are made from 100% organic Egyptian cotton. They are award-winning and dermatologist approved.`,
  description: "Organic cotton pants",
  copywriterNote: null,
  angleUsed: "Certified organic comfort",
});
const DEMOGRAPHICS = { gender: "All", age_min: 25, age_max: 44, demographic_justification: "Broad.", age_reasoning: "Core buyers." };
const targetingWith = (changes: Record<string, unknown>) => json({ demographics: DEMOGRAPHICS, creative_hooks: HOOKS, ...changes });
const TARGETING = targetingWith({});
const hooksOnly = (creative_hooks: unknown[]) => json({ creative_hooks });
/** HOOKS with the first one changed. */
const hooksWith = (changes: Record<string, unknown>) => [{ ...HOOKS[0], ...changes }, ...HOOKS.slice(1)];
const status = (code: number, message = "error") => APIError.generate(code, { type: "error", error: { type: "x", message } }, message, new Headers());

const REQUEST_ID = "2f6a1c3e-6b8f-4c1d-9a7e-0d1f2a3b4c5d";
async function generate(script: Scripted[], body: Record<string, unknown> = { requestId: REQUEST_ID, brandName: "KASA", productId: PRODUCT_ID }) {
  model.script = [...script];
  const response = await POST(new Request("http://test.invalid/api/campaigns/generate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  }));
  return { status: response.status, retryAfter: response.headers.get("retry-after"), body: await response.json() as Record<string, unknown> };
}
const trail = () => records.rows.map((row) => [row.step, row.attempt, row.outcome]);
/** The text of a model call's user message (the copy prompt), or of its first message. */
const promptOf = (call: { body: Record<string, unknown> }) => JSON.stringify(call.body.messages);
/** The buttons a copy call could answer with: the enum of the schema it was sent. */
const ctasOffered = (call: { body: Record<string, unknown> }) =>
  (call.body as { output_config: { format: { schema: { properties: { cta: { enum: string[] } } } } } }).output_config.format.schema.properties.cta.enum;

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  model.calls = [];
  records.rows = [];
  campaigns.campaign = null;
  campaigns.versions = [];
  runs.economicsAt = -1;
  runs.assessmentAt = -1;
  runs.productIds = [];
  shop.key = 7;
  current.snapshot = snapshot;
  current.computedAt = COMPUTED_AT;
  mirror.lookups = [];
  mirror.source.mockReset().mockImplementation((_workspace: string, _user: string, productId: number) => (productId === PRODUCT_ID ? SOURCE : null));
  mirror.stored.mockReset().mockResolvedValue(null);
  commit.mockReset().mockResolvedValue({ campaignId: "c-1", versionId: "v-1" });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

/** A definitive, uncharged failure: its code, status and message, the request ID, nothing committed. */
function expectCoded(result: { status: number; body: Record<string, unknown> }, code: string, status: number) {
  expect(result.status).toBe(status);
  expect(result.body).toMatchObject({ code, charged: false, requestId: REQUEST_ID });
  expect(result.body.error).toBe(result.body.message);
  expect(String(result.body.message)).toMatch(/No credit was charged\.$/);
  // The brief page stops here instead of polling for a receipt that cannot exist (F6).
  expect(isDefinitiveGenerationResponse(result.status, result.body)).toBe(true);
  expect(commit).not.toHaveBeenCalled();
}

describe("a brief that succeeds", () => {
  it("commits once, records every attempt and keeps a per-step summary with no text", async () => {
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    expect(commit).toHaveBeenCalledTimes(1);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "ok"]]);
    expect(records.rows.every((row) => row.request_id === REQUEST_ID && row.workspace_id === "8fe41d08-0000-4000-8000-000000000001")).toBe(true);
    const context = commit.mock.calls[0][0].p_context;
    expect(context.model).toBe(STEP_CONFIG.copy.model);
    expect(Object.keys(context.generation.steps)).toEqual(["copy", "targeting"]);
    expect(JSON.stringify(context.generation)).not.toContain(DESCRIPTION);
    expect(JSON.stringify(records.rows)).not.toContain(DESCRIPTION);
    expect(model.calls.map((call) => [call.body.model, call.options.maxRetries])).toEqual([[STEP_CONFIG.copy.model, 0], [STEP_CONFIG.targeting.model, 0]]);
    for (const call of model.calls) {
      expect(call.body).toMatchObject({ output_config: { format: { type: "json_schema" } } });
      expect(call.body).not.toHaveProperty("tools");
      expect(call.body).not.toHaveProperty("tool_choice");
    }
  });
});

describe("fault injection on the copy step", () => {
  it("a timeout is model_timeout (503), recorded, never retried", async () => {
    expectCoded(await generate([new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["copy", 1, "model_timeout"]]);
  });

  it("a refusal is model_refused (422)", async () => {
    expectCoded(await generate([text("", "refusal")]), "model_refused", 422);
    expect(trail()).toEqual([["copy", 1, "model_refused"]]);
  });

  it("an answer cut off at the output cap is output_truncated (502)", async () => {
    expectCoded(await generate([text("{\"headline\": \"Wide", "max_tokens")]), "output_truncated", 502);
    expect(trail()).toEqual([["copy", 1, "output_truncated"]]);
  });

  it("unparseable output is output_invalid (502), not an unconfirmed 500 (F6)", async () => {
    expectCoded(await generate([text("I cannot produce JSON today.")]), "output_invalid", 502);
    expect(trail()).toEqual([["copy", 1, "output_invalid"]]);
  });

  it.each<[string, Scripted]>([
    ["a missing property", json({ ...COPY, copywriterNote: undefined })],
    ["an extra property", copyWith({ primary_text: "x" })],
    ["a null headline", copyWith({ headline: null })],
    ["a button this product is not eligible for", copyWith({ cta: "Get Offer" })],
    ["a button that does not exist", copyWith({ cta: "Buy Now" })],
    ["a valid answer that stopped for a tool", json(COPY, "tool_use")],
    ["a valid answer that paused", json(COPY, "pause_turn")],
  ])("%s is output_invalid (502), not repaired and not retried", async (_label, copy) => {
    expectCoded(await generate([copy, GOOD_COPY, TARGETING]), "output_invalid", 502);
    expect(trail()).toEqual([["copy", 1, "output_invalid"]]);
  });

  it("a persistent overload is model_unavailable (503) after one bounded retry, both attempts recorded", async () => {
    expectCoded(await generate([status(529), status(529), GOOD_COPY]), "model_unavailable", 503);
    expect(trail()).toEqual([["copy", 1, "model_unavailable"], ["copy", 2, "model_unavailable"]]);
    expect(model.calls).toHaveLength(2);
  });

  it("a rejected product image keeps its own message", async () => {
    const result = await generate([status(400, "messages.0.content.1.image.source: could not process image")]);
    expectCoded(result, "model_unavailable", 503);
    expect(result.body.message).toMatch(/^Product image could not be processed/);
  });

  it("copy whose claims fail twice is claims_unsupported (422), both attempts recorded with that outcome", async () => {
    expectCoded(await generate([UNSUPPORTED_COPY, UNSUPPORTED_COPY]), "claims_unsupported", 422);
    expect(trail()).toEqual([["copy", 1, "claims_unsupported"], ["copy_retry", 1, "claims_unsupported"]]);
  });

  it("a retry that times out ends with the retry's code", async () => {
    expectCoded(await generate([UNSUPPORTED_COPY, new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["copy", 1, "claims_unsupported"], ["copy_retry", 1, "model_timeout"]]);
  });

  it("a retry that is refused, cut off or malformed ends with that code, with no further attempt", async () => {
    for (const [retry, code, http] of [[text("", "refusal"), "model_refused", 422], [text("{", "max_tokens"), "output_truncated", 502], [text("{}"), "output_invalid", 502]] as const) {
      records.rows = [];
      expectCoded(await generate([UNSUPPORTED_COPY, retry, GOOD_COPY, TARGETING]), code, http);
      expect(trail()).toEqual([["copy", 1, "claims_unsupported"], ["copy_retry", 1, code]]);
    }
  });

  it("a retry that fixes the claims goes on to a committed brief", async () => {
    const result = await generate([UNSUPPORTED_COPY, GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "claims_unsupported"], ["copy_retry", 1, "ok"], ["targeting", 1, "ok"]]);
    expect(commit).toHaveBeenCalledTimes(1);
  });
});

describe("fault injection on the targeting and hooks steps", () => {
  it("a targeting timeout is model_timeout (503), after the copy, before any commit", async () => {
    expectCoded(await generate([GOOD_COPY, new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "model_timeout"]]);
  });

  it("a targeting refusal is model_refused (422)", async () => {
    expectCoded(await generate([GOOD_COPY, answer([], "refusal")]), "model_refused", 422);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "model_refused"]]);
  });

  it.each<[string, Scripted]>([
    ["text that is not JSON", text("no structured answer")],
    ["no demographics", json({ creative_hooks: HOOKS })],
    ["a product title the model was not asked for", targetingWith({ target_product_title: PRODUCT })],
    ["launch timing the model was not asked for", targetingWith({ timing: { peak_days: ["Friday"] } })],
    ["a hook without its visual", targetingWith({ creative_hooks: hooksWith({ visual_cue: undefined }) })],
    ["an angle outside the list", targetingWith({ creative_hooks: hooksWith({ angle: "Scarcity" }) })],
  ])("targeting with %s is output_invalid (502), with no recovery attempt", async (_label, targeting) => {
    expectCoded(await generate([GOOD_COPY, targeting, hooksOnly(HOOKS)]), "output_invalid", 502);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "output_invalid"]]);
  });

  it.each([[17, 44], [44, 25], [25.5, 44]])("ages %s to %s are targeting_unusable (502), and the record says so", async (age_min, age_max) => {
    expectCoded(await generate([GOOD_COPY, targetingWith({ demographics: { ...DEMOGRAPHICS, age_min, age_max } })]), "targeting_unusable", 502);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "targeting_unusable"]]);
  });

  it("hooks that fail and whose recovery times out end as model_timeout (503)", async () => {
    const noHooks = targetingWith({ creative_hooks: [] });
    expectCoded(await generate([GOOD_COPY, noHooks, new APIConnectionTimeoutError()]), "model_timeout", 503);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "ok"], ["hooks_recovery", 1, "model_timeout"]]);
  });

  it("hooks that fail again in recovery are hooks_unusable (502)", async () => {
    const noHooks = targetingWith({ creative_hooks: [] });
    expectCoded(await generate([GOOD_COPY, noHooks, hooksOnly([])]), "hooks_unusable", 502);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "ok"], ["hooks_recovery", 1, "hooks_unusable"]]);
  });

  it("two hooks, or three that share an angle, are recovered once: exactly three with distinct angles", async () => {
    for (const creative_hooks of [HOOKS.slice(0, 2), hooksWith({ angle: HOOKS[1].angle })]) {
      records.rows = [];
      commit.mockClear();
      const result = await generate([GOOD_COPY, targetingWith({ creative_hooks }), hooksOnly(HOOKS)]);
      expect(result.status).toBe(200);
      expect(trail().map(([step]) => step)).toEqual(["copy", "targeting", "hooks_recovery"]);
      const hooks = commit.mock.calls[0][0].p_response.creative_hooks as { angle: string }[];
      expect(new Set(hooks.map((hook) => hook.angle)).size).toBe(3);
    }
  });
});

describe("the approved text limits (Task 5; I3)", () => {
  const LONG_HEADLINE = copyWith({ headline: "Wide-leg linen pants that are made to move with you" });
  const failedRules = () => records.rows.map((row) => row.failed_rule_ids);

  it.each<[string, Record<string, unknown>, string]>([
    ["a headline of 9 words", { headline: "Wide-leg linen pants made to move all day long" }, "headline_words"],
    ["one sentence of primary text", { primaryText: `${PRODUCT}: wide-leg linen pants with hand-beaded cowrie details.` }, "primary_text_sentences"],
    ["four sentences of primary text", { primaryText: "Wide-leg cut. Linen pants. Cowrie details. Hand-beaded." }, "primary_text_sentences"],
    ["a description of two sentences", { description: "Wide-leg pants. In linen." }, "description_sentences"],
    ["a description of 20 words", { description: Array.from({ length: 20 }, () => "linen").join(" ") }, "description_words"],
    ["an empty angle", { angleUsed: " " }, "angle_used_missing"],
  ])("%s is regenerated once, with the rule named and recorded", async (_label, changes, rule) => {
    const result = await generate([copyWith(changes), GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "style_rules_failed"], ["copy_retry", 1, "ok"], ["targeting", 1, "ok"]]);
    expect(failedRules()).toEqual([[rule], null, null]);
    expect(commit.mock.calls[0][0].p_copy.headline).toBe(COPY.headline);
  });

  it("tells the retry what to fix, and gives it the same contract", async () => {
    await generate([LONG_HEADLINE, GOOD_COPY, TARGETING]);
    expect(promptOf(model.calls[1])).toContain("The headline has 10 words. It must have 1 to 8.");
    expect(model.calls[1].body.output_config).toEqual(model.calls[0].body.output_config);
    expect(model.calls[1].body.system).toEqual(model.calls[0].body.system);
  });

  it("copy still over a limit after its retry is style_rules_failed (422): not cut to fit, no third attempt, no charge", async () => {
    expectCoded(await generate([LONG_HEADLINE, LONG_HEADLINE, GOOD_COPY, TARGETING]), "style_rules_failed", 422);
    expect(trail()).toEqual([["copy", 1, "style_rules_failed"], ["copy_retry", 1, "style_rules_failed"]]);
    expect(failedRules()).toEqual([["headline_words"], ["headline_words"]]);
    expect(model.calls).toHaveLength(2);
  });

  it("shares the one retry between claims and limits", async () => {
    expectCoded(await generate([UNSUPPORTED_COPY, LONG_HEADLINE, GOOD_COPY]), "style_rules_failed", 422);
    expect(trail()).toEqual([["copy", 1, "claims_unsupported"], ["copy_retry", 1, "style_rules_failed"]]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["on-screen text of 9 words", { on_screen_text: "Room in every single step you take all day" }, "hook_on_screen_words"],
    ["a visual direction of 301 characters", { visual_cue: "The wide-leg cut in motion. ".padEnd(301, "x") }, "visual_direction_characters"],
  ])("hooks with %s use the one hooks recovery", async (_label, changes, rule) => {
    const over = hooksWith(changes);
    const result = await generate([GOOD_COPY, targetingWith({ creative_hooks: over }), hooksOnly(HOOKS)]);
    expect(result.status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "style_rules_failed"], ["hooks_recovery", 1, "ok"]]);
    expect(failedRules()).toEqual([null, [rule], null]);

    records.rows = [];
    commit.mockClear();
    const failed = await generate([GOOD_COPY, targetingWith({ creative_hooks: over }), hooksOnly(over), hooksOnly(HOOKS)]);
    expectCoded(failed, "style_rules_failed", 422);
    expect(failed.body.message).toBe("The creative hooks did not meet the writing rules. Please retry. No credit was charged.");
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "style_rules_failed"], ["hooks_recovery", 1, "style_rules_failed"]]);
  });

  it("keeps a visual direction of exactly 300 characters whole", async () => {
    const visual_cue = "The wide-leg cut in motion. ".padEnd(300, "x");
    expect((await generate([GOOD_COPY, targetingWith({ creative_hooks: hooksWith({ visual_cue }) })])).status).toBe(200);
    expect(commit.mock.calls[0][0].p_response.creative_hooks[0].visual_cue).toBe(visual_cue);
  });
});

describe("the writer's note (Task 5; D7)", () => {
  it.each([null, "", "  "])("a note of %j is saved as null: nothing is written in its place", async (copywriterNote) => {
    const result = await generate([copyWith({ copywriterNote }), TARGETING]);
    expect(result.status).toBe(200);
    const args = commit.mock.calls[0][0];
    expect(args.p_copy.copywriter_note).toBeNull();
    expect(args.p_context.generatedCopy.copywriterNote).toBeNull();
    expect(args.p_response.copywriterNote).toBeNull();
    expect(JSON.stringify(args)).not.toMatch(/Written to catch feed attention/);
  });

  it("a retry's missing note is not filled from the first answer", async () => {
    await generate([copyWith({ headline: "✨" }), copyWith({ copywriterNote: null }), TARGETING]);
    expect(commit.mock.calls[0][0].p_copy.copywriter_note).toBeNull();
  });

  it("a note the model wrote is kept", async () => {
    await generate([GOOD_COPY, TARGETING]);
    expect(commit.mock.calls[0][0].p_copy.copywriter_note).toBe(COPY.copywriterNote);
  });
});

describe("what code decides (Task 5; D5, I4)", () => {
  const OFFER = {
    id: "gid://shopify/DiscountAutomaticNode/1", title: "Store-wide 20%", summary: "20% off", status: "ACTIVE", type: "DiscountAutomaticBasic",
    starts_at: "2026-09-01T00:00:00Z", ends_at: null, value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
  };

  it("offers the model only the buttons the product is eligible for, and records them with the rules' versions", async () => {
    await generate([GOOD_COPY, TARGETING]);
    expect(ctasOffered(model.calls[0])).toEqual(["Shop Now", "Learn More", "Order Now"]);
    const args = commit.mock.calls[0][0];
    expect(args.p_context.creativeRules).toEqual({ textCounting: 1, ctaMap: 1, timingTemplate: 1, metaApi: "v25.0", eligibleCtas: ["Shop Now", "Learn More", "Order Now"] });
    expect(JSON.parse(args.p_evidence.canonical)).toMatchObject({ schema_version: 1, versions: { text_counting: 1, cta_mapping: 1 } });
    // A brief makes one reading of the mirror: its package and its buttons come from the same one.
    expect(mirror.lookups).toHaveLength(1);
  });

  it("a product that cannot be bought now is offered Learn More only", async () => {
    mirror.source.mockImplementation(() => ({ ...SOURCE, variants: SOURCE.variants.map((v) => ({ ...v, available_for_sale: false })) }));
    expectCoded(await generate([GOOD_COPY]), "output_invalid", 502);
    expect(ctasOffered(model.calls[0])).toEqual(["Learn More"]);
  });

  it("Get Offer needs shop context read in the last 24 hours", async () => {
    const withOffer = (synced_at: string) => ({ ...SOURCE, context: { ...SOURCE.context, discounts: [OFFER], synced_at } });
    mirror.source.mockImplementation(() => withOffer(new Date(Date.now() - 3_600_000).toISOString()));
    await generate([GOOD_COPY, TARGETING]);
    expect(ctasOffered(model.calls[0])).toContain("Get Offer");
    model.calls = [];
    mirror.source.mockImplementation(() => withOffer(new Date(Date.now() - 25 * 3_600_000).toISOString()));
    await generate([GOOD_COPY, TARGETING]);
    expect(ctasOffered(model.calls[0])).not.toContain("Get Offer");
  });

  it("the recorded prompt version covers the buttons offered", async () => {
    await generate([GOOD_COPY, TARGETING]);
    mirror.source.mockImplementation(() => ({ ...SOURCE, product: { ...SOURCE.product, online_store_url: null } }));
    await generate([copyWith({ cta: "Learn More" }), TARGETING]);
    const [shop, , learn] = records.rows.map((row) => row.prompt_version);
    expect(shop).not.toBe(learn);
    expect(commit.mock.calls.map(([args]) => JSON.parse(args.p_evidence.canonical).versions.prompt.copy_system)).toEqual([shop, learn]);
  });

  it("writes the launch timing from recorded order days, and the product title from the catalogue", async () => {
    await generate([GOOD_COPY, TARGETING]);
    const { aiInsights } = commit.mock.calls[0][0].p_context;
    expect(aiInsights.timing).toEqual({
      peak_days: ["Friday"],
      launch_recommendation: "Consider launching at the start of Friday in your ad account timezone.",
      reasoning: "Historical order days describe past purchases, not predicted ad performance. Keep a consistent test schedule.",
    });
    expect(commit.mock.calls[0][0].p_campaign.product_name).toBe(PRODUCT);
  });
});

describe("without model access", () => {
  it("answers model_unavailable (503) before any call or record", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expectCoded(await generate([GOOD_COPY]), "model_unavailable", 503);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  });
});

describe("the product is the server's, found by its Shopify ID (Phase 6, task 4; I1)", () => {
  /** A refusal before any lookup: 400, uncharged, the refused fields named, nothing looked up, called or saved. */
  function expectRefused(result: { status: number; body: Record<string, unknown> }, fields: string[]) {
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: "invalid_request", charged: false, requestId: REQUEST_ID, fields });
    expect(isDefinitiveGenerationResponse(result.status, result.body)).toBe(true);
    expect(mirror.lookups).toHaveLength(0);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
    expect(commit).not.toHaveBeenCalled();
  }

  it.each(REMOVED_REQUEST_FIELDS)("refuses %s from the browser, naming it", async (field) => {
    const result = await generate([GOOD_COPY, TARGETING], { requestId: REQUEST_ID, brandName: "KASA", productId: PRODUCT_ID, [field]: "x" });
    expectRefused(result, [field]);
    expect(result.body.message).toContain(field);
  });

  it("refuses a workspace, a shop or any other field the browser invents", async () => {
    for (const field of ["workspaceId", "shopDomain", "storePrices", "storeDataForApi"]) {
      expectRefused(await generate([GOOD_COPY], { requestId: REQUEST_ID, brandName: "KASA", productId: PRODUCT_ID, [field]: "x" }), [field]);
    }
  });

  it("refuses a new brief without a product ID, and an ID that is not a Shopify product ID", async () => {
    expectRefused(await generate([GOOD_COPY], { requestId: REQUEST_ID, brandName: "KASA" }), ["productId"]);
    expectRefused(await generate([GOOD_COPY], { requestId: REQUEST_ID, brandName: "KASA", productId: "gid://shopify/Product/1001" }), ["productId"]);
    expectRefused(await generate([GOOD_COPY], { requestId: REQUEST_ID, brandName: "KASA", productId: -4 }), ["productId"]);
  });

  it("an unknown product is product_not_found (404): no model call, no record, no save", async () => {
    expectCoded(await generate([GOOD_COPY, TARGETING], { requestId: REQUEST_ID, brandName: "KASA", productId: 999999 }), "product_not_found", 404);
    expect(model.calls).toHaveLength(0);
    expect(records.rows).toHaveLength(0);
  });

  it("looks the product up only in the signed-in user's own workspace, so another workspace's product is not found", async () => {
    // brief_evidence_source answers null for another workspace's product (supabase/tests/evidence-packages.db.test.mjs).
    mirror.source.mockReset().mockResolvedValue(null);
    expectCoded(await generate([GOOD_COPY, TARGETING]), "product_not_found", 404);
    expect(mirror.lookups).toEqual([[WORKSPACE, "user_test", PRODUCT_ID]]);
    expect(model.calls).toHaveLength(0);
  });

  it("never uses a snapshot of another shop for the package: nothing is called", async () => {
    shop.key = 8;
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(409);
    expect(result.body.charged).toBe(false);
    expect(model.calls).toHaveLength(0);
    expect(commit).not.toHaveBeenCalled();
  });

  it("writes the prompt from the package: the mirror's facts, the merchant's notes apart, and no sibling product", async () => {
    const notes = "Restocked for the dry season, in time for Lagos weddings.";
    const result = await generate([GOOD_COPY, TARGETING], { requestId: REQUEST_ID, brandName: "KASA", productId: PRODUCT_ID, merchantDescription: notes });
    expect(result.status).toBe(200);
    const copyPrompt = promptOf(model.calls[0]);
    expect(copyPrompt).toContain(`Product: ${PRODUCT}`);
    expect(copyPrompt).toContain(`Shopify product description: ${DESCRIPTION}`);
    expect(copyPrompt).toContain("Product Price: 10000.00 NGN");
    expect(copyPrompt).toContain(`Merchant's notes for this brief (context only`);
    expect(copyPrompt).toContain(notes);
    expect(copyPrompt).not.toMatch(/\bverified\b/i);
    for (const call of model.calls) expect(promptOf(call)).not.toContain(SIBLING);
    // The notes are kept with the brief; the package records only their fingerprint.
    const args = commit.mock.calls[0][0];
    expect(args.p_context.merchantDescription).toBe(notes);
    expect(args.p_evidence.canonical).not.toContain(notes);
    expect(JSON.parse(args.p_evidence.canonical).context.merchant_description).toMatchObject({ provenance: "merchant_stated", claimable: false });
  });

  it("never takes the merchant's notes as evidence: a claim only they make is refused", async () => {
    const silk = copyWith({
      headline: "Pure silk, made to move",
      primaryText: `${PRODUCT} are wide-leg pants. They are made in pure silk.`,
      description: "Silk wide-leg pants",
      angleUsed: "Silk",
    });
    const result = await generate([silk, silk], { requestId: REQUEST_ID, brandName: "KASA", productId: PRODUCT_ID, merchantDescription: "Made of pure silk." });
    expectCoded(result, "claims_unsupported", 422);
  });

  it("commits the package sealed after the last model call: canonical, hashed, of this workspace and shop, and linked", async () => {
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    const args = commit.mock.calls[0][0];
    const { sha256, canonical } = args.p_evidence;
    expect(sha256).toBe(createHash("sha256").update(canonical).digest("hex"));
    const pkg = JSON.parse(canonical);
    expect(canonicalJson(pkg)).toBe(canonical);
    expect(pkg).toMatchObject({
      schema_version: 1,
      workspace: { id: WORKSPACE },
      shop: { shop_key: 7, myshopify_domain: "kasa.myshopify.com" },
      product: { shopify_id: PRODUCT_ID, title: PRODUCT },
      code_only: { sibling_titles: [SIBLING] },
    });
    // The economics and assessment runs are recorded in the package; they ran after both model calls.
    expect(runs).toMatchObject({ economicsAt: 2, assessmentAt: 2, productIds: ["1001"] });
    expect(pkg.calculated.economics).toMatchObject({ status: "unavailable", reason: "not_recorded", run_id: null });
    // The prompt version the package records is the one the gateway recorded for the copy step.
    expect(pkg.versions.prompt.copy_system).toBe(records.rows[0].prompt_version);
    // The brief names its package, and maps each claim, on every surface, to the facts that support it (task 6).
    expect(args.p_context.evidencePackage).toEqual({ sha256, schemaVersion: 1, capturedAt: pkg.captured_at });
    const { mapping, ...evidence } = args.p_context.evidence;
    expect(evidence).toEqual({ rulesVersion: 1, claimRulesVersion: 1, currentSources: null, offerValidUntil: null });
    expect(new Set(mapping.map((claim: { surface: string }) => claim.surface))).toEqual(new Set(["headline", "primary_text", "description", "writers_note", "hook_on_screen_text", "hook_primary_text", "hook_visual_direction"]));
    expect(mapping.map((claim: { claim: string }) => claim.claim.toLowerCase())).toEqual(expect.arrayContaining(["linen", "hand-beaded"]));
    for (const claim of mapping) expect(claim).toMatchObject({ route: "catalogue", fact_ids: ["product.description"], source_label: "From your Shopify product data" });
    expect(args.p_context.productShopifyId).toBe("1001");
    // The campaign's product fields are the catalogue's, never the browser's.
    expect(args.p_campaign).toMatchObject({ product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00" });
  });

  it("records no price when no variant is available for sale: not the snapshot's, the store's average order value or 0", async () => {
    mirror.source.mockImplementation(() => ({ ...SOURCE, variants: SOURCE.variants.map((v) => ({ ...v, available_for_sale: false })) }));
    const result = await generate([copyWith({ cta: "Learn More" }), TARGETING]);
    expect(result.status).toBe(200);
    const args = commit.mock.calls[0][0];
    // The snapshot's mirrored product is priced 10000 and its average order value is 10000: neither is this product's price.
    expect(args.p_campaign.product_price).toBeNull();
    // Undefined is dropped when the context is written as JSON: the brief carries no price at all, never 0.
    expect(JSON.parse(JSON.stringify(args.p_context))).not.toHaveProperty("productPrice");
    // The bounded evidence the brief saves records no price either: not the mirrored 10000.
    expect(args.p_context.storeInsights.products[0].price).toBeNull();
    expect(args.p_context.storeInsights.products[0].price).not.toBe(10000);
    const targetingPrompt = promptOf(model.calls[1]);
    expect(targetingPrompt).toContain("Price: Not recorded");
    expect(targetingPrompt).not.toContain("Price: 10000");
  });

  it("states the package's lowest saleable price to the targeting step and keeps it in the brief's context", async () => {
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    expect(promptOf(model.calls[1])).toContain("Price: 10000 NGN");
    const args = commit.mock.calls[0][0];
    expect(args.p_context.productPrice).toBe(10000);
    expect(args.p_context.storeInsights.products[0].price).toBe(10000);
    expect(args.p_campaign.product_price).toBe("10000.00");
  });

  it("a shop rebound during the generation is product_not_found (the commit refuses the package's scope)", async () => {
    commit.mockReset().mockRejectedValue(new Error("evidence_package_scope"));
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(404);
    expect(result.body).toMatchObject({ code: "product_not_found", charged: false, requestId: REQUEST_ID });
  });

  it("a commit that could not get a lock in time is policy_gate_busy: 503, uncharged, with Retry-After, and not tried again (0071)", async () => {
    commit.mockReset().mockRejectedValue(new Error("policy_gate_busy"));
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result).toMatchObject({ status: 503, retryAfter: "5", body: { code: "policy_gate_busy", charged: false, requestId: REQUEST_ID } });
    expect(isDefinitiveGenerationResponse(result.status, result.body)).toBe(true);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it("a deadlock in the commit stays an unconfirmed save: 503, not declared uncharged, so the browser asks for the receipt", async () => {
    commit.mockReset().mockRejectedValue(new Error("Could not confirm the brief was saved. Please retry."));
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result).toMatchObject({ status: 503, retryAfter: null });
    expect(result.body).not.toHaveProperty("charged");
    expect(isDefinitiveGenerationResponse(result.status, result.body)).toBe(false);
  });
});

const CAMPAIGN_ID = "3b9d7c1e-2f4a-4c6b-8d0e-1a2b3c4d5e6f";
const variation = (extra: Record<string, unknown> = {}) => ({
  requestId: REQUEST_ID, brandName: "KASA", isRegeneration: true, campaignId: CAMPAIGN_ID, tonePreference: "Playful", ...extra,
});
/** The sealed package of a first brief, captured from `captured` (the default snapshot unless a test says otherwise). */
function storedPackage(captured: unknown = snapshot) {
  const draft = buildEvidencePackage({
    source: SOURCE as unknown as EvidenceSource, snapshot: captured as never, capturedAt: "2026-10-01T00:00:00.000Z",
    merchantDescription: null, versions: { copySystemPrompt: "sha256:older", modelRouting: "older" },
  });
  return sealEvidencePackage(draft, { economics: null, assessment: null });
}

describe("variations keep the kind of brief they vary (task 4)", () => {
  it("a legacy brief is varied by name, from the saved brief and the server's snapshot, without a package", async () => {
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: null, brief_data: { productName: PRODUCT, isNewLaunch: true } }];
    const result = await generate([copyWith({ cta: "Learn More" }), TARGETING], variation());
    expect(result.status).toBe(200);
    expect(mirror.lookups).toHaveLength(0);
    const args = commit.mock.calls[0][0];
    expect(args.p_evidence).toBeNull();
    // Without a package there is no evidence for any other button (task 5).
    expect(ctasOffered(model.calls[0])).toEqual(["Learn More"]);
    expect(args.p_context.creativeRules.eligibleCtas).toEqual(["Learn More"]);
    expect(args.p_campaign_id).toBe(CAMPAIGN_ID);
    expect(args.p_campaign).toMatchObject({ product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000", campaign_goal: "Drive Website Sales" });
    expect(args.p_context.isNewLaunch).toBe(true);
    expect(args.p_context.evidencePackage).toBeUndefined();
    expect(promptOf(model.calls[0])).toContain("NEW LAUNCH BRIEF");
    expect(promptOf(model.calls[0])).toContain(`Shopify product description: ${DESCRIPTION}`);
    // It keeps reading the snapshot by name, so it records which snapshot that was and no figures of its own.
    expect(args.p_context.performanceMetrics).toEqual({
      version: 1, kind: "legacy", targeting: "generated",
      snapshot: { source: "shop_insights", shop_key: 7, computed_at: COMPUTED_AT, as_of: "2026-09-26T00:00:00.000Z", schema_version: null },
    });
  });

  it("a package brief is varied from its stored package, re-sealed for the same product; the mirror is read again only for the buttons", async () => {
    const stored = storedPackage();
    mirror.stored.mockImplementation(async (sha: string) => (sha === stored.sha256 ? parseStoredPackage(stored.canonical) : null));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: stored.sha256, brief_data: { productName: PRODUCT, evidencePackage: { sha256: stored.sha256 }, merchantDescription: null } }];
    // Today's catalogue text differs: none of it reaches the brief.
    mirror.source.mockImplementation(() => ({ ...SOURCE, product: { ...SOURCE.product, title: "Renamed Pants", description_excerpt: "Now in pure silk." } }));
    const result = await generate([GOOD_COPY, TARGETING], variation());
    expect(result.status).toBe(200);
    expect(mirror.lookups).toEqual([[WORKSPACE, "user_test", PRODUCT_ID]]);
    for (const call of model.calls) expect(promptOf(call)).not.toMatch(/Renamed Pants|pure silk/);
    const args = commit.mock.calls[0][0];
    const pkg = JSON.parse(args.p_evidence.canonical);
    expect(pkg.captured_at).toBe("2026-10-01T00:00:00.000Z");
    expect(pkg.product.shopify_id).toBe(PRODUCT_ID);
    expect(pkg.facts).toEqual(JSON.parse(stored.canonical).facts);
    expect(pkg.versions.prompt.copy_system).toBe(records.rows[0].prompt_version);
    expect(args.p_campaign).toMatchObject({ product_name: PRODUCT, product_price: "10000.00" });
  });

  it("a variation's buttons follow the mirror as it is now, and an unreadable mirror leaves Learn More only", async () => {
    const stored = storedPackage();
    mirror.stored.mockImplementation(async () => parseStoredPackage(stored.canonical));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: stored.sha256, brief_data: { productName: PRODUCT, evidencePackage: { sha256: stored.sha256 }, merchantDescription: null } }];
    for (const now of [
      () => ({ ...SOURCE, product: { ...SOURCE.product, status: "ARCHIVED" } }),
      () => null,
      () => { throw new Error("mirror unavailable"); },
    ]) {
      model.calls = [];
      commit.mockClear();
      mirror.source.mockImplementation(now);
      expect((await generate([copyWith({ cta: "Learn More" }), TARGETING], variation())).status).toBe(200);
      expect(ctasOffered(model.calls[0])).toEqual(["Learn More"]);
      expect(commit.mock.calls[0][0].p_context.creativeRules.eligibleCtas).toEqual(["Learn More"]);
    }
  });

  it("a package brief whose package was erased is product_not_found (404), never varied by name", async () => {
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: null, brief_data: { productName: PRODUCT, evidencePackage: { sha256: "f".repeat(64) } } }];
    expectCoded(await generate([GOOD_COPY, TARGETING], variation()), "product_not_found", 404);
    expect(model.calls).toHaveLength(0);
  });

  it("a variation that names another product is refused before any model call", async () => {
    const stored = storedPackage();
    mirror.stored.mockResolvedValue(parseStoredPackage(stored.canonical));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: stored.sha256, brief_data: { productName: PRODUCT, evidencePackage: { sha256: stored.sha256 } } }];
    const result = await generate([GOOD_COPY, TARGETING], variation({ productId: 1002 }));
    expect(result.status).toBe(409);
    expect(isDefinitiveGenerationResponse(result.status, result.body)).toBe(true);
    expect(model.calls).toHaveLength(0);
    expect(commit).not.toHaveBeenCalled();
  });
});

describe("current performance metrics with snapshot provenance (task 4 decision, 2026-12-06)", () => {
  /** A complete product decision, as the targeting prompt reads it (role reason, readiness, 60-day follow-up). */
  const decisionFor = (role: "Gateway" | "Consideration") => ({
    role, logic_version: 2, source: "shopify_accessible_paid_orders_and_catalog", as_of: "2026-09-25T00:00:00.000Z", role_confidence: "strong",
    first_order_count: 5, identified_first_orders: 6, first_order_reach: 0.4, later_order_count: 1, identified_later_orders: 2, later_order_reach: 0.1,
    role_reason: role === "Gateway" ? "It often starts a customer's first order." : "It sells mostly to returning buyers.",
    follow_up_60d: { eligible_first_order_buyers: 4, buyers_with_another_order: 1, repeat_rate: 0.25 },
    test_readiness: "planning_candidate", readiness_reasons: ["Enough paid orders to plan a test."], limitations: [],
  });
  /** The default snapshot with the product 1001 patched and its order aggregates patched. */
  const snapshotWith = (patch: Record<string, unknown>, orders: Record<string, unknown> = {}, rest: Record<string, unknown> = {}) => ({
    ...snapshot,
    ...rest,
    orders: { ...snapshot.orders, ...orders },
    products: snapshot.products.map((p) => (p.id === "1001" ? { ...p, ...patch } : p)),
  });

  it("a first brief records the snapshot it was written from, and the product's and the store's figures", async () => {
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    const context = commit.mock.calls[0][0].p_context;
    expect(context.performanceMetrics).toMatchObject({
      version: 1,
      kind: "package",
      targeting: "generated",
      snapshot: { source: "shop_insights", shop_key: 7, computed_at: COMPUTED_AT, as_of: "2026-09-26T00:00:00.000Z", schema_version: null },
      product: { units_sold: 3, revenue: 30000, in_stock: true, has_partial_stock: false, in_stock_variant_count: 1, total_variant_count: 1, unit_cost: null },
      store: {
        average_order_value: 10000, order_count: 3, orders_last_30_days: 3, repeat_customer_rate: 0, peak_days: ["Friday"],
        top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }], top_channel: null, analytics: null,
      },
      role: { value: null, source: null },
      new_launch: { value: false, units_sold: 3, threshold: 3, rule_version: 1 },
      price_less_unit_cost: { value: null, price: "10000.00", unit_cost: null, reason: "no_unit_cost" },
    });
    // generatedAt is when this version was generated: a valid time, later than both of the snapshot's, and neither of them.
    const generatedAt: string = context.generatedAt;
    expect(new Date(generatedAt).toISOString()).toBe(generatedAt);
    expect(Date.parse(generatedAt)).toBeGreaterThan(Date.parse(COMPUTED_AT));
    expect(Date.parse(generatedAt)).toBeGreaterThan(Date.parse("2026-09-26T00:00:00.000Z"));
    expect([COMPUTED_AT, context.performanceMetrics.snapshot.as_of]).not.toContain(generatedAt);
  });

  it("states one role to the copy step, the targeting step and the record: the classification, when the snapshot has no decision", async () => {
    current.snapshot = snapshotWith({ gateway_classification: "Gateway" });
    const result = await generate([GOOD_COPY, TARGETING]);
    expect(result.status).toBe(200);
    expect(promptOf(model.calls[0])).toContain("GATEWAY PRODUCT");
    expect(promptOf(model.calls[1])).toContain("Role in Store: Gateway Product");
    expect(commit.mock.calls[0][0].p_context.performanceMetrics.role).toEqual({ value: "Gateway", source: "gateway_classification" });
  });

  it("a variation after the store has moved on is written with today's figures, from the package's captured catalogue facts", async () => {
    // The package was captured when the product was a new-launch Gateway in a store whose average order value was 10000.
    const captured = storedPackage(snapshotWith({ units_sold: 1, product_decision: decisionFor("Gateway") }));
    const capturedPackage = JSON.parse(captured.canonical);
    expect(capturedPackage.calculated.gateway.value).toBe("Gateway");
    expect(capturedPackage.calculated.new_launch.value).toBe(true);
    expect(capturedPackage.context.average_order_value.value).toBe(10000);
    mirror.stored.mockImplementation(async (sha: string) => (sha === captured.sha256 ? parseStoredPackage(captured.canonical) : null));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: captured.sha256, brief_data: { productName: PRODUCT, evidencePackage: { sha256: captured.sha256 }, merchantDescription: null } }];
    // Now: a Consideration product with 40 units sold and a unit cost of 4000; the mirrored product's own price and margin differ.
    current.snapshot = snapshotWith(
      { units_sold: 40, product_decision: decisionFor("Consideration"), unit_cost: 4000, unit_cost_currency: "NGN", price: 9000, price_less_unit_cost: 5000 },
      { average_order_value: 12000 },
      { generated_at: "2026-11-20T00:00:00.000Z" },
    );
    current.computedAt = "2026-11-20T00:05:00.000Z";

    const result = await generate([GOOD_COPY, TARGETING], variation());
    expect(result.status).toBe(200);
    const copyPrompt = promptOf(model.calls[0]);
    expect(copyPrompt).toContain("CONSIDERATION PRODUCT");
    expect(copyPrompt).not.toContain("GATEWAY PRODUCT");
    expect(copyPrompt).not.toContain("NEW LAUNCH BRIEF");
    expect(copyPrompt).toContain("Store AOV: 12000");
    // The advertised price is the package's, not the mirrored product's 9000.
    expect(copyPrompt).toContain("Product Price: 10000.00 NGN");
    const targetingPrompt = promptOf(model.calls[1]);
    expect(targetingPrompt).toContain("Role in Store: Repeat Favorite");
    expect(targetingPrompt).toContain("Price less recorded unit cost: 6000");
    expect(targetingPrompt).not.toContain("Price less recorded unit cost: 5000");

    const args = commit.mock.calls[0][0];
    expect(args.p_context.performanceMetrics).toMatchObject({
      version: 1,
      kind: "package",
      targeting: "generated",
      snapshot: { source: "shop_insights", shop_key: 7, computed_at: "2026-11-20T00:05:00.000Z", as_of: "2026-11-20T00:00:00.000Z" },
      role: { value: "Consideration", source: "product_decision" },
      new_launch: { value: false, units_sold: 40 },
      price_less_unit_cost: { value: 6000, price: "10000.00", unit_cost: 4000, reason: null },
      store: { average_order_value: 12000 },
    });
    expect(args.p_context.isNewLaunch).toBe(false);
    // The brief keeps the package's product, with its captured price and the margin from it.
    expect(args.p_context.storeInsights.products[0]).toMatchObject({ id: "1001", price: 10000, price_less_unit_cost: 6000, unit_cost: 4000 });
    // Nothing refreshed was written into the package: what it captured about the product and the store is as it was.
    const committed = JSON.parse(args.p_evidence.canonical);
    expect(committed.calculated.gateway).toEqual(capturedPackage.calculated.gateway);
    expect(committed.calculated.new_launch).toEqual(capturedPackage.calculated.new_launch);
    expect(committed.context).toEqual(capturedPackage.context);
    expect(committed.facts).toEqual(capturedPackage.facts);
    expect(args.p_evidence.canonical).not.toMatch(/Consideration|performanceMetrics/);
  });
});

describe("what the brief claims (Phase 6, task 6)", () => {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const ENDS = "2099-01-31T00:00:00.000Z";
  const OFFER = {
    id: "gid://shopify/DiscountAutomaticNode/1", title: "Store-wide 20%", summary: "20% off", status: "ACTIVE", type: "DiscountAutomaticBasic",
    starts_at: "2026-09-01T00:00:00Z", ends_at: ENDS, value: { kind: "percentage", percentage: 0.2 }, buyers: "all", minimum: "none", items: { kind: "all" },
  };
  const RETURNS = { type: "REFUND_POLICY", url: "https://example.com/policies/refund-policy", body: "You may return any item within 30 days of delivery." };
  /** The mirror with this offer and this policy, read `offerAge` and `policyAge` hours ago. */
  const store = ({ offer = {}, offerAge = 1, policyAge = 1, body = RETURNS.body }: { offer?: Record<string, unknown> | null; offerAge?: number; policyAge?: number; body?: string } = {}) => () => ({
    ...SOURCE,
    context: { ...SOURCE.context, discounts: offer ? [{ ...OFFER, ...offer }] : [], synced_at: hoursAgo(offerAge) },
    settings: { ...SOURCE.settings, policies: { items: [{ ...RETURNS, body }] }, synced_at: hoursAgo(policyAge) },
  });
  const saying = (text: string) => copyWith({ primaryText: `${PRODUCT} are wide-leg linen pants. ${text}` });
  const refusedClaims = (result: { body: Record<string, unknown> }) => (result.body.claims as { surface: string; claim: string; category: string }[]).map((claim) => [claim.surface, claim.category]);

  it.each<[string, Record<string, unknown>, string, string]>([
    ["the writer's note", { copywriterNote: "Leads on the certified organic cotton." }, "writers_note", "certification"],
    ["the headline", { headline: "Fire-resistant wide-leg linen" }, "headline", "safety"],
    ["the description", { description: "Scratch-resistant linen pants" }, "description", "durability"],
  ])("is checked in %s: refused after the one retry, uncharged, and the claim is named", async (_label, change, surface, category) => {
    const result = await generate([copyWith(change), copyWith(change), TARGETING]);
    expectCoded(result, "claims_unsupported", 422);
    expect(refusedClaims(result)).toContainEqual([surface, category]);
    expect(result.body.message).toMatch(/^Your Shopify data does not support: "/);
    expect(records.rows.map((row) => row.failed_rule_ids)).toEqual([expect.arrayContaining([`claim_${category}`]), expect.arrayContaining([`claim_${category}`])]);
    expect(promptOf({ body: { messages: (model.calls[1].body.messages as unknown[]).slice(-1) } })).toMatch(/Unsupported claim in the /);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["on-screen text", { on_screen_text: "Child-safe by design." }, "hook_on_screen_text"],
    ["primary text", { primary_text_hook: "The award-winning pair." }, "hook_primary_text"],
    ["visual direction", { visual_cue: "Overlay: tested to last 10 years." }, "hook_visual_direction"],
  ])("is checked in a hook's %s: one recovery, told why, then refused", async (_label, change, surface) => {
    const bad = hooksWith(change);
    const recovered = await generate([GOOD_COPY, targetingWith({ creative_hooks: bad }), hooksOnly(HOOKS)]);
    expect(recovered.status).toBe(200);
    expect(promptOf(model.calls[2])).toMatch(/Unsupported claim in the /);
    commit.mockClear();
    records.rows = [];
    const refused = await generate([GOOD_COPY, targetingWith({ creative_hooks: bad }), hooksOnly(bad), hooksOnly(HOOKS)]);
    expectCoded(refused, "claims_unsupported", 422);
    expect(refusedClaims(refused).map(([where]) => where)).toContain(surface);
    expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "claims_unsupported"], ["hooks_recovery", 1, "claims_unsupported"]]);
  });

  it("states the current offer exactly, and records it with the date it ends", async () => {
    mirror.source.mockImplementation(store());
    expect((await generate([saying("Take 20% off."), TARGETING])).status).toBe(200);
    const { evidence } = commit.mock.calls[0][0].p_context;
    expect(evidence).toMatchObject({ claimRulesVersion: 1, offerValidUntil: ENDS, currentSources: { offers: [{ value: { kind: "percentage", percent: 20 }, valid_until: ENDS }], policies: [] } });
    expect(evidence.mapping).toContainEqual(expect.objectContaining({ category: "offer", route: "discount", valid_until: ENDS }));
  });

  it.each<[string, () => unknown, string, string]>([
    ["another value", store(), "Take 25% off.", "offer"],
    ["an offer that has ended", store({ offer: { ends_at: "2026-09-30T00:00:00Z" } }), "Take 20% off.", "offer"],
    ["an offer last read a day ago", store({ offerAge: 25 }), "Take 20% off.", "offer"],
    ["no offer", store({ offer: null }), "Take 20% off.", "offer"],
    ["another return period", store(), "Easy 60-day returns.", "store_policy"],
    ["a policy last read over a week ago", store({ policyAge: 7 * 24 + 1 }), "Easy 30-day returns.", "store_policy"],
    ["free shipping the policy denies", store({ body: "We do not offer free shipping." }), "Free shipping.", "store_policy"],
  ])("refuses %s", async (_label, current_, text, category) => {
    mirror.source.mockImplementation(current_);
    const result = await generate([saying(text), saying(text), TARGETING]);
    expectCoded(result, "claims_unsupported", 422);
    expect(refusedClaims(result)).toEqual([["primary_text", category]]);
  });

  it("checks the finished brief again: an offer that ended while the hooks were written is refused, uncharged", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      mirror.source.mockImplementation(store({ offer: { ends_at: new Date(Date.now() + 1000).toISOString() } }));
      const slow = Object.defineProperty({ ...(TARGETING as object) }, "stop_reason", { get: () => { vi.setSystemTime(Date.now() + 2000); return "end_turn"; } });
      const result = await generate([saying("Take 20% off."), slow]);
      expectCoded(result, "claims_unsupported", 422);
      expect(trail()).toEqual([["copy", 1, "ok"], ["targeting", 1, "ok"]]);
      expect(runs.economicsAt).toBe(-1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("checks a variation's offers and policies against the store as it is now, and its catalogue facts against its package", async () => {
    const stored = storedPackage();
    mirror.stored.mockImplementation(async () => parseStoredPackage(stored.canonical));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: stored.sha256, brief_data: { productName: PRODUCT, evidencePackage: { sha256: stored.sha256 }, merchantDescription: null } }];
    mirror.source.mockImplementation(store());
    expect((await generate([saying("Take 20% off. 30-day returns."), TARGETING], variation())).status).toBe(200);
    expect(commit.mock.calls[0][0].p_context.evidence).toMatchObject({ offerValidUntil: ENDS, currentSources: { policies: [{ id: "policy:REFUND_POLICY" }] } });
    commit.mockClear();
    mirror.source.mockImplementation(() => { throw new Error("mirror unavailable"); });
    const unread = copyWith({ cta: "Learn More", primaryText: "Take 20% off." });
    expectCoded(await generate([unread, unread, TARGETING], variation()), "claims_unsupported", 422);
  });

  it("holds a legacy variation to the snapshot's own facts, and records the rules it was checked under", async () => {
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: "Made of pure silk.", product_price: "10000", campaign_goal: "Drive Website Sales" };
    campaigns.versions = [{ attempt_number: 1, evidence_package_sha256: null, brief_data: { productName: PRODUCT } }];
    expect((await generate([copyWith({ cta: "Learn More" }), TARGETING], variation())).status).toBe(200);
    const { evidence } = commit.mock.calls[0][0].p_context;
    expect(evidence).toMatchObject({ claimRulesVersion: 1, currentSources: null, offerValidUntil: null });
    expect(evidence).not.toHaveProperty("rulesVersion");
    expect(evidence.mapping).toContainEqual(expect.objectContaining({ category: "materials", fact_ids: ["snapshot.description"] }));
    commit.mockClear();
    const silk = copyWith({ cta: "Learn More", headline: "Pure silk, made to move" });
    expectCoded(await generate([silk, silk, TARGETING], variation()), "claims_unsupported", 422);
  });
});

describe("a variation that reuses its saved targeting and hooks (Task 5)", () => {
  const TARGETING_SAVED = { locations: [], age_min: 30, age_max: 52, age_reasoning: "Saved buyers.", gender: "Women", interests: [] };
  const OVER_LIMIT = hooksWith({ on_screen_text: "Room in every single step you take all day" });
  /** One saved version with these hooks, from a package unless `legacy`. */
  function save(creative_hooks: unknown, { legacy = false, ...briefData }: Record<string, unknown> = {}) {
    const captured = storedPackage();
    mirror.stored.mockImplementation(async (sha: string) => (sha === captured.sha256 ? parseStoredPackage(captured.canonical) : null));
    campaigns.campaign = { id: CAMPAIGN_ID, product_name: PRODUCT, product_description: DESCRIPTION, product_price: "10000.00", campaign_goal: "Drive Website Sales" };
    const aiInsights = {
      creative_hooks, targeting: TARGETING_SAVED,
      budget: { recommended_duration_days: 14, reasoning: "Test budget.", currency: "NGN" }, advantage_plus_guidance: {},
    };
    campaigns.versions = [{
      attempt_number: 1, evidence_package_sha256: legacy ? null : captured.sha256,
      brief_data: {
        productName: PRODUCT, goal: "Drive Website Sales", aiInsights,
        ...(legacy ? {} : { evidencePackage: { sha256: captured.sha256 }, merchantDescription: null }), ...briefData,
      },
    }];
    return JSON.stringify(campaigns.versions);
  }

  it("makes only the copy call when the saved hooks meet today's rules, and says so", async () => {
    save(HOOKS);
    const result = await generate([GOOD_COPY], variation());
    expect(result.status).toBe(200);
    expect(model.calls).toHaveLength(1);
    const context = commit.mock.calls[0][0].p_context;
    expect(context.performanceMetrics).toMatchObject({ kind: "package", targeting: "reused" });
    // The saved hooks are kept as they are; the timing is written again, under the version this brief records.
    expect(context.aiInsights.creative_hooks).toEqual(HOOKS);
    expect(context.aiInsights.timing.peak_days).toEqual(["Friday"]);
    expect(context.creativeRules.timingTemplate).toBe(1);
  });

  it.each<[string, unknown]>([
    ["over the on-screen limit", OVER_LIMIT],
    ["over the visual direction limit", hooksWith({ visual_cue: "The wide-leg cut in motion. ".padEnd(301, "x") })],
    ["only two", HOOKS.slice(0, 2)],
    ["four", [...HOOKS, { ...HOOKS[0], angle: "Contrarian / Curiosity" }]],
    ["sharing an angle", hooksWith({ angle: HOOKS[1].angle })],
    ["missing", []],
  ])("saved hooks that are %s are generated once by the hooks recovery; the audience stays as saved", async (_label, hooks) => {
    const before = save(hooks);
    const result = await generate([GOOD_COPY, hooksOnly(HOOKS)], variation());
    expect(result.status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "ok"], ["hooks_recovery", 1, "ok"]]);
    const { p_context: context, p_response: response } = commit.mock.calls[0][0];
    for (const saved of [context.aiInsights.creative_hooks, response.creative_hooks, response.aiInsights.creative_hooks]) expect(saved).toEqual(HOOKS);
    expect(context.aiInsights).toMatchObject({ creative_hooks_status: "generated", targeting: TARGETING_SAVED });
    expect(context.performanceMetrics.targeting).toBe("reused");
    // The earlier version is history: it keeps the hooks it was saved with.
    expect(JSON.stringify(campaigns.versions)).toBe(before);
  });

  it("fails closed when the one recovery fails too: coded, nothing saved or charged, no further attempt", async () => {
    for (const [recovery, code, http] of [
      [hooksOnly(OVER_LIMIT), "style_rules_failed", 422], [hooksOnly([]), "hooks_unusable", 502], [text("{}"), "output_invalid", 502],
      [text("", "refusal"), "model_refused", 422], [new APIConnectionTimeoutError(), "model_timeout", 503],
    ] as const) {
      records.rows = [];
      const before = save(OVER_LIMIT);
      expectCoded(await generate([GOOD_COPY, recovery, hooksOnly(HOOKS)], variation()), code, http);
      expect(trail()).toEqual([["copy", 1, "ok"], ["hooks_recovery", 1, code]]);
      expect(JSON.stringify(campaigns.versions)).toBe(before);
    }
  });

  it("uses the hooks the merchant already recovered for that version, without another call", async () => {
    save([], { recovered_creative_hooks: HOOKS });
    expect((await generate([GOOD_COPY], variation())).status).toBe(200);
    expect(model.calls).toHaveLength(1);
    expect(commit.mock.calls[0][0].p_context.aiInsights).toMatchObject({ creative_hooks: HOOKS, creative_hooks_status: "generated" });
  });

  it("writes new hooks when the saved ones state an offer the store no longer runs (task 6)", async () => {
    save(hooksWith({ on_screen_text: "Take 20% off." }));
    expect((await generate([GOOD_COPY, hooksOnly(HOOKS)], variation())).status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "ok"], ["hooks_recovery", 1, "ok"]]);
    expect(commit.mock.calls[0][0].p_context.aiInsights.creative_hooks).toEqual(HOOKS);
  });

  it("holds a legacy brief's saved hooks to the same rules", async () => {
    save(OVER_LIMIT, { legacy: true });
    expect((await generate([copyWith({ cta: "Learn More" }), hooksOnly(HOOKS)], variation())).status).toBe(200);
    expect(trail()).toEqual([["copy", 1, "ok"], ["hooks_recovery", 1, "ok"]]);
    expect(commit.mock.calls[0][0].p_context.aiInsights.creative_hooks).toEqual(HOOKS);
  });

  it("never sends the recovery another product's title or the saved hooks", async () => {
    save(OVER_LIMIT);
    await generate([GOOD_COPY, hooksOnly(HOOKS)], variation());
    expect(promptOf(model.calls[1])).not.toContain(SIBLING);
    expect(promptOf(model.calls[1])).not.toContain("Room in every single step");
  });
});
