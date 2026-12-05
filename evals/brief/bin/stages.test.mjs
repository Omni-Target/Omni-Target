// @vitest-environment node
// Failure propagation in the score and CI stage scripts (PR #94 review fix). The real scripts run under sh with a stub
// `node` first on PATH that fails the step named in STUB_FAIL, so each failure is injected, not inferred from the code.
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const BIN = fileURLToPath(new URL(".", import.meta.url));
const STEPS = ["probe", "promptfoo", "aggregate"];
const STUB = `#!/bin/sh
case "$*" in
  *aggregate.mjs*) step=aggregate ;;
  *probe.mjs*) step=probe ;;
  *promptfoo/dist/src/entrypoint.js*) step=promptfoo ;;
  *) step=other ;;
esac
echo "$step" >>"$STUB_CALLS"
case "$step" in
  probe) echo '{"stage":"score","summary":true,"probes":1,"failures":0}' ;;
  promptfoo) echo "promptfoo stub output" ;;
  aggregate) echo '{"mode":"stub","failures":0}' ;;
esac
if [ "\${STUB_FAIL:-}" = "$step" ]; then exit 7; fi
exit 0
`;

let dir;
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** Runs a shell command line in a fresh directory, with the stub node, a HOME holding a Promptfoo store, and an output dir. */
function run(args, failStep) {
  // Under /tmp, like the containers' HOME (/tmp/home), which is what the scripts' cleanup is allowed to remove.
  dir = mkdtempSync("/tmp/eval-stages-");
  const bin = join(dir, "bin");
  const home = join(dir, "home");
  const out = join(dir, "out");
  mkdirSync(bin);
  mkdirSync(join(home, ".promptfoo"), { recursive: true });
  mkdirSync(out);
  writeFileSync(join(bin, "node"), STUB);
  chmodSync(join(bin, "node"), 0o755);
  writeFileSync(join(home, ".promptfoo", "promptfoo.db"), "");
  const calls = join(dir, "calls");
  const result = spawnSync("sh", args, {
    cwd: dir, encoding: "utf8",
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: home, SCORE_OUT: out, CI_OUT: out, STUB_CALLS: calls, ...(failStep ? { STUB_FAIL: failStep } : {}) },
  });
  return {
    status: result.status,
    stdout: result.stdout,
    calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [],
    cleanedUp: !existsSync(home),
    store: existsSync(join(out, "promptfoo-local-store.txt")) ? readFileSync(join(out, "promptfoo-local-store.txt"), "utf8") : null,
  };
}
const stage = (script, failStep) => run([join(BIN, script)], failStep);

describe("stage-score.sh", () => {
  it("runs the probe, Promptfoo and the aggregate in order, exits 0, and cleans up", () => {
    const result = stage("stage-score.sh");
    expect(result.status).toBe(0);
    expect(result.calls).toEqual(STEPS);
    expect(result.cleanedUp).toBe(true);
    expect(result.store).toContain("promptfoo.db");
  });

  it.each(STEPS)("a failing %s step fails the stage with its own status, stops there, and still cleans up", (step) => {
    const result = stage("stage-score.sh", step);
    expect(result.status).toBe(7);
    expect(result.calls).toEqual(STEPS.slice(0, STEPS.indexOf(step) + 1));
    expect(result.cleanedUp).toBe(true);
    expect(result.store).toContain("promptfoo.db");
  });
});

describe("stage-ci.sh", () => {
  it("prints the probe and aggregate summaries, exits 0, and cleans up", () => {
    const result = stage("stage-ci.sh");
    expect(result.status).toBe(0);
    expect(result.calls).toEqual(STEPS);
    expect(result.stdout.trim().split("\n")).toEqual(['{"stage":"score","summary":true,"probes":1,"failures":0}', '{"mode":"stub","failures":0}']);
    expect(result.cleanedUp).toBe(true);
  });

  it("a failing network probe fails the check with the probe's status, after printing its summary", () => {
    const result = stage("stage-ci.sh", "probe");
    expect(result.status).toBe(7);
    expect(result.calls).toEqual(["probe"]);
    expect(result.stdout).toContain('"summary":true');
    expect(result.cleanedUp).toBe(true);
  });

  it("a failing Promptfoo run fails the check with its status and prints its log", () => {
    const result = stage("stage-ci.sh", "promptfoo");
    expect(result.status).toBe(7);
    expect(result.calls).toEqual(["probe", "promptfoo"]);
    expect(result.stdout).toContain("promptfoo stub output");
    expect(result.cleanedUp).toBe(true);
  });

  it("a failing aggregate fails the check with its status", () => {
    const result = stage("stage-ci.sh", "aggregate");
    expect(result.status).toBe(7);
    expect(result.calls).toEqual(STEPS);
    expect(result.cleanedUp).toBe(true);
  });
});

describe("the defects being fixed, reproduced with the original command lines", () => {
  it("the original score chain exited 0 when the probe failed, because the cleanup's status replaced it", () => {
    const original = `node evals/brief/net/probe.mjs score >"$SCORE_OUT/probe-score.jsonl" &&
      node node_modules/promptfoo/dist/src/entrypoint.js eval -o "$SCORE_OUT/promptfoo.json" >"$SCORE_OUT/promptfoo.log" 2>&1 &&
      node evals/brief/score/aggregate.mjs --out "$SCORE_OUT/aggregate.json" &&
      ls -A "$HOME/.promptfoo" >"$SCORE_OUT/promptfoo-local-store.txt" 2>&1; rm -rf "$HOME"`;
    expect(run(["-c", original], "probe").status).toBe(0);
  });

  it("the original CI line exited 0 when the probe failed, because the pipe took tail's status", () => {
    const original = `node evals/brief/net/probe.mjs score | tail -n 1 && echo continued`;
    const result = run(["-c", original], "probe");
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("continued");
  });
});
