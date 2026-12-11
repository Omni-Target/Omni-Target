import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, evaluateCase, type CorpusCase, type CorpusFile } from "./corpus/harness";
import { decide, type PolicyContext } from "./decision";
import { prepareRegistry } from "./registry";
import { loadRuleset, rulesetContentSha256, type PreparedRuleset, type RulesetState } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 2: mutation tests (FR5, "removing any coverage entry or rule never turns an affected product into
 * allow"). Each mutant removes one thing from the Meta ruleset: a whole map entry, one area's resolution on an entry,
 * one outcome entry of an evidence requirement, or one rule. Three layers are shown:
 *  1. The recorded hash: a mutant is not the recorded ruleset, so it is refused (policy_ruleset_invalid) and decides
 *     nothing. This is what protects an active ruleset.
 *  2. A mutant recorded under its own hash (as a new, re-approved version): removing a rule leaves a dangling reference
 *     and is refused, or the rule was unreachable and nothing changes; removing an area's only resolution on a path
 *     leaves the area unmapped, so every affected product is not_covered.
 *  3. Removing a deeper entry, or an outcome entry, falls back to the broader resolution or to does_not_apply (the
 *     ruleset's evaluation semantics). Where that would turn an affected corpus product positive, the corpus reports
 *     it as unsafe, which blocks activation (P15: no unsafe case).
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
if (baseState.kind !== "ready") throw new Error("ruleset did not load");
const base = baseState.ruleset;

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

interface Mutant { label: string; mutate: (c: Json) => void; affected: number[] }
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

const mutants: Mutant[] = [];
content.taxonomy_map.entries.forEach((entry: Json, e: number) => {
  mutants.push({ label: `map ${entry.node}`, mutate: (c) => c.taxonomy_map.entries.splice(e, 1), affected: casesResolvedAt(entry.node) });
  for (const area of Object.keys(entry.areas)) {
    mutants.push({ label: `map ${entry.node} ${area}`, mutate: (c) => { delete c.taxonomy_map.entries[e].areas[area]; }, affected: casesResolvedAt(entry.node, [area]) });
  }
});
content.evidence_requirements.forEach((requirement: Json, r: number) => {
  requirement.outcomes.forEach((outcome: Json, o: number) => {
    const areas = typeof outcome.area === "string" ? [outcome.area] : outcome.area;
    mutants.push({
      label: `requirement ${requirement.id} outcome ${o} (${outcome.rule ?? outcome.outcome})`,
      mutate: (c) => c.evidence_requirements[r].outcomes.splice(o, 1),
      affected: corpus.flatMap((_, i) => (resolvedThrough(i, requirement.id, areas) ? [i] : [])),
    });
  });
});
content.rules.forEach((rule: Json, i: number) => mutants.push({ label: `rule ${rule.id}`, mutate: (c) => c.rules.splice(i, 1), affected: corpus.map((_, k) => k) }));
const mutantContent = (m: Mutant) => {
  const copy = structuredClone(content);
  m.mutate(copy);
  return copy;
};

/** Whether an area has a resolution on some ancestor of the node (so removing the node's resolution falls back to it). */
const hasAncestorResolution = (node: string, area: string) =>
  (taxonomy.ok ? taxonomy.taxonomy.path(node) ?? [] : []).slice(1).some((ancestor) => base.map.get(ancestor)?.has(area));

// Every mutant is loaded and hashed (about 7 ms each): the suite takes seconds, not milliseconds.
describe("mutation tests: removing a coverage entry or a rule", { timeout: 120_000 }, () => {
  it("builds a mutant for every map entry, area resolution, requirement outcome and rule", () => {
    const counts = { map: 0, area: 0, outcome: 0, rule: 0 };
    for (const m of mutants) {
      if (m.label.startsWith("rule ")) counts.rule++;
      else if (m.label.startsWith("requirement ")) counts.outcome++;
      else if (m.label.split(" ").length === 2) counts.map++;
      else counts.area++;
    }
    expect(counts).toEqual({ map: 120, area: 415, outcome: 64, rule: 51 });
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
    for (const m of mutants.filter((x) => x.label.startsWith("rule "))) {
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

  it("makes every affected product not_covered when an area's only resolution on its path is removed", () => {
    let checked = 0;
    for (const m of mutants.filter((x) => x.label.startsWith("map ") && x.label.split(" ").length === 3)) {
      const [, node, area] = m.label.split(" ");
      if (hasAncestorResolution(node, area)) continue;
      const changed = mutantContent(m);
      const state = loadAs(changed, rulesetContentSha256(changed));
      if (state.kind !== "ready") throw new Error(`${m.label}: ${JSON.stringify(state)}`);
      for (const i of m.affected) {
        const after = run(state.ruleset, state, i).actual;
        checked++;
        expect(positive(after.decision), `${m.label} ${corpus[i].c.id}`).toBe(false);
        expect(after.coverage, `${m.label} ${corpus[i].c.id}`).toBe("not_covered");
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("reports as unsafe, in the corpus, every fallback that would turn an affected product positive", () => {
    let fallbackMutants = 0;
    let killed = 0;
    for (const m of mutants.filter((x) => !x.label.startsWith("rule "))) {
      const parts = m.label.split(" ");
      const isArea = m.label.startsWith("map ") && parts.length === 3;
      if (isArea && !hasAncestorResolution(parts[1], parts[2])) continue;
      fallbackMutants++;
      const changed = mutantContent(m);
      const state = loadAs(changed, rulesetContentSha256(changed));
      if (state.kind !== "ready") throw new Error(`${m.label}: ${JSON.stringify(state)}`);
      const newlyPositive = m.affected.map((i) => [i, run(state.ruleset, state, i)] as const)
        .filter(([i, r]) => positive(r.actual.decision) && (!positive(baseline[i].actual.decision) || r.actual.decision !== baseline[i].actual.decision));
      if (newlyPositive.length === 0) continue;
      killed++;
      for (const [i, r] of newlyPositive) {
        expect(r.mismatches.length, `${m.label} ${corpus[i].c.id}`).toBeGreaterThan(0);
        if (!positive((corpus[i].c as CorpusCase).expected.decision)) expect(r.outcome_class, `${m.label} ${corpus[i].c.id}`).toBe("false_clearance");
      }
    }
    expect(fallbackMutants).toBeGreaterThan(100);
    expect(killed).toBeGreaterThan(30);
  });
});
