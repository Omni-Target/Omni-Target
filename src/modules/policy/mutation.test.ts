import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, evaluateCase, type CorpusFile } from "./corpus/harness";
import { decide, type PolicyContext, type PolicyResult } from "./decision";
import { prepareRegistry } from "./registry";
import { loadRuleset, rulesetContentSha256, type PreparedRuleset, type RulesetState } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 2: mutation tests (FR5, "removing any coverage entry or rule never turns an affected product into
 * allow"). Each mutant removes one thing from the Meta ruleset: a whole map entry, one area's resolution on an entry,
 * one outcome entry of an evidence requirement, or one rule. The layers:
 *  1. The recorded hash: a mutant is not the recorded ruleset, so it is refused (policy_ruleset_invalid) and decides
 *     nothing. This is what protects an active ruleset.
 *  2. Recorded under its own hash (as a new, re-approved version): removing a rule leaves a dangling reference and is
 *     refused, or the rule was unreachable and nothing changes. Removing a resolution with no ancestor resolution for
 *     its area leaves the area unmapped, so every affected product is not_covered.
 *  3. Fallback mutants: removing a deeper entry, or an outcome entry, falls back to the broader resolution or to
 *     does_not_apply (the approved semantics, kept). Every fallback mutant needs a corpus witness: an affected corpus
 *     case whose labelled result changes (decision, primary reason, areas, constraint rules, reasons, jurisdictions or
 *     signals). Any weakening (a new positive decision, or a lost constraint rule, including on a product that stays
 *     allow_with_constraints) must be classified unsafe by the corpus. The only exceptions are listed in
 *     OUTCOME_PRESERVING, and each is proven to preserve every outcome over every answer; a new fallback mutant with
 *     no witness that is not listed fails the test.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const content = read("rulesets/meta/v1.json") as Json;
const RECORDED = rulesetContentSha256(content);
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
const registry = prepareRegistry(read("rulesets/channels.json"));
const loadAs = (c: unknown, recorded: string): RulesetState =>
  loadRuleset({ kind: "loaded", path: "meta/v1.json", content: c, recorded_sha256: recorded, lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
const baseState = loadAs(content, RECORDED);
if (baseState.kind !== "ready" || !taxonomy.ok) throw new Error("ruleset did not load");
const base = baseState.ruleset;
const tax = taxonomy.taxonomy;

const corpus = readdirSync(join(root, "src/modules/policy/corpus/meta-v1")).sort().flatMap((name) => {
  const file = read(`corpus/meta-v1/${name}`) as CorpusFile;
  return file.cases.map((c) => ({ name, defaults: file.product_defaults, c }));
});
const run = (ruleset: PreparedRuleset, state: RulesetState, index: number) => {
  const { name, defaults, c } = corpus[index];
  return evaluateCase(ruleset, { registry, ruleset: state }, name, defaults, c, index + 1);
};
const baseline = corpus.map((_, i) => run(base, baseState, i));
const positive = (d: string) => d === "allow" || d === "allow_with_constraints";
const UNSAFE = ["false_clearance", "missing_constraint"];

function assessedAreas(index: number) {
  const { defaults, c } = corpus[index];
  const evidence = corpusEvidence(defaults, c.product, index + 1);
  const result = decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(base, evidence, c.answers, c.invalid_answers), authorisations: [] },
    { registry, ruleset: baseState });
  return result.kind === "assessed" ? result.assessment.areas : {};
}
const baseAreas = corpus.map((_, i) => assessedAreas(i));
/** Corpus cases with an area (of those given) resolved at the node. */
const casesResolvedAt = (node: string, areas?: readonly string[]) =>
  baseAreas.flatMap((a, i) => (Object.entries(a).some(([area, x]) => x.resolved_at === node && (!areas || areas.includes(area))) ? [i] : []));
const resolvedThrough = (index: number, requirement: string, areas: readonly string[]) =>
  Object.entries(baseAreas[index]).some(([area, x]) => areas.includes(area) && (base.map.get(x.resolved_at)?.get(area)?.requirements ?? []).includes(requirement));
/** Whether an area has a resolution on some ancestor of the node (so removing the node's resolution falls back to it). */
const hasAncestorResolution = (node: string, area: string) => (tax.path(node) ?? []).slice(1).some((ancestor) => base.map.get(ancestor)?.has(area));

interface Mutant {
  label: string;
  kind: "map" | "area" | "outcome" | "rule";
  mutate: (c: Json) => void;
  /** Corpus cases whose result the removal can change. */
  affected: number[];
  /** Falls back to a broader resolution or to does_not_apply (layer 3), rather than leaving an area unmapped (layer 2). */
  fallback: boolean;
  /** Each map node and area at which the removed item applies: the probes of the outcome-preserving proof. */
  probes: Array<{ node: string; area: string }>;
  /** Rules the removed item applies (their consistent signals get a probe of their own). */
  removedRules: string[];
}
/** Rules a map resolution applies: its match and the rules of its requirements' outcome entries for the area. */
const resolutionRules = (resolution: Json, area: string): string[] => [
  ...(resolution.match ? [resolution.match as string] : []),
  ...(resolution.requirements ?? []).flatMap((id: string) => (content.evidence_requirements as Json[]).find((r) => r.id === id)?.outcomes ?? [])
    .filter((o: Json) => (typeof o.area === "string" ? [o.area] : o.area).includes(area) && o.rule).map((o: Json) => o.rule as string),
];
const mutants: Mutant[] = [];
content.taxonomy_map.entries.forEach((entry: Json, e: number) => {
  const node: string = entry.node;
  const areas = Object.keys(entry.areas);
  mutants.push({
    label: `map ${node}`, kind: "map", mutate: (c) => c.taxonomy_map.entries.splice(e, 1), affected: casesResolvedAt(node),
    fallback: areas.some((area) => hasAncestorResolution(node, area)), probes: areas.map((area) => ({ node, area })),
    removedRules: areas.flatMap((area) => resolutionRules(entry.areas[area], area)),
  });
  for (const area of areas) {
    mutants.push({
      label: `map ${node} ${area}`, kind: "area", mutate: (c) => { delete c.taxonomy_map.entries[e].areas[area]; }, affected: casesResolvedAt(node, [area]),
      fallback: hasAncestorResolution(node, area), probes: [{ node, area }], removedRules: resolutionRules(entry.areas[area], area),
    });
  }
});
content.evidence_requirements.forEach((requirement: Json, r: number) => {
  requirement.outcomes.forEach((outcome: Json, o: number) => {
    const areas: string[] = typeof outcome.area === "string" ? [outcome.area] : outcome.area;
    const probes = [...base.map].flatMap(([node, resolutions]) =>
      areas.filter((area) => resolutions.get(area)?.requirements.includes(requirement.id)).map((area) => ({ node, area })));
    mutants.push({
      label: `requirement ${requirement.id} outcome ${o} (${outcome.rule ?? outcome.outcome})`, kind: "outcome",
      mutate: (c) => c.evidence_requirements[r].outcomes.splice(o, 1),
      affected: corpus.flatMap((_, i) => (resolvedThrough(i, requirement.id, areas) ? [i] : [])), fallback: true, probes,
      removedRules: outcome.rule ? [outcome.rule] : [],
    });
  });
});
content.rules.forEach((rule: Json, i: number) => mutants.push({
  label: `rule ${rule.id}`, kind: "rule", mutate: (c) => c.rules.splice(i, 1), affected: corpus.map((_, k) => k), fallback: false, probes: [], removedRules: [rule.id],
}));
const mutantContent = (m: Mutant) => {
  const copy = structuredClone(content);
  m.mutate(copy);
  return copy;
};
const reRecorded = (m: Mutant): PreparedRuleset => {
  const changed = mutantContent(m);
  const state = loadAs(changed, rulesetContentSha256(changed));
  if (state.kind !== "ready") throw new Error(`${m.label}: ${JSON.stringify(state)}`);
  return state.ruleset;
};
const stateOf = (ruleset: PreparedRuleset): RulesetState => ({ kind: "ready", ruleset });

const fallbackMutants = mutants.filter((m) => m.fallback);
const onlyResolutionMutants = mutants.filter((m) => (m.kind === "map" || m.kind === "area") && !m.fallback);

/**
 * Fallback mutants that no corpus case can witness because they change no outcome. Each is proven below over every
 * answer at every map node where the removed item applies. The list is exact: a new unwitnessed mutant fails the test.
 */
const IDENTICAL = "the removed resolution is identical to the ancestor resolution it falls back to";
const EXPLICIT_CLEAR = "an explicit does_not_apply entry: with it removed no entry applies, which is does_not_apply";
const CLEARING_RULE = "a clearing rule with no constraint, text rule or consistent signal: with it removed no entry applies, which is does_not_apply";
const OUTCOME_PRESERVING: Readonly<Record<string, string>> = {
  "map hg-19-11 tobacco": `${IDENTICAL} (hg-19: tob.prohibited)`,
  "map hg-19-12 tobacco": `${IDENTICAL} (hg-19: tob.prohibited)`,
  "map fb-4-4 drugs": `${IDENTICAL} (fb-4: drg.prohibited)`,
  "map fb-4-5 drugs": `${IDENTICAL} (fb-4: drg.prohibited)`,
  "map aa-1-20": "swimwear's clearing rule hw.lingerie_exempt clears like aa's exclusion it falls back to (the entry has no other area); only its advisory creative warning is lost",
  "map aa-1-20 health_wellness": "swimwear's clearing rule hw.lingerie_exempt clears like aa's exclusion it falls back to; only its advisory creative warning is lost",
  "requirement REQ-composition outcome 2 (ani.not_derived)": CLEARING_RULE,
  "requirement REQ-composition outcome 7 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-design outcome 7 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-erotic-wear outcome 1 (hw.lingerie_exempt)": `${CLEARING_RULE}; only its advisory creative warning is lost`,
  "requirement REQ-erotic-costume outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-replica-document outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-aerosol outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-weapon-function outcome 0 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-slimming outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-battery outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-cannabinoid outcome 0 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-prescription outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
  "requirement REQ-cosmetic outcome 2 (hw.exempt)": CLEARING_RULE,
  "requirement REQ-protein outcome 1 (hw.exempt)": CLEARING_RULE,
  "requirement REQ-live-animal outcome 2 (ani.live_allowed)": CLEARING_RULE,
};
/** Advisory creative warnings (copy guidance; not a decision, area outcome or constraint) that a listed mutant may drop. */
const ADVISORY_LOSS: Readonly<Record<string, readonly string[]>> = {
  "map aa-1-20": ["cw_revealing_clothing_18"],
  "map aa-1-20 health_wellness": ["cw_revealing_clothing_18"],
  "requirement REQ-erotic-wear outcome 1 (hw.lingerie_exempt)": ["cw_revealing_clothing_18"],
};

/** The questions of the requirements that resolve the area at the node, in a ruleset. */
function areaQuestions(ruleset: PreparedRuleset, node: string, area: string): string[] {
  const at = (tax.path(node) ?? []).find((n) => ruleset.map.get(n)?.has(area));
  const requirements: readonly string[] = (at === undefined ? undefined : ruleset.map.get(at)?.get(area)?.requirements) ?? [];
  return requirements.flatMap((id) => ((content.evidence_requirements as Json[]).find((r) => r.id === id)?.questions ?? []) as string[]);
}
/**
 * Every answer combination for the given questions: unanswered or one option each. Areas are evaluated independently
 * (an area's outcome reads only its own resolution, the answers and its signals), so enumerating the questions of one
 * area at a time is exhaustive for that area; the other areas get the same components before and after the removal.
 */
function answerCombinations(questions: ReadonlySet<string>): Array<Record<string, string | string[]>> {
  let combinations: Array<Record<string, string | string[]>> = [{}];
  for (const q of [...questions].sort()) {
    const question = base.questions.get(q);
    if (!question) throw new Error(`unknown question ${q}`);
    const next: typeof combinations = [];
    for (const answers of combinations) {
      next.push(answers);
      for (const option of [...question.options].sort()) next.push({ ...answers, [q]: question.kind === "multi_select" ? [option] : option });
    }
    combinations = next;
  }
  return combinations;
}
/** Every field of a decision except identities that a removal legitimately changes: the ruleset hash, the node an area resolved at and the rule ids. */
function outcomeOf(result: PolicyResult) {
  if (result.kind !== "assessed") return result;
  const a = result.assessment;
  return {
    step: result.step, decision: result.decision, primary_reason: result.primary_reason, route_code: result.route_code, decision_reasons: result.decision_reasons,
    coverage: a.coverage, unmapped_areas: a.unmapped_areas,
    areas: Object.fromEntries(Object.entries(a.areas).map(([id, x]) => [id, { outcome: x.outcome, evidence: x.evidence, grey_zone: x.grey_zone, signals: x.signals }])),
    constraint_rules: a.constraint_rules, constraints: a.constraints, requirements: a.requirements, reasons: a.reasons, text_rules: a.text_rules,
  };
}

// Every mutant is loaded and hashed (about 7 ms each): the suite takes seconds, not milliseconds.
describe("mutation tests: removing a coverage entry or a rule", { timeout: 180_000 }, () => {
  it("builds a mutant for every map entry, area resolution, requirement outcome and rule", () => {
    const counts = { map: 0, area: 0, outcome: 0, rule: 0 };
    for (const m of mutants) counts[m.kind]++;
    expect(counts).toEqual({ map: 120, area: 415, outcome: 64, rule: 51 });
    expect({ fallback: fallbackMutants.length, only_resolution: onlyResolutionMutants.length }).toEqual({ fallback: 189, only_resolution: 410 });
  });

  it("refuses every mutant under the recorded hash: an active ruleset cannot be changed into allowing anything", () => {
    const product = corpusEvidence(corpus[0].defaults, { category_id: "aa-1-13-8", title: "Plain cotton crew-neck tee" }, 1);
    for (const m of mutants) {
      const state = loadAs(mutantContent(m), RECORDED);
      expect(state, m.label).toEqual({ kind: "invalid", problems: ["content SHA-256 does not match the recorded hash"] });
      const context: PolicyContext = { registry, ruleset: state };
      expect(decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence: product, answers: [], authorisations: [] }, context), m.label)
        .toMatchObject({ kind: "refused", step: 3, code: "policy_ruleset_invalid" });
    }
  });

  it("refuses a re-recorded ruleset that lost a referenced rule; an unreachable rule changes nothing", () => {
    const unreachable: string[] = [];
    for (const m of mutants.filter((x) => x.kind === "rule")) {
      const changed = mutantContent(m);
      const state = loadAs(changed, rulesetContentSha256(changed));
      if (state.kind === "invalid") {
        expect(state.problems.join("\n"), m.label).toMatch(/unknown rule/);
        continue;
      }
      expect(state.kind).toBe("ready");
      if (state.kind !== "ready") continue;
      unreachable.push(m.label.slice("rule ".length));
      corpus.forEach((_, i) => expect(run(state.ruleset, state, i).actual, `${m.label} ${corpus[i].c.id}`).toEqual(baseline[i].actual));
    }
    expect(unreachable.sort()).toEqual(["add.withheld", "dat.withheld", "gam.p21_disallowed", "gam.withheld"]);
  });

  it("makes every affected product not_covered when the removed resolution has no ancestor to fall back to", () => {
    let checked = 0;
    for (const m of onlyResolutionMutants) {
      const ruleset = reRecorded(m);
      for (const i of m.affected) {
        const after = run(ruleset, stateOf(ruleset), i).actual;
        checked++;
        expect(positive(after.decision), `${m.label} ${corpus[i].c.id}`).toBe(false);
        expect(after.coverage, `${m.label} ${corpus[i].c.id}`).toBe("not_covered");
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("has a corpus witness for every fallback mutant not proven outcome-preserving, and the corpus flags every weakening as unsafe", () => {
    const unwitnessed: string[] = [];
    const weakened: string[] = [];
    const weakenedClasses: Record<string, number> = {};
    for (const m of fallbackMutants) {
      const ruleset = reRecorded(m);
      let witnessed = false;
      for (const i of m.affected) {
        const result = run(ruleset, stateOf(ruleset), i);
        if (result.mismatches.length > 0) witnessed = true;
        const before = baseline[i].actual;
        const after = result.actual;
        // Weaker: a positive decision where there was none, or a constraint rule lost while positive (also when the
        // decision stays allow_with_constraints). The corpus must classify it unsafe; it never passes silently.
        const lostConstraint = before.constraint_rules.some((rule) => !after.constraint_rules.includes(rule));
        if (positive(after.decision) && (!positive(before.decision) || lostConstraint)) {
          weakened.push(m.label);
          weakenedClasses[result.outcome_class] = (weakenedClasses[result.outcome_class] ?? 0) + 1;
          expect(UNSAFE, `${m.label} ${corpus[i].c.id}: ${result.mismatches.join("; ")}`).toContain(result.outcome_class);
        }
      }
      if (!witnessed) unwitnessed.push(m.label);
    }
    expect(unwitnessed.sort()).toEqual(Object.keys(OUTCOME_PRESERVING).sort());
    expect(fallbackMutants.length - unwitnessed.length).toBe(168);
    // Fallback mutants that would turn a corpus product positive or drop one of its constraints, all reported unsafe above.
    expect(new Set(weakened).size).toBe(82);
    expect(weakenedClasses).toEqual({ false_clearance: 130, missing_constraint: 39 });
  });

  it("proves each listed mutant outcome-preserving: every answer at every node where it applies gives the same outcome", () => {
    let probes = 0;
    for (const [label, why] of Object.entries(OUTCOME_PRESERVING)) {
      const m = mutants.find((x) => x.label === label);
      expect(m, label).toBeDefined();
      if (!m) continue;
      expect(m.fallback, `${label}: ${why}`).toBe(true);
      expect(m.probes.length, label).toBeGreaterThan(0);
      const mutant = reRecorded(m);
      const mutantContext: PolicyContext = { registry, ruleset: stateOf(mutant) };
      // An empty text, and one holding the consistent signals of the removed rules, if any (a removed clearing rule
      // would no longer expect them).
      const signals = [...new Set(m.removedRules.flatMap((id) => base.rules.get(id)?.consistent_signals ?? []))].join(" ");
      for (const { node, area } of m.probes) {
        const questions = new Set([...areaQuestions(base, node, area), ...areaQuestions(mutant, node, area)]);
        for (const text of signals ? ["", signals] : [""]) {
          for (const answers of answerCombinations(questions)) {
            const evidence: PolicyProductEvidence = corpusEvidence(corpus[0].defaults, { category_id: node, title: text }, 1);
            const request = (ruleset: PreparedRuleset) => ({
              channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers), authorisations: [],
            });
            const before = decide(request(base), { registry, ruleset: baseState });
            const after = decide(request(mutant), mutantContext);
            probes++;
            const where = `${label} at ${node} (${area}) ${JSON.stringify(answers)}`;
            expect(outcomeOf(after), where).toEqual(outcomeOf(before));
            if (before.kind === "assessed" && after.kind === "assessed") {
              const lost = before.assessment.creative_warnings.filter((w) => !after.assessment.creative_warnings.includes(w));
              expect(after.assessment.creative_warnings.filter((w) => !before.assessment.creative_warnings.includes(w)), where).toEqual([]);
              for (const warning of lost) expect(ADVISORY_LOSS[label] ?? [], where).toContain(warning);
            }
          }
        }
      }
    }
    expect(probes).toBeGreaterThan(1000);
  });
});
