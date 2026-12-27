// @vitest-environment node
// Phase 6 Task 2 acceptance 6 and 7: the spend guard under concurrency, crashes and fail-closed conditions.
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MICROS_PER_USD, PHASE_LIMIT_MICROS, RUN_LIMIT_MICROS, TASK_ALLOCATIONS_MICROS } from "../config.mjs";
import { computeState, parseJournal, totals } from "./journal.mjs";
import { billedMicros, PriceUnavailableError, reservationMicros } from "./prices.mjs";
import { createSpendGuard, SpendGuardRefusal } from "./spend-guard.mjs";

const GUARD_URL = pathToFileURL(join(import.meta.dirname, "spend-guard.mjs")).href;
let dir;
let journalPath;

const init = (guard, carried = { phase: 0, tasks: {} }) => guard.init({
  limits: { phase: PHASE_LIMIT_MICROS, run: RUN_LIMIT_MICROS }, allocations: TASK_ALLOCATIONS_MICROS, carried, source: "test",
});
const refusalOf = (fn) => {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(SpendGuardRefusal);
    return error.reason;
  }
  throw new Error("expected a refusal");
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "spend-guard-"));
  journalPath = join(dir, "journal.jsonl");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("reservation and settlement", () => {
  it("reserves before a call and settles at the billed amount", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    const reserved = reservationMicros("claude-sonnet-5", 5000, 4096);
    guard.reserve({ run_id: "r1", attempt_id: "a1", model: "claude-sonnet-5", input_tokens: 5000, max_output_tokens: 4096, amount_micros: reserved, price_version: "t" });
    const usage = { input_tokens: 4000, output_tokens: 900, cache_creation_input_tokens: 1000, cache_read_input_tokens: 0 };
    guard.settle({ run_id: "r1", attempt_id: "a1", outcome: "ok", usage, amount_micros: billedMicros("claude-sonnet-5", usage) });
    const { totals: t } = guard.status();
    // 4,000 x $2 + 1,000 cache-write tokens at the 1-hour rate ($4, no TTL breakdown) + 900 x $10 = $0.021
    expect(t.runs.r1.spent).toBe(21_000);
    expect(t.runs.r1.open).toBe(0);
  });

  it("covers thinking with the whole output cap and the input at the dearest cache-write rate", () => {
    // (ceil(1000 x 1.1) + 64) x $4 + 4096 x $10
    expect(reservationMicros("claude-sonnet-5", 1000, 4096)).toBe(1164 * 4 + 40_960);
  });

  it("refuses a model without a pinned price", () => {
    expect(() => reservationMicros("claude-unknown", 10, 10)).toThrow(PriceUnavailableError);
  });

  it("keeps the whole reservation when a failed call reports no usage", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    guard.reserve({ run_id: "r1", attempt_id: "a1", model: "claude-sonnet-5", input_tokens: 1, max_output_tokens: 1, amount_micros: 50_000, price_version: "t" });
    guard.settle({ run_id: "r1", attempt_id: "a1", outcome: "error", usage: null, amount_micros: 1, error: "timeout" });
    expect(guard.status().totals.runs.r1.spent).toBe(50_000);
  });
});

describe("hard limits", () => {
  it("never lets Task 2 exceed its $10 allocation, across runs", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    guard.reserve({ run_id: "r1", attempt_id: "a1", model: "m", amount_micros: 9 * MICROS_PER_USD });
    guard.startRun({ run_id: "r2", task: "task2" });
    expect(refusalOf(() => guard.reserve({ run_id: "r2", attempt_id: "b1", model: "m", amount_micros: MICROS_PER_USD + 1 }))).toBe("task_allocation");
    guard.reserve({ run_id: "r2", attempt_id: "b2", model: "m", amount_micros: MICROS_PER_USD });
    expect(guard.status().totals.tasks.task2).toBe(10 * MICROS_PER_USD);
  });

  it("holds performance step 3 to $1.70 over all its runs, open reservations included", () => {
    expect(TASK_ALLOCATIONS_MICROS.step3_thinking).toBe(1_700_000);
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "s1", task: "step3_thinking" });
    guard.reserve({ run_id: "s1", attempt_id: "a1", model: "m", amount_micros: 1_650_000 });
    expect(refusalOf(() => guard.reserve({ run_id: "s1", attempt_id: "a2", model: "m", amount_micros: 50_001 }))).toBe("task_allocation");
    guard.startRun({ run_id: "s2", task: "step3_thinking" });
    expect(refusalOf(() => guard.reserve({ run_id: "s2", attempt_id: "b1", model: "m", amount_micros: 50_001 }))).toBe("task_allocation");
  });

  it("adds an allocation approved after the journal began, holds every run to it, and never changes one", () => {
    const guard = createSpendGuard({ journalPath });
    guard.init({
      limits: { phase: PHASE_LIMIT_MICROS, run: RUN_LIMIT_MICROS }, allocations: { task6: 10 * MICROS_PER_USD },
      carried: { phase: 0, tasks: {} }, source: "test",
    });
    expect(refusalOf(() => guard.startRun({ run_id: "r1", task: "task6_repeat" }))).toBe("task_without_allocation");
    guard.allocate({ task: "task6_repeat", amount_micros: TASK_ALLOCATIONS_MICROS.task6_repeat });
    guard.startRun({ run_id: "r1", task: "task6_repeat" });
    guard.reserve({ run_id: "r1", attempt_id: "a1", model: "m", amount_micros: 4 * MICROS_PER_USD });
    guard.startRun({ run_id: "probes", task: "task6_repeat" });
    expect(refusalOf(() => guard.reserve({ run_id: "probes", attempt_id: "b1", model: "m", amount_micros: MICROS_PER_USD + 1 }))).toBe("task_allocation");
    expect(refusalOf(() => guard.allocate({ task: "task6_repeat", amount_micros: 50 * MICROS_PER_USD }))).toBe("allocation_exists");
    expect(refusalOf(() => guard.allocate({ task: "task6", amount_micros: 50 * MICROS_PER_USD }))).toBe("allocation_exists");
    expect(guard.status().allocations).toEqual({ task6: 10 * MICROS_PER_USD, task6_repeat: 5 * MICROS_PER_USD });
  });

  it("enforces $25 per run and $150 overall, including spending carried from earlier machines", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard, { phase: 140 * MICROS_PER_USD, tasks: { task11: 40 * MICROS_PER_USD } });
    guard.startRun({ run_id: "r1", task: "task11" });
    expect(refusalOf(() => guard.reserve({ run_id: "r1", attempt_id: "a1", model: "m", amount_micros: 10 * MICROS_PER_USD + 1 }))).toBe("phase_limit");
    const fresh = createSpendGuard({ journalPath: join(dir, "j2.jsonl") });
    init(fresh);
    fresh.startRun({ run_id: "r1", task: "task11" });
    expect(refusalOf(() => fresh.reserve({ run_id: "r1", attempt_id: "a1", model: "m", amount_micros: 25 * MICROS_PER_USD + 1 }))).toBe("run_limit");
  });

  it("stops a run after three consecutive failures and refuses further attempts", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    for (const id of ["a1", "a2", "a3"]) {
      guard.reserve({ run_id: "r1", attempt_id: id, model: "m", amount_micros: 10 });
      guard.settle({ run_id: "r1", attempt_id: id, outcome: "error", usage: null });
    }
    expect(refusalOf(() => guard.reserve({ run_id: "r1", attempt_id: "a4", model: "m", amount_micros: 10 }))).toBe("run_not_open");
  });

  it("does not stop a run when a success breaks the failure streak", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    const outcomes = ["error", "error", "ok", "error", "error"];
    outcomes.forEach((outcome, index) => {
      guard.reserve({ run_id: "r1", attempt_id: `a${index}`, model: "m", amount_micros: 10 });
      guard.settle({ run_id: "r1", attempt_id: `a${index}`, outcome, usage: outcome === "ok" ? { input_tokens: 1 } : null, amount_micros: 2 });
    });
    guard.reserve({ run_id: "r1", attempt_id: "a9", model: "m", amount_micros: 10 });
  });
});

describe("fails closed", () => {
  it("refuses when the journal is missing, and never re-initialises an existing one", () => {
    const guard = createSpendGuard({ journalPath });
    expect(refusalOf(() => guard.status())).toBe("journal_missing");
    init(guard);
    expect(refusalOf(() => init(guard))).toBe("journal_exists");
  });

  it("refuses a corrupt, tampered or torn journal", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    const good = readFileSync(journalPath, "utf8");

    writeFileSync(journalPath, good.replace('"task2"', '"task11"'));
    expect(refusalOf(() => guard.status())).toBe("journal_corrupt");
    writeFileSync(journalPath, `${good}{"prev":`);
    expect(refusalOf(() => guard.status())).toBe("journal_corrupt");
    writeFileSync(journalPath, `${good}not json\n`);
    expect(refusalOf(() => guard.status())).toBe("journal_corrupt");
  });

  it("refuses while another process holds the lock", async () => {
    const guard = createSpendGuard({ journalPath, lockWaitSeconds: 1 });
    init(guard);
    const holder = spawn("flock", ["--exclusive", `${journalPath}.lock`, "sleep", "4"]);
    await new Promise((resolve) => setTimeout(resolve, 300));
    try {
      expect(refusalOf(() => guard.status())).toBe("journal_locked");
    } finally {
      holder.kill();
    }
  });

  it("keeps a reservation counted when the process crashes before settling", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    const crash = spawnSync(process.execPath, ["--input-type=module", "-e", `
      const { createSpendGuard } = await import(${JSON.stringify(GUARD_URL)});
      const guard = createSpendGuard({ journalPath: ${JSON.stringify(journalPath)} });
      guard.reserve({ run_id: "r1", attempt_id: "crashed", model: "m", amount_micros: 123456 });
      process.kill(process.pid, "SIGKILL");
    `]);
    expect(crash.signal).toBe("SIGKILL");
    guard.endRun({ run_id: "r1" });
    const t = guard.status().totals;
    expect(t.runs.r1.open).toBe(123456);
    expect(t.tasks.task2).toBe(123456);
  });
});

describe("concurrency", () => {
  it("never over-commits when several processes reserve at once", async () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    guard.startRun({ run_id: "r1", task: "task2" });
    const amount = 700_000; // $0.70: 14 fit in $10, the 15th must be refused
    const worker = (n) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", `
        const { createSpendGuard } = await import(${JSON.stringify(GUARD_URL)});
        const guard = createSpendGuard({ journalPath: ${JSON.stringify(journalPath)}, lockWaitSeconds: 30 });
        let ok = 0;
        for (let i = 0; i < 6; i += 1) {
          try { guard.reserve({ run_id: "r1", attempt_id: "w${n}-" + i, model: "m", amount_micros: ${amount} }); ok += 1; }
          catch (error) { if (error.reason !== "task_allocation") throw error; }
        }
        process.stdout.write(String(ok));
      `]);
      let out = "";
      child.stdout.on("data", (chunk) => { out += chunk; });
      child.on("exit", (code) => (code === 0 ? resolve(Number(out)) : reject(new Error(`worker ${n} exited ${code}`))));
    });
    const granted = (await Promise.all([1, 2, 3, 4, 5].map(worker))).reduce((a, b) => a + b, 0);
    expect(granted).toBe(14);
    const state = computeState(parseJournal(readFileSync(journalPath, "utf8")).bodies);
    expect(totals(state).tasks.task2).toBe(14 * amount);
    expect(totals(state).runs.r1.attempts).toBe(14);
  }, 60_000);

  it("rejects an entry appended without the lock that does not chain", () => {
    const guard = createSpendGuard({ journalPath });
    init(guard);
    appendFileSync(journalPath, `${JSON.stringify({ prev: "0".repeat(64), hash: "x", body: { type: "run_start" } })}\n`);
    expect(refusalOf(() => guard.status())).toBe("journal_corrupt");
  });
});
