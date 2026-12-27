#!/usr/bin/env node
// Performance step 3: compares two saved runs of the same cases. No network, no key, no model.
//   paired.mjs sheets <baseline-run> <candidate-run>    writes the blind sheets to .local/paired/<candidate-run>/
//   paired.mjs verdict <baseline-run> <candidate-run>   reads them once filled → verdict.json, and prints it
// The sheets hold staging product text, so they stay in .local/ (gitignored). Only the verdict's numbers are ever committed.
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCases } from "../dataset/build.mjs";
import { blankClaims, blankQuality, claimSheet, planSheets, qualitySheet, timing, verdict } from "../lib/paired.mjs";

const LOCAL = process.env.EVAL_LOCAL_DIR ?? fileURLToPath(new URL("../.local", import.meta.url));
const [command, ...ids] = process.argv.slice(2);
if (!["sheets", "verdict"].includes(command) || ids.length !== 2 || !ids.every((id) => /^[\w.-]+$/.test(id))) {
  process.stderr.write("usage: paired.mjs sheets|verdict <baseline-run> <candidate-run>\n");
  process.exit(2);
}
const lines = (path) => readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line));
const [baseline, candidate] = ids.map((id) => {
  const dir = join(LOCAL, "runs", id);
  return { run: JSON.parse(readFileSync(join(dir, "run.json"), "utf8")), records: lines(join(dir, "outputs.jsonl")), attempts: lines(join(dir, "attempts.jsonl")) };
});
const dir = join(LOCAL, "paired", ids[1]);

if (command === "sheets") {
  if (existsSync(dir)) {
    process.stderr.write(`${dir} already exists: its sheets may hold ratings, so nothing was written\n`);
    process.exit(1);
  }
  const plan = planSheets({ baseline: baseline.records, candidate: candidate.records, random: (count) => randomInt(count) });
  const cases = loadCases({ stagingPath: join(LOCAL, "fixtures/staging-catalogue.json"), dataset: candidate.run.dataset });
  const said = Object.fromEntries(cases.map((one) => [one.id, [one.evidence, one.notes].filter(Boolean).join("\n")]));
  const texts = { baseline: baseline.records, candidate: candidate.records, said };
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const files = { "quality.md": qualitySheet(plan, texts), "quality.csv": blankQuality(plan), "claims.md": claimSheet(plan, texts), "claims.csv": blankClaims(plan), "key.json": JSON.stringify(plan) };
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ dir, pairs: plan.pairs.length, briefs_to_read: plan.claims.length })}\n`);
} else {
  const read = (name) => readFileSync(join(dir, name), "utf8");
  const result = {
    baseline_run: ids[0], candidate_run: ids[1],
    ...verdict({
      plan: JSON.parse(read("key.json")), baseline: baseline.records, candidate: candidate.records,
      runs: { baseline: baseline.run, candidate: candidate.run }, qualityCsv: read("quality.csv"), claimsCsv: read("claims.csv"),
    }),
    timing: { baseline: timing(baseline.attempts, baseline.records), candidate: timing(candidate.attempts, candidate.records) },
  };
  writeFileSync(join(dir, "verdict.json"), `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
