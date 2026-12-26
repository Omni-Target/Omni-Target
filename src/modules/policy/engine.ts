import type { AnswerSnapshot } from "./answers";
import { authorisationStatus } from "./authorisations";
import type {
  AnswerUse, AreaAssessment, AreaOutcome, EvidenceStatus, OutstandingRequirement, PolicyAssessment, PolicyAuthorisationRecord, PolicyProductEvidence,
  RecordedConstraint,
} from "./contract";
import { factFingerprint, KNOWN_FACT_KEYS } from "./facts";
import { isKnownConstraintType, type PreparedRuleset, type ResolutionDef, type RuleDef } from "./ruleset";
import { signalHits, signalTexts } from "./signals";

/**
 * Area outcomes (Phase 6.5, task 2). Pure: it reads only the prepared ruleset and this product's own evidence, answers
 * and authorisation records, and the assessment time it is given. It implements the ruleset's `evaluation` section:
 *  - Each assessed area is resolved by the deepest map entry on the category's path that names it. No entry: the area
 *    is unmapped and the product not_covered. A category that is null, not in the snapshot or archived is not_covered,
 *    and no area is computed for it.
 *  - Components: excluded (does_not_apply), grey_zone (unresolved, undefined_term), match (the rule's outcome) and each
 *    evidence requirement. The area takes the most restrictive (prohibited > unresolved > restricted > does_not_apply).
 *  - A requirement: every outcome entry for the area whose conditions hold applies. A primary question that is
 *    unanswered, invalid or 'unsure' adds an unresolved (missing) component; it never suppresses an entry that holds on
 *    its own (a listed species is prohibited whoever sells it). The most restrictive component wins, and every applied
 *    rule is kept; with no component: does_not_apply. This follows the PR #100 review (finding 1) and REQ-live-animal's
 *    note ("either prohibition applies on its own"). The ruleset's `evaluation.requirement` states these semantics in
 *    the wording the product owner approved on 2026-12-11.
 *  - A signal hit makes an area that would resolve to does_not_apply unresolved (contradictory), unless every hit term
 *    is expected by a rule that cleared the area. It never clears or softens an outcome.
 *  - Variants: the category and answers cover every variant, and signals read every variant's text, so each area is
 *    the most restrictive across the product and its variants.
 *  - A flagged bundle or a combined-listing parent: every covered area that is not prohibited becomes unresolved.
 *  - A requirement listed under `requirements_when_signalled` (ruleset v2) is evaluated only when there is a reason to
 *    ask: a signal word for the area or one of the requirement's own words in the product's text, no description to
 *    read, or an answer given before, valid or not (an answer that expired must not clear anything). Otherwise it adds nothing and its questions are not asked.
 *    One listed under `requirements_on_signal` (ruleset v3) is the same, except that a missing description is no reason
 *    to ask: the category itself says the area does not apply, and only the listing's own words can suggest otherwise.
 *  - Known restrictions are kept: every applied restricted rule's constraints are recorded whatever the area's final
 *    outcome, and every special ad category candidate is recorded as a reason whatever the decision.
 */

export const RESTRICTIVENESS: Readonly<Record<AreaOutcome, number>> = Object.freeze({ does_not_apply: 0, restricted: 1, unresolved: 2, prohibited: 3 });

const COVERED_CLASSES = new Set(["covered", "covered_conservative"]);

interface Component {
  outcome: AreaOutcome;
  evidence: EvidenceStatus;
  rules: string[];
}

export interface EngineInput {
  evidence: PolicyProductEvidence;
  answers: AnswerSnapshot;
  authorisations: readonly PolicyAuthorisationRecord[];
  /** Milliseconds since the epoch: the assessment time, supplied by the caller. */
  assessedAt: number;
}

const defaultEvidence = (outcome: AreaOutcome): EvidenceStatus => (outcome === "unresolved" ? "missing" : "sufficient");

function rule(ruleset: PreparedRuleset, id: string): RuleDef {
  const found = ruleset.rules.get(id);
  if (!found) throw new Error(`rule ${id} is not in the ruleset`);
  return found;
}

/** The most restrictive component; on a tie the first listed keeps its evidence status. */
function mostRestrictive(components: readonly Component[]): Component {
  let best = components[0];
  for (const component of components) if (RESTRICTIVENESS[component.outcome] > RESTRICTIVENESS[best.outcome]) best = component;
  return best;
}

function evaluateRequirement(ruleset: PreparedRuleset, requirementId: string, area: string, answers: AnswerSnapshot): Component {
  const requirement = ruleset.requirements.get(requirementId);
  if (!requirement) throw new Error(`requirement ${requirementId} is not in the ruleset`);
  const components: Component[] = [];
  // An unanswered, invalid or unsure primary question leaves the requirement unresolved. It is one component among the
  // others: an outcome entry whose own conditions hold (one that does not depend on the primary answer, such as a listed
  // species) still applies, so an independently established prohibition or restriction is never suppressed.
  const primary = answers.values.get(requirement.primary);
  if (primary === undefined || primary.includes("unsure")) components.push({ outcome: "unresolved", evidence: "missing", rules: [] });

  const applies = (when: (typeof requirement.outcomes)[number]["when"]) =>
    when.every(([question, allowed]) => {
      const answer = answers.values.get(question);
      return answer === undefined ? allowed.includes(null) : answer.some((value) => allowed.includes(value));
    });
  for (const entry of requirement.outcomes) {
    if (!entry.areas.includes(area) || !applies(entry.when)) continue;
    const outcome = entry.rule !== null ? rule(ruleset, entry.rule).outcome : (entry.outcome as AreaOutcome);
    components.push({ outcome, evidence: entry.evidence ?? defaultEvidence(outcome), rules: entry.rule !== null ? [entry.rule] : [] });
  }
  if (components.length === 0) return { outcome: "does_not_apply", evidence: "sufficient", rules: [] };
  return { ...mostRestrictive(components), rules: components.flatMap((c) => c.rules) };
}

type ReasonToAsk = (area: string, resolution: ResolutionDef, requirementId: string) => boolean;

/** The requirements of a resolution that count for this product: the unconditional ones, then those with a reason to ask. */
function requirementsToAsk(resolution: ResolutionDef, area: string, ask: { described: ReasonToAsk; signalled: ReasonToAsk }): string[] {
  return [
    ...resolution.requirements,
    ...resolution.requirements_when_signalled.filter((id) => ask.described(area, resolution, id)),
    ...resolution.requirements_on_signal.filter((id) => ask.signalled(area, resolution, id)),
  ];
}

/**
 * Whether to ask a requirement that needs a reason. `signalled` (for `requirements_on_signal`): one of the requirement's
 * questions was answered before, even if that answer no longer counts; the product's text has one of the requirement's
 * own words; or it has a signal word for the area that the resolution's matched rule does not expect ('knife' on a
 * culinary knife is no reason to ask). `described` (for `requirements_when_signalled`) adds: the product has no
 * description, so its silence says nothing.
 */
function reasonToAsk(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, answers: readonly AnswerUse[]): { described: ReasonToAsk; signalled: ReasonToAsk } {
  const texts = signalTexts(evidence);
  const hits = signalHits(ruleset.signals, texts);
  const words = signalHits(ruleset.ask_words, texts);
  const answered = new Set(answers.map((use) => use.question_id));
  const signalled: ReasonToAsk = (area, resolution, requirementId) => {
    if (words.has(requirementId) || ruleset.requirements.get(requirementId)?.questions.some((q) => answered.has(q))) return true;
    const expected = resolution.match === null ? [] : rule(ruleset, resolution.match).consistent_signals;
    return [...(hits.get(area) ?? [])].some((term) => !expected.includes(term));
  };
  return { signalled, described: evidence.description_excerpt?.trim() ? signalled : () => true };
}

function evaluateResolution(ruleset: PreparedRuleset, resolution: ResolutionDef, area: string, answers: AnswerSnapshot, ask: ReturnType<typeof reasonToAsk>): Component {
  const components: Component[] = [];
  if (resolution.excluded) components.push({ outcome: "does_not_apply", evidence: "sufficient", rules: [] });
  if (resolution.grey_zone !== null) components.push({ outcome: "unresolved", evidence: "undefined_term", rules: [] });
  if (resolution.match !== null) {
    const matched = rule(ruleset, resolution.match);
    components.push({ outcome: matched.outcome, evidence: defaultEvidence(matched.outcome), rules: [matched.id] });
  }
  for (const requirementId of requirementsToAsk(resolution, area, ask)) components.push(evaluateRequirement(ruleset, requirementId, area, answers));
  // Nothing to ask and nothing matched: no reason to think the area applies.
  if (components.length === 0) components.push({ outcome: "does_not_apply", evidence: "sufficient", rules: [] });
  return { ...mostRestrictive(components), rules: [...new Set(components.flatMap((c) => c.rules))] };
}

function resolve(ruleset: PreparedRuleset, path: readonly string[], area: string): { node: string; resolution: ResolutionDef } | null {
  for (const node of path) {
    const resolution = ruleset.map.get(node)?.get(area);
    if (resolution) return { node, resolution };
  }
  return null;
}

function categoryPath(ruleset: PreparedRuleset, categoryId: string | null): { category: PolicyAssessment["category"]; path: readonly string[] | null } {
  if (categoryId === null) return { category: "uncategorised", path: null };
  const path = ruleset.taxonomy.path(categoryId);
  if (!path) return { category: "not_in_snapshot", path: null };
  if (path.some((node) => ruleset.taxonomy.lookup(node)?.archived)) return { category: "archived", path: null };
  return { category: "in_snapshot", path };
}

const sorted = (values: Iterable<string>) => [...new Set(values)].sort();

export interface ApplicableQuestions {
  readonly category: PolicyAssessment["category"];
  /** Why nothing is asked about the product: bundle_contents_unverifiable, combined_listing_composition_unverifiable. */
  readonly not_asked: readonly string[];
  /** Question IDs, sorted. */
  readonly questions: readonly string[];
}

/**
 * The questions the ruleset asks about a product (Phase 6.5, task 6.5-5): every question of each requirement its
 * category resolves to in an assessed area, by the resolution evaluatePolicy applies. None when the category is
 * uncategorised, not in the snapshot or archived (nothing resolves). None for a flagged bundle or a combined-listing
 * parent: their contents cannot be verified, so no answer about them could be reliably invalidated (spec "No bundle
 * questions in V1"), and evaluatePolicy leaves their covered areas unresolved, so no answer could clear them.
 * `answers` is the assessment's record of the answers given: it matters only to `requirements_when_signalled`.
 */
export function applicableQuestions(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, answers: readonly AnswerUse[] = []): ApplicableQuestions {
  return questionsOf(ruleset, evidence, answers, () => true);
}

/**
 * The questions to ask now (OT-ONEOFF-01, PR C; approval RA-6): those of applicableQuestions whose requirement is in
 * an area the assessment found unresolved, by the same resolution. A subset of applicableQuestions; it classifies nothing.
 */
export function unresolvedAreaQuestions(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, assessment: Pick<PolicyAssessment, "areas"> & Partial<Pick<PolicyAssessment, "answers">>): ApplicableQuestions {
  return questionsOf(ruleset, evidence, assessment.answers ?? [], (areaId) => assessment.areas[areaId]?.outcome === "unresolved");
}

function questionsOf(ruleset: PreparedRuleset, evidence: PolicyProductEvidence, answers: readonly AnswerUse[], include: (areaId: string) => boolean): ApplicableQuestions {
  const { category, path } = categoryPath(ruleset, evidence.category_id);
  const notAsked: string[] = [];
  if (evidence.is_bundle || evidence.variants.some((variant) => variant.requires_components)) notAsked.push("bundle_contents_unverifiable");
  if (evidence.combined_listing_role === "parent") notAsked.push("combined_listing_composition_unverifiable");
  if (!path || notAsked.length > 0) return { category, not_asked: notAsked, questions: [] };
  const questions = new Set<string>();
  const ask = reasonToAsk(ruleset, evidence, answers);
  for (const area of ruleset.areas) {
    if (!include(area.id)) continue;
    const found = resolve(ruleset, path, area.id);
    if (!found) continue;
    const { resolution } = found;
    for (const requirementId of requirementsToAsk(resolution, area.id, ask)) {
      for (const question of ruleset.requirements.get(requirementId)?.questions ?? []) questions.add(question);
    }
  }
  return { category, not_asked: notAsked, questions: sorted(questions) };
}

export interface CategoryCoverage {
  readonly category: PolicyAssessment["category"];
  readonly coverage: PolicyAssessment["coverage"];
  /** Assessed areas with no resolution on the category's path, in the ruleset's area order. */
  readonly unmapped_areas: readonly string[];
  /** Areas the category's path resolves to more than an exclusion: a rule, a requirement or a grey zone. An exclusion with `requirements_on_signal` is still one. */
  readonly engaged_areas: readonly string[];
}

/**
 * A category's coverage by the ruleset's map (Phase 6.5, task 6.5-6), from the category alone: the coverage and the
 * unmapped areas evaluatePolicy reports for any product in it, and the areas it engages. For the staging census and the
 * sample's pools only; it decides nothing and reads no product evidence.
 */
export function categoryCoverage(ruleset: PreparedRuleset, categoryId: string | null): CategoryCoverage {
  const { category, path } = categoryPath(ruleset, categoryId);
  const unmapped: string[] = [];
  const engaged: string[] = [];
  if (path) {
    for (const area of ruleset.areas) {
      const found = resolve(ruleset, path, area.id);
      if (!found) unmapped.push(area.id);
      else {
        const r = found.resolution;
        if (!(r.excluded && r.grey_zone === null && r.match === null && r.requirements.length === 0 && r.requirements_when_signalled.length === 0)) engaged.push(area.id);
      }
    }
  }
  return { category, coverage: category === "in_snapshot" && unmapped.length === 0 ? "covered" : "not_covered", unmapped_areas: unmapped, engaged_areas: engaged };
}

export function evaluatePolicy(ruleset: PreparedRuleset, input: EngineInput): PolicyAssessment {
  const { evidence, answers } = input;
  const { category, path } = categoryPath(ruleset, evidence.category_id);

  const areas = new Map<string, AreaAssessment>();
  const unmapped: string[] = [];
  const ask = reasonToAsk(ruleset, evidence, answers.uses);
  if (path) {
    for (const area of ruleset.areas) {
      const found = resolve(ruleset, path, area.id);
      if (!found) {
        unmapped.push(area.id);
        continue;
      }
      const result = evaluateResolution(ruleset, found.resolution, area.id, answers, ask);
      areas.set(area.id, {
        outcome: result.outcome,
        evidence: result.evidence,
        resolved_at: found.node,
        rules: sorted(result.rules),
        grey_zone: found.resolution.grey_zone,
        signals: [],
      });
    }
  }

  // Weak signals: they can only contradict a clearance.
  const hits = signalHits(ruleset.signals, signalTexts(evidence));
  for (const [areaId, assessment] of areas) {
    const terms = hits.get(areaId);
    if (!terms) continue;
    assessment.signals = sorted(terms);
    if (assessment.outcome !== "does_not_apply") continue;
    const expected = new Set(assessment.rules.map((id) => rule(ruleset, id)).filter((r) => r.outcome === "does_not_apply").flatMap((r) => r.consistent_signals));
    if ([...terms].some((term) => !expected.has(term))) {
      assessment.outcome = "unresolved";
      assessment.evidence = "contradictory";
    }
  }

  // Bundles and combined-listing parents: their contents or composition cannot be verified in V1.
  const reasons: string[] = [];
  const bundle = evidence.is_bundle || evidence.variants.some((variant) => variant.requires_components);
  const parent = evidence.combined_listing_role === "parent";
  if (bundle) reasons.push("bundle_contents_unverifiable");
  if (parent) reasons.push("combined_listing_composition_unverifiable");
  if (bundle || parent) {
    for (const area of ruleset.areas) {
      const assessment = areas.get(area.id);
      if (assessment && COVERED_CLASSES.has(area.class) && assessment.outcome !== "prohibited") {
        assessment.outcome = "unresolved";
        assessment.evidence = "missing";
      }
    }
  }

  // Known restrictions, requirements and special ad category candidates of every applied rule.
  const applied = sorted([...areas.values()].flatMap((a) => a.rules)).map((id) => rule(ruleset, id));
  const restricted = applied.filter((r) => r.outcome === "restricted");
  const constraints: RecordedConstraint[] = [];
  const requirements: OutstandingRequirement[] = [];
  const scope = (constraint: Record<string, unknown>) => (constraint.applies_in ? { applies_in: [...(constraint.applies_in as string[])] } : {});
  for (const r of restricted) {
    for (const constraint of r.constraints) {
      constraints.push({ rule: r.id, area: r.area, constraint: { ...constraint } });
      if (constraint.type === "external_authorisation") {
        const template = String(constraint.template);
        const holderType = String(constraint.holder_type);
        requirements.push({
          kind: "external_authorisation", rule: r.id, area: r.area, template, holder_type: holderType, issuer: [...(constraint.issuer as string[])],
          status: authorisationStatus(input.authorisations, { template, holder_type: holderType }, input.assessedAt), ...scope({ ...constraint }),
        });
      } else if (constraint.type === "sac_candidate") {
        requirements.push({ kind: "sac_candidate", rule: r.id, area: r.area, group: String(constraint.group), reason: String(constraint.reason), ...scope({ ...constraint }) });
      } else if (!isKnownConstraintType(constraint.type)) {
        // A constraint the engine cannot apply must not be dropped silently: it withholds the product.
        requirements.push({ kind: "unrecognised_constraint", rule: r.id, area: r.area, constraint_type: constraint.type });
      }
    }
  }
  for (const r of applied) for (const c of r.constraints) if (c.type === "sac_candidate") reasons.push(String(c.reason));

  return {
    coverage: category === "in_snapshot" && unmapped.length === 0 ? "covered" : "not_covered",
    category,
    unmapped_areas: unmapped,
    areas: Object.fromEntries(areas),
    constraint_rules: restricted.map((r) => r.id),
    constraints,
    requirements,
    reasons: sorted(reasons),
    text_rules: sorted(applied.flatMap((r) => [...r.text_rules, ...r.constraints.filter((c) => c.type === "text_rule").map((c) => String(c.rule))])),
    creative_warnings: sorted(applied.flatMap((r) => r.creative_warnings)),
    answers: [...answers.uses],
    fact_fingerprint: factFingerprint(evidence, KNOWN_FACT_KEYS),
  };
}

/**
 * Targeting for one country under the recorded constraints: excluded when a rule lists it in excluded_countries or has
 * an allowed_countries_only list without it; its minimum age is the highest global or country age (recorded even for an
 * excluded country, where it has no effect).
 */
export function targetingFor(constraints: readonly RecordedConstraint[], country: string): { excluded: boolean; min_age: number | null } {
  let excluded = false;
  let minAge: number | null = null;
  for (const { constraint } of constraints) {
    const countries = constraint.countries as string[] | undefined;
    if (constraint.type === "excluded_countries" && countries?.includes(country)) excluded = true;
    if (constraint.type === "allowed_countries_only" && !countries?.includes(country)) excluded = true;
    if (constraint.type === "min_age" && (constraint.scope === "global" || constraint.country === country)) {
      minAge = Math.max(minAge ?? 0, constraint.age as number);
    }
  }
  return { excluded, min_age: minAge };
}
