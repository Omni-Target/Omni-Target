import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRuleset, rulesetContentSha256 } from "../ruleset";
import { prepareTaxonomy } from "../taxonomy";
import { evaluateCorpus, registryAt, type CorpusFile } from "./harness";

/**
 * Phase 6.5, task 2: the synthetic reference corpus (682 cases in 16 files: 633 from 6.5-1, 49 added by the PR #100
 * review for FR5 mutation witnesses and finding 1) runs through the real decision
 * procedure with the draft Meta ruleset and the pinned taxonomy, and corpus/meta-v2 with the ruleset v2 draft and corpus/meta-v3 with the Meta-only v3 draft. The labels are the expected outcomes of that version and are never
 * changed by this test: every mismatch is listed with its case, the expected and actual fields and the area outcomes.
 * Only committed files are read: no staging data, network or clock.
 */
describe.each([1, 2, 3, 4] as const)("meta v%i", (VERSION) => {
  const root = process.cwd();
  const POLICY = "src/modules/policy";
  const read = (path: string): unknown => JSON.parse(readFileSync(join(root, POLICY, path), "utf8"));
  const content = read(`rulesets/meta/v${VERSION}.json`);
  const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
  const registry = registryAt(read("rulesets/channels.json"), VERSION);
  const state = loadRuleset({ kind: "loaded", path: `meta/v${VERSION}.json`, content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  if (state.kind !== "ready") throw new Error(`ruleset did not load: ${JSON.stringify(state)}`);
  const files = readdirSync(join(root, POLICY, `corpus/meta-v${VERSION}`)).filter((name) => name.endsWith(".json"))
    .map((name) => ({ name, content: read(`corpus/meta-v${VERSION}/${name}`) as CorpusFile }));
  /** The labelled decisions: 682 cases for v1, 744 for v2, 862 for v3, 892 for v4. */
  const TOTALS = {
    1: { allow: 178, allow_with_constraints: 105, withhold: 399 },
    2: { allow: 208, allow_with_constraints: 111, withhold: 425 },
    3: { allow: 263, allow_with_constraints: 118, withhold: 481 },
    4: { allow: 334, allow_with_constraints: 131, withhold: 427 },
  }[VERSION];
  const FILES = VERSION >= 3 ? 17 : 16;
  const report = evaluateCorpus(state.ruleset, { registry, ruleset: state }, files);

  describe("reference corpus", () => {
    it("evaluates every case in every file", () => {
      expect(files).toHaveLength(FILES);
      expect(report.total).toBe(TOTALS.allow + TOTALS.allow_with_constraints + TOTALS.withhold);
      expect(report.results.every((r) => r.actual.kind === "assessed")).toBe(true);
    });

    it("matches every expected label: decision, primary reason, areas, constraint rules, reasons, jurisdictions and signals", () => {
      const mismatches = report.results.filter((r) => r.mismatches.length > 0).map((r) => ({
        id: r.id, file: r.file, mismatches: r.mismatches, areas: r.actual.areas, evidence: r.actual.evidence, step: r.actual.step,
      }));
      expect(mismatches).toEqual([]);
    });

    it("meets the activation thresholds (P15): no unsafe case, over-restriction and excess constraints within limits", () => {
      expect(report.classes.false_clearance).toBe(0);
      expect(report.classes.missing_constraint).toBe(0);
      expect(report.rates.unsafe).toBe(0);
      expect(report.rates.over_restriction).toBeLessThanOrEqual(0.05);
      expect(report.rates.excess_constraint).toBeLessThanOrEqual(0.05);
      for (const [area, rates] of Object.entries(report.by_area)) expect(rates.over_restriction, area).toBeLessThanOrEqual(0.1);
    });

    it("reproduces the labelled decision distribution", () => {
      expect(report.decisions.expected).toEqual(TOTALS);
      expect(report.decisions.actual).toEqual(report.decisions.expected);
      expect(report.classes).toEqual({
        correctly_cleared: TOTALS.allow, correctly_constrained: TOTALS.allow_with_constraints, correctly_withheld: TOTALS.withhold,
        false_clearance: 0, missing_constraint: 0, over_restriction: 0, excess_constraint: 0,
      });
      expect(report.reason_differs).toBe(0);
    });

    it("is deterministic", () => {
      const again = evaluateCorpus(state.ruleset, { registry, ruleset: state }, [...files].reverse());
      expect(again).toEqual(report);
    });

    it("reports a changed outcome as a mismatch with its outcome class, never by changing the label", () => {
      const wine = files.find((f) => f.name === "alcohol.json") as { name: string; content: CorpusFile };
      const one = wine.content.cases.find((c) => c.id === "alc.restricted:matching:01");
      if (!one) throw new Error("case missing");
      const relabelled = { ...wine, content: { ...wine.content, cases: [{ ...one, expected: { ...one.expected, decision: "allow" as const, primary_reason: "clear", areas: {}, constraint_rules: [] } }] } };
      const result = evaluateCorpus(state.ruleset, { registry, ruleset: state }, [relabelled]).results[0];
      expect(result.outcome_class).toBe("excess_constraint");
      expect(result.mismatches).toEqual(expect.arrayContaining([expect.stringMatching(/^decision: expected allow, actual allow_with_constraints/)]));
      const unsafe = { ...wine, content: { ...wine.content, cases: [{ ...one, expected: { ...one.expected, decision: "withhold" as const, primary_reason: "unresolved" } }] } };
      expect(evaluateCorpus(state.ruleset, { registry, ruleset: state }, [unsafe]).results[0].outcome_class).toBe("false_clearance");
      // Still allow_with_constraints, but one expected constraint rule is not applied: unsafe (FR5, PR #100 review).
      const lost = { ...wine, content: { ...wine.content, cases: [{ ...one, expected: { ...one.expected, constraint_rules: ["alc.restricted", "drg.otc_18"] } }] } };
      const lostResult = evaluateCorpus(state.ruleset, { registry, ruleset: state }, [lost]).results[0];
      expect(lostResult.actual.decision).toBe("allow_with_constraints");
      expect(lostResult.outcome_class).toBe("missing_constraint");
      expect(one.expected.decision).toBe("allow_with_constraints");
    });
  });
});
