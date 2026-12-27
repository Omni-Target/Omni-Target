#!/usr/bin/env node
// Check A's result: format-check.mjs <structure run-id> <full-brief run-id>. Reads the two local runs, writes numbers only to
// .local/scores/<structure run-id>/formats.json and prints them. Exits 0 only for a pass. No network and no key.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatVerdict } from "../lib/format-check.mjs";

const LOCAL = fileURLToPath(new URL("../.local", import.meta.url));
const [structureId, routeId] = process.argv.slice(2);
if (!structureId || !routeId) {
  process.stderr.write("usage: format-check.mjs <structure run-id> <full-brief run-id>\n");
  process.exit(2);
}
const lines = (runId, name) => {
  const path = join(LOCAL, "runs", runId, name);
  return existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : [];
};
const meta = (runId) => JSON.parse(readFileSync(join(LOCAL, "runs", runId, "run.json"), "utf8"));

const [structure, route] = [meta(structureId), meta(routeId)];
const result = {
  check: "phase6-check-a", structure_run: structureId, brief_run: routeId, source_commit: structure.source_commit, config_version: structure.config_version,
  same_source: structure.source_commit === route.source_commit, started_at: structure.started_at, finished_at: route.finished_at,
  ...formatVerdict({ probeAttempts: lines(structureId, "attempts.jsonl"), briefAttempts: lines(routeId, "attempts.jsonl"), briefs: lines(routeId, "outputs.jsonl"), limits: structure.step_limits_ms }),
};
const out = join(LOCAL, "scores", structureId);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "formats.json"), `${JSON.stringify(result, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
process.exitCode = result.verdict === "pass" && result.same_source ? 0 : 1;
