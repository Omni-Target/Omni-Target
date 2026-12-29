import "server-only";
import {
  APIConnectionError,
  APIConnectionTimeoutError,
  APIError,
  APIUserAbortError,
  getModelClient,
  type ModelClient,
  type ModelMessage,
  type ModelRequest,
  type ModelRequestBody,
} from "./client";
import { costUsd, promptVersion, tokenFields, type AttemptOutcome, type AttemptRecord, type GenerationRun } from "./attempts";
import { ModelCallError, type ModelFailureCode } from "./failures";
import { MAX_TRANSIENT_RETRIES, MIN_ATTEMPT_MS, MODEL_PRICES, MODEL_ROUTING_VERSION, PRICE_VERSION, RETRY_WAIT_MS, STEP_CONFIG, type ModelStep } from "./models";
import { insertAttempt, settleAttempt } from "./records";
import { readOutput } from "./structured-output";
import { timed } from "../spans";

/**
 * The only way the application calls a model (Phase 6, task 3; AI-04, F6, F8, F9; D5, D6, D14). A caller names a step
 * and supplies the prompt; the model, output cap and effort come from `models.ts`. Every attempt:
 *   - has a deadline: the step's timeout, capped by what is left of the run's budget, so a route answers before its
 *     function limit, and no attempt starts with less than MIN_ATTEMPT_MS left;
 *   - is recorded in `api_usage_log`, success or failure;
 *   - asks for structured JSON through `output_config.format`, never a tool call, and is checked here against the same
 *     contract (task 5): only an answer that ended with `end_turn` and passes is a success;
 *   - ends in a code: `model_timeout`, `model_unavailable`, `model_refused`, `output_truncated`, `output_invalid`, or
 *     success.
 * The SDK's retries are off; a transient failure is retried at most MAX_TRANSIENT_RETRIES times, a timeout never.
 * There is no fallback model, and no request field beyond the prompt and its contract can be set, so no fallback can be
 * switched on.
 *
 * A run may carry a `DraftWatcher`. The steps it names are then asked for as a stream: the same request, model and price, whose
 * text the watcher sees as it arrives. The answer is still the whole message, held to the same contract, deadline and record.
 */

export type { DraftWatcher, GenerationRun } from "./attempts";
export { generationSummary, recordsWritten, startGenerationRun } from "./attempts";
export type { ModelContentBlockParam, ModelMessage, ModelMessageParam, ModelRequest } from "./client";
export { modelAccessConfigured } from "./client";
export { FAILURE_MESSAGES, failureBody, failureStatus, ModelCallError, type FailureCode, type RefusedClaim } from "./failures";
export { MODEL_BUDGET_MS, MODEL_ROUTING_VERSION, PRICE_VERSION, STEP_CONFIG } from "./models";

export interface GatewayDeps {
  client: () => ModelClient;
  record: (row: AttemptRecord) => Promise<string | null>;
  settle: (id: string | null, outcome: AttemptOutcome, failedRuleIds: string[] | null) => Promise<void>;
  now: () => number;
  wait: (ms: number) => Promise<void>;
}

const defaultDeps: GatewayDeps = {
  client: getModelClient,
  record: insertAttempt,
  settle: settleAttempt,
  now: () => Date.now(),
  wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
};

const ALLOWED_FIELDS = new Set<string>(["system", "messages", "output"]);

export interface ModelCallResult<T = unknown> {
  message: ModelMessage;
  /** The answer, parsed and checked against the request's contract. */
  output: T;
  step: ModelStep;
  attempt: number;
  /** Still being written when the run defers its records. */
  recordId: string | null | Promise<string | null>;
  /** This attempt's position in `run.attempts`. */
  summaryIndex: number;
}

interface Classified {
  code: ModelFailureCode;
  retryable: boolean;
  status: number | null;
  detail: string;
}

/** Maps an SDK error to a failure code, and says whether one more attempt could help. */
export function classifyError(error: unknown): Classified {
  if (error instanceof APIConnectionTimeoutError) return { code: "model_timeout", retryable: false, status: null, detail: "timeout" };
  if (error instanceof APIUserAbortError) return { code: "model_timeout", retryable: false, status: null, detail: "aborted" };
  if (error instanceof APIConnectionError) return { code: "model_unavailable", retryable: true, status: null, detail: "connection error" };
  if (error instanceof APIError) {
    const status = typeof error.status === "number" ? error.status : null;
    const retryable = status === null || status === 408 || status === 409 || status === 429 || status >= 500;
    // A rejected product image keeps its own message in the brief route; the SDK's message names the image field.
    const detail = status === 400 && /image/i.test(error.message) ? "image rejected" : `status ${status ?? "unknown"}`;
    return { code: "model_unavailable", retryable, status, detail };
  }
  return { code: "model_unavailable", retryable: false, status: null, detail: "unexpected error" };
}

/**
 * A completed response is a success only when the model finished its answer (AI-04; task 5). It fails when the model
 * refused, ran out of output tokens, or stopped for any other reason, including one added later.
 */
export function stopOutcome(stopReason: string | null | undefined): AttemptOutcome {
  if (stopReason === "end_turn") return "ok";
  if (stopReason === "refusal") return "model_refused";
  if (stopReason === "max_tokens") return "output_truncated";
  return "output_invalid";
}

/**
 * One attempt as a stream. The SDK's timeout covers a stream only until it opens, so the attempt's own deadline is kept here,
 * over the whole of it. A stream that breaks off is a connection error, as it would be for an answer sent in one piece.
 */
async function streamAttempt(client: ModelClient, body: ModelRequestBody, timeout: number, onText: (delta: string) => void): Promise<ModelMessage> {
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), timeout);
  try {
    const stream = client.messages.stream(body, { timeout, maxRetries: 0, signal: deadline.signal });
    stream.on("text", onText);
    const message = await stream.finalMessage();
    if (!message.stop_reason) throw new APIConnectionError({ message: "the stream ended before the answer did" });
    return message;
  } catch (error) {
    if (deadline.signal.aborted) throw new APIUserAbortError();
    if (error instanceof APIError) throw error;
    throw new APIConnectionError({ message: "the stream broke off", cause: error instanceof Error ? error : undefined });
  } finally {
    clearTimeout(timer);
  }
}

export async function callModel<T>(
  step: ModelStep,
  request: ModelRequest<T>,
  run: GenerationRun,
  deps: GatewayDeps = defaultDeps,
): Promise<ModelCallResult<T>> {
  for (const field of Object.keys(request)) {
    if (!ALLOWED_FIELDS.has(field)) throw new Error(`model request field not allowed: ${field}`);
  }
  const config = STEP_CONFIG[step];
  const version = promptVersion(request.system, request.output.schema);
  const watcher = run.draft?.steps.has(step) ? run.draft : null;

  for (let attempt = 1; ; attempt += 1) {
    const remaining = run.deadline - deps.now();
    if (remaining < MIN_ATTEMPT_MS) throw new ModelCallError("model_timeout", step, "the run's deadline left no time for an attempt");
    const timeout = Math.min(config.timeoutMs, remaining);
    const body = {
      system: request.system,
      messages: request.messages,
      output_config: { format: { type: "json_schema" as const, schema: request.output.schema }, effort: config.effort },
      model: config.model,
      max_tokens: config.maxTokens,
    };

    const started = deps.now();
    let message: ModelMessage | null = null;
    let failure: Classified | null = null;
    let shown = false;
    try {
      message = await timed("model", step, () => (watcher
        ? streamAttempt(deps.client(), body, timeout, (delta) => { shown = true; watcher.text(step, delta); })
        : deps.client().messages.create(body, { timeout, maxRetries: 0 })));
    } catch (error) {
      failure = classifyError(error);
    }
    const latencyMs = Math.max(0, Math.round(deps.now() - started));
    const stopped: AttemptOutcome = failure ? failure.code : stopOutcome(message?.stop_reason);
    const answer = message && stopped === "ok" ? readOutput(message.content, request.output) : null;
    const outcome: AttemptOutcome = answer && !answer.ok ? "output_invalid" : stopped;
    const served = message?.model ?? null;
    const cost = message ? costUsd(served && MODEL_PRICES[served] ? served : config.model, message.usage) : null;

    const written = deps.record({
      request_id: run.requestId,
      workspace_id: run.workspaceId,
      user_id: run.userId,
      feature: step,
      step,
      attempt,
      tier: config.tier,
      model_requested: config.model,
      model: served,
      routing_version: MODEL_ROUTING_VERSION,
      prompt_version: version,
      price_version: PRICE_VERSION,
      ...tokenFields(message?.usage),
      cost_usd: cost,
      latency_ms: latencyMs,
      stop_reason: message?.stop_reason ?? null,
      outcome,
      failed_rule_ids: null,
    });
    run.pendingRecords?.push(written);
    const recordId = run.pendingRecords ? written : await written;
    const summaryIndex = run.attempts.push({ step, attempt, model: served, outcome, latencyMs, costUsd: cost }) - 1;
    if (shown && outcome !== "ok") watcher?.discarded(step);

    if (failure) {
      const timeLeft = run.deadline - deps.now() - RETRY_WAIT_MS;
      if (failure.retryable && attempt <= MAX_TRANSIENT_RETRIES && timeLeft >= MIN_ATTEMPT_MS) {
        await deps.wait(RETRY_WAIT_MS);
        continue;
      }
      throw new ModelCallError(failure.code, step, failure.detail, failure.status);
    }
    if (!answer?.ok) {
      throw new ModelCallError(outcome as ModelFailureCode, step, answer ? answer.issues.slice(0, 10).join(", ") : `stop_reason ${message?.stop_reason}`);
    }
    return { message: message!, output: answer.value, step, attempt, recordId, summaryIndex };
  }
}

/**
 * Records the caller's verdict on a completed attempt (`claims_unsupported`, `style_rules_failed`, `targeting_unusable`,
 * `hooks_unusable`), with the IDs of the rules it broke, in the run's summary and in its `api_usage_log` row.
 */
export async function settleModelAttempt(
  run: GenerationRun,
  result: Pick<ModelCallResult, "recordId" | "summaryIndex">,
  outcome: AttemptOutcome,
  failedRuleIds: string[] | null = null,
  deps: Pick<GatewayDeps, "settle"> = defaultDeps,
): Promise<void> {
  const summary = run.attempts[result.summaryIndex];
  if (summary && summary.outcome === "ok") summary.outcome = outcome;
  const settled = Promise.resolve(result.recordId).then((id) => deps.settle(id, outcome, failedRuleIds));
  if (run.pendingRecords) run.pendingRecords.push(settled);
  else await settled;
}
