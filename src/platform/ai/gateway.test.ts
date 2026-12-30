// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
} from "@anthropic-ai/sdk";
import { z } from "zod";

// Model access, fault injection (Phase 6, task 3; AI-04, F8, F9). The client, clock, wait and record store are injected,
// so no call leaves the process and no time passes.
vi.mock("./records", () => ({ insertAttempt: vi.fn(), settleAttempt: vi.fn() }));

import type { AttemptRecord } from "./attempts";
import type { ModelMessage, ModelRequest } from "./client";
import { failureBody, FAILURE_MESSAGES, FAILURE_STATUS, ModelCallError } from "./failures";
import { responseContract } from "./structured-output";
import { callModel, classifyError, recordsWritten, settleModelAttempt, startGenerationRun, stopOutcome, type GatewayDeps } from "./gateway";
import { MAX_TRANSIENT_RETRIES, MIN_ATTEMPT_MS, MODEL_BUDGET_MS, MODEL_ROUTING_VERSION, MODEL_STEPS, PRICE_VERSION, RETRY_WAIT_MS, STEP_CONFIG } from "./models";

const SECRET_PRODUCT_TEXT = "Hand-beaded cowrie trousers, a private catalogue description";
const request: ModelRequest = {
  system: "You write ad copy.",
  messages: [{ role: "user", content: SECRET_PRODUCT_TEXT }],
  output: responseContract(z.strictObject({})),
};
const answer = (value: unknown): Partial<ModelMessage> =>
  ({ content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value), citations: null }] });

function message(overrides: Partial<ModelMessage> = {}): ModelMessage {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: STEP_CONFIG.copy.model,
    content: [{ type: "text", text: "{}", citations: null }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    ...overrides,
  } as ModelMessage;
}

const status = (code: number, text = "error") => APIError.generate(code, { type: "error", error: { type: "x", message: text } }, text, new Headers());

type Outcome = ModelMessage | Error;
/**
 * A gateway whose model answers with `outcomes` in turn. Each call takes `latencyMs` of fake time, or its timeout if that
 * is shorter, as a real timeout would.
 */
function harness(outcomes: Outcome[], options: { latencyMs?: number; budgetMs?: number; recordId?: (n: number) => string | null } = {}) {
  let clock = 1_000_000;
  const calls: { body: Record<string, unknown>; options: Record<string, unknown> }[] = [];
  const rows: AttemptRecord[] = [];
  const waits: number[] = [];
  const settled: [string | null, string, string[] | null][] = [];
  const deps: GatewayDeps = {
    client: () => ({
      messages: {
        create: async (body, callOptions) => {
          calls.push({ body: body as unknown as Record<string, unknown>, options: callOptions as unknown as Record<string, unknown> });
          clock += Math.min(options.latencyMs ?? 2_000, callOptions.timeout);
          const next = outcomes.shift();
          if (!next) throw new Error("no outcome scripted");
          if (next instanceof Error) throw next;
          return next;
        },
        stream: () => { throw new Error("nobody watches these runs"); }, // gateway-stream.test.ts
      },
    }),
    record: async (row) => { rows.push(row); return options.recordId ? options.recordId(rows.length) : `record-${rows.length}`; },
    settle: async (id, outcome, rules) => { settled.push([id, outcome, rules]); },
    now: () => clock,
    wait: async (ms) => { waits.push(ms); clock += ms; },
  };
  const run = startGenerationRun({ requestId: "7c2c7c17-39aa-4a2a-bd2e-ceb80ae81303", workspaceId: "ws-1", userId: "user-1", budgetMs: options.budgetMs ?? MODEL_BUDGET_MS.brief, startedAt: clock });
  return { deps, run, calls, rows, waits, settled, advance: (ms: number) => { clock += ms; } };
}

async function failure(promise: Promise<unknown>): Promise<ModelCallError> {
  const error = await promise.then(() => null, (e: unknown) => e);
  expect(error).toBeInstanceOf(ModelCallError);
  return error as ModelCallError;
}

describe("a successful attempt", () => {
  it("sends the prompt with the configured model, output cap and effort, a timeout and no SDK retries", async () => {
    const h = harness([message()]);
    const result = await callModel("targeting", request, h.run, h.deps);
    expect(result).toMatchObject({ step: "targeting", attempt: 1, recordId: "record-1", summaryIndex: 0, output: {} });
    expect(h.calls).toHaveLength(1);
    expect(h.calls[0].body).toMatchObject({
      model: STEP_CONFIG.targeting.model, max_tokens: STEP_CONFIG.targeting.maxTokens,
      system: request.system, messages: request.messages,
      output_config: { format: { type: "json_schema", schema: request.output.schema }, effort: STEP_CONFIG.targeting.effort },
    });
    // Structured JSON is the answer itself: no step offers or forces a tool.
    expect(h.calls[0].body).not.toHaveProperty("tools");
    expect(h.calls[0].body).not.toHaveProperty("tool_choice");
    expect(h.calls[0].options).toEqual({ timeout: STEP_CONFIG.targeting.timeoutMs, maxRetries: 0 });
  });

  it("never sends a thinking setting: the model always reasons, and rejects a request that turns it off", async () => {
    const h = harness(MODEL_STEPS.map(() => message()));
    for (const step of MODEL_STEPS) await callModel(step, request, h.run, h.deps);
    expect(h.calls).toHaveLength(MODEL_STEPS.length);
    for (const call of h.calls) expect(call.body).not.toHaveProperty("thinking");
  });

  it("records the attempt: identifiers, versions, tokens, cost, latency, stop reason and outcome, and no text", async () => {
    const h = harness([message({ usage: { input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000 } as ModelMessage["usage"] })], { latencyMs: 8_250 });
    await callModel("copy", request, h.run, h.deps);
    expect(h.rows).toHaveLength(1);
    const row = h.rows[0];
    expect(row).toMatchObject({
      request_id: h.run.requestId, workspace_id: "ws-1", user_id: "user-1", feature: "copy", step: "copy", attempt: 1, tier: "sonnet",
      model_requested: STEP_CONFIG.copy.model, model: STEP_CONFIG.copy.model, routing_version: MODEL_ROUTING_VERSION, price_version: PRICE_VERSION,
      input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 200, cache_read_input_tokens: 3000, total_tokens: 4700,
      latency_ms: 8_250, stop_reason: "end_turn", outcome: "ok", failed_rule_ids: null,
    });
    expect(row.prompt_version).toMatch(/^sha256:[0-9a-f]{16}$/);
    // 1000×$2 + 200×$4 (unsplit cache write, priced at the 1-hour rate) + 3000×$0.1 + 500×$10, per million tokens.
    expect(row.cost_usd).toBeCloseTo(0.0081, 6);
    expect(JSON.stringify(row)).not.toContain(SECRET_PRODUCT_TEXT);
    expect(JSON.stringify(row)).not.toContain("You write ad copy");
    expect(h.run.attempts).toEqual([{ step: "copy", attempt: 1, model: STEP_CONFIG.copy.model, outcome: "ok", latencyMs: 8_250, costUsd: row.cost_usd }]);
  });

  it("still answers when the record cannot be written", async () => {
    const h = harness([message()], { recordId: () => null });
    const result = await callModel("copy", request, h.run, h.deps);
    expect(result.recordId).toBeNull();
    expect(result.message.stop_reason).toBe("end_turn");
  });
});

describe("a run that defers its records (generation performance)", () => {
  /** The writes finish only when the test says so. */
  function slow(outcomes: Outcome[]) {
    const h = harness(outcomes);
    const releases: Array<() => void> = [];
    const written: string[] = [];
    const until = () => new Promise<void>((resolve) => { releases.push(resolve); });
    const deps: GatewayDeps = {
      ...h.deps,
      record: async (row) => { await until(); written.push(`${row.step} ${row.attempt} ${row.outcome}`); return `record-${row.attempt}`; },
      settle: async (id, outcome) => { await until(); written.push(`${id} -> ${outcome}`); },
    };
    const release = async () => { while (releases.length) { releases.splice(0).forEach((go) => go()); await new Promise((resolve) => setTimeout(resolve)); } };
    return { deps, written, release, run: startGenerationRun({ requestId: "r", workspaceId: "ws-1", userId: "user-1", budgetMs: 100_000, startedAt: 1_000_000, deferRecords: true }) };
  }

  it("answers before the record is written, and settles that same record once it is", async () => {
    const { deps, written, release, run } = slow([message()]);
    const result = await callModel("copy", request, run, deps);
    await settleModelAttempt(run, result, "claims_unsupported", ["claims"], deps);
    expect(written).toEqual([]);
    expect(run.attempts).toMatchObject([{ step: "copy", outcome: "claims_unsupported" }]);
    let done = false;
    const all = recordsWritten(run).then(() => { done = true; });
    await new Promise((resolve) => setTimeout(resolve));
    expect(done).toBe(false);
    await release();
    await all;
    expect(written).toEqual(["copy 1 ok", "record-1 -> claims_unsupported"]);
  });

  it("keeps the record of a call that failed, and of each retry", async () => {
    const { deps, written, release, run } = slow([status(529), status(529)]);
    await failure(callModel("copy", request, run, deps));
    const all = recordsWritten(run);
    await release();
    await all;
    expect(written).toEqual(["copy 1 model_unavailable", "copy 2 model_unavailable"]);
  });

  it("a run that does not defer waits for each record, as every other caller relies on", async () => {
    const h = harness([message()]);
    expect(h.run.pendingRecords).toBeNull();
    await callModel("copy", request, h.run, h.deps);
    expect(h.rows).toHaveLength(1);
    await expect(recordsWritten(h.run)).resolves.toBeUndefined();
  });
});

describe("only the prompt can be set by a caller", () => {
  it.each(["model", "max_tokens", "thinking", "betas", "metadata", "stream", "temperature", "service_tier", "tools", "tool_choice", "output_config"])("rejects %s before any call or record", async (field) => {
    const h = harness([message()]);
    await expect(callModel("copy", { ...request, [field]: "x" } as unknown as ModelRequest, h.run, h.deps)).rejects.toThrow(`model request field not allowed: ${field}`);
    expect(h.calls).toHaveLength(0);
    expect(h.rows).toHaveLength(0);
  });
});

describe("fault injection: every failure is coded, bounded and recorded", () => {
  it("a timeout ends as model_timeout after one recorded attempt, never retried", async () => {
    const h = harness([new APIConnectionTimeoutError()], { latencyMs: 90_000 });
    const error = await failure(callModel("copy", request, h.run, h.deps));
    expect(error).toMatchObject({ code: "model_timeout", step: "copy" });
    expect(h.calls).toHaveLength(1);
    expect(h.waits).toEqual([]);
    expect(h.rows.map((r) => [r.attempt, r.outcome, r.model, r.cost_usd, r.total_tokens, r.latency_ms]))
      .toEqual([[1, "model_timeout", null, null, null, STEP_CONFIG.copy.timeoutMs]]);
  });

  it("an aborted request ends as model_timeout, never retried", async () => {
    const h = harness([new APIUserAbortError()]);
    expect((await failure(callModel("copy", request, h.run, h.deps))).code).toBe("model_timeout");
    expect(h.calls).toHaveLength(1);
  });

  it.each([
    ["a rate limit (429)", () => status(429)],
    ["an overload (529)", () => status(529)],
    ["a server error (500)", () => status(500)],
    ["a connection error", () => new APIConnectionError({ message: "socket hang up" })],
  ])("%s is retried once after a wait, and each attempt is recorded", async (_label, makeError) => {
    const h = harness([makeError(), message()]);
    const result = await callModel("copy", request, h.run, h.deps);
    expect(result.attempt).toBe(2);
    expect(h.waits).toEqual([RETRY_WAIT_MS]);
    expect(h.calls).toHaveLength(2);
    expect(h.rows.map((r) => [r.attempt, r.outcome])).toEqual([[1, "model_unavailable"], [2, "ok"]]);
    expect(h.run.attempts.map((a) => a.outcome)).toEqual(["model_unavailable", "ok"]);
  });

  it("a transient failure that persists ends as model_unavailable after exactly 1 + MAX_TRANSIENT_RETRIES attempts", async () => {
    const h = harness([status(529), status(529), status(529), status(529)]);
    const error = await failure(callModel("copy", request, h.run, h.deps));
    expect(error).toMatchObject({ code: "model_unavailable", status: 529 });
    expect(MAX_TRANSIENT_RETRIES).toBe(1);
    expect(h.calls).toHaveLength(1 + MAX_TRANSIENT_RETRIES);
    expect(h.rows.map((r) => r.attempt)).toEqual([1, 2]);
  });

  it.each([
    ["a bad request (400)", () => status(400, "messages: invalid")],
    ["an authentication failure (401)", () => status(401)],
    ["a permission failure (403)", () => status(403)],
    ["an unexpected error", () => new TypeError("boom")],
  ])("%s is not retried and ends as model_unavailable", async (_label, makeError) => {
    const h = harness([makeError(), message()]);
    expect((await failure(callModel("copy", request, h.run, h.deps))).code).toBe("model_unavailable");
    expect(h.calls).toHaveLength(1);
    expect(h.rows.map((r) => r.outcome)).toEqual(["model_unavailable"]);
  });

  it("a rejected product image keeps its own detail, so the route can say so", async () => {
    const h = harness([status(400, "messages.0.content.0.image.source: could not process image")]);
    expect(await failure(callModel("copy", request, h.run, h.deps))).toMatchObject({ code: "model_unavailable", detail: "image rejected", status: 400 });
  });

  it("a refusal ends as model_refused, recorded with its usage and cost, never retried", async () => {
    const h = harness([message({ stop_reason: "refusal" as ModelMessage["stop_reason"] }), message()]);
    expect((await failure(callModel("copy", request, h.run, h.deps))).code).toBe("model_refused");
    expect(h.calls).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ outcome: "model_refused", stop_reason: "refusal", input_tokens: 1000 });
    expect(h.rows[0].cost_usd).toBeGreaterThan(0);
  });

  it("an answer cut off at the output cap ends as output_truncated, never retried", async () => {
    const h = harness([message({ stop_reason: "max_tokens" }), message()]);
    expect((await failure(callModel("copy", request, h.run, h.deps))).code).toBe("output_truncated");
    expect(h.calls).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ outcome: "output_truncated", stop_reason: "max_tokens" });
  });

  it.each(["tool_use", "stop_sequence", "pause_turn", "a_reason_added_later", null])("stop reason %s fails closed as output_invalid, even with a valid answer", async (reason) => {
    const h = harness([message({ stop_reason: reason as ModelMessage["stop_reason"] }), message()]);
    expect(await failure(callModel("copy", request, h.run, h.deps))).toMatchObject({ code: "output_invalid", detail: `stop_reason ${reason}` });
    expect(h.calls).toHaveLength(1);
    expect(h.rows.map((r) => [r.outcome, r.stop_reason])).toEqual([["output_invalid", reason]]);
  });
});

describe("the answer is checked against the contract it was asked for (Task 5)", () => {
  const output = responseContract(z.strictObject({ cta: z.enum(["Shop Now", "Learn More"]), note: z.string().nullable() }));
  const typed: ModelRequest<{ cta: "Shop Now" | "Learn More"; note: string | null }> = { ...request, output };

  it("returns the parsed answer", async () => {
    const h = harness([message(answer({ cta: "Shop Now", note: null }))]);
    expect((await callModel("copy", typed, h.run, h.deps)).output).toEqual({ cta: "Shop Now", note: null });
  });

  it("reads past a thinking block, which copy may return", async () => {
    const h = harness([message({ content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "text", text: '{"cta":"Shop Now","note":null}', citations: null }] as ModelMessage["content"] })]);
    expect((await callModel("copy", typed, h.run, h.deps)).output.cta).toBe("Shop Now");
  });

  it.each([
    ["no text at all", { content: [] }, "answer: not_json"],
    ["text that is not JSON", answer(SECRET_PRODUCT_TEXT), "answer: not_json"],
    ["JSON inside a code fence", answer('```json\n{"cta":"Shop Now","note":null}\n```'), "answer: not_json"],
    ["a cut-off object", answer('{"cta":"Shop Now"'), "answer: not_json"],
    ["a missing property", answer({ cta: "Shop Now" }), "note: invalid_type"],
    ["an extra property", answer({ cta: "Shop Now", note: null, title: SECRET_PRODUCT_TEXT }), "answer: unrecognized_keys"],
    ["a value outside the list", answer({ cta: "Get Offer", note: null }), "cta: invalid_value"],
    ["the wrong type", answer({ cta: "Shop Now", note: 4 }), "note: invalid_type"],
    ["an array", answer([]), "answer: invalid_type"],
  ])("%s ends as output_invalid: recorded once with its cost, never retried, and never quoted", async (_label, overrides, detail) => {
    const h = harness([message(overrides), message()]);
    const error = await failure(callModel("copy", typed, h.run, h.deps));
    expect(error).toMatchObject({ code: "output_invalid", detail });
    expect(error.message).not.toContain(SECRET_PRODUCT_TEXT);
    expect(h.calls).toHaveLength(1);
    expect(h.rows).toHaveLength(1);
    expect(h.rows[0]).toMatchObject({ outcome: "output_invalid", stop_reason: "end_turn", input_tokens: 1000 });
    expect(h.rows[0].cost_usd).toBeGreaterThan(0);
    expect(JSON.stringify(h.rows)).not.toContain(SECRET_PRODUCT_TEXT);
    expect(h.run.attempts.map((a) => a.outcome)).toEqual(["output_invalid"]);
  });

  it("records a prompt version that changes with the schema, the listed buttons included", async () => {
    const version = async (options: [string, ...string[]]) => {
      const h = harness([message(answer({ cta: "Learn More" }))]);
      await callModel("copy", { ...request, output: responseContract(z.strictObject({ cta: z.enum(options) })) }, h.run, h.deps);
      return h.rows[0].prompt_version;
    };
    const learnMore = await version(["Learn More"]);
    expect(await version(["Learn More"])).toBe(learnMore);
    expect(await version(["Shop Now", "Learn More"])).not.toBe(learnMore);
  });
});

describe("the run's deadline bounds every attempt", () => {
  it("caps an attempt's timeout at what is left of the run", async () => {
    const h = harness([message()], { budgetMs: MODEL_BUDGET_MS.brief });
    h.advance(MODEL_BUDGET_MS.brief - 20_000);
    await callModel("copy", request, h.run, h.deps);
    expect(h.calls[0].options.timeout).toBe(20_000);
  });

  it("starts no attempt, and writes no record, with less than MIN_ATTEMPT_MS left", async () => {
    const h = harness([message()], { budgetMs: MODEL_BUDGET_MS.hooks });
    h.advance(MODEL_BUDGET_MS.hooks - MIN_ATTEMPT_MS + 1);
    const error = await failure(callModel("hooks_recovery", request, h.run, h.deps));
    expect(error.code).toBe("model_timeout");
    expect(h.calls).toHaveLength(0);
    expect(h.rows).toHaveLength(0);
  });

  it("skips the retry when the wait would leave too little time, and still ends coded", async () => {
    const h = harness([status(503), message()], { budgetMs: MODEL_BUDGET_MS.hooks, latencyMs: 10 * 60_000 });
    // The attempt runs to its full timeout and leaves exactly MIN_ATTEMPT_MS, less the wait: too little for a retry.
    h.advance(MODEL_BUDGET_MS.hooks - STEP_CONFIG.hooks_recovery.timeoutMs - MIN_ATTEMPT_MS);
    const error = await failure(callModel("hooks_recovery", request, h.run, h.deps));
    expect(error.code).toBe("model_unavailable");
    expect(h.calls).toHaveLength(1);
    expect(h.waits).toEqual([]);
  });

  it("a whole brief whose every step times out ends within the route's model budget", async () => {
    const steps = ["copy", "copy_retry", "targeting", "hooks_recovery"] as const;
    const h = harness(steps.map(() => new APIConnectionTimeoutError()), { latencyMs: 10 * 60_000 });
    const started = h.deps.now();
    for (const step of steps) {
      const error = await failure(callModel(step, request, h.run, h.deps));
      expect(error.code).toBe("model_timeout");
    }
    // 60 s + 60 s, then the third attempt is capped at the 30 s left, and the fourth is never started.
    expect(h.calls.map((c) => c.options.timeout)).toEqual([60_000, 60_000, 30_000]);
    expect(h.deps.now() - started).toBeLessThanOrEqual(MODEL_BUDGET_MS.brief);
    expect(h.rows.map((r) => [r.step, r.outcome])).toEqual([["copy", "model_timeout"], ["copy_retry", "model_timeout"], ["targeting", "model_timeout"]]);
  });

  it("a hooks recovery that times out ends within the hooks route's model budget", async () => {
    const h = harness([new APIConnectionTimeoutError()], { budgetMs: MODEL_BUDGET_MS.hooks, latencyMs: 10 * 60_000 });
    const started = h.deps.now();
    expect((await failure(callModel("hooks_recovery", request, h.run, h.deps))).code).toBe("model_timeout");
    expect(h.calls[0].options.timeout).toBe(STEP_CONFIG.hooks_recovery.timeoutMs);
    expect(h.deps.now() - started).toBeLessThanOrEqual(MODEL_BUDGET_MS.hooks);
  });
});

describe("the verdict on an attempt's output", () => {
  it("narrows the summary and the record of an ok attempt", async () => {
    const h = harness([message()]);
    const result = await callModel("copy", request, h.run, h.deps);
    await settleModelAttempt(h.run, result, "claims_unsupported", ["claim.x"], h.deps);
    expect(h.run.attempts[0].outcome).toBe("claims_unsupported");
    expect(h.settled).toEqual([["record-1", "claims_unsupported", ["claim.x"]]]);
  });

  it("settles the right attempt when one step runs twice in a request", async () => {
    const h = harness([message(), message()]);
    const first = await callModel("targeting", request, h.run, h.deps);
    const second = await callModel("targeting", request, h.run, h.deps);
    await settleModelAttempt(h.run, first, "output_invalid", null, h.deps);
    expect(h.run.attempts.map((a) => a.outcome)).toEqual(["output_invalid", "ok"]);
    expect(second.summaryIndex).toBe(1);
  });
});

describe("classification", () => {
  it("maps stop reasons", () => {
    expect(stopOutcome("end_turn")).toBe("ok");
    expect(stopOutcome("refusal")).toBe("model_refused");
    expect(stopOutcome("max_tokens")).toBe("output_truncated");
    for (const other of ["tool_use", "stop_sequence", "pause_turn", "a_reason_added_later", "", null, undefined]) {
      expect(stopOutcome(other), String(other)).toBe("output_invalid");
    }
  });

  it("retries only what one more attempt could fix", () => {
    expect(classifyError(new APIConnectionTimeoutError())).toMatchObject({ code: "model_timeout", retryable: false });
    expect(classifyError(status(408))).toMatchObject({ retryable: true });
    expect(classifyError(status(409))).toMatchObject({ retryable: true });
    expect(classifyError(status(422))).toMatchObject({ code: "model_unavailable", retryable: false });
    expect(classifyError(new Error("x"))).toMatchObject({ code: "model_unavailable", retryable: false });
  });
});

describe("failure bodies", () => {
  it("carry the code, the message, charged: false and the request ID, with the message also in `error`", () => {
    for (const code of Object.keys(FAILURE_STATUS) as (keyof typeof FAILURE_STATUS)[]) {
      const body = failureBody(code, "req-1");
      expect(body).toEqual({ code, message: FAILURE_MESSAGES[code], error: FAILURE_MESSAGES[code], charged: false, requestId: "req-1" });
      expect(body.message).toMatch(/No credit was charged\.$/);
    }
  });

  it("use the approved statuses", () => {
    expect(FAILURE_STATUS).toEqual({
      product_not_found: 404, product_not_eligible: 422, eligibility_unavailable: 503, expected_loss: 409, media_unreadable: 422, model_timeout: 503, model_unavailable: 503, model_refused: 422, output_truncated: 502, output_invalid: 502,
      claims_unsupported: 422, style_rules_failed: 422, targeting_unusable: 502, hooks_unusable: 502, policy_gate_busy: 503, generation_cancelled: 409,
      // The Meta gate (OT-ONEOFF-01).
      channel_generation_unsupported: 422, policy_ruleset_missing: 503, policy_ruleset_invalid: 503, policy_ruleset_stale: 409, policy_unavailable: 503,
      policy_withheld: 409, policy_constraint_unsupported: 409, policy_target_market_excluded: 422, policy_no_permitted_country: 422, policy_age_range_incompatible: 422,
      product_changed_since_brief: 409, policy_brief_predates_checks: 409, policy_changed_during_generation: 409, policy_constraint_violation: 422, policy_gate_changed: 409,
    });
  });

  it("never say that Meta approved, checked or refused anything, or that a product is safe (OT-ONEOFF-01)", () => {
    for (const [code, message] of Object.entries(FAILURE_MESSAGES)) {
      expect(message, code).not.toMatch(/Meta(?:'s)? (?:approv|check|refus|reject|clear)|\b(?:approved|compliant|guarantee\w*|safe to)\b/i);
    }
  });
});
