import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { AreaOutcome, EvidenceStatus } from "./contract";
import { isKnownFactKey } from "./facts";
import { prepareSignals, normaliseSignalText, type AreaSignals } from "./signals";
import type { PreparedTaxonomy, TaxonomyLoad } from "./taxonomy";

/**
 * Loading a ruleset (Phase 6.5, task 2). Policy lives in the versioned ruleset file; this module only checks that the
 * file is one the engine can apply faithfully and indexes it. A ruleset that fails any check is `policy_ruleset_invalid`
 * (decision step 3), never "no rules":
 *  - unknown schema version, or content that does not parse as the schema the engine reads;
 *  - content whose canonical SHA-256 differs from the recorded hash;
 *  - for guidance, a ruleset that is not active, or whose author approved it;
 *  - a taxonomy snapshot that does not load or does not hash to the value the ruleset records;
 *  - a rule that is not sourced (FR24): no requirement ID, no https source URL, no retrieval time, or a basis other than
 *    verified, v1_restriction or assumption;
 *  - a broken cross-reference: a rule, register entry, question, option, requirement, area or taxonomy node that does
 *    not exist; a fact key outside the typed contract; a known constraint type in the wrong shape.
 * A constraint of a type the engine does not know is kept and withholds its product (an outstanding requirement).
 */

export const SUPPORTED_SCHEMA_VERSION = 1;

export type RulesetLifecycle = "draft" | "approved" | "active" | "retired";
/** `guidance` serves product decisions and needs an active ruleset; `corpus_evaluation` runs the reference corpus. */
export type RulesetPurpose = "guidance" | "corpus_evaluation";

export type RulesetSource =
  | { kind: "missing" }
  | { kind: "unavailable"; detail: string }
  | {
    kind: "loaded"; path: string; content: unknown; recorded_sha256: string; lifecycle: RulesetLifecycle; purpose: RulesetPurpose;
    /**
     * The oldest source review recorded for the ruleset (policy_ruleset_oldest_source_review, migration 0067): each
     * source's latest no-change review, or its retrieval date in the content when none has covered it. When given (the
     * assessment service; task 6.5-4), the sources' warning and hard limit are measured from it with the content's
     * review_warning_days and hard_limit_days (P6), so a no-change review restores freshness without changing content.
     * The register's own dates still apply. Absent: the content's source dates, as before.
     */
    oldest_source_review_at?: string;
  };

/** `v1_disallowed` is v1's P21 class. `conditional` (v3): Meta allows most of the area only with its authorisation or a campaign setting. */
export type AreaClass = "covered" | "covered_conservative" | "v1_disallowed" | "known_always_withheld" | "conditional";

export interface Constraint {
  readonly type: string;
  readonly [field: string]: unknown;
}

export interface RuleDef {
  readonly id: string;
  readonly area: string;
  readonly outcome: AreaOutcome;
  readonly register: string | null;
  readonly constraints: readonly Constraint[];
  readonly text_rules: readonly string[];
  readonly creative_warnings: readonly string[];
  /** Lowercased: compared with signal hits. */
  readonly consistent_signals: readonly string[];
}

export interface QuestionDef {
  readonly id: string;
  readonly version: number;
  /** `text`: a few words of the owner's own. They are kept, and decide nothing. */
  readonly kind: "single_select" | "multi_select" | "text";
  readonly options: ReadonlySet<string>;
  readonly fact_keys: readonly string[];
  readonly valid_for_months: number;
}

export interface OutcomeEntryDef {
  readonly areas: readonly string[];
  readonly when: ReadonlyArray<readonly [question: string, values: ReadonlyArray<string | null>]>;
  readonly rule: string | null;
  readonly outcome: AreaOutcome | null;
  readonly evidence: EvidenceStatus | null;
}

export interface RequirementDef {
  readonly id: string;
  /** The first question listed: unanswered, invalid or 'unsure' leaves the requirement unresolved. */
  readonly primary: string;
  /** Every question the requirement asks, in the file's order (the primary first). Task 6.5-5 asks these. */
  readonly questions: readonly string[];
  readonly outcomes: readonly OutcomeEntryDef[];
}

export interface ResolutionDef {
  readonly excluded: boolean;
  readonly grey_zone: string | null;
  readonly match: string | null;
  readonly requirements: readonly string[];
  /** Requirements evaluated only when there is a reason to ask (engine.ts reasonToAsk). Empty in v1. */
  readonly requirements_when_signalled: readonly string[];
  /** The same, but a missing description is not a reason: the category itself says the area does not apply. v3 only. */
  readonly requirements_on_signal: readonly string[];
}

/**
 * The restricted list (ruleset v4, owner decision 2026-12-30). With it, the map is the list of what Meta prohibits or
 * restricts, and an area no entry names does not apply: an unfamiliar category is never a reason to hold a product. Where
 * the category cannot say, one general question asks whether the product is any of the listed kinds (engine.ts).
 */
export interface RestrictedListDef {
  /** The requirement whose primary question lists every restricted kind, with an outcome for each assessed area. */
  readonly requirement: string;
  /** The questions that confirm the merchant will keep to an age or a country limit: yes, no or unsure. */
  readonly limit_questions: { readonly age: string; readonly countries: string };
  /** What the owner calls the product when Shopify has no category. It decides nothing. */
  readonly category_name_question: string;
  /** node -> area -> signal words that are part of the category's own name ("gun" in Glue Guns): no reason to ask. */
  readonly expected_words: ReadonlyMap<string, ReadonlyMap<string, ReadonlySet<string>>>;
  /** Requirements whose question covers only part of their area: "no CBD" says nothing about a word that names a prescription drug. */
  readonly partial: ReadonlySet<string>;
  /**
   * node -> the areas in which something below the node is on the list. A product filed no deeper than such a node ("Food,
   * Beverages & Tobacco") may be one of those kinds, and only the merchant can say.
   */
  readonly broad: ReadonlyMap<string, ReadonlySet<string>>;
}

export interface PreparedRuleset {
  readonly path: string;
  readonly channel: string;
  readonly version: number;
  readonly schema_version: number;
  readonly sha256: string;
  readonly lifecycle: RulesetLifecycle;
  readonly purpose: RulesetPurpose;
  readonly taxonomy: PreparedTaxonomy;
  /** Assessed areas, in inventory order. */
  readonly areas: ReadonlyArray<{ readonly id: string; readonly class: AreaClass }>;
  readonly rules: ReadonlyMap<string, RuleDef>;
  readonly questions: ReadonlyMap<string, QuestionDef>;
  readonly requirements: ReadonlyMap<string, RequirementDef>;
  /** node -> area -> resolution. */
  readonly map: ReadonlyMap<string, ReadonlyMap<string, ResolutionDef>>;
  readonly signals: readonly AreaSignals[];
  /** Null before v4: a category the map does not fully cover is then not_covered. */
  readonly restricted_list: RestrictedListDef | null;
  /** Each requirement's own `ask_when` words, by requirement ID: a reason to ask it, and nothing else. Empty in v1. */
  readonly ask_words: readonly AreaSignals[];
  /** The earliest review date and hard limit across the sources and every interpretation-register entry. */
  readonly freshness: { readonly review_warning_at: string; readonly hard_limit_at: string };
  readonly not_assessed: readonly string[];
}

export type RulesetState =
  | { kind: "missing" }
  | { kind: "unavailable"; detail: string }
  | { kind: "invalid"; problems: string[] }
  | { kind: "ready"; ruleset: PreparedRuleset };

// ----------------------------------------------------------------------------------------------------------- schema

const id = z.string().min(1);
const isoInstant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant");
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T00:00:00Z`)), "invalid date");
const outcomeSchema = z.enum(["does_not_apply", "restricted", "prohibited", "unresolved"]);
const evidenceSchema = z.enum(["sufficient", "missing", "contradictory", "undefined_term"]);
const country = z.string().regex(/^[A-Z]{2}$/);
const httpsUrl = z.string().refine((s) => {
  try {
    return new URL(s).protocol === "https:";
  } catch {
    return false;
  }
}, "not an https URL");
/** FR24: the basis of a rule. */
export const RULE_BASES = ["verified", "v1_restriction", "assumption"] as const;

const rulesetSchema = z.looseObject({
  schema_version: z.literal(SUPPORTED_SCHEMA_VERSION),
  channel: id,
  version: z.number().int().positive(),
  approval: z.looseObject({ author_is_approver: z.boolean() }),
  taxonomy: z.looseObject({ release: id, snapshot: id, snapshot_sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  freshness: z.looseObject({
    source_review_warning_at: isoInstant, source_hard_limit_at: isoInstant, register_next_review: isoDate, register_hard_limit: isoDate,
    review_warning_days: z.number().int().positive().optional(), hard_limit_days: z.number().int().positive().optional(),
  }),
  coverage_inventory: z.looseObject({
    areas: z.array(z.looseObject({ id, class: z.enum(["covered", "covered_conservative", "v1_disallowed", "known_always_withheld", "conditional"]) })).min(1),
  }),
  rules: z.array(z.looseObject({
    id,
    // FR24: every rule is sourced. Loading fails without a requirement ID, source URL, retrieval time or basis.
    requirement_id: id,
    url: httpsUrl,
    retrieved_at: isoInstant,
    basis: z.enum(RULE_BASES),
    area: id,
    outcome: outcomeSchema,
    register: id.nullable(),
    constraints: z.array(z.looseObject({ type: id })),
    text_rules: z.array(id),
    creative_warnings: z.array(id),
    consistent_signals: z.array(id),
  })).min(1),
  interpretation_register: z.array(z.looseObject({ id, area: id.nullable(), next_review: isoDate.nullable(), hard_limit: isoDate.optional() })),
  questions: z.array(z.looseObject({
    id,
    version: z.number().int().positive(),
    answer: z.looseObject({ kind: z.enum(["single_select", "multi_select", "text"]), options: z.array(z.looseObject({ value: id })) }),
    fact_keys: z.array(id).min(1),
    valid_for_months: z.number().int().positive(),
  })),
  evidence_requirements: z.array(z.looseObject({
    id,
    questions: z.array(id).min(1),
    outcomes: z.array(z.looseObject({
      area: z.union([id, z.array(id).min(1)]),
      when: z.record(id, z.array(id.nullable()).min(1)),
      rule: id.optional(),
      outcome: outcomeSchema.optional(),
      evidence: evidenceSchema.optional(),
    })).min(1),
    // The engine implements exactly these: a missing or unsure answer leaves the requirement unresolved.
    missing: z.literal("unresolved"),
    unsure: z.literal("unresolved"),
    // The words that make a requirements_when_signalled requirement worth asking, matched as signals are.
    ask_when: z.strictObject({ words: z.array(id).min(1), except: z.array(id) }).optional(),
  })),
  signals: z.looseObject({ areas: z.record(id, z.looseObject({ terms: z.array(id).min(1), exclusions: z.array(id) })) }),
  taxonomy_map: z.looseObject({
    entries: z.array(z.looseObject({
      node: id,
      // Strict: a component the engine does not know would otherwise be ignored.
      areas: z.record(id, z.strictObject({ excluded: id.optional(), grey_zone: id.optional(), match: id.optional(), requirements: z.array(id).min(1).optional(), requirements_when_signalled: z.array(id).min(1).optional(), requirements_on_signal: z.array(id).min(1).optional() })),
    })).min(1),
  }),
  restricted_list: z.strictObject({
    note: id,
    requirement: id,
    limit_questions: z.strictObject({ age: id, countries: id }),
    category_name_question: id,
    expected_words: z.array(z.strictObject({ node: id, area: id, words: z.array(id).min(1) })),
    partial_requirements: z.array(id),
  }).optional(),
  not_assessed: z.array(id),
});

/** Known constraint types and their shape. Any other type is kept and withholds (engine.ts). */
const KNOWN_CONSTRAINTS: Readonly<Record<string, z.ZodType>> = {
  min_age: z.union([
    z.looseObject({ type: z.literal("min_age"), scope: z.literal("global"), age: z.number().int().positive() }),
    z.looseObject({ type: z.literal("min_age"), scope: z.literal("country"), country, age: z.number().int().positive() }),
  ]),
  excluded_countries: z.looseObject({ type: z.literal("excluded_countries"), countries: z.array(country).min(1), reason: id }),
  allowed_countries_only: z.looseObject({ type: z.literal("allowed_countries_only"), countries: z.array(country).min(1) }),
  text_rule: z.looseObject({ type: z.literal("text_rule"), rule: id }),
  // applies_in: the countries Meta limits the requirement to (the advertiser or the audience is there). Absent: everywhere.
  external_authorisation: z.looseObject({ type: z.literal("external_authorisation"), template: id, issuer: z.array(id).min(1), holder_type: id, applies_in: z.array(country).min(1).optional() }),
  sac_candidate: z.looseObject({ type: z.literal("sac_candidate"), group: id, reason: z.string().regex(/^sac_candidate:[a-z_]+$/), applies_in: z.array(country).min(1).optional() }),
};

export function isKnownConstraintType(type: string): boolean {
  return Object.prototype.hasOwnProperty.call(KNOWN_CONSTRAINTS, type);
}

export function rulesetContentSha256(content: unknown): string {
  return sha256Hex(canonicalJson(content));
}

const dayStart = (date: string) => Date.parse(`${date}T00:00:00.000Z`);
const DAY_MS = 86_400_000;

// ------------------------------------------------------------------------------------------------------------ load

export function loadRuleset(source: RulesetSource, taxonomyLoad: TaxonomyLoad): RulesetState {
  if (source.kind === "missing") return { kind: "missing" };
  if (source.kind === "unavailable") return { kind: "unavailable", detail: source.detail };
  try {
    return prepare(source, taxonomyLoad);
  } catch (error) {
    return { kind: "invalid", problems: [`unloadable: ${error instanceof Error ? error.message : String(error)}`] };
  }
}

function prepare(source: Extract<RulesetSource, { kind: "loaded" }>, taxonomyLoad: TaxonomyLoad): RulesetState {
  const problems: string[] = [];
  const invalid = (): RulesetState => ({ kind: "invalid", problems });

  // Content that is not the recorded content is refused outright: nothing in it is trusted.
  if (rulesetContentSha256(source.content) !== source.recorded_sha256) return { kind: "invalid", problems: ["content SHA-256 does not match the recorded hash"] };
  const parsed = rulesetSchema.safeParse(source.content);
  if (!parsed.success) {
    problems.push(...parsed.error.issues.map((issue) => `schema: ${issue.path.join(".")}: ${issue.message}`));
    return invalid();
  }
  const raw = parsed.data;
  if (source.purpose === "guidance") {
    if (source.lifecycle !== "active") problems.push(`lifecycle ${source.lifecycle}: guidance needs an active ruleset`);
    if (raw.approval.author_is_approver) problems.push("not approved: the author approved it");
  }
  if (!taxonomyLoad.ok) {
    problems.push(...taxonomyLoad.problems);
    return invalid();
  }
  const taxonomy = taxonomyLoad.taxonomy;
  if (raw.taxonomy.release !== taxonomy.release) problems.push(`taxonomy release ${taxonomy.release}, ruleset pins ${raw.taxonomy.release}`);
  if (raw.taxonomy.snapshot_sha256 !== taxonomy.sha256) problems.push("taxonomy snapshot SHA-256 does not match the ruleset");

  // Areas.
  const areas = raw.coverage_inventory.areas.map((a) => Object.freeze({ id: a.id, class: a.class }));
  const areaIds = new Set<string>();
  for (const area of areas) {
    if (areaIds.has(area.id)) problems.push(`duplicate area ${area.id}`);
    areaIds.add(area.id);
  }
  const knownArea = (where: string, area: string) => {
    if (!areaIds.has(area)) problems.push(`${where}: unknown area ${area}`);
  };

  // Register.
  // An entry with no area applies across areas (for example REG-korea).
  const register = new Map<string, { area: string | null; next_review: string | null; hard_limit: string | undefined }>();
  for (const entry of raw.interpretation_register) {
    if (register.has(entry.id)) problems.push(`duplicate register entry ${entry.id}`);
    if (entry.area !== null) knownArea(`register ${entry.id}`, entry.area);
    register.set(entry.id, { area: entry.area, next_review: entry.next_review, hard_limit: entry.hard_limit });
  }

  // Rules.
  const rules = new Map<string, RuleDef>();
  for (const rule of raw.rules) {
    if (rules.has(rule.id)) problems.push(`duplicate rule ${rule.id}`);
    knownArea(`rule ${rule.id}`, rule.area);
    if (rule.register !== null && !register.has(rule.register)) problems.push(`rule ${rule.id}: unknown register entry ${rule.register}`);
    for (const constraint of rule.constraints) {
      const schema = KNOWN_CONSTRAINTS[constraint.type];
      if (schema && !schema.safeParse(constraint).success) problems.push(`rule ${rule.id}: malformed ${constraint.type} constraint`);
    }
    rules.set(rule.id, Object.freeze({
      id: rule.id,
      area: rule.area,
      outcome: rule.outcome,
      register: rule.register,
      constraints: Object.freeze(rule.constraints.map((c) => Object.freeze({ ...c }) as Constraint)),
      text_rules: Object.freeze([...rule.text_rules]),
      creative_warnings: Object.freeze([...rule.creative_warnings]),
      consistent_signals: Object.freeze(rule.consistent_signals.map(normaliseSignalText)),
    }));
  }

  // Questions.
  const questions = new Map<string, QuestionDef>();
  for (const question of raw.questions) {
    if (questions.has(question.id)) problems.push(`duplicate question ${question.id}`);
    const values = question.answer.options.map((o) => o.value);
    if (new Set(values).size !== values.length) problems.push(`question ${question.id}: duplicate option values`);
    if ((question.answer.kind === "text") !== (values.length === 0)) problems.push(`question ${question.id}: a choice needs options, and a text question has none`);
    for (const key of question.fact_keys) if (!isKnownFactKey(key)) problems.push(`question ${question.id}: fact key ${key} is outside the typed contract`);
    questions.set(question.id, Object.freeze({
      id: question.id,
      version: question.version,
      kind: question.answer.kind,
      options: new Set(values),
      fact_keys: Object.freeze([...new Set(question.fact_keys)].sort()),
      valid_for_months: question.valid_for_months,
    }));
  }

  // Evidence requirements.
  const requirements = new Map<string, RequirementDef>();
  for (const requirement of raw.evidence_requirements) {
    const where = `requirement ${requirement.id}`;
    if (requirements.has(requirement.id)) problems.push(`duplicate ${where}`);
    for (const q of requirement.questions) if (!questions.has(q)) problems.push(`${where}: unknown question ${q}`);
    const outcomes = requirement.outcomes.map((entry, index): OutcomeEntryDef => {
      const at = `${where} outcome ${index}`;
      const entryAreas = typeof entry.area === "string" ? [entry.area] : entry.area;
      for (const area of entryAreas) knownArea(at, area);
      if ((entry.rule === undefined) === (entry.outcome === undefined)) problems.push(`${at}: needs exactly one of rule and outcome`);
      if (entry.rule !== undefined) {
        const rule = rules.get(entry.rule);
        if (!rule) problems.push(`${at}: unknown rule ${entry.rule}`);
        else if (!entryAreas.includes(rule.area)) problems.push(`${at}: rule ${entry.rule} belongs to ${rule.area}`);
      }
      for (const [q, values] of Object.entries(entry.when)) {
        const question = questions.get(q);
        if (!requirement.questions.includes(q)) problems.push(`${at}: condition on ${q}, which the requirement does not ask`);
        if (question) for (const value of values) if (value !== null && !question.options.has(value)) problems.push(`${at}: ${q} has no option ${value}`);
      }
      return Object.freeze({
        areas: Object.freeze([...entryAreas]),
        when: Object.freeze(Object.entries(entry.when).map(([q, values]) => Object.freeze([q, Object.freeze([...values])] as const))),
        rule: entry.rule ?? null,
        outcome: entry.outcome ?? null,
        evidence: entry.evidence ?? null,
      });
    });
    requirements.set(requirement.id, Object.freeze({
      id: requirement.id, primary: requirement.questions[0], questions: Object.freeze([...new Set(requirement.questions)]), outcomes: Object.freeze(outcomes),
    }));
  }

  // Signals.
  for (const area of Object.keys(raw.signals.areas)) knownArea("signals", area);

  // Taxonomy map.
  const map = new Map<string, ReadonlyMap<string, ResolutionDef>>();
  for (const entry of raw.taxonomy_map.entries) {
    const where = `map ${entry.node}`;
    if (map.has(entry.node)) problems.push(`duplicate ${where}`);
    if (!taxonomy.lookup(entry.node)) problems.push(`${where}: node is not in taxonomy ${taxonomy.release}`);
    const resolutions = new Map<string, ResolutionDef>();
    for (const [area, resolution] of Object.entries(entry.areas)) {
      const at = `${where} ${area}`;
      knownArea(where, area);
      // requirements_on_signal needs another component beside it: alone it would say nothing about a product without the signal.
      if (resolution.excluded === undefined && resolution.grey_zone === undefined && resolution.match === undefined && resolution.requirements === undefined && resolution.requirements_when_signalled === undefined) {
        problems.push(`${at}: empty resolution`);
      }
      if (resolution.grey_zone !== undefined) {
        const entryRegister = register.get(resolution.grey_zone);
        if (!entryRegister) problems.push(`${at}: unknown register entry ${resolution.grey_zone}`);
        else if (entryRegister.area !== null && entryRegister.area !== area) problems.push(`${at}: register entry ${resolution.grey_zone} belongs to ${entryRegister.area}`);
      }
      if (resolution.match !== undefined) {
        const rule = rules.get(resolution.match);
        if (!rule) problems.push(`${at}: unknown rule ${resolution.match}`);
        else if (rule.area !== area) problems.push(`${at}: rule ${resolution.match} belongs to ${rule.area}`);
      }
      const askedForAReason = [...(resolution.requirements_when_signalled ?? []), ...(resolution.requirements_on_signal ?? [])];
      for (const requirementId of askedForAReason) {
        if (raw.evidence_requirements.some((r) => r.id === requirementId && r.ask_when === undefined)) problems.push(`${at}: requirement ${requirementId} has no ask_when words`);
      }
      for (const requirementId of [...(resolution.requirements ?? []), ...askedForAReason]) {
        const requirement = requirements.get(requirementId);
        if (!requirement) problems.push(`${at}: unknown requirement ${requirementId}`);
        // A requirement with no outcome for the area would clear it on any valid answer.
        else if (!requirement.outcomes.some((o) => o.areas.includes(area))) problems.push(`${at}: requirement ${requirementId} has no outcome for the area`);
      }
      resolutions.set(area, Object.freeze({
        excluded: resolution.excluded !== undefined,
        grey_zone: resolution.grey_zone ?? null,
        match: resolution.match ?? null,
        requirements: Object.freeze([...(resolution.requirements ?? [])]),
        requirements_when_signalled: Object.freeze([...(resolution.requirements_when_signalled ?? [])]),
        requirements_on_signal: Object.freeze([...(resolution.requirements_on_signal ?? [])]),
      }));
    }
    map.set(entry.node, resolutions);
  }

  // The restricted list.
  let restrictedList: RestrictedListDef | null = null;
  if (raw.restricted_list) {
    const { requirement: general, limit_questions, category_name_question, expected_words, partial_requirements } = raw.restricted_list;
    const requirement = requirements.get(general);
    if (!requirement) problems.push(`restricted list: unknown requirement ${general}`);
    // An area without an outcome could never be reached by the general question: the kind would pass unseen.
    else for (const area of areaIds) if (!requirement.outcomes.some((o) => o.areas.includes(area))) problems.push(`restricted list: ${general} has no outcome for ${area}`);
    if (requirement && !["none", "unsure"].every((value) => questions.get(requirement.primary)?.options.has(value))) problems.push(`restricted list: ${requirement.primary} needs the options none and unsure`);
    for (const q of [limit_questions.age, limit_questions.countries]) {
      if (questions.get(q)?.kind !== "single_select" || !["yes", "no", "unsure"].every((value) => questions.get(q)!.options.has(value))) problems.push(`restricted list: ${q} is not a yes, no or unsure question`);
    }
    if (questions.get(category_name_question)?.kind !== "text") problems.push(`restricted list: ${category_name_question} is not a text question`);
    for (const partial of partial_requirements) if (!requirements.has(partial)) problems.push(`restricted list: unknown requirement ${partial}`);
    const expected = new Map<string, Map<string, ReadonlySet<string>>>();
    for (const { node, area, words } of expected_words) {
      knownArea(`expected words of ${node}`, area);
      if (!taxonomy.lookup(node)) problems.push(`expected words: ${node} is not in taxonomy ${taxonomy.release}`);
      const areasOfNode = expected.get(node) ?? new Map<string, ReadonlySet<string>>();
      if (areasOfNode.has(area)) problems.push(`expected words: ${node} names ${area} twice`);
      areasOfNode.set(area, new Set(words.map(normaliseSignalText)));
      expected.set(node, areasOfNode);
    }
    const broad = new Map<string, Set<string>>();
    const isListed = (r: ResolutionDef) => r.grey_zone !== null || r.requirements.length > 0 || (r.match !== null && rules.get(r.match)?.outcome !== "does_not_apply");
    for (const [node, resolutions] of map) for (const [area, resolution] of resolutions) {
      if (isListed(resolution)) for (const above of taxonomy.path(node)?.slice(1) ?? []) broad.set(above, (broad.get(above) ?? new Set()).add(area));
    }
    restrictedList = Object.freeze({ requirement: general, limit_questions: Object.freeze({ ...limit_questions }), category_name_question, expected_words: expected, partial: new Set(partial_requirements), broad });
  }

  // Freshness: the earliest date wins, so no source or register entry is ever past its limit unnoticed. The sources'
  // limits are measured from the recorded oldest source review when the caller supplies it.
  let sourceWarning = Date.parse(raw.freshness.source_review_warning_at);
  let sourceHardLimit = Date.parse(raw.freshness.source_hard_limit_at);
  if (source.oldest_source_review_at !== undefined) {
    const oldest = Date.parse(source.oldest_source_review_at);
    const { review_warning_days: warningDays, hard_limit_days: hardLimitDays } = raw.freshness;
    if (Number.isNaN(oldest)) problems.push("freshness: the oldest source review is not a time");
    else if (warningDays === undefined || hardLimitDays === undefined) problems.push("freshness: review_warning_days and hard_limit_days are needed to measure from the source reviews");
    else {
      sourceWarning = oldest + warningDays * DAY_MS;
      sourceHardLimit = oldest + hardLimitDays * DAY_MS;
    }
  }
  const hardLimits = [sourceHardLimit, dayStart(raw.freshness.register_hard_limit)];
  const warnings = [sourceWarning, dayStart(raw.freshness.register_next_review)];
  for (const entry of register.values()) {
    if (entry.hard_limit !== undefined) hardLimits.push(dayStart(entry.hard_limit));
    if (entry.next_review !== null) warnings.push(dayStart(entry.next_review));
  }

  if (problems.length > 0) return invalid();
  const ruleset: PreparedRuleset = {
    path: source.path,
    channel: raw.channel,
    version: raw.version,
    schema_version: raw.schema_version,
    sha256: source.recorded_sha256,
    lifecycle: source.lifecycle,
    purpose: source.purpose,
    taxonomy,
    areas: Object.freeze(areas),
    rules,
    questions,
    requirements,
    map,
    restricted_list: restrictedList,
    signals: prepareSignals(raw.signals.areas),
    ask_words: prepareSignals(Object.fromEntries(raw.evidence_requirements.flatMap((r) => (r.ask_when ? [[r.id, { terms: r.ask_when.words, exclusions: r.ask_when.except }]] : [])))),
    freshness: Object.freeze({
      review_warning_at: new Date(Math.min(...warnings)).toISOString(),
      hard_limit_at: new Date(Math.min(...hardLimits)).toISOString(),
    }),
    not_assessed: Object.freeze([...raw.not_assessed]),
  };
  return { kind: "ready", ruleset: Object.freeze(ruleset) };
}
