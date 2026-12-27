// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { costUsd, generationSummary, promptVersion, startGenerationRun, tokenFields } from "./attempts";
import { COPY_WITHOUT_THINKING, MAX_TRANSIENT_RETRIES, MIN_ATTEMPT_MS, MODEL_BUDGET_MS, MODEL_PRICES, MODEL_ROUTING_VERSION, MODEL_STEPS, STEP_CONFIG } from "./models";

// Pure parts of model access and the configuration's invariants (Phase 6, task 3; D5, D14).

const SONNET = STEP_CONFIG.copy.model;

describe("cost", () => {
  it("prices every token category, rounding up to the micro-dollar", () => {
    // $2 input, $10 output, $0.2 cache read, $2.5 5-minute write, $4 1-hour write, per million tokens.
    expect(costUsd(SONNET, { input_tokens: 1_000_000, output_tokens: 0 })).toBe(2);
    expect(costUsd(SONNET, { input_tokens: 0, output_tokens: 1_000_000 })).toBe(10);
    expect(costUsd(SONNET, { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1_000_000 })).toBe(0.2);
    expect(costUsd(SONNET, { input_tokens: 1, output_tokens: 0 })).toBe(0.000002);
    expect(costUsd(SONNET, { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 1 })).toBe(0.000001);
  });

  it("prices cache writes by their TTL, and an unsplit write at the dearer 1-hour rate", () => {
    const split = { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 3_000_000,
      cache_creation: { ephemeral_5m_input_tokens: 1_000_000, ephemeral_1h_input_tokens: 1_000_000 } };
    expect(costUsd(SONNET, split)).toBe(2.5 + 4 + 4);
    expect(costUsd(SONNET, { input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 1_000_000 })).toBe(4);
  });

  it("is null for an unpriced model or a missing usage", () => {
    expect(costUsd("unpriced-model", { input_tokens: 1, output_tokens: 1 })).toBeNull();
    expect(costUsd(SONNET, null)).toBeNull();
  });
});

describe("token fields", () => {
  it("record every billed category, cache writes and reads included, in the total", () => {
    expect(tokenFields({ input_tokens: 1, cache_creation_input_tokens: 250, cache_read_input_tokens: 4000, output_tokens: 300 })).toEqual({
      input_tokens: 1, output_tokens: 300, cache_creation_input_tokens: 250, cache_read_input_tokens: 4000, total_tokens: 4551,
    });
  });

  it("are null when no usage came back", () => {
    expect(tokenFields(undefined)).toEqual({ input_tokens: null, output_tokens: null, cache_creation_input_tokens: null, cache_read_input_tokens: null, total_tokens: null });
  });
});

describe("prompt version", () => {
  it("hashes the fixed instructions and the response schema only, never the product in the user message", () => {
    const schema = (values: string[]) => ({ type: "object", properties: { cta: { type: "string", enum: values } } });
    const version = promptVersion("system prompt", schema(["Learn More"]));
    expect(version).toMatch(/^sha256:[0-9a-f]{16}$/);
    expect(promptVersion("system prompt", schema(["Learn More"]))).toBe(version);
    expect(promptVersion("another system prompt", schema(["Learn More"]))).not.toBe(version);
    expect(promptVersion("system prompt", schema(["Learn More", "Shop Now"]))).not.toBe(version);
    expect(promptVersion("system prompt", undefined)).toBe(promptVersion("system prompt", null));
  });
});

describe("the generation run", () => {
  it("sets its deadline from the request's arrival", () => {
    expect(startGenerationRun({ requestId: "r", workspaceId: null, userId: null, budgetMs: 150_000, startedAt: 1_000 }).deadline).toBe(151_000);
  });

  it("summarises each step for the brief: attempts, the serving model, the final outcome, time and cost", () => {
    const run = startGenerationRun({ requestId: "r", workspaceId: "w", userId: "u", budgetMs: 150_000, startedAt: 0 });
    run.attempts.push(
      { step: "copy", attempt: 1, model: null, outcome: "model_unavailable", latencyMs: 400, costUsd: null },
      { step: "copy", attempt: 2, model: SONNET, outcome: "claims_unsupported", latencyMs: 9_000, costUsd: 0.010001 },
      { step: "copy_retry", attempt: 1, model: SONNET, outcome: "ok", latencyMs: 8_000, costUsd: 0.020002 },
      { step: "targeting", attempt: 1, model: SONNET, outcome: "ok", latencyMs: 12_000, costUsd: 0.03 },
    );
    expect(generationSummary(run, "routing-x", "prices-x")).toEqual({
      routingVersion: "routing-x",
      priceVersion: "prices-x",
      steps: {
        copy: { attempts: 2, model: SONNET, outcome: "claims_unsupported", latencyMs: 9_400, costUsd: 0.010001 },
        copy_retry: { attempts: 1, model: SONNET, outcome: "ok", latencyMs: 8_000, costUsd: 0.020002 },
        targeting: { attempts: 1, model: SONNET, outcome: "ok", latencyMs: 12_000, costUsd: 0.03 },
      },
    });
  });
});

describe("the configuration (D5, D14)", () => {
  it("uses Sonnet for every step: no other tier without a code-defined condition (Task 11)", () => {
    for (const step of MODEL_STEPS) {
      expect(STEP_CONFIG[step].tier, step).toBe("sonnet");
      expect(STEP_CONFIG[step].model, step).toBe(SONNET);
    }
  });

  it("prices every configured model", () => {
    for (const step of MODEL_STEPS) expect(MODEL_PRICES[STEP_CONFIG[step].model], step).toBeDefined();
  });

  it("keeps the request settings the calls used before this task, so no output changes", () => {
    expect(STEP_CONFIG.copy).toMatchObject({ maxTokens: 4096, thinking: null, effort: null });
    expect(STEP_CONFIG.copy_retry).toMatchObject({ maxTokens: 4096, thinking: null, effort: null });
    expect(STEP_CONFIG.targeting).toMatchObject({ maxTokens: 4096, thinking: { type: "disabled" }, effort: null });
    expect(STEP_CONFIG.hooks_recovery).toMatchObject({ maxTokens: 1200, thinking: { type: "disabled" }, effort: null });
  });

  it("holds copy without thinking only as a candidate, which changes nothing else (performance step 3)", () => {
    const off = { thinking: { type: "disabled" } };
    expect(COPY_WITHOUT_THINKING.STEP_CONFIG).toEqual({
      ...STEP_CONFIG, copy: { ...STEP_CONFIG.copy, ...off }, copy_retry: { ...STEP_CONFIG.copy_retry, ...off },
    });
    expect(MODEL_ROUTING_VERSION).toBe("routing-2026-12-05.sonnet");
    expect(COPY_WITHOUT_THINKING.MODEL_ROUTING_VERSION).not.toBe(MODEL_ROUTING_VERSION);
  });

  it("fits every model budget inside its route's function limit, with room for the commit and the response", () => {
    const maxDuration = (path: string) => Number(/export const maxDuration = (\d+);/.exec(readFileSync(join(process.cwd(), path), "utf8"))![1]) * 1000;
    expect(maxDuration("src/app/api/campaigns/generate/route.ts") - MODEL_BUDGET_MS.brief).toBeGreaterThanOrEqual(20_000);
    expect(maxDuration("src/app/api/campaigns/generate/targeting/route.ts") - MODEL_BUDGET_MS.hooks).toBeGreaterThanOrEqual(10_000);
    expect(MODEL_BUDGET_MS.brief).toBe(150_000);
    for (const step of MODEL_STEPS) expect(STEP_CONFIG[step].timeoutMs, step).toBeGreaterThan(MIN_ATTEMPT_MS);
    expect(STEP_CONFIG.hooks_recovery.timeoutMs).toBeLessThanOrEqual(MODEL_BUDGET_MS.hooks);
  });

  it("allows one bounded retry, as the database's attempt check does (migration 0065)", () => {
    expect(MAX_TRANSIENT_RETRIES).toBe(1);
    const migration = readFileSync(join(process.cwd(), "supabase/migrations/0065_generation_records.sql"), "utf8");
    expect(migration).toContain(`attempt between 1 and ${1 + MAX_TRANSIENT_RETRIES}`);
    for (const step of MODEL_STEPS) expect(migration).toContain(`'${step}'`);
  });
});
