/**
 * Model configuration (Phase 6, task 3; D5, D14, D21). The only place in the application where a model ID appears: business
 * logic asks for a step, never a model. Sonnet 5.6 writes, and Opus 5.6 reads the finished ad once (D21). There is no fallback
 * to another model or provider, and Anthropic's server-side refusal fallback stays disabled (D14): a refusal ends as
 * `model_refused`.
 *
 * Both models always reason and reject a request that turns it off; `effort` sets how much. The settings of the copy, its
 * correction and the targeting are those measured on real products on 2026-12-28.
 */

/** Recorded on every generation attempt. Bump whenever a step's model or settings change. */
export const MODEL_ROUTING_VERSION = "routing-2026-12-28.sonnet-opus-read";

/** The steps business logic may request. */
export type ModelStep = "copy" | "copy_retry" | "targeting" | "hooks_recovery" | "final_read";
export const MODEL_STEPS: readonly ModelStep[] = Object.freeze(["copy", "copy_retry", "targeting", "hooks_recovery", "final_read"]);

export type ModelTier = "sonnet" | "opus";

export interface StepConfig {
  readonly tier: ModelTier;
  readonly model: string;
  /** Reasoning counts towards this cap. */
  readonly maxTokens: number;
  readonly effort: "low" | "medium" | "high";
  /** The longest a single attempt may take, before the run's own deadline is applied. */
  readonly timeoutMs: number;
}

const SONNET = "claude-sonnet-5-6";
const OPUS = "claude-opus-5-6";

export const STEP_CONFIG: Readonly<Record<ModelStep, StepConfig>> = Object.freeze({
  copy: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, effort: "medium", timeoutMs: 60_000 }),
  copy_retry: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, effort: "medium", timeoutMs: 60_000 }),
  targeting: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, effort: "low", timeoutMs: 60_000 }),
  hooks_recovery: Object.freeze({ tier: "sonnet", model: SONNET, maxTokens: 4096, effort: "low", timeoutMs: 30_000 }),
  final_read: Object.freeze({ tier: "opus", model: OPUS, maxTokens: 4096, effort: "medium", timeoutMs: 45_000 }),
});

/**
 * Prices in US dollars per million tokens, pinned as the evaluation's price table (evals/brief/lib/prices.mjs). Cache writes
 * without a TTL breakdown are priced at the 1-hour rate, the dearer, so a recorded cost never understates.
 */
export const PRICE_VERSION = "anthropic-2026-12-28";
export interface ModelPrice {
  readonly input: number;
  readonly output: number;
  readonly cacheWrite5m: number;
  readonly cacheWrite1h: number;
  readonly cacheRead: number;
}
export const MODEL_PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze({
  [SONNET]: Object.freeze({ input: 2, output: 10, cacheWrite5m: 2.5, cacheWrite1h: 4, cacheRead: 0.1 }),
  [OPUS]: Object.freeze({ input: 4, output: 20, cacheWrite5m: 5, cacheWrite1h: 8, cacheRead: 0.2 }),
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
