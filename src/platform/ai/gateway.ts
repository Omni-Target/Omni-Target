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
} from "./client";
import { costUsd, promptVersion, tokenFields, type AttemptOutcome, type AttemptRecord, type GenerationRun } from "./attempts";
import { ModelCallError, type ModelFailureCode } from "./failures";
import { MAX_TRANSIENT_RETRIES, MIN_ATTEMPT_MS, MODEL_PRICES, MODEL_ROUTING_VERSION, PRICE_VERSION, RETRY_WAIT_MS, STEP_CONFIG, type ModelStep } from "./models";
import { insertAttempt, settleAttempt } from "./records";

/**
 * The only way the application calls a model (Phase 6, task 3; AI-04, F6, F8, F9; D5, D6, D14). A caller names a step
 * and supplies the prompt; the model, output cap and thinking come from `models.ts`. Every attempt:
 *   - has a deadline: the step's timeout, capped by what is left of the run's budget, so a route answers before its
 *     function limit, and no attempt starts with less than MIN_ATTEMPT_MS left;
 *   - is recorded in `api_usage_log`, success or failure;
 *   - ends in a code: `model_timeout`, `model_unavailable`, `model_refused`, `output_truncated`, or success.
 * The SDK's retries are off; a transient failure is retried at most MAX_TRANSIENT_RETRIES times, a timeout never.
 * There is no fallback model, and no request field beyond the prompt can be set, so no fallback can be switched on.
 */

export type { GenerationRun } from "./attempts";
export { generationSummary, startGenerationRun } from "./attempts";
export type { ModelContentBlockParam, ModelMessage, ModelMessageParam, ModelRequest, ModelTool } from "./client";
export { modelAccessConfigured } from "./client";
export { FAILURE_MESSAGES, failureBody, failureStatus, ModelCallError, type FailureCode } from "./failures";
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

const ALLOWED_FIELDS = new Set<string>(["system", "messages", "tools", "tool_choice"]);

export interface ModelCallResult {
  message: ModelMessage;
  step: ModelStep;
  attempt: number;
  recordId: string | null;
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

/** A completed response is still a failure when the model refused or ran out of output tokens (AI-04). */
export function stopOutcome(stopReason: string | null | undefined): AttemptOutcome {
  if (stopReason === "refusal") return "model_refused";
  if (stopReason === "max_tokens") return "output_truncated";
  return "ok";
}

export async function callModel(
  step: ModelStep,
  request: ModelRequest,
  run: GenerationRun,
  deps: GatewayDeps = defaultDeps,
): Promise<ModelCallResult> {
  for (const field of Object.keys(request)) {
    if (!ALLOWED_FIELDS.has(field)) throw new Error(`model request field not allowed: ${field}`);
  }
  const config = STEP_CONFIG[step];
  const version = promptVersion(request.system, request.tools);

  for (let attempt = 1; ; attempt += 1) {
    const remaining = run.deadline - deps.now();
    if (remaining < MIN_ATTEMPT_MS) throw new ModelCallError("model_timeout", step, "the run's deadline left no time for an attempt");
    const timeout = Math.min(config.timeoutMs, remaining);
    const body = {
      ...request,
      model: config.model,
      max_tokens: config.maxTokens,
      ...(config.thinking ? { thinking: { type: config.thinking.type } } : {}),
    };

    const started = deps.now();
    let message: ModelMessage | null = null;
    let failure: Classified | null = null;
    try {
      message = await deps.client().messages.create(body, { timeout, maxRetries: 0 });
    } catch (error) {
      failure = classifyError(error);
    }
    const latencyMs = Math.max(0, Math.round(deps.now() - started));
    const outcome: AttemptOutcome = failure ? failure.code : stopOutcome(message?.stop_reason);
    const served = message?.model ?? null;
    const cost = message ? costUsd(served && MODEL_PRICES[served] ? served : config.model, message.usage) : null;

    const recordId = await deps.record({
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
    const summaryIndex = run.attempts.push({ step, attempt, model: served, outcome, latencyMs, costUsd: cost }) - 1;

    if (failure) {
      const timeLeft = run.deadline - deps.now() - RETRY_WAIT_MS;
      if (failure.retryable && attempt <= MAX_TRANSIENT_RETRIES && timeLeft >= MIN_ATTEMPT_MS) {
        await deps.wait(RETRY_WAIT_MS);
        continue;
      }
      throw new ModelCallError(failure.code, step, failure.detail, failure.status);
    }
    if (outcome !== "ok") throw new ModelCallError(outcome as ModelFailureCode, step, `stop_reason ${message?.stop_reason}`);
    return { message: message!, step, attempt, recordId, summaryIndex };
  }
}

/**
 * Records the caller's verdict on a completed attempt (`output_invalid`, `claims_unsupported`, `targeting_unusable`,
 * `hooks_unusable`), in the run's summary and in its `api_usage_log` row.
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
  await deps.settle(result.recordId, outcome, failedRuleIds);
}
