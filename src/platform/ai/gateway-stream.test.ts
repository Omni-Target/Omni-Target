// @vitest-environment node
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

// A streamed attempt (Phase 7, incremental generation), with the real SDK over a scripted network: no call leaves the process.
vi.mock("./records", () => ({ insertAttempt: vi.fn(), settleAttempt: vi.fn() }));

import type { AttemptRecord, DraftWatcher } from "./attempts";
import type { ModelClient, ModelRequest } from "./client";
import { ModelCallError } from "./failures";
import { responseContract } from "./structured-output";
import { callModel, startGenerationRun, type GatewayDeps } from "./gateway";
import { STEP_CONFIG } from "./models";

const request: ModelRequest<{ headline: string }> = {
  system: "You write ad copy.",
  messages: [{ role: "user", content: "A candle." }],
  output: responseContract(z.strictObject({ headline: z.string() })),
};
const MODEL = STEP_CONFIG.copy.model;
/** The model reasons first, always. */
const start = [
  { type: "message_start", message: { id: "msg", type: "message", role: "assistant", model: MODEL, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 200 } } },
  { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "private reasoning" } },
  { type: "content_block_stop", index: 0 },
];
const pieces = (...texts: string[]) => [
  { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
  ...texts.map((text) => ({ type: "content_block_delta", index: 1, delta: { type: "text_delta", text } })),
];
const end = (stop_reason = "end_turn") => [
  { type: "content_block_stop", index: 1 },
  { type: "message_delta", delta: { stop_reason, stop_sequence: null }, usage: { output_tokens: 500 } },
  { type: "message_stop" },
];
type Sse = { type: string; [field: string]: unknown } | Error | "hang";

/** A provider that answers each request in turn with these events; an Error breaks the connection, "hang" goes silent. */
function provider(answers: Sse[][]) {
  const sent: Array<Record<string, unknown>> = [];
  const client = new Anthropic({
    apiKey: "test", maxRetries: 0,
    fetch: async (_url, init) => {
      sent.push(JSON.parse(String(init?.body)));
      const events = answers.shift() ?? [];
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          init?.signal?.addEventListener("abort", () => { try { controller.error(new DOMException("aborted", "AbortError")); } catch { /* ended */ } });
          for (const event of events) {
            if (event === "hang") return;
            if (event instanceof Error) return controller.error(event);
            controller.enqueue(new TextEncoder().encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`));
            await new Promise((resolve) => setTimeout(resolve));
          }
          controller.close();
        },
      });
      return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
    },
  }) as unknown as ModelClient;
  const rows: AttemptRecord[] = [];
  const deps: GatewayDeps = { client: () => client, record: async (row) => `record-${rows.push(row)}`, settle: async () => undefined, now: () => Date.now(), wait: async () => undefined };
  const seen: string[] = [];
  const draft: DraftWatcher = { steps: new Set(["copy"]), text: (_step, delta) => { seen.push(delta); }, discarded: () => { seen.push("(discarded)"); } };
  const run = (watched = true) => startGenerationRun({ requestId: "r", workspaceId: "ws", userId: "u", budgetMs: 100_000, draft: watched ? draft : null });
  return { deps, run, sent, rows, seen };
}
const failure = (work: Promise<unknown>) => work.then(() => null, (error: unknown) => error as ModelCallError);

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

describe("a watched step", () => {
  it("shows the provider's text as it arrives, never its reasoning, and answers and records as an unwatched call does", async () => {
    const p = provider([[...start, ...pieces('{"head', 'line":"Slow', ' evenings"}'), ...end()]]);
    const result = await callModel("copy", request, p.run(), p.deps);
    expect(p.seen).toEqual(['{"head', 'line":"Slow', ' evenings"}']);
    expect(result).toMatchObject({ output: { headline: "Slow evenings" }, attempt: 1, message: { stop_reason: "end_turn", model: MODEL } });
    // One request, the same but for being a stream: the same model, prompt, output cap and effort, and no more.
    expect(p.sent).toEqual([{
      system: request.system, messages: request.messages, model: MODEL, max_tokens: STEP_CONFIG.copy.maxTokens, stream: true,
      output_config: { format: { type: "json_schema", schema: request.output.schema }, effort: STEP_CONFIG.copy.effort },
    }]);
    // 1000×$2 + 200×$0.1 + 500×$10, per million tokens: the final count of the stream, not its first.
    expect(p.rows).toEqual([expect.objectContaining({ step: "copy", attempt: 1, outcome: "ok", input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 200, stop_reason: "end_turn", cost_usd: 0.00702 })]);
  });

  it("shows text before the answer has ended", async () => {
    const p = provider([[...start, ...pieces('{"headline":"Slow'), "hang"]]);
    const run = { ...p.run(), deadline: Date.now() + 100_000 };
    const pending = failure(callModel("copy", request, run, p.deps));
    await vi.waitFor(() => expect(p.seen).toEqual(['{"headline":"Slow']));
    expect(p.rows).toEqual([]); // Still being written: nothing has been recorded, answered or saved.
    void pending;
  });

  it("asks once more after a stream that broke off, and voids what it had shown", async () => {
    for (const broken of [
      [...start, ...pieces('{"headline":"Sl'), new TypeError("terminated")],
      [...start, ...pieces('{"headline":"Sl')], // The connection closed quietly, in the middle of the answer.
      [...start, ...pieces('{"headline":"Sl'), { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }],
    ] satisfies Sse[][]) {
      const p = provider([broken, [...start, ...pieces('{"headline":"Quiet"}'), ...end()]]);
      const result = await callModel("copy", request, p.run(), p.deps);
      expect(result).toMatchObject({ attempt: 2, output: { headline: "Quiet" } });
      expect(p.seen).toEqual(['{"headline":"Sl', "(discarded)", '{"headline":"Quiet"}']);
      expect(p.rows.map(({ attempt, outcome }) => [attempt, outcome])).toEqual([[1, "model_unavailable"], [2, "ok"]]);
    }
  });

  it.each([["refusal", "model_refused"], ["max_tokens", "output_truncated"], ["schema_enforcement_failed", "output_invalid"]])("ends in its code after %s, once, and voids the draft", async (stop, code) => {
    const p = provider([[...start, ...pieces('{"headline":"Slow"}'), ...end(stop)]]);
    expect(await failure(callModel("copy", request, p.run(), p.deps))).toMatchObject({ code });
    expect(p.seen.at(-1)).toBe("(discarded)");
    expect(p.sent).toHaveLength(1);
    expect(p.rows).toEqual([expect.objectContaining({ outcome: code, output_tokens: 500 })]);
  });

  it("keeps the attempt's deadline over the whole stream, not only until it opens", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const p = provider([[...start, "hang"]]);
      const pending = failure(callModel("copy", request, p.run(), p.deps));
      await vi.advanceTimersByTimeAsync(STEP_CONFIG.copy.timeoutMs - 1);
      expect(p.rows).toEqual([]);
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toMatchObject({ code: "model_timeout" });
      expect(p.sent).toHaveLength(1); // A timeout is never tried again.
    } finally {
      vi.useRealTimers();
    }
  });
});

it("asks for every other step, and for every step of a run nobody watches, in one piece", async () => {
  const p = provider([]);
  const create = vi.fn(async () => ({ model: MODEL, content: [{ type: "text", text: '{"headline":"Slow"}' }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } }));
  const deps = { ...p.deps, client: () => ({ messages: { create, stream: () => { throw new Error("streamed"); } } }) as unknown as ModelClient };
  await callModel("copy_retry", request, p.run(), deps);
  await callModel("final_read", request, p.run(), deps);
  await callModel("copy", request, p.run(false), deps);
  expect(create).toHaveBeenCalledTimes(3);
  expect(p.seen).toEqual([]);
});
