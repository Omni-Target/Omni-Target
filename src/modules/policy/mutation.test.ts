import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerSnapshot } from "./answers";
import type { PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, evaluateCase, registryAt, type CorpusFile } from "./corpus/harness";
import { decide, type PolicyContext, type PolicyResult } from "./decision";
import { loadRuleset, rulesetContentSha256, type PreparedRuleset, type ResolutionDef, type RulesetState } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 2, for v1 and the v2 and v3 drafts: mutation tests (FR5, "removing any coverage entry or rule never turns an affected product into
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
 *     OUTCOME_PRESERVING, and each is proven to preserve every outcome over every valid answer (answers.ts) to the
 *     questions of every area it touches, multi-select combinations included ('unsure' alongside other values among
 *     them); a new fallback mutant with no witness that is not listed fails the test.
 */
describe.each([1, 2, 3] as const)("meta v%i", (VERSION) => {
  /** A value pinned for each version, in order. */
  const pin = <T,>(...values: [T, T, T]): T => values[VERSION - 1];
  const root = process.cwd();
  const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
  type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const content = read(`rulesets/meta/v${VERSION}.json`) as Json;
  const RECORDED = rulesetContentSha256(content);
  const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
  const registry = registryAt(read("rulesets/channels.json"), VERSION);
  const loadAs = (c: unknown, recorded: string): RulesetState =>
    loadRuleset({ kind: "loaded", path: `meta/v${VERSION}.json`, content: c, recorded_sha256: recorded, lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  const baseState = loadAs(content, RECORDED);
  if (baseState.kind !== "ready" || !taxonomy.ok) throw new Error("ruleset did not load");
  const base = baseState.ruleset;
  const tax = taxonomy.taxonomy;

  const corpus = readdirSync(join(root, `src/modules/policy/corpus/meta-v${VERSION}`)).sort().flatMap((name) => {
    const file = read(`corpus/meta-v${VERSION}/${name}`) as CorpusFile;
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
  /** Every requirement of a resolution, whether always asked or asked only when there is a reason to. */
  const requirementsOf = (r: Pick<ResolutionDef, "requirements" | "requirements_when_signalled" | "requirements_on_signal"> | undefined): string[] => (r ? [...r.requirements, ...r.requirements_when_signalled, ...r.requirements_on_signal] : []);
  const resolvedThrough = (index: number, requirement: string, areas: readonly string[]) =>
    Object.entries(baseAreas[index]).some(([area, x]) => areas.includes(area) && requirementsOf(base.map.get(x.resolved_at)?.get(area)).includes(requirement));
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
    /** For an outcome-entry mutant, the one requirement it changes; null otherwise. */
    requirement: string | null;
  }
  /** Rules a map resolution applies: its match and the rules of its requirements' outcome entries for the area. */
  const resolutionRules = (resolution: Json, area: string): string[] => [
    ...(resolution.match ? [resolution.match as string] : []),
    ...[...(resolution.requirements ?? []), ...(resolution.requirements_when_signalled ?? []), ...(resolution.requirements_on_signal ?? [])].flatMap((id: string) => (content.evidence_requirements as Json[]).find((r) => r.id === id)?.outcomes ?? [])
      .filter((o: Json) => (typeof o.area === "string" ? [o.area] : o.area).includes(area) && o.rule).map((o: Json) => o.rule as string),
  ];
  const mutants: Mutant[] = [];
  content.taxonomy_map.entries.forEach((entry: Json, e: number) => {
    const node: string = entry.node;
    const areas = Object.keys(entry.areas);
    mutants.push({
      label: `map ${node}`, kind: "map", mutate: (c) => c.taxonomy_map.entries.splice(e, 1), affected: casesResolvedAt(node),
      fallback: areas.some((area) => hasAncestorResolution(node, area)), probes: areas.map((area) => ({ node, area })),
      removedRules: areas.flatMap((area) => resolutionRules(entry.areas[area], area)), requirement: null,
    });
    for (const area of areas) {
      mutants.push({
        label: `map ${node} ${area}`, kind: "area", mutate: (c) => { delete c.taxonomy_map.entries[e].areas[area]; }, affected: casesResolvedAt(node, [area]),
        fallback: hasAncestorResolution(node, area), probes: [{ node, area }], removedRules: resolutionRules(entry.areas[area], area), requirement: null,
      });
    }
  });
  content.evidence_requirements.forEach((requirement: Json, r: number) => {
    requirement.outcomes.forEach((outcome: Json, o: number) => {
      const areas: string[] = typeof outcome.area === "string" ? [outcome.area] : outcome.area;
      const probes = [...base.map].flatMap(([node, resolutions]) =>
        areas.filter((area) => requirementsOf(resolutions.get(area)).includes(requirement.id)).map((area) => ({ node, area })));
      mutants.push({
        label: `requirement ${requirement.id} outcome ${o} (${outcome.rule ?? outcome.outcome})`, kind: "outcome",
        mutate: (c) => c.evidence_requirements[r].outcomes.splice(o, 1),
        affected: corpus.flatMap((_, i) => (resolvedThrough(i, requirement.id, areas) ? [i] : [])), fallback: true, probes,
        removedRules: outcome.rule ? [outcome.rule] : [], requirement: requirement.id,
      });
    });
  });
  content.rules.forEach((rule: Json, i: number) => mutants.push({
    label: `rule ${rule.id}`, kind: "rule", mutate: (c) => c.rules.splice(i, 1), affected: corpus.map((_, k) => k), fallback: false, probes: [], removedRules: [rule.id],
    requirement: null,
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
   * valid answer at every map node where the removed item applies. The list is exact: a new unwitnessed mutant fails the
   * test.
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
    // From v2 this rule expects the unlisted-fur signals, so its removal has a corpus witness; the culinary answer only repeats the category.
    ...(VERSION === 1 ? { "requirement REQ-composition outcome 2 (ani.not_derived)": CLEARING_RULE } : { "requirement REQ-culinary-knife outcome 0 (wpn.culinary_exception)": "the category itself applies the same rule" }),
    [`requirement REQ-composition outcome ${pin(7, 7, 8)} (does_not_apply)`]: EXPLICIT_CLEAR,
    [`requirement REQ-design outcome ${pin(7, 7, 8)} (does_not_apply)`]: EXPLICIT_CLEAR,
    ...(VERSION === 3 ? { "requirement REQ-composition outcome 4 (bod.human_hair_allowed)": CLEARING_RULE, "requirement REQ-hazard-label outcome 1 (does_not_apply)": EXPLICIT_CLEAR }
      : { "requirement REQ-aerosol outcome 1 (does_not_apply)": EXPLICIT_CLEAR, "requirement REQ-battery outcome 1 (does_not_apply)": EXPLICIT_CLEAR }),
    "requirement REQ-erotic-wear outcome 1 (hw.lingerie_exempt)": `${CLEARING_RULE}; only its advisory creative warning is lost`,
    "requirement REQ-erotic-costume outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
    "requirement REQ-replica-document outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
    "requirement REQ-weapon-function outcome 0 (does_not_apply)": EXPLICIT_CLEAR,
    "requirement REQ-slimming outcome 1 (does_not_apply)": EXPLICIT_CLEAR,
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
  /** What the outcome-preserving proof covers (pinned: see the proof). */
  const PROOF_COVERAGE = { ...pin({ probes: 79, direct_probes: 77, direct_answers: 77_420 }, { probes: 77, direct_probes: 75, direct_answers: 65_128 }, { probes: 73, direct_probes: 71, direct_answers: 65_381 }), factorised_probes: 2, factorised_answers: 2_309, factorised_joint_answers: 1_054_728 };
  const PROOF_ANSWERS_PER_MUTANT: Record<string, number> = {
    "map hg-19-11 tobacco": 1, "map hg-19-12 tobacco": 1, "map fb-4-4 drugs": 1, "map fb-4-5 drugs": 1, "map aa-1-20": 1, "map aa-1-20 health_wellness": 1,
    ...(VERSION === 1 ? { "requirement REQ-composition outcome 2 (ani.not_derived)": 12_312 } : { "requirement REQ-culinary-knife outcome 0 (wpn.culinary_exception)": 8 }),
    [`requirement REQ-composition outcome ${pin(7, 7, 8)} (does_not_apply)`]: pin(36_936, 36_936, 26_676),
    [`requirement REQ-design outcome ${pin(7, 7, 8)} (does_not_apply)`]: pin(16_448, 16_448, 17_219),
    ...(VERSION === 3 ? { "requirement REQ-composition outcome 4 (bod.human_hair_allowed)": 8_208, "requirement REQ-hazard-label outcome 1 (does_not_apply)": 12 }
      : { "requirement REQ-aerosol outcome 1 (does_not_apply)": 16, "requirement REQ-battery outcome 1 (does_not_apply)": 4 }),
    "requirement REQ-erotic-wear outcome 1 (hw.lingerie_exempt)": 24,
    "requirement REQ-erotic-costume outcome 1 (does_not_apply)": 4,
    "requirement REQ-replica-document outcome 1 (does_not_apply)": 12,
    "requirement REQ-weapon-function outcome 0 (does_not_apply)": pin(13_878, 13_878, 15_420),
    "requirement REQ-slimming outcome 1 (does_not_apply)": pin(20, 28, 28),
    "requirement REQ-cannabinoid outcome 0 (does_not_apply)": 36,
    "requirement REQ-prescription outcome 1 (does_not_apply)": pin(4, 8, 8),
    "requirement REQ-cosmetic outcome 2 (hw.exempt)": 5,
    "requirement REQ-protein outcome 1 (hw.exempt)": 4,
    "requirement REQ-live-animal outcome 2 (ani.live_allowed)": 20,
  };

  type Answer = string | string[];
  const requirementQuestions = (id: string): string[] => ((content.evidence_requirements as Json[]).find((r) => r.id === id)?.questions ?? []) as string[];
  /** The requirements that resolve the area at the node (the deepest entry on its path that names the area), in a ruleset. */
  function areaRequirements(ruleset: PreparedRuleset, node: string, area: string): string[] {
    const at = (tax.path(node) ?? []).find((n) => ruleset.map.get(n)?.has(area));
    return at === undefined ? [] : requirementsOf(ruleset.map.get(at)?.get(area));
  }
  /** The questions of the requirements that resolve the area at the node, in a ruleset. */
  const areaQuestions = (ruleset: PreparedRuleset, node: string, area: string): string[] => areaRequirements(ruleset, node, area).flatMap(requirementQuestions);

  // ------------------------------------------------------------------------------------------- valid answers

  /** A product to test answers against. Whether an answer is well formed does not depend on the product. */
  const VALIDITY_EVIDENCE = corpusEvidence(corpus[0].defaults, { category_id: "aa", title: "" }, 1);
  /** Whether answers.ts accepts the value for the question: the engine's own rule, never a test-only one. */
  const accepted = (questionId: string, value: readonly string[]): boolean =>
    answerSnapshot(base, VALIDITY_EVIDENCE, corpusAnswers(base, VALIDITY_EVIDENCE, { [questionId]: [...value] }), Date.parse(CORPUS_ASSESSED_AT)).values.has(questionId);
  /** Every non-empty subset of the options, each in option order, in bitmask order (deterministic). */
  function optionSubsets(options: readonly string[]): string[][] {
    const subsets: string[][] = [];
    for (let mask = 1; mask < 2 ** options.length; mask++) subsets.push(options.filter((_, i) => (mask >> i) & 1));
    return subsets;
  }
  /**
   * Every valid answer to a question, in a fixed order: unanswered (undefined) first, then every candidate answers.ts
   * accepts. A single-select question's candidates are its options. A multi-select question's candidates are every
   * non-empty subset of its options, so every combination is tried, 'unsure' alongside other values included, and no
   * duplicate or unknown value can be generated. answers.ts then rejects exactly the subsets that combine 'none' with
   * another value; nothing else is filtered out.
   */
  function computeAnswerSpace(questionId: string): ReadonlyArray<Answer | undefined> {
    const question = base.questions.get(questionId);
    if (!question) throw new Error(`unknown question ${questionId}`);
    const options = [...question.options];
    const candidates = question.kind === "multi_select" ? optionSubsets(options) : options.map((option) => [option]);
    const valid = candidates.filter((candidate) => accepted(questionId, candidate));
    return [undefined, ...valid.map((answer): Answer => (question.kind === "multi_select" ? answer : answer[0]))];
  }
  const answerSpaces = new Map<string, ReadonlyArray<Answer | undefined>>();
  function answerSpace(questionId: string): ReadonlyArray<Answer | undefined> {
    let space = answerSpaces.get(questionId);
    if (!space) answerSpaces.set(questionId, (space = computeAnswerSpace(questionId)));
    return space;
  }
  /** The number of valid joint answers to the questions: the product of their answer spaces. */
  const jointSize = (questions: readonly string[]): number => [...new Set(questions)].reduce((n, q) => n * answerSpace(q).length, 1);
  /**
   * Every valid joint answer to the questions, in a fixed order (questions sorted, each in its answer-space order). An
   * unanswered question is left out of the record. Areas are evaluated independently (an area reads only its own
   * resolution, the answers to its questions and its signals), so enumerating one area's questions is exhaustive for it.
   */
  function* answerCombinations(questions: readonly string[]): Generator<Record<string, Answer>> {
    const ordered = [...new Set(questions)].sort();
    function* walk(i: number, answers: Record<string, Answer>): Generator<Record<string, Answer>> {
      if (i === ordered.length) {
        yield answers;
        return;
      }
      for (const value of answerSpace(ordered[i])) yield* walk(i + 1, value === undefined ? answers : { ...answers, [ordered[i]]: value });
    }
    yield* walk(0, {});
  }

  /**
   * Every field of a decision except identities that a removal legitimately changes: the ruleset hash and the node an area
   * resolved at. An area's rules are compared too, except the rules the removed item applied (they may disappear, or come
   * back through a fallback): every other, independently applicable rule must stay.
   */
  function outcomeOf(result: PolicyResult, removedRules: ReadonlySet<string> = new Set()) {
    if (result.kind !== "assessed") return result;
    const a = result.assessment;
    return {
      step: result.step, decision: result.decision, primary_reason: result.primary_reason, route_code: result.route_code, decision_reasons: result.decision_reasons,
      coverage: a.coverage, unmapped_areas: a.unmapped_areas,
      areas: Object.fromEntries(Object.entries(a.areas).map(([id, x]) => [id, {
        outcome: x.outcome, evidence: x.evidence, grey_zone: x.grey_zone, signals: x.signals, rules: x.rules.filter((rule) => !removedRules.has(rule)),
      }])),
      constraint_rules: a.constraint_rules, constraints: a.constraints, requirements: a.requirements, reasons: a.reasons, text_rules: a.text_rules,
    };
  }

  // ----------------------------------------------------------------------------------- outcome-preserving proof

  /** Joint answer spaces up to this size are enumerated in full; one probe is larger (see factorisedProof). */
  const DIRECT_LIMIT = 20_000;
  type Compare = (node: string, text: string, answers: Record<string, Answer>, where: string) => void;
  /** The full decision for a probe product (the node's category, the text as its title) and the answers, in a ruleset. */
  function decideAt(ruleset: PreparedRuleset, node: string, text: string, answers: Record<string, Answer>): PolicyResult {
    const evidence: PolicyProductEvidence = corpusEvidence(corpus[0].defaults, { category_id: node, title: text, description: "" }, 1);
    return decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers), authorisations: [] },
      { registry, ruleset: ruleset === base ? baseState : stateOf(ruleset) });
  }
  /**
   * The proof at a probe whose joint answer space is too large to enumerate in the suite. There is one: drugs at aa,
   * resolved by REQ-design and REQ-composition, 257 x 513 x 4 = 527,364 joint answers (a separate full run of it is recorded
   * in architecture/phase-6.5-policy.md). It is exact, by how the engine composes an area (engine.ts evaluateResolution):
   *  - the area takes the most restrictive of a fixed, ordered list of components, the first keeping its evidence on a
   *    tie, and the union of their rules; each requirement gives one component;
   *  - a requirement's component reads only the answers to its own questions (the loader refuses a condition on any
   *    other question; its primary question is its first);
   *  - a mutant that removes an outcome entry changes one requirement, R, and nothing else.
   * So if R's component is the same in the base and the mutant for every valid answer to R's questions, the area is the
   * same for every joint answer. R's component is read through the full decision with every other requirement at a
   * neutral answer, whose component is the bottom of the order (does_not_apply, sufficient evidence, no rule), so the
   * area shows R's component as it is. Every precondition is asserted; a probe that does not meet one fails the test.
   */
  function factorisedProof(m: Mutant, mutant: PreparedRuleset, node: string, area: string, texts: readonly string[], compare: Compare): number {
    const where = `${m.label} at ${node} (${area})`;
    expect(m.kind, `${where}: only an outcome-entry mutant changes exactly one requirement`).toBe("outcome");
    expect(texts, `${where}: signals depend on the rules applied, so the proof holds for the empty text only`).toEqual([""]);
    const changed = m.requirement as string;
    const requirements = areaRequirements(base, node, area);
    expect(areaRequirements(mutant, node, area), where).toEqual(requirements);
    expect(requirements, where).toContain(changed);
    const questions = requirements.flatMap(requirementQuestions);
    expect(new Set(questions).size, `${where}: two requirements share a question`).toBe(questions.length);
    for (const ruleset of [base, mutant]) {
      for (const id of requirements) {
        for (const entry of ruleset.requirements.get(id)?.outcomes ?? []) {
          const outcome = entry.rule !== null ? ruleset.rules.get(entry.rule)?.outcome : entry.outcome;
          // A does_not_apply component always has sufficient evidence, so a neutral component cannot hide R's on a tie.
          if (outcome === "does_not_apply") expect(entry.evidence ?? "sufficient", `${where}: ${id}`).toBe("sufficient");
        }
      }
    }
    const neutral: Record<string, Answer> = {};
    for (const q of questions) if (base.questions.get(q)?.kind === "multi_select" && base.questions.get(q)?.options.has("none")) neutral[q] = ["none"];
    for (const ruleset of [base, mutant]) {
      const result = decideAt(ruleset, node, "", neutral);
      const resolved = result.kind === "assessed" ? result.assessment.areas[area] : undefined;
      expect({ outcome: resolved?.outcome, evidence: resolved?.evidence, rules: resolved?.rules }, `${where}: the neutral answer ${JSON.stringify(neutral)} is not the bottom`)
        .toEqual({ outcome: "does_not_apply", evidence: "sufficient", rules: [] });
    }
    const own = new Set(requirementQuestions(changed));
    const others = Object.fromEntries(Object.entries(neutral).filter(([q]) => !own.has(q)));
    let count = 0;
    for (const answers of answerCombinations([...own])) {
      const joint = { ...others, ...answers };
      compare(node, "", joint, `${where} ${JSON.stringify(joint)}`);
      count++;
    }
    return count;
  }

  // Every mutant is loaded and hashed (about 7 ms each): the suite takes seconds, not milliseconds.
  describe("mutation tests: removing a coverage entry or a rule", { timeout: 180_000 }, () => {
    it("builds a mutant for every map entry, area resolution, requirement outcome and rule", () => {
      const counts = { map: 0, area: 0, outcome: 0, rule: 0 };
      for (const m of mutants) counts[m.kind]++;
      expect(counts).toEqual(pin({ map: 120, area: 415, outcome: 64, rule: 51 }, { map: 123, area: 418, outcome: 64, rule: 51 }, { map: 115, area: 551, outcome: 86, rule: 61 }));
      expect({ fallback: fallbackMutants.length, only_resolution: onlyResolutionMutants.length }).toEqual(pin({ fallback: 189, only_resolution: 410 }, { fallback: 195, only_resolution: 410 }, { fallback: 205, only_resolution: 547 }));
    });

    it("generates every valid answer to each question, as answers.ts accepts it, and nothing else, in a fixed order", () => {
      for (const [id, question] of base.questions) {
        const options = [...question.options];
        const space = answerSpace(id);
        expect(space[0], `${id}: unanswered comes first`).toBeUndefined();
        expect(computeAnswerSpace(id), `${id}: recomputing gives the same answers in the same order`).toEqual(space);
        const answers = space.slice(1);
        const keys = answers.map((answer) => JSON.stringify(answer));
        expect(new Set(keys).size, `${id}: an answer is repeated`).toBe(keys.length);
        for (const answer of answers) expect(accepted(id, Array.isArray(answer) ? answer : [answer as string]), `${id} ${JSON.stringify(answer)}`).toBe(true);
        if (question.kind === "single_select") {
          expect(answers, id).toEqual(options);
          continue;
        }
        // Every non-empty subset of the options is a candidate; the only ones not generated are those answers.ts rejects
        // for combining 'none' with another value. With 'none' among n options that leaves 2^(n-1) answers: every non-empty
        // subset of the other n-1 options, plus 'none' alone. 2^(n-2) - 1 of them combine 'unsure' with other values.
        const skipped = optionSubsets(options).filter((subset) => !keys.includes(JSON.stringify(subset)));
        for (const subset of skipped) expect(subset.includes("none") && subset.length > 1, `${id}: valid answer ${JSON.stringify(subset)} skipped`).toBe(true);
        expect(answers.length, id).toBe(2 ** (options.length - 1));
        expect(answers.filter((answer) => Array.isArray(answer) && answer.includes("unsure") && answer.length > 1).length, id).toBe(2 ** (options.length - 2) - 1);
        expect(answers, id).toContainEqual(["none"]);
        expect(answers.filter((answer) => Array.isArray(answer) && answer.includes("none") && answer.length > 1), id).toEqual([]);
      }
      const sizes = Object.fromEntries([...base.questions.values()].filter((q) => q.kind === "multi_select").map((q) => [q.id, answerSpace(q.id).length]));
      expect(sizes).toEqual({ composition_origin: 513, design_depiction: 257, financial_offer: pin(257, 257, 2_049) });
      expect(answerSpace("composition_origin")).toContainEqual(["hemp", "unsure"]);
      expect(answerSpace("composition_origin")).toContainEqual(["real_fur", "human_remains", "unsure"]);
      expect(answerSpace("design_depiction")).toContainEqual(["alcohol", "tobacco", "weapons", "high_risk_drugs", "other_drugs", "political", "social_issue", "unsure"]);
      // Malformed answers, which the generator cannot produce, are refused by answers.ts too.
      for (const [id, value] of [["composition_origin", ["none", "hemp"]], ["composition_origin", ["hemp", "hemp"]], ["composition_origin", ["not_an_option"]],
        ["composition_origin", []], ["species_listing", ["listed", "not_listed"]], ["species_listing", ["none"]]] as Array<[string, string[]]>) {
        expect(accepted(id, value), `${id} ${JSON.stringify(value)}`).toBe(false);
      }
      // Joint answers: the product of the answer spaces, each once, in the same order whatever the order of the questions.
      const joint = [...answerCombinations(["species_listing", "composition_origin"])];
      expect(jointSize(["composition_origin", "species_listing"])).toBe(513 * 4);
      expect(joint).toHaveLength(513 * 4);
      expect(new Set(joint.map((answers) => JSON.stringify(answers))).size).toBe(513 * 4);
      expect([...answerCombinations(["composition_origin", "species_listing"])]).toEqual(joint);
      expect(joint[0]).toEqual({});
      expect(joint).toContainEqual({ composition_origin: ["real_fur", "unsure"], species_listing: "not_listed" });
      expect(joint).toContainEqual({ composition_origin: ["unsure"] });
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
      expect(unreachable.sort()).toEqual(["add.withheld", "dat.withheld", ...(VERSION === 3 ? [] : ["gam.p21_disallowed", "gam.withheld"])]);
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
      expect(fallbackMutants.length - unwitnessed.length).toBe(pin(168, 174, 184));
      // Fallback mutants that would turn a corpus product positive or drop one of its constraints, all reported unsafe above.
      expect(new Set(weakened).size).toBe(pin(82, 90, 91));
      expect(weakenedClasses).toEqual(pin({ false_clearance: 130, missing_constraint: 39 }, { false_clearance: 147, missing_constraint: 43 }, { false_clearance: 143, missing_constraint: 43 }));
    });

    it("proves each listed mutant outcome-preserving: every valid answer at every node where it applies gives the same outcome", () => {
      const coverage = { probes: 0, direct_probes: 0, direct_answers: 0, factorised_probes: 0, factorised_answers: 0, factorised_joint_answers: 0 };
      const perMutant: Record<string, number> = {};
      for (const [label, why] of Object.entries(OUTCOME_PRESERVING)) {
        const m = mutants.find((x) => x.label === label);
        expect(m, label).toBeDefined();
        if (!m) continue;
        expect(m.fallback, `${label}: ${why}`).toBe(true);
        expect(m.probes.length, label).toBeGreaterThan(0);
        const mutant = reRecorded(m);
        const mutantContext: PolicyContext = { registry, ruleset: stateOf(mutant) };
        const removed = new Set(m.removedRules);
        // An empty text, and one holding the consistent signals of the removed rules, if any (a removed clearing rule
        // would no longer expect them).
        const signals = [...new Set(m.removedRules.flatMap((id) => base.rules.get(id)?.consistent_signals ?? []))].join(" ");
        const texts = signals ? ["", signals] : [""];
        let answered = 0;
        const compare: Compare = (node, text, answers, where) => {
          const evidence: PolicyProductEvidence = corpusEvidence(corpus[0].defaults, { category_id: node, title: text, description: "" }, 1);
          const records = corpusAnswers(base, evidence, answers); // the questions are the same in the mutant
          const before = decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: records, authorisations: [] }, { registry, ruleset: baseState });
          const after = decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: records, authorisations: [] }, mutantContext);
          answered++;
          // A full comparison (expect) only where the serialised outcomes differ, so a failure reports every changed field.
          if (JSON.stringify(outcomeOf(after, removed)) !== JSON.stringify(outcomeOf(before, removed))) expect(outcomeOf(after, removed), where).toEqual(outcomeOf(before, removed));
          if (before.kind === "assessed" && after.kind === "assessed") {
            const added = after.assessment.creative_warnings.filter((w) => !before.assessment.creative_warnings.includes(w));
            const lost = before.assessment.creative_warnings.filter((w) => !after.assessment.creative_warnings.includes(w));
            expect(added, where).toEqual([]);
            for (const warning of lost) expect(ADVISORY_LOSS[label] ?? [], where).toContain(warning);
          }
        };
        for (const { node, area } of m.probes) {
          coverage.probes++;
          const questions = [...new Set([...areaQuestions(base, node, area), ...areaQuestions(mutant, node, area)])].sort();
          const joint = jointSize(questions);
          if (joint <= DIRECT_LIMIT) {
            coverage.direct_probes++;
            for (const text of texts) {
              for (const answers of answerCombinations(questions)) {
                compare(node, text, answers, `${label} at ${node} (${area}) text ${JSON.stringify(text)} ${JSON.stringify(answers)}`);
                coverage.direct_answers++;
              }
            }
          } else {
            coverage.factorised_probes++;
            coverage.factorised_answers += factorisedProof(m, mutant, node, area, texts, compare);
            coverage.factorised_joint_answers += joint;
          }
        }
        perMutant[label] = answered;
      }
      // Pinned, so that the proof cannot quietly fall back to fewer answers (for example one option per question).
      expect(coverage).toEqual(PROOF_COVERAGE);
      expect(perMutant).toEqual(PROOF_ANSWERS_PER_MUTANT);
    });
  });
});
