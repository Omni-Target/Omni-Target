/**
 * Model configuration (Phase 6, task 3; D5, D14). The only place in the application where a model ID appears: business
 * logic asks for a step, never a model. Every step uses Sonnet, the D5 default; another tier needs a code-defined
 * condition backed by Task 11's evidence and your approval, and none exists yet. There is no fallback to another model or
 * provider, and Anthropic's server-side refusal fallback stays disabled (D14): a refusal ends as `model_refused`.
 *
 * The request settings below are those the calls have used since before task 3 (staging `bdbe130`): copy and its retry
 * send no `thinking` (Sonnet 5's adaptive default), and targeting and hooks recovery disable it. Task 5 replaced the
 * forced tool calls that needed it disabled with structured output, and kept the settings, so its evaluation compares the
 * contract alone.
 */

/** Recorded on every generation attempt. Bump whenever a step's model or settings change. */
export const MODEL_ROUTING_VERSION = "routing-2026-12-05.sonnet";

/** The steps business logic may request. */
export type ModelStep = "copy" | "copy_retry" | "targeting" | "hooks_recovery";
export const MODEL_STEPS: readonly ModelStep[] = Object.freeze(["copy", "copy_retry", "targeting", "hooks_recovery"]);

export type ModelTier = "sonnet";

export interface StepConfig {
  readonly tier: ModelTier;
  readonly model: string;
  readonly maxTokens: number;
  /** null sends no `thinking`, leaving the model's default. */
  readonly thinking: { readonly type: "disabled" } | null;
  /** null sends no effort setting, leaving the model's default. */
  readonly effort: null;
  /** The longest a single attempt may take, before the run's own deadline is applied. */
  readonly timeoutMs: number;
}

const SONNET = "claude-sonnet-5";
const NO_THINKING = Object.freeze({ type: "disabled" as const });

export const STEP_CONFIG: Readonly<Record<ModelStep, StepConfig>> = Object.freeze({
  copy: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, thinking: null, effort: null, timeoutMs: 60_000 }),
  copy_retry: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, thinking: null, effort: null, timeoutMs: 60_000 }),
  targeting: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, thinking: NO_THINKING, effort: null, timeoutMs: 60_000 }),
  hooks_recovery: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 1200, thinking: NO_THINKING, effort: null, timeoutMs: 30_000 }),
});

/**
 * The candidate of performance step 3: the copy and its correction written without Sonnet 5's hidden thinking. Nothing in the
 * application uses it. The evaluation harness puts it in place of the settings above (evals/brief/stages/routing.ts), and it
 * becomes the default only in a later change, once the paired evaluation has passed its three quality gates.
 */
export const COPY_WITHOUT_THINKING = Object.freeze({
  MODEL_ROUTING_VERSION: "routing-2026-12-27.sonnet-copy-no-thinking",
  STEP_CONFIG: Object.freeze({
    ...STEP_CONFIG,
    copy: Object.freeze({ ...STEP_CONFIG.copy, thinking: NO_THINKING }),
    copy_retry: Object.freeze({ ...STEP_CONFIG.copy_retry, thinking: NO_THINKING }),
  }) as Readonly<Record<ModelStep, StepConfig>>,
});

/**
 * Prices in US dollars per million tokens, pinned as the evaluation's price table (anthropic-2026-12-03). Cache writes
 * without a TTL breakdown are priced at the 1-hour rate, the dearer, so a recorded cost never understates.
 */
export const PRICE_VERSION = "anthropic-2026-12-03";
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly cacheWrite5m: number;
  readonly cacheWrite1h: number;
  readonly cacheRead: number;
}
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  [SONNET]: Object.freeze({ input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.2 }),
});

/**
 * Each route's budget for all its model calls, inside its function limit: the brief route has 180 s and gives models
 * 150 s; the hooks recovery route has 60 s and gives models 45 s. The rest covers the commit and the response.
 */
export const MODEL_BUDGET_MS = Object.freeze({ brief: 150_000, hooks: 45_000 });

/** An attempt is not started with less time than this left in the run. */
export const MIN_ATTEMPT_MS = 5_000;

/**
 * Bounded execution: the SDK's own retries are off. The gateway retries a transient failure (connection error, 429,
 * 5xx, overload) at most this many times per step, after a short wait, and only if the run still has time. Each
 * attempt is recorded. A timeout is never retried.
 */
export const MAX_TRANSIENT_RETRIES = 1;
export const RETRY_WAIT_MS = 1_000;
