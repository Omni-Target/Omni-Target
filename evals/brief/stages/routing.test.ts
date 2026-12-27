// @vitest-environment node
// Performance step 3, offline: the requests a brief makes with and without the candidate. No network and no key.
import { beforeEach, expect, it, vi } from "vitest";
import { copyThinking, paidFrom, routed } from "./routing";

const sent = vi.hoisted(() => [] as Array<Record<string, unknown>>);
const recorded = vi.hoisted(() => [] as Array<{ step: string; routing_version: string }>);
vi.mock("@/platform/ai/records", () => ({ insertAttempt: async (row: never) => { recorded.push(row); return null; }, settleAttempt: async () => {} }));
vi.mock("@/platform/ai/client", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/platform/ai/client")>(),
  getModelClient: () => ({ messages: { create: async (body: never) => {
    sent.push(body);
    return { model: "claude-sonnet-5", stop_reason: "end_turn", content: [{ type: "text", text: "{\"said\":\"yes\"}" }], usage: { input_tokens: 1, output_tokens: 1 } };
  } } }),
}));

/** Every step once, through the app's gateway: what was sent, by step. */
async function requests(thinking: string | undefined) {
  vi.resetModules();
  // As the run stage does (run.eval.ts), but anew for each setting.
  vi.doMock("@/platform/ai/models", async (importOriginal) => routed(await importOriginal<typeof import("@/platform/ai/models")>(), copyThinking(thinking)));
  const { callModel, startGenerationRun } = await import("@/platform/ai/gateway");
  const { MODEL_STEPS } = await import("@/platform/ai/models");
  const { responseContract } = await import("@/platform/ai/structured-output");
  const { z } = await import("zod");
  const run = startGenerationRun({ requestId: "r", workspaceId: null, userId: "eval-user", budgetMs: 150_000 });
  for (const step of MODEL_STEPS) await callModel(step, { system: "s", messages: [{ role: "user", content: "u" }], output: responseContract(z.strictObject({ said: z.string() })) }, run);
  return Object.fromEntries(MODEL_STEPS.map((step, index) => [step, sent[index]]));
}
beforeEach(() => { sent.length = 0; recorded.length = 0; });

it("without the setting, the app's own requests go out: copy and its correction leave thinking to the model", async () => {
  const bodies = await requests(undefined);
  expect(bodies.copy).not.toHaveProperty("thinking");
  expect(bodies.copy_retry).not.toHaveProperty("thinking");
  expect(new Set(recorded.map((row) => row.routing_version))).toEqual(new Set(["routing-2026-12-05.sonnet"]));
});

it("with thinking off, only those two requests change, and every record names the candidate", async () => {
  const before = await requests("on");
  sent.length = 0; recorded.length = 0;
  const after = await requests("off");
  expect(after).toEqual({ ...before, copy: { ...before.copy, thinking: { type: "disabled" } }, copy_retry: { ...before.copy_retry, thinking: { type: "disabled" } } });
  expect(new Set(recorded.map((row) => row.routing_version))).toEqual(new Set(["routing-2026-12-27.sonnet-copy-no-thinking"]));
});

it("a mistyped setting stops the run before it starts", () => {
  expect(() => copyThinking("no")).toThrow("EVAL_THINKING");
  for (const task of [undefined, "task6", "task6_repeat"]) expect(() => paidFrom("off", task)).toThrow("step3_thinking");
  expect(() => paidFrom("off", "step3_thinking")).not.toThrow();
  expect(() => paidFrom("on", undefined)).not.toThrow();
});
