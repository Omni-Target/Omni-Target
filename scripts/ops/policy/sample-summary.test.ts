import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { parseTrustRoot, sshKeygenVerifier, type Namespace } from "./authority";
import { GROUP_MINIMUM, HIGH_RISK_AREAS, POOLS, QUOTAS, SAMPLE_SIZE, SAMPLE_THRESHOLDS, type Label } from "./sample-core";
import { expectedSelection, sha256Hex, type ReportBody, type ReportContext } from "./sample-report";
import { SAMPLE_SUMMARY_SCHEMA, sampleSummary, sampleSummarySchema, summaryMatches, type SampleSummary } from "./sample-summary";
import { signedReport, signerEntry, syntheticBody, syntheticSample, testKeys, trustRootJson } from "./test-kit";

/**
 * Phase 6.5, task 6 close-out (PR 2; D4): the public summary of a sample report. The approved inventory exactly; every
 * figure recomputed from the validated cross-tab, never copied from the report's rate fields; nothing that identifies
 * the sample, a group, a vertical or a reviewer; refused for any report the validator refuses; and exact canonical
 * equality for activation's comparison. Reports are synthetic, signed with throwaway keys made for this run.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const kit = testKeys(["owner", "p22"]);
afterAll(() => kit.cleanup());
const OWNER = "product owner";
const P22 = "synthetic P22 reviewer";
const SHA = sha256Hex("synthetic ruleset content");
const trust = (() => {
  const parsed = parseTrustRoot(trustRootJson([
    signerEntry(OWNER, "rule-owner", ["rule_owner"], kit.keys.owner.publicKey),
    signerEntry(P22, "p22-reviewer", ["p22_second_reviewer"], kit.keys.p22.publicKey),
  ]));
  if (!parsed.ok) throw new Error(parsed.problems.join("; "));
  return parsed.root;
})();
const signAs = (role: "rule_owner" | "second_reviewer", namespace: Namespace, message: string) => kit.sign(role === "rule_owner" ? "owner" : "p22", namespace, message);
const CTX: ReportContext = { channel: "meta", version: 1, contentSha256: SHA, ruleOwner: OWNER, secondReviewer: P22, trust, verify: sshKeygenVerifier };
const BODY = syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: P22 }, signAs });
const REPORT = signedReport(BODY, signAs);
const summaryOf = (report: unknown) => {
  const r = sampleSummary(report, CTX);
  if (!r.ok) throw new Error(r.problems.join("; "));
  return r;
};
const edited = (edit: (body: Json) => void) => {
  const body = structuredClone(BODY) as Json;
  edit(body);
  return signedReport(body as ReportBody, signAs);
};

const INVENTORY = [
  "acceptance", "bound_95", "by_pool", "correctly_constrained", "design", "excess_constraint", "gate", "over_restriction", "pools", "reconciliation",
  "report_schema", "ruleset", "sampled", "schema", "selection", "thresholds", "unsafe", "withheld_for_another_reason",
];

describe("the summary of a valid report", () => {
  const { summary, text } = summaryOf(REPORT);

  it("is the approved inventory, exactly, as canonical JSON", () => {
    expect(Object.keys(summary).sort()).toEqual(INVENTORY);
    expect(text).toBe(canonicalJson(summary));
    expect(sampleSummarySchema.parse(JSON.parse(text))).toEqual(summary);
    expect(summary.schema).toBe(SAMPLE_SUMMARY_SCHEMA);
  });

  it("holds the measured figures, recomputed: 0 unsafe of 130, over-restriction 1 of 20, the 3/n bounds", () => {
    expect(summary.sampled).toBe(150);
    expect(summary.unsafe).toEqual({ n: 130, count: 0, rate: 0 });
    expect(summary.over_restriction).toEqual({ n: 20, count: 1, rate: 1 / 20 });
    expect(summary.excess_constraint.count).toBe(3);
    expect(summary.excess_constraint.rate).toBe(summary.excess_constraint.count / summary.excess_constraint.n);
    expect(summary.correctly_constrained.rate).toBe(summary.correctly_constrained.count / summary.correctly_constrained.n);
    expect(summary.bound_95).toEqual({ pool_a: 3 / 60, positives_a_to_c: 3 / 130 });
    expect(summary.by_pool.A.n + summary.by_pool.B.n + summary.by_pool.C.n).toBe(summary.unsafe.n);
    expect(POOLS.map((p) => summary.by_pool[p].n)).toEqual(POOLS.map((p) => QUOTAS[p]));
    expect(summary.gate).toEqual({ passed: true, failures: [] });
    expect(summary.acceptance).toEqual({ required: 4, explained: 4, accepted: 4, rejected: 0 });
    expect(summary.reconciliation).toEqual({ disagreements: 2, reconciled: 2 });
  });

  it("states the design and thresholds as constants, and the selection from the design's recomputation", () => {
    expect(summary.design).toEqual({ sample_size: SAMPLE_SIZE, quotas: QUOTAS, group_minimum: GROUP_MINIMUM, high_risk_areas: [...HIGH_RISK_AREAS] });
    expect(summary.thresholds).toEqual({ unsafe: SAMPLE_THRESHOLDS.unsafe, over_restriction: SAMPLE_THRESHOLDS.over_restriction });
    const eligible = Object.fromEntries(POOLS.map((p) => [p, Object.fromEntries(Object.entries(BODY.selection.pools[p].groups).map(([g, v]) => [g, v.eligible]))]));
    const expected = expectedSelection(eligible as never);
    expect(summary.selection).toEqual({ size: expected.size, shortfall: expected.shortfall });
    for (const p of POOLS) expect(summary.pools[p]).toEqual({ eligible: expected.pools[p].eligible, quota: QUOTAS[p], selected: expected.pools[p].selected, from_spare: expected.pools[p].from_spare });
    expect(summary.ruleset).toEqual({ channel: "meta", version: 1, sha256: SHA });
  });

  it("holds nothing that identifies the sample, a group, a vertical or a reviewer", () => {
    const body = BODY as unknown as Json;
    const secret = [
      body.run.run_id, body.run.seed, body.run.sample_digest, body.run.sample_record_sha256, body.run.assessed_at, OWNER, P22,
      body.reviews.rule_owner.signature, body.reviews.second_reviewer.signature, body.reviews.rule_owner.statement.review_file_sha256,
      body.reviews.rule_owner.statement.completed_at, body.reconciliation.file_sha256, body.acceptance.file_sha256,
      REPORT.signatures.rule_owner, REPORT.signatures.second_reviewer,
    ];
    for (const value of secret) expect(text.includes(String(value)), String(value).slice(0, 40)).toBe(false);
    for (const field of ["cells", "groups", "by_group", "by_vertical", "verticals", "run_id", "seed", "digest", "person", "signature", "statement", "attest", "file_sha256", "excluded"]) {
      expect(text.includes(`"${field}"`), field).toBe(false);
    }
    // No group name outside the design's own constant list of high-risk areas.
    const groups = new Set(POOLS.flatMap((p) => Object.keys(BODY.selection.pools[p].groups)));
    for (const g of groups) if (!(HIGH_RISK_AREAS as readonly string[]).includes(g)) expect(text.includes(`"${g}"`), g).toBe(false);
  });

  it("counts the correct withholds whose reviewers gave another primary reason", () => {
    const reasonsDiffer: Parameters<typeof syntheticSample>[1] = (products, labels) => {
      const withheld = (group: string) => products.filter((p) => p.pool === "D" && p.group === group && labels.get(p.review_id)?.expected_decision === "withhold");
      for (const p of withheld("unresolved").slice(0, 2)) labels.set(p.review_id, { ...(labels.get(p.review_id) as Label), expected_primary_reason: "prohibited" });
    };
    const mixed = syntheticBody({ contentSha256: SHA, people: { ruleOwner: OWNER, secondReviewer: P22 }, signAs, relabel: reasonsDiffer });
    expect(summaryOf(signedReport(mixed, signAs)).summary.withheld_for_another_reason).toBe(2);
  });
});

describe("recomputed, never copied", () => {
  it("a report rate within the validator's 1e-12 tolerance does not reach the summary", () => {
    const nudged = edited((b) => {
      b.measurement.over_restriction.rate += 1e-13;
      b.measurement.unsafe.rate += 1e-13;
    });
    const r = sampleSummary(nudged, CTX);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect(r.ok && r.text).toBe(summaryOf(REPORT).text);
    expect(r.ok && r.summary.over_restriction.rate).toBe(1 / 20);
  });

  it("is refused for any report the validator refuses: a changed count, a signature that does not verify, another ruleset", () => {
    const changed = structuredClone(REPORT) as Json;
    changed.body.measurement.unsafe.count = 1;
    for (const [report, ctx] of [
      [changed, CTX],
      [edited((b) => void (b.measurement.sampled = 149)), CTX],
      [{ ...REPORT, signatures: { ...REPORT.signatures, second_reviewer: REPORT.signatures.rule_owner } }, CTX],
      [REPORT, { ...CTX, contentSha256: sha256Hex("another ruleset") }],
      [{ ...REPORT, extra: true }, CTX],
      [null, CTX],
    ] as const) {
      const r = sampleSummary(report, ctx as ReportContext);
      expect(r.ok).toBe(false);
      expect(!r.ok && r.problems.length).toBeGreaterThan(0);
    }
  });
});

describe("activation's comparison: exact canonical equality", () => {
  const { summary } = summaryOf(REPORT);
  const copy = () => structuredClone(summary) as Json;

  it("matches the same summary, in any key order", () => {
    expect(summaryMatches(summary, summary)).toBe(true);
    const reordered = Object.fromEntries(Object.entries(copy()).reverse());
    expect(summaryMatches(reordered, summary)).toBe(true);
  });

  it("refuses any difference: a rate off by 1e-13, a count, a rounded bound, an extra or missing field, a failure text", () => {
    const changes: Array<(s: Json) => void> = [
      (s) => void (s.over_restriction.rate += 1e-13),
      (s) => void (s.unsafe.count += 1),
      (s) => void (s.bound_95.positives_a_to_c = Number(s.bound_95.positives_a_to_c.toFixed(4))),
      (s) => void (s.extra = 0),
      (s) => void delete s.withheld_for_another_reason,
      (s) => void s.gate.failures.push("x"),
      (s) => void (s.design.high_risk_areas = [...s.design.high_risk_areas].reverse()),
    ];
    for (const change of changes) {
      const s = copy();
      change(s);
      expect(summaryMatches(s, summary)).toBe(false);
    }
    expect(summaryMatches(undefined, summary)).toBe(false);
    expect(summaryMatches({ n: BigInt(1) }, summary)).toBe(false);
  });

  it("the schema refuses an extra, a missing or a mistyped field", () => {
    expect(sampleSummarySchema.safeParse({ ...summary, seed: "x" }).success).toBe(false);
    const missing: Partial<SampleSummary> = { ...summary };
    delete missing.unsafe;
    expect(sampleSummarySchema.safeParse(missing).success).toBe(false);
    expect(sampleSummarySchema.safeParse({ ...summary, by_pool: { ...summary.by_pool, A: { ...summary.by_pool.A, by_vertical: {} } } }).success).toBe(false);
    expect(sampleSummarySchema.safeParse({ ...summary, sampled: 1.5 }).success).toBe(false);
  });
});
