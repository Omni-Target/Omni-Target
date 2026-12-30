import { createHash } from "node:crypto";
import type { ModelFailureCode } from "./failures";
import { MODEL_PRICES, type ModelStep } from "./models";

/**
 * Pure parts of model access (Phase 6, task 3): the generation run and its deadline, attempt records, cost and the
 * prompt version. No I/O, so they are tested directly.
 */

export type AttemptOutcome =
  | "ok"
  | ModelFailureCode
  | "claims_unsupported"
  | "style_rules_failed"
  | "targeting_unusable"
  | "hooks_unusable";

/** One `api_usage_log` row (migration 0065). Identifiers, versions and numbers only, never copy or product text. */
export interface AttemptRecord {
  request_id: string;
  workspace_id: string | null;
  user_id: string | null;
  feature: ModelStep;
  step: ModelStep;
  attempt: number;
  tier: string;
  model_requested: string;
  /** The model that served the attempt; null when no response arrived. */
  model: string | null;
  routing_version: string;
  prompt_version: string;
  price_version: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_creation_input_tokens: number | null;
  cache_read_input_tokens: number | null;
  total_tokens: number | null;
  cost_usd: number | null;
  latency_ms: number;
  stop_reason: string | null;
  outcome: AttemptOutcome;
  failed_rule_ids: string[] | null;
}

/** The brief's per-step summary of one attempt. */
export interface AttemptSummary {
  step: ModelStep;
  attempt: number;
  model: string | null;
  outcome: AttemptOutcome;
  latencyMs: number;
  costUsd: number | null;
}

/**
 * Somebody who shows a step's text while the model is still writing it. What it is given is the provider's own output as it
 * arrives, before any check: a draft, never the answer. Only the steps it names are streamed.
 */
export interface DraftWatcher {
  readonly steps: ReadonlySet<ModelStep>;
  text(step: ModelStep, delta: string): void;
  /** The attempt these texts came from failed or cannot be used. If another follows, it starts from nothing. */
  discarded(step: ModelStep): void;
}

/** One request's model work: who it is for, and the deadline every attempt in it shares. */
export interface GenerationRun {
  readonly requestId: string;
  readonly workspaceId: string | null;
  readonly userId: string | null;
  readonly deadline: number;
  readonly attempts: AttemptSummary[];
  /**
   * The writes of the run's records still under way, for a caller that does not hold its next step up for them and waits for
   * them all (`recordsWritten`) before it saves or answers. Null: each is waited for where it is made.
   */
  readonly pendingRecords: Promise<unknown>[] | null;
  readonly draft: DraftWatcher | null;
}

export function startGenerationRun(input: {
  requestId: string;
  workspaceId: string | null;
  userId: string | null;
  budgetMs: number;
  startedAt?: number;
  /** The caller will wait for the records itself, with `recordsWritten`. */
  deferRecords?: boolean;
  draft?: DraftWatcher | null;
}): GenerationRun {
  return {
    requestId: input.requestId,
    workspaceId: input.workspaceId,
    userId: input.userId,
    deadline: (input.startedAt ?? Date.now()) + input.budgetMs,
    attempts: [],
    pendingRecords: input.deferRecords ? [] : null,
    draft: input.draft ?? null,
  };
}

/** Resolves once every record of the run is written. A write that failed was logged, and never fails the generation. */
export async function recordsWritten(run: GenerationRun): Promise<void> {
  while (run.pendingRecords?.length) await Promise.allSettled(run.pendingRecords.splice(0));
}

interface UsageLike {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null;
}

const count = (value: number | null | undefined) => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/**
 * What an attempt cost in US dollars, rounded up to the micro-dollar, from the usage the API returned. Cache writes
 * without a TTL breakdown are priced at the 1-hour rate, the dearer, as the evaluation's settlement does. Null when
 * the model has no pinned price or no usage was returned.
 */
export function costUsd(model: string, usage: UsageLike | null | undefined): number | null {
  const price = MODEL_PRICES[model];
  if (!price || !usage) return null;
  const write5m = count(usage.cache_creation?.ephemeral_5m_input_tokens);
  const write1h = count(usage.cache_creation?.ephemeral_1h_input_tokens);
  const unsplit = Math.max(0, count(usage.cache_creation_input_tokens) - write5m - write1h);
  const micros = count(usage.input_tokens) * price.input
    + write5m * price.cacheWrite5m
    + (write1h + unsplit) * price.cacheWrite1h
    + count(usage.cache_read_input_tokens) * price.cacheRead
    + count(usage.output_tokens) * price.output;
  return Math.ceil(micros) / 1_000_000;
}

/** Token counts for the record, null for an attempt with no usage. */
export function tokenFields(usage: UsageLike | null | undefined) {
  if (!usage) {
    return { input_tokens: null, output_tokens: null, cache_creation_input_tokens: null, cache_read_input_tokens: null, total_tokens: null };
  }
  const input = count(usage.input_tokens);
  const output = count(usage.output_tokens);
  const created = count(usage.cache_creation_input_tokens);
  const read = count(usage.cache_read_input_tokens);
  return { input_tokens: input, output_tokens: output, cache_creation_input_tokens: created, cache_read_input_tokens: read, total_tokens: input + output + created + read };
}

/**
 * Identifies the prompt an attempt used: a hash of the system prompt and the response schema as sent, including the
 * buttons this request may choose from (task 5). The user message, which carries the product, is deliberately left out,
 * so the version changes only when the instructions or the schema change and records never depend on product text.
 * Without a schema it identifies the system prompt alone.
 */
export function promptVersion(system: unknown, responseSchema?: unknown): string {
  const hash = createHash("sha256").update(JSON.stringify({ system, response_schema: responseSchema ?? null })).digest("hex");
  return `sha256:${hash.slice(0, 16)}`;
}

/** The brief's summary: per step, its attempts, the model that served the last one, its outcome, time and cost. */
export function generationSummary(run: GenerationRun, routingVersion: string, priceVersion: string) {
  const steps: Record<string, { attempts: number; model: string | null; outcome: AttemptOutcome; latencyMs: number; costUsd: number | null }> = {};
  for (const attempt of run.attempts) {
    const step = steps[attempt.step] ?? { attempts: 0, model: null, outcome: "ok" as AttemptOutcome, latencyMs: 0, costUsd: null };
    step.attempts += 1;
    step.model = attempt.model ?? step.model;
    step.outcome = attempt.outcome;
    step.latencyMs += attempt.latencyMs;
    if (attempt.costUsd !== null) step.costUsd = Math.round(((step.costUsd ?? 0) + attempt.costUsd) * 1_000_000) / 1_000_000;
    steps[attempt.step] = step;
  }
  return { routingVersion, priceVersion, steps };
}
