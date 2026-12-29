import { expect, it, vi } from "vitest";
import type { StoreData } from "./store-data";
import type { BriefWriting } from "./insights-engine";

const createMessage = vi.hoisted(() => vi.fn());
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = { create: createMessage };
  },
}));
// Generation records (Phase 6, task 3) are captured instead of written: one per model attempt.
const records = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[], settled: [] as [string | null, string][] }));
vi.mock("@/platform/ai/records", () => ({
  insertAttempt: async (row: Record<string, unknown>) => { records.rows.push(row); return `record-${records.rows.length}`; },
  settleAttempt: async (id: string | null, outcome: string) => { records.settled.push([id, outcome]); },
}));

import { briefTarget, generateCreativeHooksOnly, generateRecommendations, generateTargetingProfile, siblingCatalog } from "./insights-engine";
import { startGenerationRun } from "@/platform/ai/gateway";

const DEMOGRAPHICS = { gender: "All", demographic_justification: "Broad.", age_min: 25, age_max: 44, age_reasoning: "Core buyers." };
/** A finished structured answer (Phase 6, task 5). */
const answer = (value: unknown, usage = { input_tokens: 100, output_tokens: 30 }) =>
  ({ usage, stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(value) }] });
/** The brief a step writes for: the product's own words, no offer and no policy. */
const writingFor = (store: StoreData, product: StoreData["products"][number]): BriefWriting => ({
  rulesAt: () => ({
    target: briefTarget(product), catalog: siblingCatalog(store),
    evidence: {
      title: product.name, category: null, merchant: [{ id: "description", source: "catalogue", key: null, text: product.description ?? "" }],
      offers: { facts: [], unavailable: null }, policies: { facts: [], unavailable: null },
    },
  }),
  context: { campaign: { brandName: "KASA", goal: "Drive Website Sales", audience: "Broad", tone: "Let AI decide", notes: null }, decisions: null },
});
const HOOKS = [
  {
    angle: "Problem / Friction",
    visual_cue: "Open on the wide-leg cut in motion.",
    on_screen_text: "Room in every step.",
    primary_text_hook: "See how the wide-leg cut moves on Ego Pants (Noir).",
  },
  {
    angle: "Material / Craftsmanship",
    visual_cue: "Macro shot of the hand-beaded cowrie details.",
    on_screen_text: "Hand-beaded cowrie details.",
    primary_text_hook: "A closer view of the hand-beaded cowrie details.",
  },
  {
    angle: "Identity / Status",
    visual_cue: "Style the pants with two different tops.",
    on_screen_text: "One pair. Two looks.",
    primary_text_hook: "Build a look around Ego Pants (Noir).",
  },
];

it("for a brief, returns the hooks as written, so that one correction covers them and the copy together", async () => {
  const product: StoreData["products"][number] = {
    id: "pants-1",
    name: "Ego Pants (Noir)",
    revenue: 30000,
    units_sold: 3,
    in_stock: true,
    price: 10000,
    collection: "Pants",
    image_url: "",
    should_advertise: true,
    description: "Wide-leg linen pants with hand-beaded cowrie details.",
    tags: ["linen"],
    product_type: "Pants",
    has_partial_stock: false,
    in_stock_variant_count: 1,
    total_variant_count: 1,
  };
  const store = {
    store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
    orders: {
      total_revenue: 30000, order_count: 3, average_order_value: 10000,
      top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
      peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0,
      revenue_last_30_days: 30000, orders_last_30_days: 3,
    },
    products: [product],
    customers: { total_count: 3, new_count: 3, returning_count: 0 },
    generated_at: "2026-09-26T00:00:00.000Z",
  } as StoreData;

  createMessage.mockReset().mockResolvedValueOnce(answer({ demographics: DEMOGRAPHICS, creative_hooks: HOOKS.slice(0, 2) }));

  const profile = await generateTargetingProfile(store, 1, 50, null, product, null, undefined, writingFor(store, product));

  expect(createMessage).toHaveBeenCalledTimes(1);
  // One record, and what the rules found in the first answer: a hook is missing.
  expect(records.rows.slice(-1).map((row) => [row.step, row.attempt, row.outcome])).toEqual([["targeting", 1, "ok"]]);
  expect(records.settled.at(-1)).toEqual([`record-${records.rows.length}`, "hooks_unusable"]);
  expect(profile.creative_hooks).toEqual(HOOKS.slice(0, 2));
  expect(profile.generation_status).toBe("generated");
});

/** All three openings are a real moment told as one flow, nobody in them reviews the product, and what it does comes from the merchant only. */
const NATURAL = /All three openings must feel like a real moment[\s\S]*The three texts are one flow[\s\S]*never gives a verdict on the product[\s\S]*it does only what the merchant says/;

it("tells the targeting step nothing about the shop's other products, and nothing it does not use (Phase 6, task 10; AI-05)", async () => {
  const product = {
    id: "pants-1", name: "Ego Pants (Noir)", revenue: 30000, units_sold: 3, in_stock: true, price: 10000, collection: "Pants", image_url: "",
    should_advertise: true, product_type: "Pants", has_partial_stock: false, in_stock_variant_count: 1, total_variant_count: 1,
    description: "Wide-leg linen pants. Pair them with the Tidewater Blazer.", tags: ["linen", "with-tidewater-blazer"], url: "https://example.com/products/ego-pants",
    catalog_claims: [{ key: "custom.pairs_with", value: "Tidewater Blazer", source: "product_metafield" }, { key: "custom.fabric", value: "Linen", source: "product_metafield" }],
    product_decision: {
      role: "Gateway", role_reason: "It starts most first orders.", test_readiness: "ready", readiness_reasons: [], follow_up_60d: { repeat_rate: null },
      post_entry_bridge: { repeat_buyers_from_entry: 9, top_next_product_name: "Tidewater Blazer", top_next_product_buyers: 4 },
    },
  } as unknown as StoreData["products"][number];
  const store = {
    store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
    orders: {
      total_revenue: 30000, order_count: 3, average_order_value: 10000, top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
      peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0, revenue_last_30_days: 30000, orders_last_30_days: 3,
    },
    products: [product, ...["Blazer", "Tidewater Blazer"].map((name) => ({ ...product, id: name, name, product_decision: undefined }))],
    customers: { total_count: 3, new_count: 3, returning_count: 0 },
    prespend: {
      markets: [{ name: "Europe", status: "ACTIVE", countries: ["Portugal"] }], shipping_zones: [{ zone_name: "EU", active_methods: 1, countries: ["Slovenia"] }],
      fulfillment_locations: [], capabilities: {}, policies: [{ type: "REFUND_POLICY", title: "Refund policy" }],
      marketing_history: [{ title: "Tidewater Blazer launch", channel: "Instagram", spend: 50 }],
    },
    generated_at: "2026-09-26T00:00:00.000Z",
  } as unknown as StoreData;
  createMessage.mockReset().mockResolvedValueOnce(answer({ demographics: DEMOGRAPHICS, creative_hooks: HOOKS }));

  await generateTargetingProfile(store, 1, 50, null, product, null, undefined, writingFor(store, product));

  const prompt = String(createMessage.mock.calls[0][0].messages[0].content);
  expect(prompt).not.toMatch(/tidewater/i);
  // What the merchant says about this product stays.
  expect(prompt).toContain("Wide-leg linen pants.");
  expect(prompt).toContain("custom.fabric: Linen");
  // The answer holds openings and an age range, so the store's orders and its marketing history stay out (D20).
  expect(prompt).not.toMatch(/repeat first-time buyers|recorded spend/);
  // Omnitarget decides locations and policy statements, and the model opens no page.
  expect(prompt).not.toMatch(/Portugal|Slovenia|Refund policy|https?:\/\//);
  // The video openings are asked for as real moments, and no example asks for a montage or a slogan (CEO's review, 2026-12-28).
  const system = createMessage.mock.calls[0][0].system[0].text;
  expect(system).toMatch(NATURAL);
  expect(system).not.toMatch(/ultra-punchy|from the first coffee to the last train|command the room/i);
});

it("without a brief (the retired endpoint), leaves out what breaks a rule and falls back when nothing is left, in one call", async () => {
  const product: StoreData["products"][number] = {
    id: "pants-1",
    name: "Ego Pants (Noir)",
    revenue: 30000,
    units_sold: 3,
    in_stock: true,
    price: 10000,
    collection: "Pants",
    image_url: "",
    should_advertise: true,
    description: "Wide-leg linen pants with hand-beaded cowrie details.",
    tags: ["linen"],
    product_type: "Pants",
    has_partial_stock: false,
    in_stock_variant_count: 1,
    total_variant_count: 1,
  };
  const store = {
    store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
    orders: {
      total_revenue: 30000, order_count: 3, average_order_value: 10000,
      top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
      peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0,
      revenue_last_30_days: 30000, orders_last_30_days: 3,
    },
    products: [product],
    customers: { total_count: 3, new_count: 3, returning_count: 0 },
    generated_at: "2026-09-26T00:00:00.000Z",
  } as StoreData;

  createMessage.mockReset().mockResolvedValueOnce(answer({ demographics: DEMOGRAPHICS, creative_hooks: [{ ...HOOKS[0], on_screen_text: "Certified organic linen." }, HOOKS[1], HOOKS[2]] }));
  expect((await generateTargetingProfile(store, 1, 50, null, product)).creative_hooks).toEqual(HOOKS.slice(1));

  createMessage.mockReset().mockResolvedValueOnce(answer({ demographics: { ...DEMOGRAPHICS, age_min: 13 }, creative_hooks: [] }));

  const profile = await generateTargetingProfile(store, 1, 50, null, product);

  expect(createMessage).toHaveBeenCalledTimes(1);
  expect(records.settled.at(-1)).toEqual([`record-${records.rows.length}`, "targeting_unusable"]);
  expect(profile.generation_status).toBe("fallback");   // an age under 18 is never used
  expect(profile.demographics).toMatchObject({ gender: "All", age_min: 25, age_max: 44 });
  expect(profile.creative_hooks_status).toBe("fallback");
  expect(profile.creative_hooks).toEqual([]);
});

it("generateCreativeHooksOnly standalone recovery succeeds and asks for structured JSON", async () => {
  const product: StoreData["products"][number] = {
    id: "pants-1",
    name: "Ego Pants (Noir)",
    revenue: 30000,
    units_sold: 3,
    in_stock: true,
    price: 10000,
    collection: "Pants",
    image_url: "",
    should_advertise: true,
    description: "Wide-leg linen pants with hand-beaded cowrie details.",
    tags: ["linen"],
    product_type: "Pants",
    has_partial_stock: false,
    in_stock_variant_count: 1,
    total_variant_count: 1,
  };
  const store = {
    store: { name: "KASA", domain: "example.com", currency: "NGN", country: "Nigeria", platform: "shopify" },
    orders: {
      total_revenue: 30000, order_count: 3, average_order_value: 10000,
      top_locations: [{ city: "Lagos", country: "Nigeria", percentage: 100 }],
      peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0,
      revenue_last_30_days: 30000, orders_last_30_days: 3,
    },
    products: [product],
    customers: { total_count: 3, new_count: 3, returning_count: 0 },
    generated_at: "2026-09-26T00:00:00.000Z",
  } as StoreData;

  createMessage.mockReset().mockResolvedValueOnce(answer({ creative_hooks: HOOKS }, { input_tokens: 45, output_tokens: 110 })).mockResolvedValue(answer({ findings: [], rewrites: [] }));

  const run = startGenerationRun({ requestId: "r-1", workspaceId: null, userId: null, budgetMs: 45_000 });
  const { hooks: recoveredHooks, omitted } = await generateCreativeHooksOnly(product, null, writingFor(store, product), run);
  expect(omitted).toEqual([]);
  expect(recoveredHooks).toHaveLength(3);
  // The hooks, then the final read.
  expect(createMessage).toHaveBeenCalledTimes(2);
  expect(createMessage.mock.calls[0][0]).toMatchObject({
    max_tokens: 4096,
    output_config: { format: { type: "json_schema", schema: { required: ["creative_hooks"], additionalProperties: false } } },
  });
  expect(createMessage.mock.calls[0][0]).not.toHaveProperty("tools");
  // The merchant's retry asks for the same natural openings as the brief itself.
  expect(createMessage.mock.calls[0][0].system).toMatch(NATURAL);
  // The model comes from the configuration, never the caller; the SDK never retries; the attempt has a deadline.
  const { STEP_CONFIG } = await import("@/platform/ai/models");
  expect(createMessage.mock.calls[0][0].model).toBe(STEP_CONFIG.hooks_recovery.model);
  expect(createMessage.mock.calls[0][1]).toMatchObject({ maxRetries: 0 });
  expect(createMessage.mock.calls[0][1].timeout).toBeLessThanOrEqual(STEP_CONFIG.hooks_recovery.timeoutMs);
});

it("never derives a budget from store revenue — a $78k/month store gets no engine budget amounts (S0.6 / BIZ-01)", async () => {
  // The incident: min(monthly revenue × 7%, $2,000) / 14 gave every product
  // priced under ~$286 in a $78,035/month store the same $142.86/day.
  const product: StoreData["products"][number] = {
    id: "pants-1",
    name: "Ego Pants (Noir)",
    revenue: 9000,
    units_sold: 180,
    in_stock: true,
    price: 50,
    collection: "Pants",
    image_url: "",
    should_advertise: true,
    description: "Wide-leg linen pants with hand-beaded cowrie details.",
    tags: ["linen"],
    product_type: "Pants",
    has_partial_stock: false,
    in_stock_variant_count: 1,
    total_variant_count: 1,
  };
  const store = {
    store: { name: "Big Store", domain: "example.com", currency: "USD", country: "United States", platform: "shopify" },
    orders: {
      total_revenue: 936420, order_count: 18728, average_order_value: 50,
      top_locations: [{ city: "Austin", country: "United States", percentage: 12 }],
      peak_days: ["Friday"], peak_hours: [], repeat_customer_rate: 0.3,
      revenue_last_30_days: 78035, orders_last_30_days: 1561,
    },
    products: [product],
    customers: { total_count: 12000, new_count: 900, returning_count: 661 },
    generated_at: "2026-09-26T00:00:00.000Z",
  } as StoreData;

  createMessage.mockReset().mockResolvedValue(answer({ demographics: DEMOGRAPHICS, creative_hooks: HOOKS }));

  const result = await generateRecommendations(store, { USD: 1 }, null, product);

  // Code's own fields (task 5): the timing from recorded order days, and the campaign guidance's rationale.
  expect(result.timing.peak_days).toEqual(["Friday"]);
  expect(result.timing.launch_recommendation).toContain("Friday");
  expect(result.advantage_plus_guidance.optimization_reasoning).toBeTruthy();
  expect(result.budget.status).toBe("withdrawn");
  expect(result.budget.strategies).toEqual([]);
  for (const key of ["recommended_daily", "breakdown", "tier", "calculation", "international_daily"]) {
    expect(result.budget).not.toHaveProperty(key);
  }
  expect(result.targeting).not.toHaveProperty("domestic_budget_formatted");
  expect(result.targeting).not.toHaveProperty("international_budget_formatted");
  // No revenue-derived figure or per-day amount anywhere in the engine output.
  const serialized = JSON.stringify(result);
  expect(serialized).not.toMatch(/142\.86|\$143|\/day|Revenue-Tier/);
});
