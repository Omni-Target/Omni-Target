// The spend guard (D4, D12). Every operation runs journal-op.mjs under `flock --exclusive`, a kernel lock shared by
// every process on the machine. Anything other than a clean "ok" answer is a refusal: the caller must not call a model.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const OP_SCRIPT = fileURLToPath(new URL("./journal-op.mjs", import.meta.url));
const LOCK_CONFLICT_EXIT = 75;

export class SpendGuardRefusal extends Error {
  constructor(reason, detail) {
    super(`spend guard refused: ${reason}${detail ? ` (${typeof detail === "string" ? detail : JSON.stringify(detail)})` : ""}`);
    this.name = "SpendGuardRefusal";
    this.reason = reason;
    this.detail = detail;
  }
}

export function createSpendGuard({ journalPath, lockPath = `${journalPath}.lock`, lockWaitSeconds = 10, nodeBinary = process.execPath, flockBinary = "flock" }) {
  function run(op, payload) {
    const result = spawnSync(
      flockBinary,
      ["--exclusive", "--wait", String(lockWaitSeconds), "--conflict-exit-code", String(LOCK_CONFLICT_EXIT),
        lockPath, nodeBinary, OP_SCRIPT, journalPath, op, JSON.stringify(payload)],
      { encoding: "utf8", timeout: (lockWaitSeconds + 30) * 1000, maxBuffer: 1 << 20 },
    );
    if (result.error) throw new SpendGuardRefusal("journal_unavailable", result.error.message);
    if (result.status === LOCK_CONFLICT_EXIT) throw new SpendGuardRefusal("journal_locked");
    if (result.status !== 0) throw new SpendGuardRefusal("journal_unavailable", `exit ${result.status ?? result.signal}`);
    let reply;
    try {
      reply = JSON.parse(result.stdout.trim().split("\n").pop());
    } catch {
      throw new SpendGuardRefusal("journal_unavailable", "unreadable reply");
    }
    if (!reply?.ok) throw new SpendGuardRefusal(reply?.reason ?? "journal_unavailable", reply?.detail);
    return reply;
  }
  return {
    init: (payload) => run("init", payload),
    status: () => run("status", {}),
    allocate: (payload) => run("allocate", payload),
    startRun: (payload) => run("run_start", payload),
    reserve: (payload) => run("reserve", payload),
    settle: (payload) => run("settle", payload),
    stopRun: (payload) => run("run_stop", payload),
    endRun: (payload) => run("run_end", payload),
  };
}
