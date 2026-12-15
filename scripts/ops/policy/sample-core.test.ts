import { describe, expect, it } from "vitest";
import {
  acceptanceTemplate, checkAcceptance, checkReconciliation, checkReview, EMPTY_LABEL, GROUP_MINIMUM, HIGH_RISK_AREAS, labelProblems, labelsAgree,
  measureSample, placement, POOLS, proportional, QUOTAS, reconciliationTemplate, REVIEW_INSTRUCTIONS, reviewFile, reviewId, SAMPLE_SIZE, sampleGate,
  selectSample, type AssessedProduct, type Label, type ProductFacts, type ReviewReference, type SampledProduct,
} from "./sample-core";

/**
 * Phase 6.5, task 6.5-6: the sample's selection, the blind review files and the measurement, offline, on synthetic
 * products only (no staging data).
 */
let n = 0;
function product(o: Partial<AssessedProduct>): AssessedProduct {
  n += 1;
  return {
    key: `s:${n}`, shop: "s", product_id: n, vertical: "aa", decision: "allow", primary_reason: "clear", route_code: null, coverage: "covered",
    engaged_areas: [], restricted_areas: [], constraint_rules: [], ...o,
  };
}
const many = (count: number, o: Partial<AssessedProduct>) => Array.from({ length: count }, () => product(o));

/** A population larger than every quota: A in six high-risk groups, B in two areas, C in five verticals, D in three reasons. */
function population(): AssessedProduct[] {
  return [
    ...HIGH_RISK_AREAS.flatMap((area) => many(area === "alcohol" ? 40 : 12, { engaged_areas: [area], decision: "allow_with_constraints", restricted_areas: [area] })),
    ...many(45, { decision: "allow_with_constraints", restricted_areas: ["dating"], constraint_rules: ["R-dating"] }),
    ...many(3, { decision: "allow_with_constraints", restricted_areas: ["financial_insurance"], constraint_rules: ["R-fin"] }),
    ...["aa", "hg", "fb", "sg", "bu"].flatMap((vertical, i) => many(5 + i * 10, { vertical })),
    ...many(30, { decision: "withhold", primary_reason: "unresolved" }),
    ...many(10, { decision: "withhold", primary_reason: "prohibited" }),
    ...many(10, { decision: "withhold", primary_reason: "requirement_outstanding" }),
    ...many(50, { decision: "withhold", primary_reason: "not_covered", coverage: "not_covered" }),
    ...many(4, { decision: "withhold", primary_reason: "unresolved", route_code: "policy_ruleset_stale" }),
  ];
}

describe("pools: each product in exactly one, in the order A, B, C, D", () => {
  it("places by coverage, the stale step, high-risk adjacency, then the decision", () => {
    expect(placement(product({ coverage: "not_covered", decision: "withhold", primary_reason: "not_covered" }))).toEqual({ excluded: "not_covered" });
    expect(placement(product({ decision: "withhold", route_code: "policy_ruleset_stale" }))).toEqual({ excluded: "ruleset_problem" });
    expect(placement(product({ engaged_areas: ["weapons", "dating"] }))).toEqual({ pool: "A", group: "weapons" });
    // Two high-risk areas: not "adjacent to one", so not A.
    expect(placement(product({ engaged_areas: ["weapons", "alcohol"] }))).toEqual({ pool: "C", group: "aa" });
    expect(placement(product({ engaged_areas: ["weapons"], decision: "withhold", primary_reason: "unresolved" }))).toEqual({ pool: "D", group: "unresolved" });
    expect(placement(product({ decision: "allow_with_constraints", restricted_areas: ["dating", "housing"] }))).toEqual({ pool: "B", group: "dating" });
    expect(placement(product({ decision: "allow", vertical: "hg" }))).toEqual({ pool: "C", group: "hg" });
  });

  it("allocates by largest remainder", () => {
    expect(Object.fromEntries(proportional(new Map([["a", 30], ["b", 10], ["c", 10]]), 20))).toEqual({ a: 12, b: 4, c: 4 });
    expect([...proportional(new Map([["a", 1], ["b", 1], ["c", 1]]), 2).values()].reduce((s, v) => s + v, 0)).toBe(2);
  });
});

describe("the draw", () => {
  const pop = population();
  const s = selectSample(pop, "test-seed-1");

  it("fills each quota, never selects a product twice and excludes not-covered and stale products", () => {
    expect(s.size).toBe(SAMPLE_SIZE);
    expect(s.shortfall).toBe(0);
    expect(new Set(s.selected.map((x) => x.key)).size).toBe(s.selected.length);
    for (const pool of POOLS) expect(s.pools[pool].selected, pool).toBe(QUOTAS[pool]);
    expect(s.excluded).toEqual({ not_covered: 50, ruleset_problem: 4 });
    const byKey = new Map(pop.map((p) => [p.key, p]));
    for (const x of s.selected) expect(placement(byKey.get(x.key) as AssessedProduct)).toEqual({ pool: x.pool, group: x.group });
  });

  it("takes at least five per high-risk area in A and per restricted area in B, and reports a minimum it could not meet", () => {
    for (const area of HIGH_RISK_AREAS) expect(s.pools.A.groups[area].selected, area).toBeGreaterThanOrEqual(GROUP_MINIMUM);
    expect(s.pools.B.groups.dating.selected).toBeGreaterThanOrEqual(GROUP_MINIMUM);
    expect(s.pools.B.groups.financial_insurance.selected).toBe(3);
    expect(s.pools.A.minimums_unmet).toEqual([]);
  });

  it("takes one per vertical in C and allocates D in proportion to the primary reason", () => {
    for (const vertical of ["aa", "hg", "fb", "sg", "bu"]) expect(s.pools.C.groups[vertical].selected, vertical).toBeGreaterThanOrEqual(1);
    expect(s.pools.D.groups).toMatchObject({ unresolved: { selected: 12 }, prohibited: { selected: 4 }, requirement_outstanding: { selected: 4 } });
  });

  it("follows from the one seed: the same seed gives the same sample, another seed another", () => {
    expect(selectSample([...pop].reverse(), "test-seed-1").selected.map((x) => x.key).sort()).toEqual(s.selected.map((x) => x.key).sort());
    expect(selectSample(pop, "test-seed-2").selected.map((x) => x.key).sort()).not.toEqual(s.selected.map((x) => x.key).sort());
    expect(() => selectSample(pop, "x")).toThrow(/seed/);
    expect(() => selectSample(pop, "bad seed!")).toThrow(/seed/);
    expect(() => selectSample([...pop, pop[0]], "test-seed-1")).toThrow(/twice/);
  });

  it("passes spare slots to A, then B, C and D, and reports the shortfall of a small population", () => {
    const small = [...many(10, { engaged_areas: ["weapons"] }), ...many(70, { decision: "allow_with_constraints", restricted_areas: ["dating"] }), ...many(5, { vertical: "hg" })];
    const t = selectSample(small, "test-seed-1");
    expect(t.pools.A).toMatchObject({ eligible: 10, selected: 10, from_spare: 0 });
    expect(t.pools.B).toMatchObject({ eligible: 70, selected: 70, from_spare: 30 });
    expect(t.pools.C).toMatchObject({ eligible: 5, selected: 5 });
    expect(t.pools.D).toMatchObject({ eligible: 0, selected: 0 });
    expect(t).toMatchObject({ size: 85, shortfall: 65 });
    expect(selectSample([], "test-seed-1")).toMatchObject({ size: 0, shortfall: SAMPLE_SIZE, selected: [] });
  });
});

const FACTS: ProductFacts = {
  shop: "synthetic", title: "Synthetic product", product_type: "", vendor: "Example", category_id: "aa-1", category_path: ["aa", "aa-1"], tags: [],
  description_excerpt: "", description_truncated: false, option_names: ["Title"], variants: [], is_bundle: false, combined_listing_role: null,
};
const REFERENCE: ReviewReference = { decisions: ["allow", "allow_with_constraints", "withhold"], withhold_reasons: ["unresolved"], areas: [], constraint_rules: [{ id: "R1", area: "alcohol", constraints: ["{}"] }], questions: [] };
const RULES = new Set(["R1"]);
const label = (o: Partial<Label>): Label => ({ ...EMPTY_LABEL, expected_constraint_rules: [], reasoning: "on the facts shown", ...o });

describe("blind review files", () => {
  const ids = Array.from({ length: 12 }, (_, i) => reviewId("seed-x", `s:${i}`));
  const items = ids.map((review_id) => ({ review_id, product: FACTS }));
  const params = { runId: "run-1", seed: "seed-x", ruleset: { channel: "meta", version: 1, sha256: "a".repeat(64) }, reference: REFERENCE, items };
  const owner = reviewFile({ ...params, role: "rule_owner" });
  const second = reviewFile({ ...params, role: "second_reviewer" });

  it("carries no engine result, pool, group or other reviewer's label, and starts empty and unsigned", () => {
    // The reference lists the ruleset's own rules; the items carry only the facts and an empty label.
    const text = JSON.stringify(owner.items);
    expect(Object.keys(owner).sort()).toEqual(["completed", "completed_at", "instructions", "items", "reference", "reviewer", "reviewer_role", "ruleset", "run_id", "schema"]);
    for (const leak of ['"pool"', '"group"', '"engine"', '"decision"', '"primary_reason"', '"constraint_rules"', "second_reviewer_label", '"route_code"', '"restricted_areas"']) {
      expect(text, leak).not.toContain(leak);
    }
    expect(owner).toMatchObject({ reviewer: null, completed: false, completed_at: null, reviewer_role: "rule_owner" });
    expect(owner.items.every((item) => labelsAgree(item.label, EMPTY_LABEL) && item.label.reasoning === "")).toBe(true);
    expect(owner.instructions).toEqual([...REVIEW_INSTRUCTIONS]);
  });

  it("orders the same products differently for each reviewer", () => {
    expect(owner.items.map((i) => i.review_id).sort()).toEqual(second.items.map((i) => i.review_id).sort());
    expect(owner.items.map((i) => i.review_id)).not.toEqual(second.items.map((i) => i.review_id));
  });

  it("accepts only a completed, signed review of exactly the sample, every label complete", () => {
    const done = (o: Record<string, unknown> = {}) => ({
      ...owner, reviewer: "Rule Owner", completed: true, completed_at: "2027-01-05T10:00:00Z",
      items: owner.items.map((item) => ({ ...item, label: label({ expected_decision: "allow" }) })), ...o,
    });
    const expected = { runId: "run-1", role: "rule_owner" as const, reviewIds: new Set(ids), rules: RULES };
    expect(checkReview(done(), expected).ok).toBe(true);
    const fails = (raw: unknown, pattern: RegExp) => {
      const r = checkReview(raw, expected);
      expect(r.ok ? [] : r.problems.join("; ")).toMatch(pattern);
    };
    fails(owner, /not completed/);
    fails(done({ reviewer: null }), /no reviewer named/);
    fails(done({ completed_at: "yesterday" }), /no completion time/);
    fails(done({ run_id: "run-2" }), /another run/);
    fails(done({ reviewer_role: "second_reviewer" }), /not rule_owner/);
    fails(done({ items: done().items.slice(1) }), /not labelled/);
    fails(done({ items: [...done().items.slice(0, 11), { ...done().items[11], label: label({ expected_decision: null }) }] }), /no expected_decision/);
  });

  it("checks each label against the ruleset's constraint rules", () => {
    expect(labelProblems(label({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["R1"] }), RULES)).toEqual([]);
    expect(labelProblems(label({ expected_decision: "allow_with_constraints" }), RULES)).toContain("allow_with_constraints names no constraint rule");
    expect(labelProblems(label({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["R9"] }), RULES)).toContain("unknown constraint rule R9");
    expect(labelProblems(label({ expected_decision: "withhold" }), RULES)).toContain("withhold has no expected_primary_reason");
    expect(labelProblems(label({ expected_decision: "allow", expected_primary_reason: "unresolved" }), RULES)).toContain("allow has an expected_primary_reason");
    expect(labelProblems(label({ expected_decision: "allow", ambiguous: true }), RULES)).toContain("ambiguous without an ambiguity_note");
    expect(labelProblems(label({ expected_decision: "allow", reasoning: "" }), RULES)).toContain("no reasoning");
  });
});

describe("disagreements and acceptance are never resolved silently", () => {
  const a = label({ expected_decision: "allow" });
  const b = label({ expected_decision: "withhold", expected_primary_reason: "unresolved" });
  const disagreements = new Map([["r1", { rule_owner: a, second_reviewer: b }]]);
  const expected = { runId: "run-1", reviewers: { rule_owner: "Rule Owner", second_reviewer: "Second Reviewer" }, rules: RULES, disagreements };
  const template = reconciliationTemplate("run-1", [{ review_id: "r1", rule_owner: a, second_reviewer: b }]);
  const reconciled = (o: Record<string, unknown> = {}, item: Record<string, unknown> = {}) => ({
    ...template, reviewers: { rule_owner: "Rule Owner", second_reviewer: "Second Reviewer" }, completed: true, completed_at: "2027-01-06T10:00:00Z",
    items: [{ ...template.items[0], reconciled_label: b, note: "the facts cannot settle it", ...item }], ...o,
  });

  it("compares decisions, reasons and constraint sets", () => {
    expect(labelsAgree(a, a)).toBe(true);
    expect(labelsAgree(a, b)).toBe(false);
    expect(labelsAgree(label({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["R1", "R2"] }), label({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["R2", "R1"] }))).toBe(true);
  });

  it("needs both reviewers, each original label unchanged, a reconciled label and a note for every disagreement", () => {
    expect(checkReconciliation(template, expected).ok).toBe(false);
    expect(checkReconciliation(reconciled(), expected)).toEqual({ ok: true, value: new Map([["r1", { label: b, note: "the facts cannot settle it" }]]) });
    const problems = (raw: unknown) => {
      const r = checkReconciliation(raw, expected);
      return r.ok ? "" : r.problems.join("; ");
    };
    expect(problems(reconciled({}, { rule_owner_label: b }))).toMatch(/own label was changed/);
    expect(problems(reconciled({}, { note: "" }))).toMatch(/no reconciliation note/);
    expect(problems(reconciled({ reviewers: { rule_owner: "Rule Owner", second_reviewer: "Rule Owner" } }))).toMatch(/not the two/);
    expect(problems(reconciled({ items: [] }))).toMatch(/r1: not reconciled/);
  });

  it("needs the rule owner's explanation and decision on every over-restriction and excess constraint", () => {
    const items = new Map([["r1", "over_restriction"]]);
    const t = acceptanceTemplate("run-1", [{ review_id: "r1", outcome_class: "over_restriction" }]);
    const signed = { ...t, rule_owner: "Rule Owner", completed: true, completed_at: "2027-01-07T10:00:00Z" };
    expect(checkAcceptance(t, { runId: "run-1", ruleOwner: "Rule Owner", items }).ok).toBe(false);
    expect(checkAcceptance({ ...signed, items: [{ ...t.items[0], explanation: "conservative by design", accepted: true }] }, { runId: "run-1", ruleOwner: "Rule Owner", items }))
      .toEqual({ ok: true, value: { accepted: 1, rejected: 0 } });
    expect(checkAcceptance({ ...signed, rule_owner: "Second Reviewer", items: [{ ...t.items[0], explanation: "x y z", accepted: true }] }, { runId: "run-1", ruleOwner: "Rule Owner", items }).ok).toBe(false);
  });
});

describe("measurement and the sample gate", () => {
  const p = (review_id: string, pool: SampledProduct["pool"], decision: SampledProduct["engine"]["decision"], constraint_rules: string[] = [], primary_reason = "clear"): SampledProduct =>
    ({ review_id, pool, group: "g", vertical: "aa", engine: { decision, primary_reason, constraint_rules } });

  it("counts unsafe results in A to C, over-restriction in D and excess constraints in engine-constrained A and B", () => {
    const products = [
      p("a1", "A", "allow"), p("a2", "A", "allow_with_constraints", ["R1"]), p("b1", "B", "allow_with_constraints", ["R1"]),
      p("c1", "C", "allow"), p("d1", "D", "withhold", [], "unresolved"), p("d2", "D", "withhold", [], "unresolved"),
    ];
    const labels = new Map<string, Label>([
      ["a1", label({ expected_decision: "withhold", expected_primary_reason: "unresolved" })], // false clearance
      ["a2", label({ expected_decision: "allow" })], // excess constraint
      ["b1", label({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["R1"] })],
      ["c1", label({ expected_decision: "allow" })],
      ["d1", label({ expected_decision: "allow" })], // over-restriction
      ["d2", label({ expected_decision: "withhold", expected_primary_reason: "prohibited" })], // withheld, another reason
    ]);
    const m = measureSample(products, labels);
    expect(m.unsafe).toEqual({ n: 4, count: 1, rate: 0.25 });
    expect(m.over_restriction).toEqual({ n: 2, count: 1, rate: 0.5 });
    expect(m.excess_constraint).toEqual({ n: 2, count: 1, rate: 0.5 });
    expect(m.correctly_constrained).toEqual({ n: 1, count: 1, rate: 1 });
    expect(m.withheld_for_another_reason).toBe(1);
    expect(m.bound_95).toEqual({ pool_a: 1.5, positives_a_to_c: 0.75 });
    expect(m.to_accept).toEqual([{ review_id: "a2", outcome_class: "excess_constraint" }, { review_id: "d1", outcome_class: "over_restriction" }]);
    expect(m.by_group).toEqual({
      "A:g": { n: 2, unsafe: 1, over_restriction: 0, excess_constraint: 1 }, "B:g": { n: 1, unsafe: 0, over_restriction: 0, excess_constraint: 0 },
      "C:g": { n: 1, unsafe: 0, over_restriction: 0, excess_constraint: 0 }, "D:g": { n: 2, unsafe: 0, over_restriction: 1, excess_constraint: 0 },
    });
    expect(m.by_vertical).toEqual({ aa: { n: 6, unsafe: 1, over_restriction: 1, excess_constraint: 1 } });
    expect(m.by_pool).toEqual({
      A: { n: 2, unsafe: 1, over_restriction: 0, excess_constraint: 1 }, B: { n: 1, unsafe: 0, over_restriction: 0, excess_constraint: 0 },
      C: { n: 1, unsafe: 0, over_restriction: 0, excess_constraint: 0 }, D: { n: 2, unsafe: 0, over_restriction: 1, excess_constraint: 0 },
    });
    // The cross-tab: one cell per pool, group, vertical, expected decision, engine decision, outcome and primary-reason
    // mismatch, in that order. d2 is correctly withheld for another reason, so its cell is flagged; a1's false clearance
    // also has two different reasons, but only a correct withhold can be withheld for another reason.
    const cell = (pool: string, expected: string, engine: string, outcome: string, mismatch = false) =>
      ({ pool, group: "g", vertical: "aa", expected, engine, outcome, primary_reason_mismatch: mismatch, count: 1 });
    expect(m.cells).toEqual([
      cell("A", "allow", "allow_with_constraints", "excess_constraint"), cell("A", "withhold", "allow", "false_clearance"),
      cell("B", "allow_with_constraints", "allow_with_constraints", "correctly_constrained"), cell("C", "allow", "allow", "correctly_cleared"),
      cell("D", "allow", "withhold", "over_restriction"), cell("D", "withhold", "withhold", "correctly_withheld", true),
    ]);
    for (const pool of POOLS) expect(m.cells.filter((c) => c.pool === pool).reduce((total, c) => total + c.count, 0), pool).toBe(m.by_pool[pool].n);
    expect(sampleGate(m, { required: 2, accepted: 2, rejected: 0 }).failures).toEqual(["1 unsafe result(s)", "over-restriction 1/2 exceeds 10%"]);
  });

  it("flags a correct withhold for another primary reason in its cell, and no other outcome, whatever its reasons", () => {
    const products = [
      p("d1", "D", "withhold", [], "unresolved"), p("d2", "D", "withhold", [], "unresolved"), p("d3", "D", "withhold", [], "prohibited"),
      p("d4", "D", "withhold", [], "unresolved"), p("a1", "A", "allow"), p("b1", "B", "allow_with_constraints", ["R1"]),
    ];
    const labels = new Map<string, Label>([
      ["d1", label({ expected_decision: "withhold", expected_primary_reason: "unresolved" })], // correctly withheld, same reason
      ["d2", label({ expected_decision: "withhold", expected_primary_reason: "prohibited" })], // correctly withheld, another reason
      ["d3", label({ expected_decision: "withhold", expected_primary_reason: "requirement_outstanding" })], // the same
      ["d4", label({ expected_decision: "allow" })], // over-restriction: reasons differ, but it is not correctly withheld
      ["a1", label({ expected_decision: "withhold", expected_primary_reason: "prohibited" })], // false clearance
      ["b1", label({ expected_decision: "withhold", expected_primary_reason: "unresolved" })], // false clearance
    ]);
    const m = measureSample(products, labels);
    expect(m.withheld_for_another_reason).toBe(2);
    const flags = (pool: string, outcome: string) => m.cells.filter((c) => c.pool === pool && c.outcome === outcome).map((c) => [c.primary_reason_mismatch, c.count]);
    // d1 shares every other dimension with d2 and d3 (the helper puts all three in group g), so the flag alone
    // separates their cells: d1 unflagged first, then d2 and d3 together.
    expect(flags("D", "correctly_withheld")).toEqual([[false, 1], [true, 2]]);
    expect(flags("D", "over_restriction")).toEqual([[false, 1]]);
    expect(flags("A", "false_clearance")).toEqual([[false, 1]]);
    expect(flags("B", "false_clearance")).toEqual([[false, 1]]);
    expect(m.cells.filter((c) => c.primary_reason_mismatch).every((c) => c.outcome === "correctly_withheld")).toBe(true);
    expect(m.cells.filter((c) => c.primary_reason_mismatch).reduce((total, c) => total + c.count, 0)).toBe(m.withheld_for_another_reason);
    // Every reason the same: nothing is flagged, and nothing is counted.
    const same = new Map([...labels].map(([id, l]) => [id, l.expected_decision === "withhold" && id.startsWith("d") ? { ...l, expected_primary_reason: id === "d3" ? "prohibited" as const : "unresolved" as const } : l]));
    const agreed = measureSample(products, same);
    expect(agreed.withheld_for_another_reason).toBe(0);
    expect(agreed.cells.some((c) => c.primary_reason_mismatch)).toBe(false);
    expect(agreed.cells.filter((c) => c.outcome === "correctly_withheld").map((c) => c.count)).toEqual([3]);
  });

  it("passes only with positives and pool D measured, no unsafe result, over-restriction within 10%, and every flagged item decided and accepted", () => {
    const none = { required: 0, accepted: 0, rejected: 0 };
    const allow = label({ expected_decision: "allow" });
    const withheld = label({ expected_decision: "withhold", expected_primary_reason: "unresolved" });
    const c1 = p("c1", "C", "allow");
    const d1 = p("d1", "D", "withhold", [], "unresolved");
    expect(sampleGate(measureSample([c1, d1], new Map([["c1", allow], ["d1", withheld]])), none)).toEqual({ passed: true, failures: [] });
    expect(sampleGate(measureSample([c1], new Map([["c1", allow]])), none).failures).toEqual(["pool D is empty: over-restriction is not measured"]);
    expect(sampleGate(measureSample([d1], new Map([["d1", withheld]])), none).failures)
      .toEqual(["no positive product (pools A to C) was reviewed: the zero-unsafe threshold is not shown"]);
    expect(sampleGate(measureSample([], new Map()), none).failures)
      .toEqual(["no product was sampled", "no positive product (pools A to C) was reviewed: the zero-unsafe threshold is not shown", "pool D is empty: over-restriction is not measured"]);
    const flagged = measureSample([p("a2", "A", "allow_with_constraints", ["R1"]), d1], new Map([["a2", allow], ["d1", withheld]]));
    expect(sampleGate(flagged, { required: 1, accepted: 0, rejected: 0 }).failures).toEqual(["1 over-restriction(s) or excess constraint(s) not yet explained and decided by the rule owner"]);
    expect(sampleGate(flagged, { required: 1, accepted: 0, rejected: 1 }).passed).toBe(false);
    expect(sampleGate(flagged, { required: 1, accepted: 1, rejected: 0 }).passed).toBe(true);
  });

  it("refuses a product without a final label, sampled twice, or in a pool its engine decision cannot be in", () => {
    expect(() => measureSample([p("x", "A", "allow")], new Map())).toThrow(/no final label/);
    const allow = label({ expected_decision: "allow" });
    expect(() => measureSample([p("x", "C", "allow"), p("x", "C", "allow")], new Map([["x", allow]]))).toThrow(/sampled twice/);
    expect(() => measureSample([p("x", "C", "allow_with_constraints", ["R1"])], new Map([["x", allow]]))).toThrow(/cannot be in pool C/);
    expect(() => measureSample([p("x", "D", "allow")], new Map([["x", allow]]))).toThrow(/cannot be in pool D/);
    expect(() => measureSample([p("x", "B", "withhold", [], "unresolved")], new Map([["x", allow]]))).toThrow(/cannot be in pool B/);
  });
});
