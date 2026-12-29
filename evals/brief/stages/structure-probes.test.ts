// @vitest-environment node
// Phase 6, Check A, offline: what the direct probes would send, with a stand-in for the model. No network and no key.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CTA_LABELS } from "@/modules/creative/cta";
import { FINAL_READ_CONTRACT } from "@/modules/creative/final-read";
import { copyContract, CORRECTIONS_CONTRACT, HOOKS_CONTRACT, TARGETING_CONTRACT } from "@/modules/creative/output-schema";
import { MODEL_PRICES, MODEL_STEPS, PRICE_VERSION, STEP_CONFIG } from "@/platform/ai/models";
import { PRICE_TABLE } from "../lib/prices.mjs";
import { stepOf } from "./guarded-anthropic";
import { probes } from "./structure-probes";

const sent = vi.hoisted(() => [] as Array<{ model: string; max_tokens: number; output_config: { format: { type: string; schema: unknown }; effort: string } }>);
const hooks = vi.hoisted(() => ({ text: "Pick it up and go." }));
vi.mock("@/platform/ai/records", () => ({ insertAttempt: async () => null, settleAttempt: async () => {} }));
vi.mock("@/platform/ai/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/platform/ai/client")>();
  const { stepOf: step } = await import("./guarded-anthropic");
  const three = () => ["Problem / Friction", "Identity / Status", "Usability / Transformation"].map((angle, index) => ({
    angle, visual_cue: ["Hands clear a shelf at dawn.", "A slow pan across a sunlit room.", "Close on one hand."][index],
    on_screen_text: ["Clear the morning mess", "Part of your routine", "Ready when you are"][index],
    primary_text_hook: ["Start the day with one less thing to look for.", "Keep it where you reach for it first.", hooks.text][index],
  }));
  const answers: Record<string, () => unknown> = {
    copy: () => ({ headline: "Ready for the day", primaryText: "One less decision. Keep it by the door.", description: "Made for daily use.", cta: "Shop Now", copywriterNote: null, angleUsed: "Ease" }),
    targeting: () => ({ demographics: { gender: "All", demographic_justification: "Anyone.", age_min: 25, age_max: 45, age_reasoning: "The price." }, creative_hooks: three() }),
    copy_retry: () => ({ corrections: [{ id: "headline", keep: "no", quote: "", text: "Ready for the day" }] }),
    hooks_recovery: () => ({ creative_hooks: three() }),
    final_read: () => ({ findings: [], rewrites: [] }),
  };
  return {
    ...actual,
    getModelClient: () => ({
      messages: {
        create: async (body: never) => {
          sent.push(body);
          return { model: "claude-sonnet-5", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answers[step(body)]()) }], usage: { input_tokens: 1, output_tokens: 1 } };
        },
      },
    }),
  };
});

const steps = () => sent.map((body) => stepOf(body as never));
beforeEach(() => { sent.length = 0; hooks.text = "Pick it up and go."; });

describe("the direct probes", () => {
  it("ask for each of the formats at least twice, and finish as the app would: with the final read", async () => {
    for (const probe of probes()) await probe.send();
    expect(steps()).toEqual([
      "copy", "copy", "targeting", "targeting", "copy_retry", "final_read", "copy_retry", "final_read",
      "hooks_recovery", "final_read", "hooks_recovery", "final_read", "final_read", "final_read",
    ]);
    expect(new Set(steps())).toEqual(new Set(MODEL_STEPS));
  });

  it("send the app's own formats, model, effort and answer cap", async () => {
    for (const probe of probes()) await probe.send();
    const formats = { copy: copyContract(CTA_LABELS), targeting: TARGETING_CONTRACT, copy_retry: CORRECTIONS_CONTRACT, hooks_recovery: HOOKS_CONTRACT, final_read: FINAL_READ_CONTRACT };
    for (const body of sent) {
      const step = stepOf(body as never) as keyof typeof formats;
      expect(body.output_config.format).toEqual({ type: "json_schema", schema: formats[step].schema });
      expect(body.output_config.effort).toBe(STEP_CONFIG[step].effort);
      expect(body).toMatchObject({ model: STEP_CONFIG[step].model, max_tokens: STEP_CONFIG[step].maxTokens });
    }
  });

  it("make at most one correction for a hooks probe, when its hooks break a rule", async () => {
    hooks.text = "Certified organic and selling fast.";
    for (const probe of probes().filter(({ step }) => step === "hooks_recovery")) await probe.send();
    expect(steps()).toEqual(["hooks_recovery", "copy_retry", "final_read", "hooks_recovery", "copy_retry", "final_read"]);
  });
});

it("the harness prices every model the app uses as the app does", () => {
  expect(PRICE_TABLE.version).toBe(PRICE_VERSION);
  for (const [model, price] of Object.entries(MODEL_PRICES)) {
    expect((PRICE_TABLE.models as Record<string, unknown>)[model], model).toEqual({
      input: price.input, output: price.output, cache_write_5m: price.cacheWrite5m, cache_write_1h: price.cacheWrite1h, cache_read: price.cacheRead,
    });
  }
});
