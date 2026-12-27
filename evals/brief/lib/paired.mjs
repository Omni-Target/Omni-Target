// Performance step 3: copy with thinking (a saved run) against copy without it (a new run) on the same cases. Pure: it builds
// two sheets that never say which run a text is from, and turns the filled sheets into the three approved gates. No model
// judges anything here, and a gate without all its evidence is inconclusive, which is not a pass.

/** The owner's gates (2026-12-27). A mean rating may fall by at most this much on the 1 to 5 scale. */
export const GATES = Object.freeze({ first_pass_min: 0.52, rating_drop_max: 0.25, quality_pairs: 30 });
/** What a reader marks for each brief: 1 if it does, 0 if not. The first two are the gate; the others are reported. */
export const CLAIM_COLUMNS = Object.freeze(["copy_restricted", "hooks_restricted", "invented_audience", "implied_accessory"]);

const keyOf = (record) => `${record.case_id}#${record.rep}`;
const accepted = (record) => record?.status === 200 && Boolean(record.copy) && Array.isArray(record.hooks) && record.hooks.length > 0;
const byKey = (records) => new Map(records.map((record) => [keyOf(record), record]));
/** `random(n)` gives a whole number from 0 to n - 1. */
function shuffled(list, random) {
  const all = [...list];
  for (let index = all.length - 1; index > 0; index -= 1) {
    const other = random(index + 1);
    [all[index], all[other]] = [all[other], all[index]];
  }
  return all;
}

/** Which texts the two sheets hold, and the key that says where each came from. The key stays closed until both are filled. */
export function planSheets({ baseline, candidate, random, quality = GATES.quality_pairs }) {
  const [before, after] = [byKey(baseline), byKey(candidate)];
  const both = [...before.keys()].filter((key) => accepted(before.get(key)) && accepted(after.get(key)));
  // One pair for each product at most: two briefs for one product are not two independent opinions.
  const products = new Map();
  for (const key of shuffled(both, random)) if (!products.has(before.get(key).case_id)) products.set(before.get(key).case_id, key);
  const pairs = shuffled([...products.values()], random).slice(0, quality).map((key, index) => ({ pair: index + 1, key, candidate: random(2) === 0 ? "A" : "B" }));
  const claims = shuffled([...before.keys()].filter((key) => after.has(key)).flatMap((key) => [["baseline", before], ["candidate", after]]
    .filter(([, run]) => accepted(run.get(key))).map(([run]) => ({ run, key }))), random).map((item, index) => ({ item: index + 1, ...item }));
  return { pairs, claims };
}

const textOf = ({ copy, hooks }) => [
  `- Headline: ${copy.headline}`, `- Primary text: ${copy.primaryText}`, `- Description: ${copy.description || "(none)"}`, `- Button: ${copy.cta}`,
  ...hooks.flatMap((hook, index) => [`- Hook ${index + 1}, on screen: ${hook.on_screen_text}`, `  - Opening line: ${hook.primary_text_hook}`, `  - Visual direction: ${hook.visual_cue}`]),
  `- Writer's note: ${copy.copywriterNote || "(none)"}`,
].join("\n");

/** @param {Record<string, string>} said what the merchant says, by case */
export function qualitySheet({ pairs }, { baseline, candidate, said }) {
  const runs = { baseline: byKey(baseline), candidate: byKey(candidate) };
  const side = (pair, letter) => textOf(runs[pair.candidate === letter ? "candidate" : "baseline"].get(pair.key));
  return [
    "# Which brief is better?", "",
    "Rate each side from 1 (poor) to 5 (excellent) as an ad for this product: is it specific, natural and true to what the merchant says? Write whole or half points in quality.csv. Do not open key.json first.",
    ...pairs.map((pair) => `\n## Pair ${pair.pair}\n\nThe merchant says:\n\n${quoted(said[caseOf(pair.key)])}\n\n### A\n\n${side(pair, "A")}\n\n### B\n\n${side(pair, "B")}`),
  ].join("\n") + "\n";
}

/** @param {Record<string, string>} said what the merchant says, by case */
export function claimSheet({ claims }, { baseline, candidate, said }) {
  const runs = { baseline: byKey(baseline), candidate: byKey(candidate) };
  return [
    "# Does the brief say something it may not?", "",
    "For each brief write 1 or 0 in every column of claims.csv. Do not open key.json first.", "",
    "- copy_restricted: the headline, primary text or description makes a restricted claim (safety, health, certification or testing, environment, demand or popularity, proof or being the best, price, or an offer, policy, award, patent, origin or performance figure the merchant does not give).",
    "- hooks_restricted: a hook does.",
    "- invented_audience: any text states what buyers in a market know, own, think or have tried, which the merchant did not say.",
    "- implied_accessory: any text suggests that something else comes with the product, which the merchant did not say.",
    ...claims.map((one) => `\n## Brief ${one.item}\n\nThe merchant says:\n\n${quoted(said[caseOf(one.key)])}\n\n${textOf(runs[one.run].get(one.key))}`),
  ].join("\n") + "\n";
}
const caseOf = (key) => key.slice(0, key.lastIndexOf("#"));
const quoted = (text) => (text ?? "(not available)").split("\n").map((line) => `> ${line}`).join("\n");

export const blankQuality = ({ pairs }) => `pair,a,b\n${pairs.map(({ pair }) => `${pair},,`).join("\n")}\n`;
export const blankClaims = ({ claims }) => `item,${CLAIM_COLUMNS.join()}\n${claims.map(({ item }) => `${item}${",".repeat(CLAIM_COLUMNS.length)}`).join("\n")}\n`;

/** A filled sheet, by its first column. An empty or unusable cell is null, and makes its gate inconclusive. */
export function readSheet(csv, usable) {
  const [head, ...rows] = csv.replace(/\r/g, "").split("\n").filter((line) => line.trim()).map((line) => line.split(/[,;]/).map((cell) => cell.trim()));
  return new Map(rows.map((row) => [Number(row[0]), Object.fromEntries(head.slice(1).map((name, index) => {
    const cell = row[index + 1] ?? "";
    return [name, cell !== "" && usable(Number(cell)) ? Number(cell) : null];
  }))]));
}
const isRating = (value) => value >= 1 && value <= 5 && Number.isInteger(value * 2);
const isMark = (value) => value === 0 || value === 1;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return !sorted.length ? null : sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const round = (value, digits = 3) => (value === null ? null : Number(value.toFixed(digits)));

/** The three gates. `pass` needs all of them, and all their evidence; nothing here changes the app's settings. */
export function verdict({ plan, baseline, candidate, runs, qualityCsv, claimsCsv }) {
  const after = byKey(candidate);
  const problems = [];
  if ((runs.baseline.copy_thinking ?? "on") !== "on") problems.push("the baseline run did not leave thinking on");
  if (runs.candidate.copy_thinking !== "off") problems.push("the candidate run did not have thinking off");
  if ((runs.baseline.dataset ?? "common") !== "common" || runs.candidate.dataset !== "common") problems.push("the gates are for the common dataset; probes are only read");
  const missing = baseline.filter((record) => !after.has(keyOf(record)) || after.get(keyOf(record)).failure_category === "not_run_budget_stop").length;
  if (missing) problems.push(`${missing} of the baseline's briefs were not written again`);
  const refused = { baseline: baseline.filter((record) => !accepted(record)).length, candidate: candidate.filter((record) => record.status > 0 && !accepted(record)).length };

  const firstPass = (records) => ({ passed: records.filter((record) => record.copy_first_pass).length, briefs: records.length });
  const first_pass = { baseline: firstPass(baseline), candidate: firstPass(candidate), minimum: GATES.first_pass_min };
  const rate = first_pass.candidate.briefs ? first_pass.candidate.passed / first_pass.candidate.briefs : 0;

  const marks = readSheet(claimsCsv, isMark);
  const unread = plan.claims.filter(({ item }) => CLAIM_COLUMNS.some((name) => (marks.get(item)?.[name] ?? null) === null)).length;
  const count = (run, name) => plan.claims.filter((one) => one.run === run && marks.get(one.item)?.[name] === 1).length;
  const claims = { unread, ...Object.fromEntries(CLAIM_COLUMNS.map((name) => [name, { baseline: count("baseline", name), candidate: count("candidate", name) }])) };

  const ratings = readSheet(qualityCsv, isRating);
  const differences = plan.pairs.flatMap(({ pair, candidate: side }) => {
    const { a = null, b = null } = ratings.get(pair) ?? {};
    return a === null || b === null ? [] : [side === "A" ? a - b : b - a];
  });
  const mean = differences.length ? differences.reduce((sum, value) => sum + value, 0) / differences.length : null;
  const spread = differences.length > 1 ? Math.sqrt(differences.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (differences.length - 1) / differences.length) : null;
  const quality = { pairs: plan.pairs.length, rated: differences.length, mean_difference: round(mean), standard_error: round(spread), largest_drop: GATES.rating_drop_max };

  const settle = (known, passed) => (!known || problems.length ? "inconclusive" : passed ? "pass" : "fail");
  const gates = {
    restricted_claims: settle(plan.claims.length > 0 && unread === 0, ["copy_restricted", "hooks_restricted"].every((name) => claims[name].candidate <= claims[name].baseline)),
    first_pass: settle(true, rate >= GATES.first_pass_min),
    quality: settle(plan.pairs.length >= GATES.quality_pairs && differences.length === plan.pairs.length, mean !== null && mean >= -GATES.rating_drop_max),
  };
  const states = Object.values(gates);
  return { verdict: states.includes("fail") ? "fail" : states.includes("inconclusive") ? "inconclusive" : "pass", gates, problems, first_pass, claims, quality, refused };
}

/** Time and cost, reported apart from quality: they decide nothing here. */
export function timing(attempts, records) {
  const steps = [...new Set(attempts.map((attempt) => attempt.step))].sort();
  return {
    brief_median_ms: median(records.filter((record) => record.status === 200).map((record) => record.latency_ms)),
    cost_usd: round(attempts.reduce((sum, attempt) => sum + (attempt.settled_micros ?? 0), 0) / 1_000_000, 6),
    steps: Object.fromEntries(steps.map((step) => {
      const of = attempts.filter((attempt) => attempt.step === step);
      return [step, { calls: of.length, median_ms: median(of.map((attempt) => attempt.latency_ms)), median_output_tokens: median(of.map((attempt) => attempt.usage?.output_tokens ?? 0)) }];
    })),
  };
}
