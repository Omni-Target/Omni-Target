import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { NAMESPACES, parseTrustRoot, sshKeygenVerifier, type Namespace } from "./authority";
import { cellKey, cellOrder, QUOTAS, sampleGate, selectSample, type Label } from "./sample-core";
import {
  expectedSelection, labelAttestationProblems, labelStatement, measuresFromCells, renderReportBody, reportBodyText, sha256Hex, validateReportBody, validateSampleReport,
  type ReportBody, type ReportContext,
} from "./sample-report";
import { signedReport, signerEntry, syntheticBody, syntheticSample, testKeys, trustRootJson } from "./test-kit";

/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the activation validator of the committed sample report. Every report
 * here is synthetic, signed with throwaway keys made for this run. Each refusal case edits a valid report and, unless the
 * signature itself is what is tested, re-signs it with both reviewers' keys: the validator must refuse the counts on
 * their own, whoever signed them.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const kit = testKeys(["owner", "ceo", "intruder"]);
afterAll(() => kit.cleanup());
const OWNER = "product owner";
const CEO = "chief executive (synthetic P22)";
const SHA = sha256Hex("synthetic ruleset content");
const trust = (() => {
  const parsed = parseTrustRoot(trustRootJson([
    signerEntry(OWNER, "rule-owner", ["rule_owner"], kit.keys.owner.publicKey),
    signerEntry(CEO, "p22-reviewer", ["p22_second_reviewer"], kit.keys.ceo.publicKey),
  ]));
  if (!parsed.ok) throw new Error(parsed.problems.join("; "));
  return parsed.root;
})();
const signAs = (role: "rule_owner" | "second_reviewer", namespace: Namespace, message: string) => kit.sign(role === "rule_owner" ? "owner" : "ceo", namespace, message);
const CTX: ReportContext = { channel: "meta", version: 1, contentSha256: SHA, ruleOwner: OWNER, secondReviewer: CEO, trust, verify: sshKeygenVerifier };
const BODY = syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: CEO }, signAs });
const REPORT = signedReport(BODY, signAs);

const validate = (report: unknown, ctx: Partial<ReportContext> = {}) => validateSampleReport(report, { ...CTX, ...ctx });
/** A valid report with its body edited, then re-signed by both reviewers. */
const edited = (edit: (body: Json) => void) => {
  const body = structuredClone(BODY) as Json;
  edit(body);
  return signedReport(body as ReportBody, signAs);
};
const refused = (report: unknown, pattern: RegExp, ctx: Partial<ReportContext> = {}) => {
  const result = validate(report, ctx);
  expect(result.problems.some((p) => pattern.test(p)), JSON.stringify(result.problems)).toBe(true);
  expect(result.gate.passed).toBe(false);
};
const cellsOf = (b: Json, pool: string, group?: string) => (b.measurement.cells as Json[]).filter((c) => c.pool === pool && (group === undefined || c.group === group));
/** Re-sorts the cells into their one order and merges equal ones, as a consistent forger would. */
const tidy = (b: Json) => {
  const merged = new Map<string, Json>();
  for (const c of b.measurement.cells as Json[]) {
    const key = cellKey(c as never);
    const into = merged.get(key);
    if (into) into.count += c.count;
    else merged.set(key, { ...c });
  }
  b.measurement.cells = [...merged.values()].filter((c) => c.count > 0).sort((x, y) => cellOrder(x as never, y as never));
};
/** Two unresolved and one prohibited correct withhold whose reviewers gave another primary reason. */
const reasonsDiffer: Parameters<typeof syntheticSample>[1] = (products, labels) => {
  const withheld = (group: string) => products.filter((p) => p.pool === "D" && p.group === group && labels.get(p.review_id)?.expected_decision === "withhold");
  const another = (reviewId: string, reason: Label["expected_primary_reason"]) => labels.set(reviewId, { ...(labels.get(reviewId) as Label), expected_primary_reason: reason });
  for (const p of withheld("unresolved").slice(0, 2)) another(p.review_id, "prohibited");
  for (const p of withheld("prohibited").slice(0, 1)) another(p.review_id, "requirement_outstanding");
};
/** The synthetic report with three products withheld for another reason. */
const MIXED = syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: CEO }, signAs, relabel: reasonsDiffer });

describe("a complete, consistent, signed report", () => {
  it("validates, and its gate is derived from its counts: 0 unsafe of 130, over-restriction 1 of 20, 4 accepted", () => {
    expect(validate(REPORT)).toEqual({ problems: [], gate: { passed: true, failures: [] } });
    const m = BODY.measurement;
    expect([m.sampled, m.unsafe.count, m.unsafe.n, m.over_restriction.count, m.over_restriction.n, m.excess_constraint.count, BODY.acceptance.accepted]).toEqual([150, 0, 130, 1, 20, 3, 4]);
    expect(m.bound_95).toEqual({ pool_a: 3 / 60, positives_a_to_c: 3 / 130 });
  });

  it("holds aggregate counts only: no review ID, product key or label", () => {
    const text = JSON.stringify(REPORT);
    const sample = syntheticSample();
    for (const p of sample.products.slice(0, 20)) expect(text).not.toContain(p.review_id);
    expect(text).not.toMatch(/"t:\d+"|reasoning|expected_constraint_rules|review_id/);
  });
});

describe("the gate is an outcome to recompute, never evidence", () => {
  it("refuses a report that says passed but carries no measurement, or contradicts its own counts", () => {
    refused(edited((b) => { delete b.measurement; }), /measurement/);
    refused(edited((b) => { b.gate = { passed: false, failures: ["anything"] }; }), /gate contradicts/);
    refused({ schema: REPORT.schema, body: { gate: { passed: true, failures: [] } }, signatures: REPORT.signatures }, /sample report: body/);
  });

  it("derives a failure from an unsafe result, whatever the report's gate says", () => {
    const unsafe = syntheticBody({
      contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: CEO }, signAs,
      relabel: (products, labels) => {
        const allowed = products.find((p) => p.pool === "C") as { review_id: string };
        labels.set(allowed.review_id, { ...(labels.get(allowed.review_id) as Json), expected_decision: "withhold", expected_primary_reason: "prohibited" } as never);
      },
    });
    expect(unsafe.measurement.unsafe.count).toBe(1);
    expect(validate(signedReport(unsafe, signAs))).toEqual({ problems: [], gate: { passed: false, failures: ["1 unsafe result(s)"] } });
    refused(signedReport({ ...unsafe, gate: { passed: true, failures: [] } }, signAs), /gate contradicts/);
  });

  it("fails a threshold that has no denominator: an empty pool D, or no positive product reviewed", () => {
    const m = { sampled: 20, unsafe: { n: 0, count: 0, rate: null }, over_restriction: { n: 20, count: 0, rate: 0 } };
    expect(sampleGate(m, { required: 0, accepted: 0, rejected: 0 }).failures).toEqual(["no positive product (pools A to C) was reviewed: the zero-unsafe threshold is not shown"]);
    expect(sampleGate({ ...m, unsafe: { n: 130, count: 0, rate: 0 }, over_restriction: { n: 0, count: 0, rate: null } }, { required: 0, accepted: 0, rejected: 0 }).failures)
      .toEqual(["pool D is empty: over-restriction is not measured"]);
    expect(sampleGate({ ...m, sampled: 0, unsafe: { n: 0, count: 0, rate: null }, over_restriction: { n: 0, count: 0, rate: null } }, { required: 0, accepted: 0, rejected: 0 }).passed).toBe(false);
    expect(sampleGate({ ...m, unsafe: { n: 130, count: 0, rate: 0 }, over_restriction: { n: 20, count: 3, rate: 0.15 } }, { required: 3, accepted: 3, rejected: 0 }).failures)
      .toEqual(["over-restriction 3/20 exceeds 10%"]);
  });
});

describe("identity, design and thresholds", () => {
  it("refuses another ruleset, the P26 design changed, or thresholds other than P15's", () => {
    refused(REPORT, /measured another ruleset/, { contentSha256: sha256Hex("another ruleset") });
    refused(REPORT, /measured another ruleset/, { version: 2 });
    refused(edited((b) => { b.thresholds.over_restriction = 0.2; }), /thresholds are not P15's/);
    refused(edited((b) => { b.thresholds.unsafe = 1; }), /thresholds are not P15's/);
    refused(edited((b) => { b.design.quotas.D = 10; }), /sample design is not P26's/);
    refused(edited((b) => { b.design.group_minimum = 1; }), /sample design is not P26's/);
    refused(edited((b) => { b.run.seed = "bad seed!"; }), /run.seed/);
  });

  it("refuses an empty sample", () => {
    refused(edited((b) => {
      for (const pool of ["A", "B", "C", "D"]) {
        b.selection.pools[pool] = { eligible: 0, quota: QUOTAS[pool as "A"], selected: 0, from_spare: 0, minimums_unmet: [], groups: {} };
        b.measurement.by_pool[pool] = { n: 0, unsafe: 0, over_restriction: 0, excess_constraint: 0 };
      }
      b.selection.size = 0;
      b.selection.shortfall = 150;
      b.measurement.sampled = 0;
      b.measurement.cells = [];
      b.measurement.by_group = {};
      b.measurement.by_vertical = {};
    }), /the sample is empty/);
  });
});

describe("the selection is recomputed from the eligible counts", () => {
  it("gives exactly what the draw gives, for full and short populations", () => {
    const sample = syntheticSample();
    const eligible = (s: ReturnType<typeof selectSample>) => Object.fromEntries((["A", "B", "C", "D"] as const).map((pool) => [pool, Object.fromEntries(Object.entries(s.pools[pool].groups).map(([g, v]) => [g, v.eligible]))])) as never;
    for (const s of [sample.selection, selectSample(sample.population.filter((_, i) => i % 3 === 0), "short-seed"), selectSample(sample.population.slice(0, 40), "tiny-seed")]) {
      const want = expectedSelection(eligible(s));
      expect(want.size).toBe(s.size);
      expect(want.shortfall).toBe(s.shortfall);
      for (const pool of ["A", "B", "C", "D"] as const) {
        expect(want.pools[pool]).toMatchObject({ selected: s.pools[pool].selected, from_spare: s.pools[pool].from_spare, minimums_unmet: s.pools[pool].minimums_unmet });
        for (const [group, g] of Object.entries(s.pools[pool].groups)) expect(g.selected).toBeGreaterThanOrEqual(want.pools[pool].floors[group] ?? 0);
      }
    }
  });

  it("refuses wrong pool counts, spare slots, unmet minimums, group floors and invalid pool membership", () => {
    refused(edited((b) => { b.selection.pools.A.selected += 1; b.selection.pools.B.selected -= 1; }), /pool A selected 61/);
    refused(edited((b) => { b.selection.pools.B.from_spare = 2; }), /pool B selected/);
    refused(edited((b) => { b.selection.pools.A.minimums_unmet = ["tobacco"]; }), /unmet minimums/);
    refused(edited((b) => {
      const g = b.selection.pools.A.groups;
      const move = g.tobacco.selected - 2;
      g.tobacco.selected = 2;
      g.alcohol.selected += move;
    }), /selected 2 of tobacco, below the design's 5/);
    refused(edited((b) => { b.selection.pools.D.groups.not_covered = b.selection.pools.D.groups.prohibited; delete b.selection.pools.D.groups.prohibited; }), /pool D holds not_covered/);
    refused(edited((b) => { b.selection.pools.A.groups.dating = b.selection.pools.A.groups.alcohol; delete b.selection.pools.A.groups.alcohol; }), /pool A holds dating/);
    refused(edited((b) => { b.selection.pools.C.groups.aa.selected = b.selection.pools.C.groups.aa.eligible + 1; }), /more of aa than were eligible|groups do not add up/);
    refused(edited((b) => { b.selection.shortfall = 0; b.selection.size = 149; }), /size 149/);
    refused(edited((b) => { b.population.assessed += 1; }), /assessed population/);
    refused(edited((b) => { b.population.eligible -= 1; }), /eligible population/);
  });
});

describe("the measurement is recomputed from the cells", () => {
  it("refuses an invalid denominator, an impossible rate or cell, and counts that do not add up", () => {
    refused(edited((b) => { b.measurement.over_restriction.rate = 0.01; }), /over_restriction's rate is not its count over its denominator/);
    refused(edited((b) => { b.measurement.over_restriction.n = 0; b.measurement.over_restriction.rate = null; }), /over_restriction is 1\/0/);
    refused(edited((b) => { b.measurement.unsafe.n = 120; b.measurement.unsafe.rate = 0; }), /unsafe is 0\/120; its cells give 0\/130/);
    refused(edited((b) => { b.measurement.unsafe.rate = 1.5; }), /rate/);
    refused(edited((b) => { b.measurement.excess_constraint = { n: 3, count: 4, rate: 1 }; }), /excess_constraint/);
    const firstC = (b: Json) => b.measurement.cells.find((c: Json) => c.pool === "C");
    refused(edited((b) => { const c = firstC(b); c.expected = "withhold"; c.outcome = "correctly_cleared"; }), /impossible for expected withhold and engine allow/);
    refused(edited((b) => { const c = firstC(b); c.engine = "allow_with_constraints"; c.outcome = "excess_constraint"; }), /pool C cannot hold an engine allow_with_constraints/);
    refused(edited((b) => { b.measurement.cells.find((c: Json) => c.pool === "D").count += 1; }), /D:\w+: its cells count \d+ product\(s\), but \d+ were selected/);
    refused(edited((b) => { b.measurement.bound_95.pool_a = 0.01; }), /95% bounds/);
    refused(edited((b) => { delete b.measurement.by_group[Object.keys(b.measurement.by_group)[0]]; }), /group A:alcohol publishes absent; its cells give n \d+/);
    refused(edited((b) => { const v = Object.keys(b.measurement.by_vertical)[0]; b.measurement.by_vertical[v].n += 1; }), /vertical aa publishes n \d+/);
    refused(edited((b) => { b.measurement.withheld_for_another_reason = 50; }), /withheld for another reason/);
  });

  it("derives the same figures from the cross-tab as measureSample counts product by product", () => {
    const unsafeInC: Parameters<typeof syntheticSample>[1] = (products, labels) => {
      const cleared = products.find((p) => p.pool === "C") as { review_id: string };
      labels.set(cleared.review_id, { ...(labels.get(cleared.review_id) as Json), expected_decision: "withhold", expected_primary_reason: "prohibited" } as never);
    };
    const samples = [
      syntheticSample("synthetic-seed-1"), syntheticSample("synthetic-seed-2"), syntheticSample("another-seed-9"), syntheticSample("relabelled-seed", unsafeInC),
      syntheticSample("synthetic-seed-1", reasonsDiffer), syntheticSample("synthetic-seed-2", reasonsDiffer), syntheticSample("another-seed-9", reasonsDiffer),
    ];
    expect(samples[3].measurement.unsafe.count).toBe(1);
    expect(samples.map((sample) => sample.measurement.withheld_for_another_reason)).toEqual([0, 0, 0, 0, 3, 3, 3]);
    for (const { measurement: m } of samples) {
      expect(measuresFromCells(m.cells)).toEqual({
        sampled: m.sampled, by_pool: m.by_pool, by_group: m.by_group, by_vertical: m.by_vertical, unsafe: m.unsafe, over_restriction: m.over_restriction,
        excess_constraint: m.excess_constraint, correctly_constrained: m.correctly_constrained, withheld_for_another_reason: m.withheld_for_another_reason,
        bound_95: m.bound_95,
      });
    }
  });
});

describe("group and vertical results are derived from the cross-tab, never taken from the report", () => {
  /** The refusal is the breakdown's, not a signature's: both reviewers re-signed the altered body. */
  const breakdownRefused = (report: unknown, pattern: RegExp) => {
    const result = validate(report);
    expect(result.problems.some((p) => pattern.test(p)), JSON.stringify(result.problems)).toBe(true);
    expect(result.problems.filter((p) => /signature|attestation/.test(p))).toEqual([]);
    expect(result.gate.passed).toBe(false);
  };
  const D_GROUPS = Object.keys(BODY.selection.pools.D.groups);
  const overGroup = cellsOf(BODY as Json, "D").find((c) => c.outcome === "over_restriction")?.group as string;
  const otherD = D_GROUPS.find((g) => g !== overGroup) as string;

  it("refuses an over-restriction moved from one pool D group to another, pool D's count unchanged", () => {
    expect(D_GROUPS.sort()).toEqual(["prohibited", "unresolved"]);
    // Moved in the published results only: the cells still place it in its own group.
    breakdownRefused(edited((b) => {
      b.measurement.by_group[`D:${overGroup}`].over_restriction -= 1;
      b.measurement.by_group[`D:${otherD}`].over_restriction += 1;
    }), new RegExp(`group D:${overGroup} publishes n \\d+, unsafe 0, over-restriction 0`));
    // Moved in the cells only (one product of each group relabelled), the published results unchanged.
    breakdownRefused(edited((b) => {
      const over = cellsOf(b, "D", overGroup).find((c) => c.outcome === "over_restriction") as Json;
      Object.assign(over, { expected: "withhold", outcome: "correctly_withheld" });
      const withheld = cellsOf(b, "D", otherD).find((c) => c.outcome === "correctly_withheld") as Json;
      withheld.count -= 1;
      b.measurement.cells.push({ ...withheld, expected: "allow", outcome: "over_restriction", count: 1 });
      tidy(b);
      expect(b.measurement.over_restriction).toEqual({ n: 20, count: 1, rate: 0.05 });
    }), new RegExp(`group D:${otherD} publishes n \\d+, unsafe 0, over-restriction 0, excess 0; its cells give n \\d+, unsafe 0, over-restriction 1`));
  });

  it("refuses unsafe results redistributed across groups, the unsafe total unchanged", () => {
    const unsafe = syntheticBody({
      contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: CEO }, signAs,
      relabel: (products, labels) => {
        const cleared = products.find((p) => p.pool === "A" && p.group === "tobacco") as { review_id: string };
        labels.set(cleared.review_id, { ...(labels.get(cleared.review_id) as Json), expected_decision: "withhold", expected_primary_reason: "prohibited" } as never);
      },
    });
    expect(validate(signedReport(unsafe, signAs)).problems).toEqual([]);
    expect(unsafe.measurement.by_group["A:tobacco"].unsafe).toBe(1);
    const moved = structuredClone(unsafe) as Json;
    moved.measurement.by_group["A:tobacco"].unsafe -= 1;
    moved.measurement.by_group["A:alcohol"].unsafe += 1;
    breakdownRefused(signedReport(moved as ReportBody, signAs), /group A:alcohol publishes .*unsafe 1.*; its cells give .*unsafe 0/);
    // Across pools as well: pool A to pool B, both in the groups and the pools.
    const acrossPools = structuredClone(unsafe) as Json;
    acrossPools.measurement.by_group["A:tobacco"].unsafe -= 1;
    acrossPools.measurement.by_group["B:dating"].unsafe += 1;
    acrossPools.measurement.by_pool.A.unsafe -= 1;
    acrossPools.measurement.by_pool.B.unsafe += 1;
    breakdownRefused(signedReport(acrossPools as ReportBody, signAs), /pool A publishes .*unsafe 0.*; its cells give .*unsafe 1/);
  });

  it("refuses outcomes redistributed across verticals, the totals unchanged", () => {
    expect(BODY.measurement.by_vertical.ae.excess_constraint).toBe(1);
    breakdownRefused(edited((b) => {
      b.measurement.by_vertical.ae.excess_constraint -= 1;
      b.measurement.by_vertical.fb.excess_constraint += 1;
    }), /vertical ae publishes n 40, unsafe 0, over-restriction 0, excess 0; its cells give n 40, unsafe 0, over-restriction 0, excess 1/);
    // In the cells: the excess-constraint cell moved to another vertical, its group's count unchanged.
    breakdownRefused(edited((b) => {
      const excess = cellsOf(b, "B").find((c) => c.outcome === "excess_constraint") as Json;
      excess.vertical = "fb";
      tidy(b);
    }), /vertical ae publishes n 40.*; its cells give n 39/);
  });

  it("refuses group or vertical sample counts changed, the overall sample size unchanged", () => {
    breakdownRefused(edited((b) => { b.measurement.by_group["C:aa"].n += 1; b.measurement.by_group["C:hg"].n -= 1; }), /group C:aa publishes n \d+.*; its cells give n \d+/);
    breakdownRefused(edited((b) => { b.measurement.by_vertical.aa.n += 1; b.measurement.by_vertical.hg.n -= 1; }), /vertical aa publishes n \d+.*; its cells give n \d+/);
    // The selection moved instead, with the cells and results left as they were: each group's cells must add up to it.
    breakdownRefused(edited((b) => { b.selection.pools.C.groups.aa.selected += 1; b.selection.pools.C.groups.hg.selected -= 1; }), /C:aa: its cells count \d+ product\(s\), but \d+ were selected/);
    // Everything published moved consistently except the cells, which still give the original split.
    breakdownRefused(edited((b) => {
      b.selection.pools.C.groups.aa.selected += 1; b.selection.pools.C.groups.hg.selected -= 1;
      b.measurement.by_group["C:aa"].n += 1; b.measurement.by_group["C:hg"].n -= 1;
      b.measurement.by_vertical.aa.n += 1; b.measurement.by_vertical.hg.n -= 1;
    }), /C:aa: its cells count \d+ product\(s\), but \d+ were selected/);
  });

  it("refuses a duplicated, omitted, misplaced or reordered cell, the grand total unchanged", () => {
    // Duplicated: one cell split into two identical ones.
    breakdownRefused(edited((b) => {
      const big = (b.measurement.cells as Json[]).findIndex((c) => c.count >= 2);
      b.measurement.cells[big].count -= 1;
      b.measurement.cells.splice(big + 1, 0, { ...b.measurement.cells[big], count: 1 });
    }), /the cross-tab repeats the cell/);
    // A dimension omitted: the schema is strict.
    refused(edited((b) => { delete b.measurement.cells[0].vertical; }), /body.measurement.cells.0.vertical/);
    refused(edited((b) => { delete b.measurement.cells[0].group; }), /body.measurement.cells.0.group/);
    // A group omitted from the cells, its products counted in another group of the same pool.
    breakdownRefused(edited((b) => {
      for (const c of cellsOf(b, "C", "hg")) c.group = c.vertical = "aa";
      tidy(b);
    }), /C:hg: its cells count 0 product\(s\)/);
    // Cells naming a group that was not selected, or a pool C group other than the vertical.
    breakdownRefused(edited((b) => { for (const c of cellsOf(b, "A", "tobacco")) c.group = "weapons"; tidy(b); }), /names A:weapons, which is not a selected group/);
    breakdownRefused(edited((b) => { cellsOf(b, "C", "hg")[0].vertical = "aa"; tidy(b); }), /pool C cell's group hg is not its vertical aa/);
    // Reordered.
    breakdownRefused(edited((b) => { b.measurement.cells.reverse(); }), /not in their one order/);
  });
});

describe("withheld for another reason is derived from the cross-tab, never taken from the report", () => {
  const editedMixed = (edit: (body: Json) => void) => {
    const body = structuredClone(MIXED) as Json;
    edit(body);
    return signedReport(body as ReportBody, signAs);
  };
  const correctlyWithheld = (b: ReportBody) => b.measurement.cells.filter((c) => c.outcome === "correctly_withheld").reduce((total, c) => total + c.count, 0);
  /** Refused for this one problem alone: both reviewers re-signed the altered body, so no signature or attestation fails. */
  const onlyProblem = (report: unknown, pattern: RegExp) => {
    const result = validate(report);
    expect(result.problems, JSON.stringify(result.problems)).toEqual([expect.stringMatching(pattern)]);
    expect(result.gate.passed).toBe(false);
  };
  /** Refused for this problem among others, and never for a signature or an attestation. */
  const metricRefused = (report: unknown, pattern: RegExp) => {
    const result = validate(report);
    expect(result.problems.some((p) => pattern.test(p)), JSON.stringify(result.problems)).toBe(true);
    expect(result.problems.filter((p) => /signature|attestation/.test(p))).toEqual([]);
    expect(result.gate.passed).toBe(false);
  };
  const dCell = (b: Json, group: string, mismatch: boolean) =>
    cellsOf(b, "D", group).find((c) => c.outcome === "correctly_withheld" && c.primary_reason_mismatch === mismatch) as Json;

  it("measures three correct withholds for another reason in the relabelled sample, flags exactly their cells, and validates it", () => {
    expect(validate(signedReport(MIXED, signAs))).toEqual({ problems: [], gate: { passed: true, failures: [] } });
    expect([BODY.measurement.withheld_for_another_reason, MIXED.measurement.withheld_for_another_reason]).toEqual([0, 3]);
    const withheldCells = cellsOf(MIXED as Json, "D").filter((c) => c.outcome === "correctly_withheld");
    expect(withheldCells.map((c) => [c.group, c.primary_reason_mismatch])).toEqual([["prohibited", false], ["prohibited", true], ["unresolved", false], ["unresolved", true]]);
    expect(withheldCells.filter((c) => c.primary_reason_mismatch).map((c) => [c.group, c.count])).toEqual([["prohibited", 1], ["unresolved", 2]]);
    expect(correctlyWithheld(MIXED)).toBe(19);
    expect(MIXED.measurement.cells.filter((c) => c.primary_reason_mismatch).every((c) => c.outcome === "correctly_withheld")).toBe(true);
    // The flag, never the reason: the reason the reviewers gave instead (requirement_outstanding) is nowhere in the report.
    expect(JSON.stringify(signedReport(MIXED, signAs))).not.toMatch(/requirement_outstanding|expected_primary_reason|primary_reason"/);
  });

  it("refuses a published count other than its cells give, though within the old bound and re-signed by both reviewers", () => {
    for (const [base, edit] of [[BODY, edited], [MIXED, editedMixed]] as const) {
      const derived = base.measurement.withheld_for_another_reason;
      const oldBound = correctlyWithheld(base); // before this change, the validator checked only that the count did not exceed this
      expect(oldBound).toBe(19);
      for (const forged of [...new Set([0, 1, derived - 1, derived + 1, oldBound])].filter((n) => n >= 0 && n !== derived)) {
        expect(forged).toBeLessThanOrEqual(oldBound);
        onlyProblem(edit((b) => { b.measurement.withheld_for_another_reason = forged; }), new RegExp(`withheld for another reason is ${forged}; its cells give ${derived}$`));
      }
    }
  });

  it("refuses a mismatch flag on any outcome but a correct withhold, even with the published count raised to match", () => {
    const over = (b: Json) => cellsOf(b, "D").find((c) => c.outcome === "over_restriction") as Json;
    // Pool D's over-restriction: its reasons differ (the reviewers expected none), but it was not correctly withheld.
    onlyProblem(edited((b) => { over(b).primary_reason_mismatch = true; }), /pool D: a cell of outcome over_restriction claims a primary-reason mismatch/);
    onlyProblem(edited((b) => { cellsOf(b, "C")[0].primary_reason_mismatch = true; }), /pool C: a cell of outcome correctly_cleared claims a primary-reason mismatch/);
    onlyProblem(edited((b) => { (cellsOf(b, "A").find((c) => c.outcome === "excess_constraint") as Json).primary_reason_mismatch = true; }), /pool A: a cell of outcome excess_constraint claims/);
    const raised = edited((b) => { over(b).primary_reason_mismatch = true; b.measurement.withheld_for_another_reason += over(b).count; });
    metricRefused(raised, /pool D: a cell of outcome over_restriction claims a primary-reason mismatch/);
    metricRefused(raised, /withheld for another reason is 1; its cells give 0$/);
  });

  it("refuses a missing or malformed mismatch dimension, and a body in the format before it", () => {
    refused(edited((b) => { delete b.measurement.cells[0].primary_reason_mismatch; }), /body\.measurement\.cells\.0\.primary_reason_mismatch/);
    for (const value of ["true", "false", 1, 0, null]) {
      refused(edited((b) => { b.measurement.cells[0].primary_reason_mismatch = value; }), /body\.measurement\.cells\.0\.primary_reason_mismatch/);
    }
    // PR #104 at 5622e27 committed cells without the flag: such a body is refused, never read as unflagged.
    refused(edited((b) => { for (const c of b.measurement.cells) delete c.primary_reason_mismatch; }), /body\.measurement\.cells\.\d+\.primary_reason_mismatch/);
  });

  it("refuses duplicated, omitted, invented or reordered mismatch cells, with the grand total unchanged", () => {
    // Duplicated: unresolved's flagged cell (two products) split into two equal cells of one.
    metricRefused(editedMixed((b) => {
      const c = dCell(b, "unresolved", true);
      c.count = 1;
      b.measurement.cells.splice(b.measurement.cells.indexOf(c), 0, { ...c });
    }), /the cross-tab repeats the cell D\|unresolved\|hb\|withhold\|withhold\|correctly_withheld\|true/);
    // Omitted: prohibited's flagged product folded into its unflagged cell. Every pool, group and vertical total is unchanged.
    onlyProblem(editedMixed((b) => { dCell(b, "prohibited", true).primary_reason_mismatch = false; tidy(b); }), /withheld for another reason is 3; its cells give 2$/);
    // Invented: one more of unresolved's products flagged. Every total is unchanged.
    onlyProblem(editedMixed((b) => { dCell(b, "unresolved", false).count -= 1; dCell(b, "unresolved", true).count += 1; }), /withheld for another reason is 3; its cells give 4$/);
    // Omitted outright: the flagged cell deleted, so its group no longer adds up either.
    const gone = editedMixed((b) => { b.measurement.cells.splice(b.measurement.cells.indexOf(dCell(b, "unresolved", true)), 1); });
    metricRefused(gone, /withheld for another reason is 3; its cells give 1$/);
    metricRefused(gone, /D:unresolved: its cells count 10 product\(s\), but 12 were selected/);
    // Reordered: the flagged cell before its unflagged twin.
    metricRefused(editedMixed((b) => {
      const cells = b.measurement.cells as Json[];
      const i = cells.indexOf(dCell(b, "prohibited", false));
      [cells[i], cells[i + 1]] = [cells[i + 1], cells[i]];
    }), /not in their one order/);
  });

  it("reconciles flagged cells with the selection and every pool, group and vertical total", () => {
    // A flagged product added in a new vertical, with the published count raised to match: the cells exceed the selection.
    const added = editedMixed((b) => {
      b.measurement.cells.push({ ...dCell(b, "unresolved", true), vertical: "zz", count: 1 });
      tidy(b);
      b.measurement.withheld_for_another_reason += 1;
    });
    metricRefused(added, /D:unresolved: its cells count 13 product\(s\), but 12 were selected/);
    metricRefused(added, /the cross-tab counts 151 products, but 150 were selected/);
    metricRefused(added, /vertical zz publishes absent; its cells give n 1/);
    expect(validate(added).problems.filter((p) => /withheld for another reason/.test(p))).toEqual([]);
    // Moved to another vertical, in the cells only.
    const aa = MIXED.measurement.by_vertical.aa.n;
    metricRefused(editedMixed((b) => { dCell(b, "prohibited", true).vertical = "aa"; tidy(b); }), new RegExp(`vertical aa publishes n ${aa},.*; its cells give n ${aa + 1},`));
    // Moved to the other pool D group: neither group adds up to its selection.
    const toGroup = editedMixed((b) => { dCell(b, "prohibited", true).group = "unresolved"; tidy(b); });
    metricRefused(toGroup, /D:prohibited: its cells count 7 product\(s\), but 8 were selected/);
    metricRefused(toGroup, /D:unresolved: its cells count 13 product\(s\), but 12 were selected/);
    // Moved to another pool: pool C cannot hold the engine's withhold, and pool D no longer adds up.
    const toPool = editedMixed((b) => { Object.assign(dCell(b, "prohibited", true), { pool: "C", group: "aa", vertical: "aa" }); tidy(b); });
    metricRefused(toPool, /pool C cannot hold an engine withhold/);
    metricRefused(toPool, /D:prohibited: its cells count 7 product\(s\), but 8 were selected/);
    metricRefused(toPool, /pool D publishes n 20.*; its cells give n 19/);
  });
});

describe("the reviews: authenticated, independent, and bound to this run, ruleset and population", () => {
  const attestation = (o: Json, signer: "owner" | "ceo" | "intruder" = "owner") => {
    const statement = labelStatement({ ...BODY.reviews.rule_owner.statement, ...o });
    return { statement, signature: kit.sign(signer, NAMESPACES.sample_labels, canonicalJson(statement)) };
  };

  it("refuses a missing review, or one signed by an untrusted key or the other reviewer's key", () => {
    refused(edited((b) => { delete b.reviews.second_reviewer; }), /reviews.second_reviewer/);
    refused(edited((b) => { b.reviews.rule_owner = attestation({}, "intruder"); }), /rule_owner label attestation: the signature is not rule_owner product owner's/);
    refused(edited((b) => { b.reviews.rule_owner = attestation({}, "ceo"); }), /rule_owner label attestation/);
    refused(edited((b) => { b.reviews.second_reviewer = { ...b.reviews.second_reviewer, signature: b.reviews.rule_owner.signature }; }), /second_reviewer label attestation/);
    refused(edited((b) => { b.reviews.second_reviewer.statement.person = OWNER; }), /second_reviewer attestation is product owner's/);
  });

  it("refuses an attestation replayed from another run, ruleset or population, and a P22 reviewer the trust root does not name", () => {
    refused(edited((b) => { b.reviews.rule_owner = attestation({ run_id: "p656-20260101T000000Z" }); }), /rule_owner attestation is for another run/);
    refused(edited((b) => { b.reviews.rule_owner = attestation({ ruleset_sha256: sha256Hex("another ruleset") }); }), /is for another ruleset/);
    refused(edited((b) => { b.reviews.rule_owner = attestation({ sample_digest: sha256Hex("another population") }); }), /covers another sample/);
    refused(edited((b) => { b.reviews.rule_owner = attestation({ labels: 149 }); }), /covers 149 labels/);
    refused(REPORT, /names no key for p22_second_reviewer someone else/, { secondReviewer: "someone else" });
    refused(REPORT, /same person/, { secondReviewer: OWNER });
  });

  it("refuses labels changed after the attestation (locally, by the review file's digest)", () => {
    const expected = {
      role: "rule_owner" as const, person: OWNER, run_id: BODY.run.run_id, seed: BODY.run.seed, ruleset_sha256: SHA, sample_digest: BODY.run.sample_digest,
      sample_record_sha256: BODY.run.sample_record_sha256, labels: 150,
    };
    expect(labelAttestationProblems(BODY.reviews.rule_owner, { ...expected, review_file_sha256: BODY.reviews.rule_owner.statement.review_file_sha256 }, trust, sshKeygenVerifier)).toEqual([]);
    expect(labelAttestationProblems(BODY.reviews.rule_owner, { ...expected, review_file_sha256: sha256Hex("an edited review file") }, trust, sshKeygenVerifier))
      .toEqual(["the rule_owner attestation does not match the review file: its labels changed after it was attested"]);
  });

  it("refuses a report body changed after both reviewers signed it, or signed by only one of them", () => {
    const tampered = structuredClone(REPORT) as Json;
    tampered.body.acceptance.rejected = 0;
    tampered.body.population.excluded.not_covered += 1;
    tampered.body.population.assessed += 1;
    refused(tampered, /signature over the report/);
    refused({ ...REPORT, signatures: { ...REPORT.signatures, second_reviewer: REPORT.signatures.rule_owner } }, /second_reviewer signature over the report/);
  });
});

describe("what a reviewer reads before signing (sample.ts sign-report)", () => {
  it("validates the body with every check but the two report signatures, before either reviewer signs", () => {
    expect(validateReportBody(BODY, CTX)).toEqual({ problems: [], gate: { passed: true, failures: [] } });
    const moved = structuredClone(BODY) as Json;
    moved.measurement.by_vertical.ae.excess_constraint -= 1;
    moved.measurement.by_vertical.fb.excess_constraint += 1;
    expect(validateReportBody(moved, CTX).problems).toEqual([expect.stringMatching(/vertical ae publishes .*excess 0; its cells give .*excess 1/), expect.stringMatching(/vertical fb publishes/)]);
    expect(validateReportBody({ ...BODY, measurement: undefined }, CTX).problems).toEqual([expect.stringMatching(/sample report body: measurement/)]);
  });

  it("shows the whole aggregate report, its SHA-256 and the derived gate, and nothing that identifies a product or a label", () => {
    const text = renderReportBody(BODY, validateReportBody(BODY, CTX).gate);
    expect(text).toContain(`Sample report body: SHA-256 ${sha256Hex(reportBodyText(BODY))}`);
    for (const line of [
      `Ruleset: meta v1, content SHA-256 ${SHA}`, "Selection: 150 of 150, shortfall 0",
      "unsafe, pools A to C: 0/130 = 0.0% (threshold 0)", "over-restriction, pool D: 1/20 = 5.0% (threshold at most 10%)",
      "excess constraints, engine-constrained in A and B: 3/", "95% bound on the unsafe rate (3/n): pool A 5.0%; pools A to C 2.3%",
      "Reconciliation: 2 of 2 disagreement(s) reconciled", "Acceptance: 4 required, 4 explained, 4 accepted, 0 rejected",
      `Review attested: second_reviewer, ${CEO}: 150 labels`, "Gate, derived by the validator from the counts: PASSED",
    ]) expect(text).toContain(line);
    for (const pool of ["A", "B", "C", "D"] as const) expect(text).toContain(`  pool ${pool}: ${BODY.selection.pools[pool].selected} of ${BODY.selection.pools[pool].eligible}`);
    for (const key of Object.keys(BODY.measurement.by_group)) expect(text).toMatch(new RegExp(`\\n    ${key.split(":")[1]}: \\d+ of \\d+; n ${BODY.measurement.by_group[key].n},`));
    for (const vertical of Object.keys(BODY.measurement.by_vertical)) expect(text).toContain(`\n  ${vertical}: n ${BODY.measurement.by_vertical[vertical].n},`);
    expect(text.split("\n").filter((line) => / -> .* = .* x \d+$/.test(line))).toHaveLength(BODY.measurement.cells.length);
    const withheld = cellsOf(BODY as Json, "D").filter((c) => c.outcome === "correctly_withheld");
    expect(text).toContain(`withheld correctly, for another primary reason: 0 of the 19 correctly withheld (reported; ${withheld.map((c) => `D:${c.group} 0 of ${c.count}`).join(", ")})`);
    const counts = BODY.measurement.cells.map((c) => c.count);
    expect(text).toContain(`  cells: ${counts.filter((n) => n === 1).length} of ${counts.length} hold one product, ${counts.filter((n) => n > 1 && n < 5).length} hold 2 to 4`);
    expect(text).toContain("  groups: 0 of 7 hold one product, 0 hold 2 to 4");
    expect(text).toContain("  verticals: 0 of 5 hold one product, 0 hold 2 to 4");
    const sample = syntheticSample();
    for (const p of sample.products) expect(text).not.toContain(p.review_id);
    expect(text).not.toMatch(/\bt:\d+|reasoning|synthetic"/);
  });
});

describe("what a reviewer reads before signing: withheld for another reason", () => {
  it("shows the count, its denominator and its groups as validated, and the body is refused before signing if it publishes another", () => {
    const validation = validateReportBody(MIXED, CTX);
    expect(validation).toEqual({ problems: [], gate: { passed: true, failures: [] } });
    const text = renderReportBody(MIXED, validation.gate);
    const group = (name: string) => {
      const cells = cellsOf(MIXED as Json, "D", name).filter((c) => c.outcome === "correctly_withheld");
      const total = (keep: (c: Json) => boolean) => cells.filter(keep).reduce((n, c) => n + c.count, 0);
      return `D:${name} ${total((c) => c.primary_reason_mismatch)} of ${total(() => true)}`;
    };
    expect([group("prohibited"), group("unresolved")]).toEqual([expect.stringMatching(/^D:prohibited 1 of \d+$/), expect.stringMatching(/^D:unresolved 2 of \d+$/)]);
    expect(text).toContain(`withheld correctly, for another primary reason: 3 of the 19 correctly withheld (reported; ${group("prohibited")}, ${group("unresolved")})`);
    expect(text).toContain("  D / prohibited / hb: withhold -> withhold = correctly_withheld (for another primary reason) x 1");
    expect(text).toContain("  D / unresolved / hb: withhold -> withhold = correctly_withheld (for another primary reason) x 2");
    expect(text).toContain(`Sample report body: SHA-256 ${sha256Hex(reportBodyText(MIXED))}`);
    expect(text).toContain("Gate, derived by the validator from the counts: PASSED");
    expect(text).not.toMatch(/requirement_outstanding/);
    // sign-report validates the body it shows, and refuses to ask for a signature over one that fails.
    const forged = structuredClone(MIXED) as Json;
    forged.measurement.withheld_for_another_reason = 2;
    expect(validateReportBody(forged, CTX).problems).toEqual([expect.stringMatching(/withheld for another reason is 2; its cells give 3$/)]);
  });
});

describe("reconciliation and acceptance are accounted for, never assumed", () => {
  it("refuses an incomplete reconciliation, or a missing digest", () => {
    refused(edited((b) => { b.reconciliation.reconciled = 1; }), /1 disagreement\(s\) not reconciled/);
    refused(edited((b) => { b.reconciliation.file_sha256 = null; }), /reconciliation digest/);
    refused(edited((b) => { b.reconciliation.disagreements = 151; b.reconciliation.reconciled = 151; }), /more disagreements than products/);
  });

  it("refuses an over-restriction or excess constraint without an explanation or a decision", () => {
    refused(edited((b) => { b.acceptance.explained = 3; }), /1 over-restriction\(s\) or excess constraint\(s\) not explained/);
    refused(edited((b) => { b.acceptance.accepted = 3; }), /not every over-restriction and excess constraint has the rule owner's decision/);
    refused(edited((b) => { b.acceptance.required = 3; b.acceptance.explained = 3; b.acceptance.accepted = 3; }), /does not cover exactly/);
    refused(edited((b) => { b.acceptance.file_sha256 = null; }), /acceptance digest/);
    const rejected = edited((b) => {
      b.acceptance.accepted = 3;
      b.acceptance.rejected = 1;
      b.gate = sampleGate(b.measurement, b.acceptance);
    });
    expect(validate(rejected)).toEqual({ problems: [], gate: { passed: false, failures: ["1 over-restriction(s) or excess constraint(s) not accepted by the rule owner"] } });
  });
});
