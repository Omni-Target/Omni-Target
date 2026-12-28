// Every model attempt in the run stage passes through here (D4, D12): count the input, reserve the worst case in the
// spend journal, call with SDK retries off, then settle at the billed amount, or keep the whole reservation on failure.
// The brief route's own code is not modified: the run stage substitutes this subclass for the SDK's client.
import type Anthropic from "@anthropic-ai/sdk";
import { billedMicros, PRICE_TABLE, reservationMicros } from "../lib/prices.mjs";
import { SpendGuardRefusal } from "../lib/spend-guard.mjs";
import type { AttemptRecord, CaseContext } from "./run-context";

type Params = Anthropic.MessageCreateParamsNonStreaming;
type Options = Record<string, unknown> | undefined;
interface Guard {
  reserve(payload: Record<string, unknown>): unknown;
  settle(payload: Record<string, unknown>): unknown;
}

export interface GuardRuntime {
  guard: Guard;
  runId: string;
  timeoutMs: number;
  context: () => CaseContext;
}

let runtime: GuardRuntime | null = null;
export function configureGuardRuntime(value: GuardRuntime) {
  runtime = value;
}

/** Which of the brief's calls this is, from the request itself: its response schema. A correction is the brief's one retry. */
export function stepOf(params: Params): string {
  const fields = Object.keys((params.output_config?.format?.schema as { properties?: object } | undefined)?.properties ?? {});
  if (fields.includes("demographics")) return "targeting";
  if (fields.includes("creative_hooks")) return "hooks_recovery";
  if (fields.includes("corrections")) return "copy_retry";
  if (fields.includes("findings")) return "final_read";
  if (params.messages.some((message) => message.role === "assistant")) return "copy_retry";
  return "copy";
}

function countParams(params: Params) {
  const keys = ["model", "system", "messages", "output_config", "thinking"] as const;
  return Object.fromEntries(keys.filter((key) => params[key] !== undefined).map((key) => [key, params[key]])) as unknown as Anthropic.MessageCountTokensParams;
}

function usageOf(usage: Anthropic.Usage | undefined) {
  if (!usage) return null;
  const { input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cache_creation } = usage as Anthropic.Usage & {
    cache_creation?: { ephemeral_5m_input_tokens?: number; ephemeral_1h_input_tokens?: number } | null;
  };
  return { input_tokens, output_tokens, cache_creation_input_tokens, cache_read_input_tokens, cache_creation: cache_creation ?? null };
}

export interface GuardedDeps {
  runtime: GuardRuntime | null;
  countTokens: (params: Anthropic.MessageCountTokensParams) => Promise<{ input_tokens: number }>;
  create: (params: Params, options: Options) => Promise<Anthropic.Message>;
}

export async function guardedCreate(deps: GuardedDeps, params: Params, options: Options): Promise<Anthropic.Message> {
  const active = deps.runtime;
  if (!active) throw new SpendGuardRefusal("no_guard_configured");
  const context = active.context();
  context.attemptCounter += 1;
  const record: AttemptRecord = {
    attempt_id: `${context.caseKey}:a${context.attemptCounter}`, case_key: context.caseKey, step: stepOf(params),
    model_requested: params.model, model_served: null, input_tokens_counted: null, max_tokens: params.max_tokens ?? null,
    reserved_micros: 0, settled_micros: 0, outcome: "refused", stop_reason: null, usage: null, latency_ms: null, error: null,
    started_at: new Date().toISOString(),
  };
  context.attempts.push(record);

  // Fail closed before any spend: an uncounted input, an unpriced model or a refused reservation means no call.
  try {
    record.input_tokens_counted = (await deps.countTokens(countParams(params))).input_tokens;
  } catch (error) {
    record.error = `token count unavailable: ${(error as Error).message}`;
    throw new SpendGuardRefusal("token_count_unavailable");
  }
  let amount: number;
  try {
    amount = reservationMicros(params.model, record.input_tokens_counted, params.max_tokens);
  } catch (error) {
    record.error = (error as Error).message;
    throw new SpendGuardRefusal("price_or_limits_unavailable", (error as Error).message);
  }
  try {
    active.guard.reserve({
      run_id: active.runId, attempt_id: record.attempt_id, model: params.model, input_tokens: record.input_tokens_counted,
      max_output_tokens: params.max_tokens, amount_micros: amount, price_version: PRICE_TABLE.version,
    });
  } catch (error) {
    record.error = (error as Error).message;
    throw error;
  }
  record.reserved_micros = amount;

  const started = Date.now();
  try {
    // SDK retries are off: a retry would be a second billable attempt outside the reservation.
    const message = await deps.create(params, { ...(options ?? {}), maxRetries: 0, timeout: active.timeoutMs });
    record.latency_ms = Date.now() - started;
    record.model_served = message.model ?? null;
    record.stop_reason = message.stop_reason ?? null;
    record.usage = usageOf(message.usage);
    record.outcome = "ok";
    const billed = billedMicros(params.model, message.usage);
    record.settled_micros = billed;
    try {
      active.guard.settle({ run_id: active.runId, attempt_id: record.attempt_id, outcome: "ok", usage: record.usage, amount_micros: billed });
    } catch (error) {
      // The reservation stays open, and so stays counted in full: the journal never understates.
      record.error = `settlement deferred: ${(error as Error).message}`;
      record.settled_micros = amount;
    }
    context.rawOutputs.push({ attempt_id: record.attempt_id, content: message.content });
    return message;
  } catch (error) {
    if (record.outcome === "ok") throw error;
    record.latency_ms = Date.now() - started;
    record.outcome = "error";
    record.error = `${(error as Error).name}: ${(error as Error).message}`.slice(0, 300);
    record.settled_micros = amount;
    try {
      active.guard.settle({ run_id: active.runId, attempt_id: record.attempt_id, outcome: "error", usage: null, error: record.error });
    } catch {
      // Unsettled reservations already count in full.
    }
    throw error;
  }
}

/** A subclass of the SDK client whose messages.create always goes through guardedCreate. */
export function makeGuardedClass<T extends new (...args: never[]) => Anthropic>(Base: T): T {
  return class GuardedAnthropic extends (Base as unknown as new (options?: Record<string, unknown>) => Anthropic) {
    constructor(options: Record<string, unknown> = {}) {
      super({ ...options, maxRetries: 0 });
      const messages = this.messages;
      const create = messages.create.bind(messages) as unknown as GuardedDeps["create"];
      const countTokens = (params: Anthropic.MessageCountTokensParams) => messages.countTokens(params, { maxRetries: 0, timeout: 60_000 });
      (messages as unknown as { create: unknown }).create = (params: Params, opts: Options) =>
        guardedCreate({ runtime, countTokens, create }, params, opts);
    }
  } as unknown as T;
}
