// @vitest-environment node
// Phase 6 Task 2: every model attempt is counted, reserved and settled; anything uncertain stops before the call.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it, vi } from "vitest";
import { SpendGuardRefusal } from "../lib/spend-guard.mjs";
import { guardedCreate, stepOf, type GuardRuntime } from "./guarded-anthropic";
import type { CaseContext } from "./run-context";

const params = (overrides: Partial<Anthropic.MessageCreateParamsNonStreaming> = {}) => ({
  model: "claude-sonnet-5", max_tokens: 1000, messages: [{ role: "user" as const, content: "hi" }], ...overrides,
}) as Anthropic.MessageCreateParamsNonStreaming;

function setup() {
  const context: CaseContext = { caseKey: "case#1", snapshot: null, attemptCounter: 0, attempts: [], rawOutputs: [], appUsage: [], commit: null };
  const guard = { reserve: vi.fn(), settle: vi.fn() };
  const runtime: GuardRuntime = { guard, runId: "run", timeoutMs: 1234, context: () => context };
  return { context, guard, runtime };
}

const message = { model: "claude-sonnet-5", stop_reason: "end_turn", content: [{ type: "text", text: "ok" }], usage: { input_tokens: 100, output_tokens: 20 } };

describe("guardedCreate", () => {
  it("counts, reserves, calls with SDK retries off, then settles at the billed amount", async () => {
    const { context, guard, runtime } = setup();
    const create = vi.fn().mockResolvedValue(message);
    await guardedCreate({ runtime, countTokens: async () => ({ input_tokens: 100 }), create }, params(), { headers: {} });
    expect(create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ maxRetries: 0, timeout: 1234 }));
    expect(guard.reserve).toHaveBeenCalledWith(expect.objectContaining({ amount_micros: (Math.ceil(100 * 1.1) + 64) * 4 + 1000 * 10 }));
    expect(guard.settle).toHaveBeenCalledWith(expect.objectContaining({ outcome: "ok", amount_micros: 100 * 2 + 20 * 10 }));
    expect(context.attempts[0]).toMatchObject({ step: "copy", outcome: "ok", model_served: "claude-sonnet-5" });
  });

  it("makes no call when the input cannot be counted", async () => {
    const { guard, runtime } = setup();
    const create = vi.fn();
    await expect(guardedCreate({ runtime, countTokens: async () => { throw new Error("down"); }, create }, params(), undefined))
      .rejects.toBeInstanceOf(SpendGuardRefusal);
    expect(guard.reserve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("makes no call for a model without a pinned price", async () => {
    const { guard, runtime } = setup();
    const create = vi.fn();
    await expect(guardedCreate({ runtime, countTokens: async () => ({ input_tokens: 1 }), create }, params({ model: "claude-unknown" }), undefined))
      .rejects.toBeInstanceOf(SpendGuardRefusal);
    expect(guard.reserve).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
  });

  it("makes no call when the reservation is refused", async () => {
    const { guard, runtime } = setup();
    guard.reserve.mockImplementation(() => { throw new SpendGuardRefusal("task_allocation"); });
    const create = vi.fn();
    await expect(guardedCreate({ runtime, countTokens: async () => ({ input_tokens: 1 }), create }, params(), undefined)).rejects.toThrow("task_allocation");
    expect(create).not.toHaveBeenCalled();
  });

  it("keeps the whole reservation when the call fails", async () => {
    const { context, guard, runtime } = setup();
    const create = vi.fn().mockRejectedValue(new Error("timeout"));
    await expect(guardedCreate({ runtime, countTokens: async () => ({ input_tokens: 1 }), create }, params(), undefined)).rejects.toThrow("timeout");
    expect(guard.settle).toHaveBeenCalledWith(expect.objectContaining({ outcome: "error", usage: null }));
    expect(context.attempts[0].settled_micros).toBe(context.attempts[0].reserved_micros);
  });

  it("refuses when no guard is configured", async () => {
    await expect(guardedCreate({ runtime: null, countTokens: vi.fn(), create: vi.fn() }, params(), undefined)).rejects.toBeInstanceOf(SpendGuardRefusal);
  });
});

describe("stepOf", () => {
  it("names the brief's four calls", () => {
    expect(stepOf(params())).toBe("copy");
    expect(stepOf(params({ messages: [{ role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }] }))).toBe("copy_retry");
    expect(stepOf(params({ tools: [{ name: "generate_advantage_plus_profile", input_schema: { type: "object" } }] }))).toBe("targeting");
    expect(stepOf(params({ tools: [{ name: "generate_product_hooks", input_schema: { type: "object" } }] }))).toBe("hooks_recovery");
  });
});
