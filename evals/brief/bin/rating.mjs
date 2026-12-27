#!/usr/bin/env node
// Phase 6, task 11: the blind rating by two people. No network, no key, no model.
//   rating.mjs pages <earlier-run> <final-run>    writes rater-1.html, rater-2.html and key.json to .local/rating/<final-run>/
//   rating.mjs result <earlier-run> <final-run>   reads ratings-1.json and ratings-2.json from there → result.json, and prints it
// Only invented products are shown, because the pages are sent to people. Nobody opens key.json before both have finished.
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadCases } from "../dataset/build.mjs";
import { planRating, RATED_PRODUCTS, RATERS, ratingPage, ratingResult } from "../lib/rating.mjs";

const LOCAL = process.env.EVAL_LOCAL_DIR ?? fileURLToPath(new URL("../.local", import.meta.url));
const [command, ...ids] = process.argv.slice(2);
if (!["pages", "result"].includes(command) || ids.length !== 2 || !ids.every((id) => /^[\w.-]+$/.test(id))) {
  process.stderr.write("usage: rating.mjs pages|result <earlier-run> <final-run>\n");
  process.exit(2);
}
const dir = join(LOCAL, "rating", ids[1]);
const save = (name, content) => writeFileSync(join(dir, name), content, { mode: 0o600 });

if (command === "pages") {
  if (existsSync(dir)) {
    process.stderr.write(`${dir} already exists: people may be rating from it, so nothing was written\n`);
    process.exit(1);
  }
  const [earlier, final] = ids.map((id) => readFileSync(join(LOCAL, "runs", id, "outputs.jsonl"), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)));
  const cases = loadCases({ includeStaging: false, dataset: "common" });
  const plan = planRating({ earlier, final, products: cases.map((one) => one.id), seed: randomInt(2 ** 32) });
  if (plan.products.length < RATED_PRODUCTS) throw new Error(`only ${plan.products.length} products have a brief in both runs`);
  const pack = String(randomInt(10 ** 9));
  const said = Object.fromEntries(cases.map((one) => [one.id, [one.evidence, one.notes].filter(Boolean).join("\n")]));
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const rater of RATERS) save(`rater-${rater}.html`, ratingPage({ plan, rater, pack, earlier, final, said }));
  save("key.json", JSON.stringify({ pack, plan }));
  process.stdout.write(`${JSON.stringify({ dir, products: plan.products.length })}\n`);
} else {
  const read = (name) => JSON.parse(readFileSync(join(dir, name), "utf8"));
  const files = RATERS.filter((rater) => existsSync(join(dir, `ratings-${rater}.json`))).map((rater) => read(`ratings-${rater}.json`));
  const result = { earlier_run: ids[0], final_run: ids[1], ...ratingResult({ ...read("key.json"), files }) };
  save("result.json", `${JSON.stringify(result, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}
