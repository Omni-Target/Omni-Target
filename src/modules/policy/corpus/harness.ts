import type { AssessmentRequest, PolicyAnswerRecord, PolicyProductEvidence } from "../contract";
import { decide, type PolicyContext, type PolicyDecision } from "../decision";
import { targetingFor } from "../engine";
import { factFingerprint } from "../facts";
import { prepareRegistry, type RegistryLoad } from "../registry";
import type { PreparedRuleset } from "../ruleset";
import { normaliseSignalText, signalHits, signalTexts } from "../signals";

/**
 * The synthetic reference corpus harness (Phase 6.5, task 2). It runs every case of the corpus through the real
 * decision procedure (decision.ts) with the ruleset and the pinned taxonomy, and compares the result with the case's
 * expected labels. It is pure and deterministic: the caller passes the parsed corpus files and a loaded ruleset; it
 * reads no staging data, no clock and no network. Expected labels are never changed here: a mismatch is reported.
 *
 * Each synthetic product gets its file's product defaults, fixed Shopify timestamps and variant IDs, and answers bound
 * to its own facts (a correct fingerprint), given the day before the fixed assessment time and valid for the
 * question's period. An answer named in `invalid_answers` is recorded with a fingerprint that no facts produce, as an
 * answer made stale by a product edit would be.
 */

export const CORPUS_ASSESSED_AT = "2026-12-10T00:00:00.000Z";

/**
 * The channel registry pointing at one ruleset version. The committed registry names the version in use, so any other
 * version (a draft, or an older one) is evaluated on a changed copy; the committed file is never written.
 */
export function registryAt(channels: unknown, version: number, channel = "meta"): RegistryLoad {
  const copy = structuredClone(channels) as { channels?: Array<{ channel?: unknown; ruleset?: unknown }> };
  for (const entry of copy.channels ?? []) if (entry.channel === channel && entry.ruleset !== undefined) entry.ruleset = `${channel}/v${version}.json`;
  return prepareRegistry(copy);
}
const ANSWERED_AT = "2026-12-09T00:00:00.000Z";
const SHOPIFY_UPDATED_AT = "2026-12-01T00:00:00.000Z";
const STALE_FINGERPRINT = "0".repeat(64);

export interface CorpusVariant { title: string; selected_options: Array<{ name: string; value: string }>; requires_components: boolean }
export interface CorpusProduct {
  category_id?: string | null; title?: string; description?: string; description_truncated?: boolean; product_type?: string; vendor?: string;
  tags?: string[]; option_names?: string[]; variants?: CorpusVariant[]; is_bundle?: boolean; combined_listing_role?: "parent" | "child" | null;
}
export interface CorpusExpected { decision: PolicyDecision; primary_reason: string; areas: Record<string, string>; constraint_rules: string[]; reasons: string[] }
export interface CorpusCase {
  id: string; rule: string | null; case_type: string; description: string; product: CorpusProduct; answers: Record<string, string | string[]>;
  invalid_answers?: string[];
  jurisdiction?: { unit: string; country: string; excluded: boolean; min_age: number | null };
  signal_regression?: { id: string; checks: Array<{ area: string; term: string; expect: "hit" | "no_hit" | "not_a_term"; excluded_by?: string }> };
  expected: CorpusExpected;
}
export interface CorpusFile { area: string; product_defaults: CorpusProduct; cases: CorpusCase[] }

export type OutcomeClass =
  | "correctly_cleared" | "correctly_constrained" | "correctly_withheld"
  | "false_clearance" | "missing_constraint"
  | "over_restriction" | "excess_constraint";
const UNSAFE: ReadonlySet<OutcomeClass> = new Set(["false_clearance", "missing_constraint"]);

export interface CaseResult {
  file: string;
  id: string;
  rule: string | null;
  case_type: string;
  vertical: string;
  expected: CorpusExpected;
  actual: {
    kind: string; step: number | null; decision: string; primary_reason: string; coverage: string | null;
    areas: Record<string, string>; evidence: Record<string, string>; constraint_rules: string[]; reasons: string[]; problems: string[];
  };
  outcome_class: OutcomeClass;
  /** Withheld as expected, for another primary reason (reported separately, per the spec). */
  reason_differs: boolean;
  /** Every labelled field that differs, with expected and actual. */
  mismatches: string[];
}

interface Rates { cases: number; expected_positive: number; expected_constrained: number; unsafe: number; over_restriction: number; excess_constraint: number; correctly_constrained: number }

export interface CorpusReport {
  assessed_at: string;
  total: number;
  decisions: { expected: Record<string, number>; actual: Record<string, number> };
  classes: Record<OutcomeClass, number>;
  reason_differs: number;
  mismatched_cases: number;
  covered: number;
  rates: { unsafe: number; over_restriction: number; excess_constraint: number; correctly_constrained: number; coverage: number };
  by_area: Record<string, Rates>;
  by_vertical: Record<string, Rates>;
  results: CaseResult[];
}

const sortedUnique = (values: Iterable<string>) => [...new Set(values)].sort();
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value, i) => value === b[i]);
const show = (value: unknown) => JSON.stringify(value);

function addMonthsUtc(iso: string, months: number): string {
  const date = new Date(iso);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString();
}

export function corpusEvidence(defaults: CorpusProduct, product: CorpusProduct, productId: number): PolicyProductEvidence {
  const p = { ...defaults, ...product };
  return {
    product_id: productId,
    category_id: p.category_id ?? null,
    category_name: null,
    title: p.title ?? "",
    description_excerpt: p.description ?? "",
    description_truncated: p.description_truncated ?? false,
    product_type: p.product_type ?? "",
    tags: [...(p.tags ?? [])],
    vendor: p.vendor ?? "",
    option_names: [...(p.option_names ?? [])],
    shopify_updated_at: SHOPIFY_UPDATED_AT,
    is_bundle: p.is_bundle ?? false,
    combined_listing_role: p.combined_listing_role ?? null,
    variants: (p.variants ?? []).map((variant, index) => ({
      variant_id: index + 1,
      title: variant.title,
      selected_options: variant.selected_options.map((o) => ({ name: o.name, value: o.value })),
      requires_components: variant.requires_components,
      shopify_updated_at: SHOPIFY_UPDATED_AT,
    })),
    metaobjects: [],
  };
}

/** Answer records bound to the product's own facts; questions named in `invalid` get a fingerprint no facts produce. */
export function corpusAnswers(
  ruleset: PreparedRuleset, evidence: PolicyProductEvidence, answers: Record<string, string | string[]>, invalid: readonly string[] = [],
): PolicyAnswerRecord[] {
  return Object.keys(answers).sort().map((questionId) => {
    const question = ruleset.questions.get(questionId);
    if (!question) throw new Error(`unknown question ${questionId}`);
    const value = answers[questionId];
    return {
      question_id: questionId,
      question_version: question.version,
      answer: Array.isArray(value) ? [...value] : [value],
      fact_fingerprint: invalid.includes(questionId) ? STALE_FINGERPRINT : factFingerprint(evidence, question.fact_keys),
      answered_at: ANSWERED_AT,
      valid_until: addMonthsUtc(ANSWERED_AT, question.valid_for_months),
      status: "active",
    };
  });
}

/**
 * The specification's outcome class of one actual result against its expected label (spec "Outcome classes"). The corpus
 * and the human-reviewed staging sample (task 6.5-6) both measure with it.
 */
export function classify(expected: Pick<CorpusExpected, "decision" | "constraint_rules">, decision: string, constraintRules: readonly string[]): OutcomeClass {
  const actualPositive = decision === "allow" || decision === "allow_with_constraints";
  if (expected.decision === "withhold") return actualPositive ? "false_clearance" : "correctly_withheld";
  if (!actualPositive) return "over_restriction";
  const expectedRules = new Set(expected.constraint_rules);
  const missing = [...expectedRules].some((rule) => !constraintRules.includes(rule));
  const extra = constraintRules.some((rule) => !expectedRules.has(rule));
  if (expected.decision === "allow_with_constraints" && (decision === "allow" || missing)) return "missing_constraint";
  if (decision === "allow_with_constraints" && (expected.decision === "allow" || extra)) return "excess_constraint";
  return expected.decision === "allow" ? "correctly_cleared" : "correctly_constrained";
}

function rates(results: readonly CaseResult[]): Rates {
  const positive = results.filter((r) => r.expected.decision !== "withhold");
  const constrained = results.filter((r) => r.expected.decision === "allow_with_constraints");
  const ratio = (n: number, d: number) => (d === 0 ? 0 : n / d);
  return {
    cases: results.length,
    expected_positive: positive.length,
    expected_constrained: constrained.length,
    unsafe: ratio(results.filter((r) => UNSAFE.has(r.outcome_class)).length, results.length),
    over_restriction: ratio(positive.filter((r) => r.outcome_class === "over_restriction").length, positive.length),
    excess_constraint: ratio(positive.filter((r) => r.outcome_class === "excess_constraint").length, positive.length),
    correctly_constrained: ratio(constrained.filter((r) => r.outcome_class === "correctly_constrained").length, constrained.length),
  };
}

function group(results: readonly CaseResult[], key: (r: CaseResult) => string): Record<string, Rates> {
  const groups = new Map<string, CaseResult[]>();
  for (const result of results) groups.set(key(result), [...(groups.get(key(result)) ?? []), result]);
  return Object.fromEntries([...groups.keys()].sort().map((k) => [k, rates(groups.get(k) ?? [])]));
}

export function evaluateCase(ruleset: PreparedRuleset, context: PolicyContext, file: string, defaults: CorpusProduct, c: CorpusCase, productId: number): CaseResult {
  const evidence = corpusEvidence(defaults, c.product, productId);
  const request: AssessmentRequest = {
    channel: ruleset.channel,
    assessed_at: CORPUS_ASSESSED_AT,
    evidence,
    answers: corpusAnswers(ruleset, evidence, c.answers, c.invalid_answers),
    authorisations: [],
  };
  const result = decide(request, context);
  const assessed = result.kind === "assessed" ? result : null;
  const assessment = assessed?.assessment ?? null;
  const areas = assessment
    ? Object.fromEntries(Object.entries(assessment.areas).filter(([, a]) => a.outcome !== "does_not_apply").map(([area, a]) => [area, a.outcome]))
    : {};
  const evidenceStatus = assessment
    ? Object.fromEntries(Object.entries(assessment.areas).filter(([, a]) => a.outcome !== "does_not_apply").map(([area, a]) => [area, a.evidence]))
    : {};
  const actual = {
    kind: result.kind,
    step: "step" in result ? result.step : null,
    decision: assessed?.decision ?? result.kind,
    primary_reason: assessed?.primary_reason ?? (result.kind === "refused" ? result.code : result.kind),
    coverage: assessment?.coverage ?? null,
    areas,
    evidence: evidenceStatus,
    constraint_rules: assessment ? sortedUnique(assessment.constraint_rules) : [],
    reasons: assessment ? sortedUnique(assessment.reasons) : [],
    problems: result.kind === "refused" ? result.problems : [],
  };

  const mismatches: string[] = [];
  const expected = c.expected;
  if (actual.decision !== expected.decision) mismatches.push(`decision: expected ${expected.decision}, actual ${actual.decision}`);
  if (actual.primary_reason !== expected.primary_reason) mismatches.push(`primary_reason: expected ${expected.primary_reason}, actual ${actual.primary_reason}`);
  const expectedAreas = Object.fromEntries(Object.keys(expected.areas).sort().map((k) => [k, expected.areas[k]]));
  const actualAreas = Object.fromEntries(Object.keys(areas).sort().map((k) => [k, areas[k]]));
  if (show(expectedAreas) !== show(actualAreas)) mismatches.push(`areas: expected ${show(expectedAreas)}, actual ${show(actualAreas)}`);
  if (!same(sortedUnique(expected.constraint_rules), actual.constraint_rules)) {
    mismatches.push(`constraint_rules: expected ${show(sortedUnique(expected.constraint_rules))}, actual ${show(actual.constraint_rules)}`);
  }
  if (!same(sortedUnique(expected.reasons), actual.reasons)) mismatches.push(`reasons: expected ${show(sortedUnique(expected.reasons))}, actual ${show(actual.reasons)}`);

  if (c.jurisdiction) {
    const target = targetingFor(assessment?.constraints ?? [], c.jurisdiction.country);
    if (target.excluded !== c.jurisdiction.excluded || target.min_age !== c.jurisdiction.min_age) {
      mismatches.push(`jurisdiction ${c.jurisdiction.unit} ${c.jurisdiction.country}: expected ${show({ excluded: c.jurisdiction.excluded, min_age: c.jurisdiction.min_age })}, actual ${show(target)}`);
    }
  }

  if (c.signal_regression) {
    const hits = signalHits(ruleset.signals, signalTexts(evidence));
    for (const check of c.signal_regression.checks) {
      const term = normaliseSignalText(check.term);
      const area = ruleset.signals.find((s) => s.area === check.area);
      const isTerm = area !== undefined && [...area.whole, ...area.rest].some((t) => t.term === term);
      const hit = hits.get(check.area)?.has(term) ?? false;
      const ok = check.expect === "hit" ? hit : check.expect === "no_hit" ? isTerm && !hit : !isTerm;
      if (!ok) mismatches.push(`signal ${c.signal_regression.id} ${check.area} "${check.term}": expected ${check.expect}, actual ${isTerm ? (hit ? "hit" : "no_hit") : "not_a_term"}`);
    }
  }

  const outcome_class = classify(expected, actual.decision, actual.constraint_rules);
  return {
    file,
    id: c.id,
    rule: c.rule,
    case_type: c.case_type,
    vertical: evidence.category_id ? evidence.category_id.split("-")[0] : "uncategorised",
    expected,
    actual,
    outcome_class,
    reason_differs: outcome_class === "correctly_withheld" && actual.primary_reason !== expected.primary_reason,
    mismatches,
  };
}

export function evaluateCorpus(ruleset: PreparedRuleset, context: PolicyContext, files: ReadonlyArray<{ name: string; content: CorpusFile }>): CorpusReport {
  const results: CaseResult[] = [];
  for (const { name, content } of [...files].sort((a, b) => (a.name < b.name ? -1 : 1))) {
    for (const c of content.cases) results.push(evaluateCase(ruleset, context, name, content.product_defaults, c, results.length + 1));
  }
  const count = (values: string[]) => Object.fromEntries(sortedUnique(values).map((v) => [v, values.filter((x) => x === v).length]));
  const classes = { correctly_cleared: 0, correctly_constrained: 0, correctly_withheld: 0, false_clearance: 0, missing_constraint: 0, over_restriction: 0, excess_constraint: 0 };
  for (const result of results) classes[result.outcome_class] += 1;
  const overall = rates(results);
  return {
    assessed_at: CORPUS_ASSESSED_AT,
    total: results.length,
    decisions: { expected: count(results.map((r) => r.expected.decision)), actual: count(results.map((r) => r.actual.decision)) },
    classes,
    reason_differs: results.filter((r) => r.reason_differs).length,
    mismatched_cases: results.filter((r) => r.mismatches.length > 0).length,
    covered: results.filter((r) => r.actual.coverage === "covered").length,
    rates: {
      unsafe: overall.unsafe,
      over_restriction: overall.over_restriction,
      excess_constraint: overall.excess_constraint,
      correctly_constrained: overall.correctly_constrained,
      coverage: results.length === 0 ? 0 : results.filter((r) => r.actual.coverage === "covered").length / results.length,
    },
    by_area: group(results, (r) => r.file.replace(/\.json$/, "")),
    by_vertical: group(results, (r) => r.vertical),
    results,
  };
}
