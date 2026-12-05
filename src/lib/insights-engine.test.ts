import { expect, it, vi } from "vitest";
import type { StoreData } from "./store-data";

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

import { generateCreativeHooksOnly, generateRecommendations, generateTargetingProfile } from "./insights-engine";

it("auto-recovers verified creative hooks when first-pass hooks are missing or rejected by validator", async () => {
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

  // First call (Advantage+ unified profile) returns empty hooks
  // Second call (auto-recovery via generateCreativeHooksOnly) returns 3 verified hooks
  createMessage
    .mockReset()
    .mockResolvedValueOnce({
      usage: { input_tokens: 100, output_tokens: 30 },
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "tool-1", input: {
        target_product_title: product.name,
        creative_hooks: [],
      } }],
    })
    .mockResolvedValueOnce({
      usage: { input_tokens: 45, output_tokens: 110 },
      stop_reason: "tool_use",
      content: [{ type: "tool_use", id: "tool-2", input: {
        target_product_title: product.name,
        creative_hooks: [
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
        ],
      } }],
    });

  const profile = await generateTargetingProfile(store, 1, 50, null, product);

  // Both calls occurred seamlessly without requiring manual user retry
  expect(createMessage).toHaveBeenCalledTimes(2);
  // Each went through the gateway: one record per attempt, in order, and the model's empty hooks were settled.
  expect(records.rows.slice(-2).map((row) => [row.step, row.attempt, row.outcome])).toEqual([["targeting", 1, "ok"], ["hooks_recovery", 1, "ok"]]);
  expect(profile.creative_hooks).toHaveLength(3);
  expect(profile.creative_hooks_status).toBe("generated");
  expect(profile.creative_hooks[0].angle).toBe("Problem / Friction");
});

it("falls back gracefully when both initial pass and auto-recovery fail validation", async () => {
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

  // Both calls return invalid/empty hooks
  createMessage.mockReset().mockResolvedValue({
    usage: { input_tokens: 100, output_tokens: 30 },
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "tool-fail", input: {
      target_product_title: product.name,
      creative_hooks: [],
    } }],
  });

  const profile = await generateTargetingProfile(store, 1, 50, null, product);

  expect(createMessage).toHaveBeenCalledTimes(2);
  // The recovery attempt completed but its hooks failed validation: its record says so.
  expect(records.settled.at(-1)).toEqual([`record-${records.rows.length}`, "hooks_unusable"]);
  expect(profile.generation_status).toBe("fallback");
  expect(profile.creative_hooks_status).toBe("fallback");
  expect(profile.creative_hooks).toEqual([]);
});

it("generateCreativeHooksOnly standalone recovery succeeds and uses generate_product_hooks tool", async () => {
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

  createMessage.mockReset().mockResolvedValue({
    usage: { input_tokens: 45, output_tokens: 110 },
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "tool-2", input: {
      target_product_title: product.name,
      creative_hooks: [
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
      ],
    } }],
  });

  const recoveredHooks = await generateCreativeHooksOnly(store, product);
  expect(recoveredHooks).toHaveLength(3);
  expect(createMessage).toHaveBeenCalledTimes(1);
  expect(createMessage.mock.calls[0][0]).toMatchObject({
    max_tokens: 1200,
    tool_choice: { name: "generate_product_hooks" },
    thinking: { type: "disabled" },
  });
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

  createMessage.mockReset().mockResolvedValue({
    usage: { input_tokens: 100, output_tokens: 110 },
    stop_reason: "tool_use",
    content: [{ type: "tool_use", id: "tool-78k", input: {
      target_product_title: product.name,
      creative_hooks: [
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
      ],
    } }],
  });

  const result = await generateRecommendations(store, { USD: 1 }, null, product);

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
