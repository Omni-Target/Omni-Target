// The spend journal's pure logic (D4, D12): parse and verify the hash chain, derive totals, and decide each operation.
// journal-op.mjs runs these inside an exclusive OS lock; nothing here touches the file system.
import { createHash } from "node:crypto";
import { CONSECUTIVE_FAILURE_LIMIT } from "../config.mjs";

export const GENESIS_HASH = "0".repeat(64);

export class JournalCorruptError extends Error {
  constructor(message) {
    super(message);
    this.name = "JournalCorruptError";
  }
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");

export function sealEntry(prevHash, body) {
  // Hash exactly what will be written: a JSON round trip drops undefined fields the same way the file will.
  const clean = JSON.parse(JSON.stringify(body));
  return { prev: prevHash, hash: sha256(`${prevHash}\n${canonical(clean)}`), body: clean };
}

/** Every line must parse and chain to the one before; a torn final write (no newline) counts as corruption. */
export function parseJournal(text) {
  if (text === "") return { bodies: [], lastHash: GENESIS_HASH };
  if (!text.endsWith("\n")) throw new JournalCorruptError("the last entry is incomplete");
  const bodies = [];
  let prev = GENESIS_HASH;
  for (const [index, line] of text.slice(0, -1).split("\n").entries()) {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      throw new JournalCorruptError(`entry ${index + 1} is not valid JSON`);
    }
    if (!entry || entry.prev !== prev || entry.hash !== sealEntry(prev, entry.body).hash) {
      throw new JournalCorruptError(`entry ${index + 1} breaks the hash chain`);
    }
    bodies.push(entry.body);
    prev = entry.hash;
  }
  return { bodies, lastHash: prev };
}

const isMicros = (value) => Number.isSafeInteger(value) && value >= 0;

/** Totals as the journal stands. Open reservations count as spent until settled, so a crash can never free budget. */
export function computeState(bodies) {
  const state = { initialised: false, limits: null, allocations: {}, carried: { phase: 0, tasks: {} }, runs: {} };
  for (const body of bodies) {
    switch (body.type) {
      case "init":
        state.initialised = true;
        state.limits = body.limits;
        state.allocations = body.allocations;
        state.carried = body.carried;
        break;
      case "allocate":
        state.allocations = { ...state.allocations, [body.task]: body.amount_micros };
        break;
      case "run_start":
        state.runs[body.run_id] = { task: body.task, status: "open", attempts: {}, consecutiveFailures: 0 };
        break;
      case "reserve":
        state.runs[body.run_id].attempts[body.attempt_id] = { reserved: body.amount_micros, settled: null };
        break;
      case "settle": {
        const run = state.runs[body.run_id];
        run.attempts[body.attempt_id].settled = body.amount_micros;
        run.consecutiveFailures = body.outcome === "ok" ? 0 : run.consecutiveFailures + 1;
        break;
      }
      case "run_stop":
        state.runs[body.run_id].status = "stopped";
        state.runs[body.run_id].stopReason = body.reason;
        break;
      case "run_end":
        if (state.runs[body.run_id].status === "open") state.runs[body.run_id].status = "ended";
        break;
      default:
        throw new JournalCorruptError(`unknown entry type "${body.type}"`);
    }
  }
  return state;
}

export function totals(state) {
  const tasks = { ...state.carried.tasks };
  let phase = state.carried.phase;
  const runs = {};
  for (const [runId, run] of Object.entries(state.runs)) {
    let spent = 0;
    let open = 0;
    for (const attempt of Object.values(run.attempts)) {
      if (attempt.settled === null) open += attempt.reserved;
      else spent += attempt.settled;
    }
    runs[runId] = { task: run.task, status: run.status, spent, open, total: spent + open, attempts: Object.keys(run.attempts).length };
    tasks[run.task] = (tasks[run.task] ?? 0) + spent + open;
    phase += spent + open;
  }
  return { phase, tasks, runs };
}

const refuse = (reason, detail) => ({ ok: false, reason, detail });

/** Decide one operation against the current state. Returns the entries to append, or a refusal. */
export function decide(state, op, payload, at) {
  if (op === "init") {
    if (state.initialised) return refuse("journal_exists");
    const { limits, allocations, carried } = payload;
    if (!isMicros(limits?.phase) || !isMicros(limits?.run) || !allocations || !isMicros(carried?.phase)) return refuse("invalid_init");
    return { ok: true, bodies: [{ type: "init", at, limits, allocations, carried, source: payload.source ?? null }], result: {} };
  }
  if (!state.initialised) return refuse("journal_not_initialised");
  const sums = totals(state);
  if (op === "status") return { ok: true, bodies: [], result: { limits: state.limits, allocations: state.allocations, totals: sums } };

  if (op === "allocate") {
    // A journal keeps the allocations it began with. This adds one that was approved later; it never changes one.
    if (typeof payload.task !== "string" || !isMicros(payload.amount_micros)) return refuse("invalid_allocation");
    if (Object.hasOwn(state.allocations, payload.task)) return refuse("allocation_exists", payload.task);
    return { ok: true, bodies: [{ type: "allocate", at, task: payload.task, amount_micros: payload.amount_micros }], result: {} };
  }

  const run = state.runs[payload.run_id];
  if (op === "run_start") {
    if (run) return refuse("run_exists");
    if (!isMicros(state.allocations[payload.task])) return refuse("task_without_allocation", payload.task);
    return { ok: true, bodies: [{ type: "run_start", at, run_id: payload.run_id, task: payload.task, meta: payload.meta ?? {} }], result: {} };
  }
  if (!run) return refuse("unknown_run");

  if (op === "reserve") {
    if (run.status !== "open") return refuse("run_not_open", run.stopReason ?? run.status);
    if (run.attempts[payload.attempt_id]) return refuse("duplicate_attempt");
    const amount = payload.amount_micros;
    if (!Number.isSafeInteger(amount) || amount <= 0) return refuse("invalid_amount");
    const runTotal = sums.runs[payload.run_id].total;
    const taskTotal = sums.tasks[run.task] ?? 0;
    if (sums.phase + amount > state.limits.phase) return refuse("phase_limit", { spent: sums.phase, amount });
    if (runTotal + amount > state.limits.run) return refuse("run_limit", { spent: runTotal, amount });
    if (taskTotal + amount > state.allocations[run.task]) return refuse("task_allocation", { spent: taskTotal, amount });
    const body = {
      type: "reserve", at, run_id: payload.run_id, attempt_id: payload.attempt_id, model: payload.model,
      input_tokens: payload.input_tokens, max_output_tokens: payload.max_output_tokens, amount_micros: amount,
      price_version: payload.price_version,
    };
    return {
      ok: true, bodies: [body],
      result: { reserved: amount, run_remaining: state.limits.run - runTotal - amount, task_remaining: state.allocations[run.task] - taskTotal - amount },
    };
  }

  if (op === "settle") {
    const attempt = run.attempts[payload.attempt_id];
    if (!attempt) return refuse("unknown_attempt");
    if (attempt.settled !== null) return refuse("already_settled");
    const outcome = payload.outcome === "ok" ? "ok" : "error";
    // A call that reported no usage keeps its whole reservation: we cannot prove it was not billed.
    const amount = payload.usage ? payload.amount_micros : attempt.reserved;
    if (!isMicros(amount)) return refuse("invalid_amount");
    const bodies = [{
      type: "settle", at, run_id: payload.run_id, attempt_id: payload.attempt_id, outcome, amount_micros: amount,
      reserved_micros: attempt.reserved, usage: payload.usage ?? null, error: payload.error ?? null,
    }];
    const failures = outcome === "ok" ? 0 : run.consecutiveFailures + 1;
    const stops = failures >= CONSECUTIVE_FAILURE_LIMIT && run.status === "open";
    if (stops) bodies.push({ type: "run_stop", at, run_id: payload.run_id, reason: "consecutive_failures" });
    return { ok: true, bodies, result: { settled: amount, stopped: stops } };
  }

  if (op === "run_stop") {
    if (run.status !== "open") return { ok: true, bodies: [], result: {} };
    return { ok: true, bodies: [{ type: "run_stop", at, run_id: payload.run_id, reason: payload.reason ?? "stopped" }], result: {} };
  }
  if (op === "run_end") return { ok: true, bodies: [{ type: "run_end", at, run_id: payload.run_id }], result: { totals: sums.runs[payload.run_id] } };
  return refuse("unknown_operation", op);
}
