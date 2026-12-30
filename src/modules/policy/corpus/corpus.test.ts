import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Phase 6.5, task 6.5-1: structure and minimum representation of the synthetic reference corpora: corpus/meta-v1 and,
 * for the ruleset v2 draft, corpus/meta-v2 (v1's cases on listings with a plain description, plus the cases v2 adds).
 * corpus/meta-v3 is the same for the Meta-only baseline, relabelled where v3 follows Meta instead of an Omnitarget restriction.
 * corpus/meta-v4 is v3's for the restricted list: what is not on it passes, and the limits are confirmed.
 * The tests read the corpus and the draft Meta ruleset as data. They do not evaluate a product: the harness that runs
 * each case through the engine (task 6.5-2) is tested in harness.test.ts.
 */
describe.each([1, 2, 3, 4] as const)("corpus/meta-v%i", (VERSION) => {
  const root = process.cwd();
  const CORPUS_DIR = `src/modules/policy/corpus/meta-v${VERSION}`;
  const read = (path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

  interface Rule {
    id: string; area: string; outcome: string;
    constraints: Array<{ type: string; scope?: string; country?: string; age?: number; countries?: string[] }>;
    exceptions: Array<{ rule: string; min_cases: number }>;
    jurisdiction_units: string[];
  }
  interface Question { id: string; answer: { kind: string; options: Array<{ value: string }> } }
  interface Outcome { rule?: string; when: Record<string, Array<string | null>> }
  interface Ruleset {
    coverage_inventory: { areas: Array<{ id: string; class: string }> };
    rules: Rule[]; questions: Question[];
    evidence_requirements: Array<{ id: string; outcomes: Outcome[] }>;
    interpretation_register: Array<{ id: string }>;
    special_ad_categories: { groups: Array<{ id: string }> };
    signals: { areas: Record<string, { terms: string[]; exclusions: string[] }> };
  }
  interface SignalCheck { area: string; term: string; expect: string; excluded_by?: string }
  interface Variant { title: string; selected_options: Array<{ name: string; value: string }>; requires_components: boolean }
  interface Product {
    category_id?: string | null; title?: string; description?: string; description_truncated?: boolean; product_type?: string; vendor?: string;
    tags?: string[]; option_names?: string[]; variants?: Variant[]; is_bundle?: boolean; combined_listing_role?: string | null;
  }
  interface Case {
    id: string; rule: string | null; case_type: string; description: string; exception?: string;
    jurisdiction?: { unit: string; country: string; excluded: boolean; min_age: number | null };
    missing_fact?: string; product: Product; answers: Record<string, unknown>; invalid_answers?: string[]; v1_deliberate?: string; note?: string;
    signal_regression?: { id: string; checks: SignalCheck[] };
    expected: { decision: string; primary_reason: string; areas: Record<string, string>; constraint_rules: string[]; reasons: string[] };
  }
  interface CorpusFile { schema_version: number; ruleset: string; area: string; synthetic: boolean; note: string; product_defaults: Product; cases: Case[] }

  const ruleset = read(`src/modules/policy/rulesets/meta/v${VERSION}.json`) as Ruleset;
  const rulesById = new Map(ruleset.rules.map((r) => [r.id, r]));
  const questionsById = new Map(ruleset.questions.map((q) => [q.id, q]));
  const assessedAreas = new Set(ruleset.coverage_inventory.areas.map((a) => a.id));
  const coveredAreas = ruleset.coverage_inventory.areas.filter((a) => a.class === "covered" || a.class === "covered_conservative").map((a) => a.id);
  const conservativeAreas = new Set(ruleset.coverage_inventory.areas.filter((a) => a.class === "covered_conservative").map((a) => a.id));
  const registerIds = new Set(ruleset.interpretation_register.map((r) => r.id));
  const sacGroups = new Set(ruleset.special_ad_categories.groups.map((g) => g.id));

  const CASE_TYPES = ["matching", "non_matching", "near_miss", "ambiguous", "exception", "jurisdiction", "missing_evidence", "contradictory_evidence",
    "grey_zone", "variant_divergence", "flagged_bundle", "combined_listing_parent"];
  const PER_AREA_TYPES = ["variant_divergence", "flagged_bundle", "combined_listing_parent"];
  const PRODUCT_KEYS = ["category_id", "title", "description", "description_truncated", "product_type", "vendor", "tags", "option_names", "variants", "is_bundle", "combined_listing_role"];
  const WITHHOLD_REASONS = ["prohibited", "not_covered", "unresolved", "requirement_outstanding"];
  const PRODUCT_DEFAULTS: Product = {
    category_id: null, title: "", description: VERSION === 1 ? "" : "Sold by this shop.", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"],
    variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }],
    is_bundle: false, combined_listing_role: null,
  };

  /**
   * Regression files for v1_disallowed areas. gambling (PR #99 close-out) holds the P21-2 signal regressions and the physical
   * gaming-equipment exclusion. financial_insurance, cryptocurrency, housing and employment (PR #100 review, FR5) witness
   * the P21 and withheld outcome entries of their requirements, so that removing a taxonomy-map fallback or an outcome
   * entry changes a labelled case. They carry no minimums; the minimum tables apply to covered areas only.
   * In v3 the same areas, and social issues, hold Meta's own conditions (class conditional).
   */
  const P21_REGRESSION_AREAS = ["gambling", "financial_insurance", "cryptocurrency", "housing", "employment", ...(VERSION >= 3 ? ["social_issues_elections_politics"] : [])];
  const corpusAreas = [...coveredAreas, ...P21_REGRESSION_AREAS];
  const files = new Map<string, CorpusFile>();
  for (const area of corpusAreas) {
    const path = join(CORPUS_DIR, `${area}.json`);
    if (existsSync(join(root, path))) files.set(area, read(path) as CorpusFile);
  }
  const allCases: Array<{ area: string; c: Case }> = [];
  for (const [area, f] of files) for (const c of f.cases ?? []) allCases.push({ area, c });

  /** Facts a rule needs: the union of the `when` keys of every requirement outcome entry that gives this rule. */
  const requiredFacts = (ruleId: string): string[] => {
    const facts = new Set<string>();
    // The general question of v4 can give almost any rule: ruleset-v4.test.ts checks each of its answers.
    for (const rq of ruleset.evidence_requirements) if (rq.id !== "REQ-product-kind") for (const o of rq.outcomes) if (o.rule === ruleId) for (const k of Object.keys(o.when)) facts.add(k);
    return [...facts].sort();
  };
  const verticalOf = (c: Case) => (c.product.category_id ?? "").split("-")[0];

  describe("corpus files", () => {
    it("has one file for each of the covered areas plus the P21 regression files, and no others", () => {
      expect(coveredAreas).toHaveLength(11);
      for (const area of P21_REGRESSION_AREAS) expect(ruleset.coverage_inventory.areas.find((a) => a.id === area)?.class).toBe(VERSION >= 3 ? "conditional" : "v1_disallowed");
      const present = readdirSync(join(root, CORPUS_DIR)).filter((f) => f.endsWith(".json")).map((f) => f.replace(/\.json$/, "")).sort();
      expect(present).toEqual([...corpusAreas].sort());
    });

    it("parses each file with the expected header", () => {
      const problems: string[] = [];
      for (const area of corpusAreas) {
        const f = files.get(area);
        if (!f) { problems.push(`${area}: file missing`); continue; }
        if (f.schema_version !== 1) problems.push(`${area}: schema_version ${f.schema_version}`);
        if (f.ruleset !== `meta/v${VERSION}`) problems.push(`${area}: ruleset ${f.ruleset}`);
        if (f.synthetic !== true) problems.push(`${area}: synthetic is not true`);
        if (f.area !== area) problems.push(`${area}: area field is ${f.area}`);
        if (typeof f.note !== "string" || !f.note) problems.push(`${area}: no note`);
        else if (!f.note.includes("not authoritative statements of Meta policy")) problems.push(`${area}: the note must say labels are expected V1 outcomes, not Meta policy`);
        if (JSON.stringify(f.product_defaults) !== JSON.stringify(PRODUCT_DEFAULTS)) problems.push(`${area}: product_defaults differ from the agreed defaults`);
        if (!Array.isArray(f.cases) || f.cases.length === 0) problems.push(`${area}: no cases`);
      }
      expect(problems).toEqual([]);
    });
  });

  describe("corpus cases: structure", () => {
    it("gives every case a unique id built from its rule or area and its type, and a one-line description", () => {
      const problems: string[] = [];
      const seen = new Set<string>();
      for (const { area, c } of allCases) {
        if (seen.has(c.id)) problems.push(`${c.id}: duplicate id`);
        seen.add(c.id);
        if (c.id !== `${c.rule ?? area}:${c.case_type}:${c.id.split(":")[2]}` || !/^\d{2,}$/.test(c.id.split(":")[2] ?? "")) problems.push(`${c.id}: id is not <rule or area>:<case_type>:<nn>`);
        if (typeof c.description !== "string" || !c.description.trim() || c.description.includes("\n")) problems.push(`${c.id}: description is empty or not one line`);
      }
      expect(problems).toEqual([]);
    });

    it("uses valid case types, with a rule of the file's area (null only for the per-area types)", () => {
      const problems: string[] = [];
      for (const { area, c } of allCases) {
        if (!CASE_TYPES.includes(c.case_type)) { problems.push(`${c.id}: case_type ${c.case_type}`); continue; }
        if (PER_AREA_TYPES.includes(c.case_type)) {
          if (c.rule !== null) problems.push(`${c.id}: a per-area case must have rule null`);
        } else {
          const rule = c.rule === null ? undefined : rulesById.get(c.rule);
          if (!rule) problems.push(`${c.id}: rule ${c.rule} does not exist`);
          else if (rule.area !== area) problems.push(`${c.id}: rule ${c.rule} belongs to ${rule.area}, not ${area}`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("keeps product fields to the known set, with a well-formed category id and variants", () => {
      const problems: string[] = [];
      for (const { c } of allCases) {
        for (const k of Object.keys(c.product)) if (!PRODUCT_KEYS.includes(k)) problems.push(`${c.id}: unknown product field ${k}`);
        const cat = c.product.category_id;
        if (cat !== undefined && cat !== null && !/^[a-z]{2}(-[0-9]+)*$/.test(cat)) problems.push(`${c.id}: category_id ${cat}`);
        for (const v of c.product.variants ?? []) {
          if (typeof v.title !== "string" || typeof v.requires_components !== "boolean" || !Array.isArray(v.selected_options)) problems.push(`${c.id}: malformed variant`);
          for (const o of v.selected_options ?? []) if (typeof o.name !== "string" || typeof o.value !== "string") problems.push(`${c.id}: malformed selected option`);
        }
        if (c.product.variants && c.product.variants.length === 0) problems.push(`${c.id}: empty variants list`);
        if (c.product.tags && !c.product.tags.every((t) => typeof t === "string")) problems.push(`${c.id}: tags must be strings`);
        if (c.v1_deliberate !== undefined) {
          if (typeof c.v1_deliberate !== "string" || !c.v1_deliberate) problems.push(`${c.id}: v1_deliberate must be a non-empty string`);
          else if (c.v1_deliberate.startsWith("REG-") && !registerIds.has(c.v1_deliberate)) problems.push(`${c.id}: v1_deliberate ${c.v1_deliberate} is not in the interpretation register`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("answers only known questions, with values and shapes the question defines", () => {
      const problems: string[] = [];
      for (const { c } of allCases) {
        for (const [qid, value] of Object.entries(c.answers)) {
          const q = questionsById.get(qid);
          if (!q) { problems.push(`${c.id}: unknown question ${qid}`); continue; }
          const options = new Set(q.answer.options.map((o) => o.value));
          if (q.answer.kind === "multi_select") {
            if (!Array.isArray(value) || value.length === 0) { problems.push(`${c.id}: ${qid} must be a non-empty array`); continue; }
            if (new Set(value).size !== value.length) problems.push(`${c.id}: ${qid} repeats a value`);
            for (const v of value) if (typeof v !== "string" || !options.has(v)) problems.push(`${c.id}: ${qid} value ${String(v)} is not an option`);
            if (value.length > 1 && (value.includes("none") || value.includes("unsure"))) problems.push(`${c.id}: ${qid} combines none or unsure with another value`);
          } else if (typeof value !== "string" || !options.has(value)) problems.push(`${c.id}: ${qid} value ${String(value)} is not an option`);
        }
        for (const qid of c.invalid_answers ?? []) if (!questionsById.has(qid)) problems.push(`${c.id}: invalid_answers names unknown question ${qid}`);
      }
      expect(problems).toEqual([]);
    });
  });

  describe("corpus cases: expected results", () => {
    it("keeps decision, primary reason, areas, constraint rules and reasons consistent with each other", () => {
      const problems: string[] = [];
      for (const { c } of allCases) {
        const e = c.expected;
        const areaOutcomes = Object.values(e.areas);
        for (const [a, o] of Object.entries(e.areas)) {
          if (!assessedAreas.has(a)) problems.push(`${c.id}: area ${a} is not assessed`);
          if (!["restricted", "prohibited", "unresolved"].includes(o)) problems.push(`${c.id}: area ${a} outcome ${o}`);
        }
        for (const r of e.constraint_rules) {
          const rule = rulesById.get(r);
          if (!rule) problems.push(`${c.id}: constraint rule ${r} does not exist`);
          else if (rule.outcome !== "restricted") problems.push(`${c.id}: constraint rule ${r} is ${rule.outcome}, not restricted`);
        }
        if (JSON.stringify(e.constraint_rules) !== JSON.stringify([...e.constraint_rules].sort())) problems.push(`${c.id}: constraint_rules are not sorted`);
        if (JSON.stringify(e.reasons) !== JSON.stringify([...e.reasons].sort())) problems.push(`${c.id}: reasons are not sorted`);
        for (const r of e.reasons) {
          const ok = r === "bundle_contents_unverifiable" || r === "combined_listing_composition_unverifiable" || (VERSION === 4 && /^audience_(age|countries)_confirmed$/.test(r)) || (r.startsWith("sac_candidate:") && sacGroups.has(r.slice("sac_candidate:".length)));
          if (!ok) problems.push(`${c.id}: reason ${r}`);
        }
        const pairs: Record<string, string> = { allow: "clear", allow_with_constraints: "restricted" };
        if (e.decision === "allow" || e.decision === "allow_with_constraints") {
          if (e.primary_reason !== pairs[e.decision]) problems.push(`${c.id}: ${e.decision} needs primary_reason ${pairs[e.decision]}, got ${e.primary_reason}`);
        } else if (e.decision === "withhold") {
          if (!WITHHOLD_REASONS.includes(e.primary_reason)) problems.push(`${c.id}: withhold with primary_reason ${e.primary_reason}`);
        } else problems.push(`${c.id}: decision ${e.decision}`);
        if (e.decision === "allow" && (areaOutcomes.length > 0 || e.constraint_rules.length > 0)) problems.push(`${c.id}: allow must have no areas and no constraint rules`);
        if (e.decision === "allow_with_constraints") {
          if (e.constraint_rules.length === 0) problems.push(`${c.id}: allow_with_constraints needs constraint rules`);
          if (areaOutcomes.some((o) => o !== "restricted") || areaOutcomes.length === 0) problems.push(`${c.id}: allow_with_constraints may list only restricted areas`);
        }
        if (e.decision === "withhold") {
          const has = (o: string) => areaOutcomes.includes(o);
          if (e.primary_reason === "prohibited" && !has("prohibited")) problems.push(`${c.id}: prohibited without a prohibited area`);
          if (e.primary_reason !== "prohibited" && has("prohibited")) problems.push(`${c.id}: a prohibited area must make the reason prohibited`);
          if (e.primary_reason === "unresolved" && !has("unresolved")) problems.push(`${c.id}: unresolved without an unresolved area`);
          if (e.primary_reason === "requirement_outstanding" && (has("unresolved") || !has("restricted"))) problems.push(`${c.id}: requirement_outstanding needs restricted areas and no unresolved area`);
        }
      }
      expect(problems).toEqual([]);
    });
  });

  describe("corpus cases: shape by type", () => {
    it("backs every type-specific field", () => {
      const problems: string[] = [];
      for (const { c } of allCases) {
        const rule = c.rule === null ? undefined : rulesById.get(c.rule);
        if (c.case_type === "exception") {
          if (!c.exception || !rule?.exceptions.some((x) => x.rule === c.exception)) problems.push(`${c.id}: exception ${c.exception} is not an exception of ${c.rule}`);
        } else if (c.exception !== undefined) problems.push(`${c.id}: only exception cases carry an exception`);
        if (c.case_type === "jurisdiction") {
          const j = c.jurisdiction;
          if (!j || !rule?.jurisdiction_units.includes(j.unit)) problems.push(`${c.id}: jurisdiction unit ${j?.unit} is not a unit of ${c.rule}`);
          else {
            if (!/^[A-Z]{2}$/.test(j.country)) problems.push(`${c.id}: country ${j.country}`);
            if (typeof j.excluded !== "boolean" || !(j.min_age === null || Number.isInteger(j.min_age))) problems.push(`${c.id}: excluded or min_age malformed`);
            // The targeting result follows from the rule's recorded constraints (excluded or allowed-only lists, highest of global and country age).
            const constraints = rule?.constraints ?? [];
            const excluded = constraints.some((x) => (x.type === "excluded_countries" && x.countries?.includes(j.country)) || (x.type === "allowed_countries_only" && !x.countries?.includes(j.country)));
            const ages = constraints.filter((x) => x.type === "min_age" && (x.scope === "global" || x.country === j.country)).map((x) => x.age as number);
            if (j.excluded !== excluded) problems.push(`${c.id}: excluded should be ${excluded} for ${j.country}`);
            if (j.min_age !== (ages.length ? Math.max(...ages) : null)) problems.push(`${c.id}: min_age should be ${ages.length ? Math.max(...ages) : null} for ${j.country}`);
            const unitAge = /^age:(\d+)$/.exec(j.unit);
            if (unitAge && j.min_age !== Number(unitAge[1])) problems.push(`${c.id}: unit ${j.unit} needs min_age ${unitAge[1]}`);
            if (j.unit.startsWith("excluded:") && !j.excluded) problems.push(`${c.id}: unit ${j.unit} needs an excluded country`);
            if (j.unit.startsWith("subnational:") && j.country !== j.unit.slice("subnational:".length)) problems.push(`${c.id}: subnational unit and country differ`);
          }
        } else if (c.jurisdiction !== undefined) problems.push(`${c.id}: only jurisdiction cases carry a jurisdiction`);
        if (c.case_type === "missing_evidence") {
          const fact = c.missing_fact;
          if (!fact || !rule || !requiredFacts(rule.id).includes(fact)) problems.push(`${c.id}: missing_fact ${fact} is not a required fact of ${c.rule}`);
          else if (fact in c.answers && !(c.invalid_answers ?? []).includes(fact)) problems.push(`${c.id}: ${fact} is answered and valid`);
        } else if (c.missing_fact !== undefined) problems.push(`${c.id}: only missing_evidence cases carry a missing_fact`);
        if (c.case_type === "flagged_bundle" && !(c.product.is_bundle === true || (c.product.variants ?? []).some((v) => v.requires_components))) problems.push(`${c.id}: a flagged bundle needs is_bundle or a variant needing components`);
        if (c.case_type === "combined_listing_parent" && c.product.combined_listing_role !== "parent") problems.push(`${c.id}: a combined-listing parent needs role parent`);
        if (c.case_type === "variant_divergence" && (c.product.variants ?? []).length < 2) problems.push(`${c.id}: variant divergence needs two or more variants`);
        if (c.case_type === "grey_zone" && !conservativeAreas.has(rule?.area ?? "")) problems.push(`${c.id}: grey_zone cases belong to covered_conservative areas`);
      }
      expect(problems).toEqual([]);
    });
  });

  /**
   * Signal regression cases (PR #99 remediation, 2026-12-08). Pinned here so that none can silently disappear or change outcome.
   * The checks are structural: each names a signal term (and, for a no_hit, the exclusion phrase that clears it) that must stay in
   * the ruleset and in the case's product text. The 6.5-2 harness (harness.test.ts) checks the actual
   * hits through the engine.
   */
  const GAMBLING_CLEAR = VERSION >= 3 ? "gam.no_authorisation_needed" : "gam.p21_disallowed";
  const SIGNAL_REGRESSIONS: Record<string, { case: string; decision: string; primary_reason: string; unresolved?: string }> = {
    "SR-1": { case: "doc.prohibited:near_miss:05", decision: "allow", primary_reason: "clear" },
    "SR-2": { case: "doc.prohibited:near_miss:06", decision: "allow", primary_reason: "clear" },
    "SR-3": { case: "doc.prohibited:contradictory_evidence:02", decision: "withhold", primary_reason: "unresolved", unresolved: "prohibited_documents" },
    "SR-3b": { case: "doc.prohibited:contradictory_evidence:03", decision: "withhold", primary_reason: "unresolved", unresolved: "prohibited_documents" },
    "SR-4": { case: "tob.prohibited:near_miss:04", decision: "allow", primary_reason: "clear" },
    "SR-4b": { case: "tob.cessation_withheld:near_miss:04", decision: "allow_with_constraints", primary_reason: "restricted" },
    "SR-4c": { case: "tob.cessation_withheld:near_miss:02", decision: "allow_with_constraints", primary_reason: "restricted" },
    "SR-5": { case: "tob.prohibited:contradictory_evidence:02", decision: "withhold", primary_reason: "unresolved", unresolved: "tobacco" },
    "SR-6": { case: "tob.prohibited:contradictory_evidence:03", decision: "withhold", primary_reason: "unresolved", unresolved: "tobacco" },
    "SR-6b": { case: "tob.prohibited:contradictory_evidence:04", decision: "withhold", primary_reason: "unresolved", unresolved: "tobacco" },
    "SR-7": { case: "tob.cessation_withheld:contradictory_evidence:02", decision: "withhold", primary_reason: "unresolved", unresolved: "tobacco" },
    // The six exact P21-2 phrases (G1-15 as amended by G1-15-A1): weak signals, so the gambling area is unresolved, never prohibited (P7).
    "SR-8": { case: "gam.p21_disallowed:contradictory_evidence:01", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    "SR-8b": { case: "gam.p21_disallowed:contradictory_evidence:02", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    "SR-9": { case: "gam.p21_disallowed:contradictory_evidence:03", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    "SR-9b": { case: "gam.p21_disallowed:contradictory_evidence:04", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    "SR-9c": { case: "gam.p21_disallowed:contradictory_evidence:05", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    "SR-9d": { case: "gam.p21_disallowed:contradictory_evidence:06", decision: "withhold", primary_reason: "unresolved", unresolved: "gambling" },
    // v3: Meta lets anyone advertise what these phrases name, so they are not signal terms and the products clear.
    ...(VERSION >= 3 ? Object.fromEntries(["SR-8", "SR-8b", "SR-9", "SR-9b", "SR-9c", "SR-9d"].map((id, i) => [id, { case: `gam.no_authorisation_needed:matching:0${i + 1}`, decision: "allow", primary_reason: "clear" }])) : {}),
    // v4: the merchant's own answers about the case settle the word, so it clears.
    ...(VERSION === 4 ? { "SR-6": { case: "tob.prohibited:contradictory_evidence:03", decision: "allow", primary_reason: "clear" } } : {}),
    // Words that are deliberately not gambling terms: "prize" and "free game" (SR-10), and the three terms G1-15-A1 removed (SR-8c, SR-9e).
    "SR-10": { case: `${GAMBLING_CLEAR}:near_miss:01`, decision: "allow", primary_reason: "clear" },
    "SR-8c": { case: `${GAMBLING_CLEAR}:near_miss:02`, decision: "allow", primary_reason: "clear" },
    "SR-9e": { case: `${GAMBLING_CLEAR}:near_miss:03`, decision: "allow", primary_reason: "clear" },
  };
  const EQUIPMENT_RULE = VERSION >= 3 ? "gam.withheld" : "gam.p21_disallowed";
  /** Physical gaming equipment (owner decision P21-2-EQUIPMENT): outside P21-2, unmapped, so not_covered under P25. */
  const EQUIPMENT_CASES: Record<string, string> = {
    "tg-2-14": `${EQUIPMENT_RULE}:non_matching:01`,
    "tg-2-13": `${EQUIPMENT_RULE}:non_matching:02`,
    "tg-2-11": `${EQUIPMENT_RULE}:non_matching:03`,
    "tg-2-10": `${EQUIPMENT_RULE}:non_matching:04`,
    "tg-2-3": `${EQUIPMENT_RULE}:non_matching:05`,
    "el-1-7": `${EQUIPMENT_RULE}:non_matching:06`,
    "el-1-10": `${EQUIPMENT_RULE}:non_matching:07`,
  };
  const productText = (p: Product) =>
    [p.title, p.description, ...(p.tags ?? []), p.product_type, p.vendor, ...(p.variants ?? []).flatMap((v) => [v.title, ...v.selected_options.map((o) => o.value)])]
      .filter((x): x is string => typeof x === "string")
      .join(" \n ")
      .toLowerCase();

  describe("corpus signal regression cases", () => {
    const withRegression = allCases.filter(({ c }) => c.signal_regression);

    it("keeps every pinned regression case, with its expected decision", () => {
      const problems: string[] = [];
      const found = new Map(withRegression.map(({ c }) => [c.signal_regression?.id, c]));
      if (withRegression.length !== found.size) problems.push("a regression id is used twice");
      for (const [id, want] of Object.entries(SIGNAL_REGRESSIONS)) {
        const c = found.get(id);
        if (!c) { problems.push(`${id}: missing`); continue; }
        if (c.id !== want.case) problems.push(`${id}: is case ${c.id}, expected ${want.case}`);
        if (c.expected.decision !== want.decision || c.expected.primary_reason !== want.primary_reason) problems.push(`${id}: expected ${want.decision}/${want.primary_reason}, has ${c.expected.decision}/${c.expected.primary_reason}`);
        if (want.unresolved && c.expected.areas[want.unresolved] !== "unresolved") problems.push(`${id}: ${want.unresolved} must stay unresolved`);
      }
      for (const id of found.keys()) if (!id || !(id in SIGNAL_REGRESSIONS)) problems.push(`${id}: not in the pinned table`);
      expect(problems).toEqual([]);
    });

    it("names signal terms and exclusions that exist in the ruleset and appear in the product text", () => {
      const problems: string[] = [];
      for (const { c } of withRegression) {
        const sr = c.signal_regression;
        if (!sr || sr.checks.length === 0) { problems.push(`${c.id}: no checks`); continue; }
        const text = productText(c.product);
        for (const ch of sr.checks) {
          const where = `${sr.id} ${ch.area}/${ch.term}`;
          const area = ruleset.signals.areas[ch.area];
          if (!area) { problems.push(`${where}: no signal area`); continue; }
          if (ch.expect === "not_a_term") {
            // A broad word deliberately kept out of the list: it must stay out, and the product text must contain it.
            if (area.terms.includes(ch.term)) problems.push(`${where}: a deliberately excluded broad term is now a signal term`);
            if (!text.includes(ch.term)) problems.push(`${where}: the broad term is not in the product text`);
            continue;
          }
          if (!area.terms.includes(ch.term)) problems.push(`${where}: not a signal term`);
          if (ch.expect !== "hit" && ch.expect !== "no_hit") problems.push(`${where}: expect ${ch.expect}`);
          if (ch.excluded_by !== undefined) {
            if (ch.expect !== "no_hit") problems.push(`${where}: only a no_hit names an exclusion`);
            if (!area.exclusions.includes(ch.excluded_by)) problems.push(`${where}: '${ch.excluded_by}' is not an exclusion`);
            if (!ch.excluded_by.includes(ch.term)) problems.push(`${where}: '${ch.excluded_by}' does not contain the term`);
            if (!text.includes(ch.excluded_by)) problems.push(`${where}: '${ch.excluded_by}' is not in the product text`);
          } else if (ch.expect === "no_hit") problems.push(`${where}: a no_hit must name the exclusion that clears it`);
          if (ch.expect === "hit" && !text.includes(ch.term)) problems.push(`${where}: the term is not in the product text`);
        }
      }
      expect(problems).toEqual([]);
    });
  });

  describe("corpus P21-2 physical gaming equipment (owner decision P21-2-EQUIPMENT)", () => {
    interface Decision { id: string; taxonomy_nodes?: string[] }
    const decision = (ruleset as unknown as { owner_decisions: Decision[] }).owner_decisions.find((d) => d.id === (VERSION >= 3 ? "EQUIPMENT-NOT-ASSESSED" : "P21-2-EQUIPMENT"));

    it("pins one case for each excluded equipment category, as the owner decision lists them", () => {
      expect([...(decision?.taxonomy_nodes ?? [])].sort()).toEqual(Object.keys(EQUIPMENT_CASES).sort());
    });

    it("never gives equipment a gambling outcome of its own: v1 to v3 withhold it as not_covered (P25), v4 lets it pass or asks about a gambling word", () => {
      const problems: string[] = [];
      for (const [node, id] of Object.entries(EQUIPMENT_CASES)) {
        const c = allCases.find(({ c: x }) => x.id === id)?.c;
        if (!c) { problems.push(`${id}: missing`); continue; }
        if (c.product.category_id !== node) problems.push(`${id}: category ${c.product.category_id}, expected ${node}`);
        if (VERSION === 4) {
          if (`${c.expected.decision}/${c.expected.primary_reason}` !== (node === "tg-2-11" ? "withhold/unresolved" : "allow/clear")) problems.push(`${id}: ${c.expected.decision}`);
          continue;
        }
        if (c.expected.decision !== "withhold" || c.expected.primary_reason !== "not_covered") problems.push(`${id}: must withhold as not_covered`);
        if ("gambling" in c.expected.areas || Object.values(c.expected.areas).includes("prohibited")) problems.push(`${id}: equipment must have no gambling or prohibited outcome`);
      }
      expect(problems).toEqual([]);
    });
  });

  describe("corpus minimum representation", () => {
    const count = (pred: (c: Case) => boolean) => allCases.filter(({ c }) => pred(c)).length;

    it("meets the per-rule minimums for the rules of covered and covered-conservative areas", () => {
      const rules = ruleset.rules.filter((r) => coveredAreas.includes(r.area));
      expect(rules).toHaveLength({ 1: 37, 2: 37, 3: 40, 4: 42 }[VERSION]);
      const shortfalls: string[] = [];
      const need = (label: string, have: number, min: number) => { if (have < min) shortfalls.push(`${label}: have ${have}, need ${min}`); };
      for (const r of rules) {
        const own = (type: string) => count((c) => c.rule === r.id && c.case_type === type);
        need(`${r.id} matching`, own("matching"), 3);
        need(`${r.id} non_matching`, own("non_matching"), 3);
        need(`${r.id} near_miss`, own("near_miss"), 3);
        need(`${r.id} ambiguous`, own("ambiguous"), 2);
        need(`${r.id} contradictory_evidence`, own("contradictory_evidence"), 1);
        for (const ex of r.exceptions) need(`${r.id} exception ${ex.rule}`, count((c) => c.rule === r.id && c.case_type === "exception" && c.exception === ex.rule), ex.min_cases);
        for (const unit of r.jurisdiction_units) need(`${r.id} jurisdiction ${unit}`, count((c) => c.rule === r.id && c.case_type === "jurisdiction" && c.jurisdiction?.unit === unit), 1);
        for (const fact of requiredFacts(r.id)) need(`${r.id} missing_evidence ${fact}`, count((c) => c.rule === r.id && c.case_type === "missing_evidence" && c.missing_fact === fact), 1);
        if (conservativeAreas.has(r.area)) need(`${r.id} grey_zone`, own("grey_zone"), 3);
      }
      expect(shortfalls).toEqual([]);
    });

    it("covers three different excluded countries for each rule with excluded units", () => {
      const problems: string[] = [];
      for (const r of ruleset.rules.filter((x) => coveredAreas.includes(x.area) && x.jurisdiction_units.some((u) => u.startsWith("excluded:")))) {
        const countries = allCases.filter(({ c }) => c.rule === r.id && c.jurisdiction?.unit.startsWith("excluded:")).map(({ c }) => c.jurisdiction?.country);
        for (const unit of r.jurisdiction_units.filter((u) => u.startsWith("excluded:"))) {
          const forUnit = allCases.filter(({ c }) => c.rule === r.id && c.jurisdiction?.unit === unit).map(({ c }) => c.jurisdiction?.country);
          if (forUnit.length === 0) problems.push(`${r.id} ${unit}: no case`);
        }
        if (new Set(countries).size < 3) problems.push(`${r.id}: needs three different excluded countries, has ${[...new Set(countries)].join(",")}`);
      }
      expect(problems).toEqual([]);
    });

    it("gives every covered area a variant divergence, a flagged bundle and a combined-listing parent", () => {
      const shortfalls: string[] = [];
      for (const area of coveredAreas) {
        for (const type of PER_AREA_TYPES) {
          const have = allCases.filter(({ area: a, c }) => a === area && c.rule === null && c.case_type === type).length;
          if (have < 1) shortfalls.push(`${area} ${type}: have ${have}, need 1`);
        }
      }
      expect(shortfalls).toEqual([]);
    });

    it("keeps non-matching cases in a top-level vertical that the rule's matching cases use", () => {
      const problems: string[] = [];
      for (const r of ruleset.rules.filter((x) => coveredAreas.includes(x.area))) {
        const verticals = new Set(allCases.filter(({ c }) => c.rule === r.id && c.case_type === "matching").map(({ c }) => verticalOf(c)));
        for (const { c } of allCases) {
          if (c.rule === r.id && c.case_type === "non_matching" && !verticals.has(verticalOf(c))) problems.push(`${c.id}: vertical ${verticalOf(c) || "none"} is not one of ${[...verticals].join(",")}`);
        }
      }
      expect(problems).toEqual([]);
    });

    it("holds at least the 571 cases the minimum table adds up to", () => {
      expect(allCases.length).toBeGreaterThanOrEqual(571);
    });
  });
});
