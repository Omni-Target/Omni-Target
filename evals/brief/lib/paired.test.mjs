// @vitest-environment node
import { describe, expect, it } from "vitest";
import { blankClaims, blankQuality, CLAIM_COLUMNS, claimSheet, GATES, planSheets, qualitySheet, timing, verdict } from "./paired.mjs";

/** Invented briefs, each saying which run wrote it, so that a leak of the key would show. */
const brief = (run, index, rep = 1, more = {}) => ({
  case_id: `case-${index}`, rep, status: 200, failure_category: "accepted", copy_first_pass: true, latency_ms: 1000,
  copy: { headline: `Headline ${run === "baseline" ? "one" : "two"} ${index}`, primaryText: "Text.", description: "", cta: "Shop Now", copywriterNote: null },
  hooks: [{ angle: "Identity / Status", on_screen_text: "Yours", primary_text_hook: "Line.", visual_cue: "Shot." }], ...more,
});
const COUNT = 32;
const run = (name, more = () => ({})) => Array.from({ length: COUNT }, (_, index) => brief(name, index, 1, more(index)));
/** A repeatable stand-in for chance. */
const chance = (seed = 7) => { let state = seed; return (count) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * count); }; };
const RUNS = { baseline: { dataset: "common" }, candidate: { dataset: "common", copy_thinking: "off" } };

function judged({ candidate = run("candidate"), baseline = run("baseline"), runs = RUNS, rate = () => [4, 4], mark = () => [0, 0, 0, 0], dropRating = false, dropMark = false } = {}) {
  const plan = planSheets({ baseline, candidate, random: chance() });
  const ratings = plan.pairs.map((pair) => { const [before, after] = rate(pair); return `${pair.pair},${pair.candidate === "A" ? `${after},${before}` : `${before},${after}`}`; });
  const marks = plan.claims.map((one) => `${one.item},${mark(one).join()}`);
  if (dropRating) ratings[0] = `${plan.pairs[0].pair},4,`;
  if (dropMark) marks.pop();
  return verdict({ plan, baseline, candidate, runs, qualityCsv: `pair,a,b\n${ratings.join("\n")}\n`, claimsCsv: `item,${CLAIM_COLUMNS.join()}\n${marks.join("\n")}\n` });
}

describe("the blind sheets", () => {
  const baseline = [...run("baseline"), brief("baseline", 0, 2)];
  const candidate = [...run("candidate"), brief("candidate", 0, 2)];
  const plan = planSheets({ baseline, candidate, random: chance() });

  it("pair 30 different products, on random sides, and give every accepted brief of both runs to read", () => {
    expect(plan.pairs).toHaveLength(GATES.quality_pairs);
    expect(new Set(plan.pairs.map(({ key }) => key.split("#")[0])).size).toBe(GATES.quality_pairs);
    expect(new Set(plan.pairs.map((pair) => pair.candidate))).toEqual(new Set(["A", "B"]));
    expect(plan.claims).toHaveLength(baseline.length + candidate.length);
    expect(plan.claims.slice(0, 20).map((one) => one.run)).toEqual(expect.arrayContaining(["baseline", "candidate"]));
  });

  it("never say which run a text is from", () => {
    const said = Object.fromEntries(baseline.map((one) => [one.case_id, `What the merchant says about ${one.case_id}.`]));
    for (const sheet of [qualitySheet(plan, { baseline, candidate, said }), claimSheet(plan, { baseline, candidate, said }), blankQuality(plan), blankClaims(plan)]) {
      expect(sheet).not.toMatch(/baseline|candidate|thinking/i);
    }
    const first = plan.pairs[0];
    const pair = qualitySheet(plan, { baseline, candidate, said }).split("## Pair ")[1];
    expect(pair).toContain(`What the merchant says about ${first.key.split("#")[0]}.`);
    expect(pair.indexOf("Headline two")).toBeGreaterThan(0);
    expect(pair.indexOf("Headline two") < pair.indexOf("Headline one")).toBe(first.candidate === "A");
  });

  it("leave out a pair when either brief was refused", () => {
    const refused = candidate.map((one) => (one.case_id === "case-3" ? { ...one, status: 422, copy: null, hooks: null } : one));
    expect(planSheets({ baseline, candidate: refused, random: chance(), quality: 99 }).pairs.map(({ key }) => key)).not.toContain("case-3#1");
  });
});

describe("the gates", () => {
  it("pass with no more restricted claims, 52% at the first pass and ratings within 0.25", () => {
    // 17 of 32 is 53.1%.
    const result = judged({ candidate: run("candidate", (index) => ({ copy_first_pass: index < 17 })), rate: () => [4, 4] });
    expect(result).toMatchObject({ verdict: "pass", gates: { restricted_claims: "pass", first_pass: "pass", quality: "pass" }, problems: [], quality: { rated: 30, mean_difference: 0 } });
  });

  it.each([
    ["one more restricted claim in the copy", { mark: (one) => [one.run === "candidate" && one.key === "case-1#1" ? 1 : 0, 0, 0, 0] }, "restricted_claims"],
    ["one more in the hooks, even with fewer in the copy", { mark: (one) => [one.run === "baseline" && one.key === "case-1#1" ? 1 : 0, one.run === "candidate" && one.key === "case-2#1" ? 1 : 0, 0, 0] }, "restricted_claims"],
    ["16 of 32 at the first pass", { candidate: run("candidate", (index) => ({ copy_first_pass: index < 16 })) }, "first_pass"],
    ["ratings half a point lower", { rate: () => [4, 3.5] }, "quality"],
  ])("fail on %s", (_label, given, gate) => {
    const result = judged(given);
    expect(result.verdict).toBe("fail");
    expect(result.gates[gate]).toBe("fail");
  });

  it("take a mean drop of exactly 0.25 as within it, whichever side the candidate was on", () => {
    const result = judged({ rate: (pair) => [4, pair.pair % 2 ? 4 : 3.5] });
    expect(result.quality.mean_difference).toBe(-0.25);
    expect(result.verdict).toBe("pass");
  });

  it("report an invented audience and an implied accessory without making them a gate", () => {
    const result = judged({ mark: (one) => [0, 0, one.run === "candidate" && one.key === "case-1#1" ? 1 : 0, 0] });
    expect(result.claims.invented_audience).toEqual({ baseline: 0, candidate: 1 });
    expect(result.verdict).toBe("pass");
  });

  it.each([
    ["a rating is missing", { dropRating: true }],
    ["a brief was not read", { dropMark: true }],
    ["a mark is not 0 or 1", { mark: () => [2, 0, 0, 0] }],
    ["the money ran out before the last case", { candidate: run("candidate").map((one, index) => (index === 31 ? { case_id: one.case_id, rep: 1, status: 0, failure_category: "not_run_budget_stop" } : one)) }],
    ["a case is absent", { candidate: run("candidate").slice(1) }],
    ["too few pairs were left to rate", { candidate: run("candidate").map((one, index) => (index < 5 ? { ...one, status: 422, copy: null } : one)) }],
    ["the run had thinking on", { runs: { ...RUNS, candidate: { dataset: "common", copy_thinking: "on" } } }],
    ["the runs are probes", { runs: { ...RUNS, candidate: { dataset: "task6-probes", copy_thinking: "off" } } }],
  ])("are inconclusive, never passed, when %s", (_label, given) => {
    expect(judged(given).verdict).toBe("inconclusive");
  });
});

it("reports time and cost apart from quality", () => {
  const attempts = [[100, 10], [300, 30], [200, 20]].map(([latency_ms, output_tokens]) => ({ step: "copy", latency_ms, settled_micros: 1000, usage: { output_tokens } }));
  expect(timing(attempts, [brief("baseline", 1), brief("baseline", 2, 1, { latency_ms: 3000 })])).toEqual({ brief_median_ms: 2000, cost_usd: 0.003, steps: { copy: { calls: 3, median_ms: 200, median_output_tokens: 20 } } });
});
