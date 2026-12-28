// @vitest-environment node
// Phase 6, Check A, the direct half: sends each of the app's answer formats twice (structure-probes.ts) and records
// what came back. It judges nothing: bin/format-check.mjs does, together with the three full briefs of a normal run. Runs
// only inside the contained run container (bin/eval.sh structure), under the same spend guard as every other run.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { MODEL_STEPS, STEP_CONFIG } from "@/platform/ai/models";
import { CALL_TIMEOUT_MS, DATASET_VERSION, EVAL_CONFIG_VERSION } from "../config.mjs";
import { PRICE_TABLE } from "../lib/prices.mjs";
import { createSpendGuard } from "../lib/spend-guard.mjs";
import { configureGuardRuntime } from "./guarded-anthropic";
import { attemptRecords, caseStorage, currentCase, type CaseContext } from "./run-context";

vi.mock("@anthropic-ai/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@anthropic-ai/sdk")>();
  const { makeGuardedClass } = await import("./guarded-anthropic");
  const Guarded = makeGuardedClass(actual.default);
  return { ...actual, default: Guarded, Anthropic: Guarded };
});
vi.mock("@/platform/ai/records", async () => (await import("./run-context")).localRecords);

const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

it("sends each answer format twice", async () => {
  const runId = required("EVAL_RUN_ID");
  const outDir = required("EVAL_OUT_DIR");
  const guard = createSpendGuard({ journalPath: required("EVAL_JOURNAL") });
  const meta = {
    run_id: runId, task: "task5", model: STEP_CONFIG.copy.model, dataset_version: DATASET_VERSION, config_version: EVAL_CONFIG_VERSION,
    price_version: PRICE_TABLE.version, source_commit: process.env.EVAL_SOURCE_COMMIT ?? "unknown", call_timeout_ms: CALL_TIMEOUT_MS, sdk_retries: 0,
    started_at: new Date().toISOString(),
  };
  guard.startRun({ run_id: runId, task: meta.task, meta });
  configureGuardRuntime({ guard, runId, timeoutMs: CALL_TIMEOUT_MS, context: currentCase });
  mkdirSync(join(outDir, "raw"), { recursive: true });

  const { probes } = await import("./structure-probes");
  const planned = probes();
  for (const probe of planned) {
    const context: CaseContext = { caseKey: probe.key, snapshot: null, attemptCounter: 0, attempts: [], rawOutputs: [], appUsage: [], commit: null };
    let error: string | null = null;
    await caseStorage.run(context, async () => {
      try {
        await probe.send();
      } catch (thrown) {
        error = `${(thrown as Error).name}: ${(thrown as Error).message}`.slice(0, 300);
      }
    });
    appendFileSync(join(outDir, "probes.jsonl"), `${JSON.stringify({ key: probe.key, step: probe.step, case_id: probe.caseId, error })}\n`);
    for (const attempt of attemptRecords(context)) appendFileSync(join(outDir, "attempts.jsonl"), `${JSON.stringify(attempt)}\n`);
    for (const raw of context.rawOutputs) writeFileSync(join(outDir, "raw", `${raw.attempt_id.replace(/[^\w.#-]/g, "_")}.json`), JSON.stringify(raw.content));
  }

  const end = guard.endRun({ run_id: runId }) as { totals?: unknown };
  // The app's own time limit for each step: the guard allows more, so that a slow answer is measured and not lost.
  const limits = Object.fromEntries(MODEL_STEPS.map((step) => [step, STEP_CONFIG[step].timeoutMs]));
  writeFileSync(join(outDir, "run.json"), JSON.stringify({ ...meta, finished_at: new Date().toISOString(), probes: planned.length, step_limits_ms: limits, totals: end.totals ?? null }, null, 2));
  expect(planned).toHaveLength(2 * MODEL_STEPS.length);
});
