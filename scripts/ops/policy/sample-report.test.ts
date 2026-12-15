import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { NAMESPACES, parseTrustRoot, sshKeygenVerifier, type Namespace } from "./authority";
import { QUOTAS, sampleGate, selectSample } from "./sample-core";
import {
  expectedSelection, labelAttestationProblems, labelStatement, sha256Hex, validateSampleReport, type ReportBody, type ReportContext,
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
        b.measurement.by_pool[pool] = { sampled: 0, cells: [] };
      }
      b.selection.size = 0;
      b.selection.shortfall = 150;
      b.measurement.sampled = 0;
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
    refused(edited((b) => { b.measurement.by_pool.C.cells.push({ expected: "withhold", engine: "allow", outcome: "correctly_cleared", count: 1 }); }), /impossible for expected withhold and engine allow/);
    refused(edited((b) => { b.measurement.by_pool.C.cells[0].engine = "allow_with_constraints"; b.measurement.by_pool.C.cells[0].outcome = "excess_constraint"; }), /pool C cannot hold an engine allow_with_constraints/);
    refused(edited((b) => { b.measurement.by_pool.D.cells[0].count += 1; }), /pool D's cells do not add up/);
    refused(edited((b) => { b.measurement.bound_95.pool_a = 0.01; }), /95% bounds/);
    refused(edited((b) => { delete b.measurement.by_group[Object.keys(b.measurement.by_group)[0]]; }), /per-group results/);
    refused(edited((b) => { const v = Object.keys(b.measurement.by_vertical)[0]; b.measurement.by_vertical[v].n += 1; }), /per-vertical results/);
    refused(edited((b) => { b.measurement.withheld_for_another_reason = 50; }), /withheld for another reason/);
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
    tampered.body.measurement.by_pool.A.cells[0].count -= 0;
    tampered.body.population.excluded.not_covered += 1;
    tampered.body.population.assessed += 1;
    refused(tampered, /signature over the report/);
    refused({ ...REPORT, signatures: { ...REPORT.signatures, second_reviewer: REPORT.signatures.rule_owner } }, /second_reviewer signature over the report/);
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
