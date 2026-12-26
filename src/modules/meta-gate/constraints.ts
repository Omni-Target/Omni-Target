import { countryName, type BriefAssessment, type BriefLocationScope } from "@/lib/brief-assessment";
import type { MetaRecommendations } from "@/lib/insights-engine";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import type { RecordedConstraint } from "@/modules/policy/contract";
import { targetingFor } from "@/modules/policy/engine";

/**
 * A policy assessment's limits, applied to what a brief saves (OT-ONEOFF-01, PR F; Revision 2 section 2.7, Revision 3
 * R3-1 and R3-5). Limits only narrow: an age range keeps its maximum, and no location is ever added. Nothing relies on
 * the prompt. Pure: no I/O, no clock.
 */
export type PolicyConstraint = RecordedConstraint;

const SUPPORTED_LIMITS = new Set(["min_age", "excluded_countries", "allowed_countries_only"]);
const countriesOf = (constraint: PolicyConstraint): string[] | null => {
  const countries = constraint.constraint.countries;
  return Array.isArray(countries) && countries.every((c) => typeof c === "string") ? (countries as string[]) : null;
};
const iso = (value: unknown): string | null => {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z]{2}$/.test(code) ? code : null;
};

/**
 * Whether an allow_with_constraints result can be honoured (R3-5): every constraint is a supported type, the permitted
 * set P (every country, minus every excluded one, within every allowed-only list) is established to be non-empty, and
 * a known Phase 5 target market is in P. An unknown target market is absent evidence, never an exclusion.
 *
 * P is established non-empty only from evidence (review finding D-1). With an allowed-only list, P is that list's
 * intersection with the others minus the exclusions: finite, so computed exactly. With exclusions only, P is "every
 * country" minus them, and no authoritative country domain exists to subtract from (the ruleset schema admits any two
 * capital letters, ruleset.ts; nothing bounds an exclusion list), so P is known to be non-empty only when a known
 * target market lies outside every exclusion. Otherwise it fails closed: `permitted_geography_unknown`.
 */
export function limitsSupport(constraints: readonly PolicyConstraint[], targetCountry: string | null): { ok: true } | { ok: false; reason: "constraint_unsupported" | "no_permitted_country" | "permitted_geography_unknown" | "target_market_excluded" } {
  const excluded = new Set<string>();
  const allowLists: Array<Set<string>> = [];
  for (const constraint of constraints) {
    if (!SUPPORTED_LIMITS.has(constraint.constraint.type)) return { ok: false, reason: "constraint_unsupported" };
    if (constraint.constraint.type === "min_age") continue;
    const countries = countriesOf(constraint);
    if (!countries) return { ok: false, reason: "constraint_unsupported" };
    if (constraint.constraint.type === "excluded_countries") countries.forEach((c) => excluded.add(c));
    else allowLists.push(new Set(countries));
  }
  const permitted = (country: string) => !excluded.has(country) && allowLists.every((list) => list.has(country));
  const target = targetCountry?.trim().toUpperCase() || null;
  if (allowLists.length > 0 && ![...allowLists[0]].some(permitted)) return { ok: false, reason: "no_permitted_country" };
  if (target && !permitted(target)) return { ok: false, reason: "target_market_excluded" };
  if (allowLists.length === 0 && excluded.size > 0 && !target) return { ok: false, reason: "permitted_geography_unknown" };
  return { ok: true };
}

/** Where the limits allow the product to be advertised; null when no limit names a country. */
export function locationScopeOf(constraints: readonly PolicyConstraint[]): BriefLocationScope | null {
  const lists = (type: string) => constraints.filter((c) => c.constraint.type === type).map((c) => countriesOf(c) ?? []);
  const permitted = (country: string) => !targetingFor(constraints, country).excluded;
  const allowed = lists("allowed_countries_only");
  if (allowed.length > 0) return { mode: "allowed_only", countries: [...new Set(allowed[0])].filter(permitted).sort() };
  const excluded = lists("excluded_countries").flat();
  return excluded.length > 0 ? { mode: "all_except", countries: [...new Set(excluded)].sort() } : null;
}

export interface MinimumAge { age: number; rule: string; country: string | null }
/** The highest minimum age for these countries. Null countries: not all are known, so every permitted country counts. */
export function minimumAge(constraints: readonly PolicyConstraint[], countries: readonly string[] | null): MinimumAge | null {
  let highest: MinimumAge | null = null;
  for (const { rule, constraint } of constraints) {
    if (constraint.type !== "min_age") continue;
    const country = constraint.scope === "country" ? String(constraint.country) : null;
    if (country && !(countries ? countries.includes(country) : !targetingFor(constraints, country).excluded)) continue;
    const age = constraint.age as number;
    if (!highest || age > highest.age) highest = { age, rule, country };
  }
  return highest;
}

type Targeting = MetaRecommendations["targeting"];
const LOCATION_LISTS = ["locations", "domestic_locations", "international_locations", "overseas_demand"] as const;
/** An overseas_demand entry is text: its country is known only when it is a country code. */
const countryOf = (entry: unknown): string | null => iso(entry && typeof entry === "object" ? (entry as { country?: unknown }).country : entry);

/** The countries the saved objects target: the target market and every place still named. Null when one is not known. */
function targetedCountries(targetCountry: string | null, targeting: Targeting, assessment: BriefAssessment | null): string[] | null {
  const geography = assessment?.guidance?.geography;
  const named = [
    ...LOCATION_LISTS.flatMap((list) => (targeting[list] ?? []) as unknown[]).map(countryOf),
    ...[...(geography?.regions ?? []), ...(geography?.cities ?? []), ...(geography?.cross_border ?? [])].map((place) => iso(place.country)),
  ];
  const countries = [iso(targetCountry), ...named];
  return countries.every((country): country is string => country !== null) ? countries : null;
}

const PLACES_REMOVED = "Places where this product may not be advertised are left out.";
/** Drops the places outside the limits and records the limit with the assessment, which every renderer reads it from. */
export function constrainAssessment(assessment: BriefAssessment, constraints: readonly PolicyConstraint[], keep?: (country: unknown) => boolean): BriefAssessment {
  const scope = locationScopeOf(constraints);
  if (!scope) return assessment;
  const permitted = keep ?? ((country: unknown) => { const code = iso(country); return code !== null && !targetingFor(constraints, code).excluded; });
  const geography = assessment.guidance?.geography;
  if (!geography) return { ...assessment, location_scope: scope };
  const kept = {
    regions: geography.regions.filter((place) => permitted(place.country)),
    cities: geography.cities.filter((place) => permitted(place.country)),
    cross_border: geography.cross_border.filter((place) => permitted(place.country)),
  };
  const removed = kept.regions.length + kept.cities.length + kept.cross_border.length < geography.regions.length + geography.cities.length + geography.cross_border.length;
  return {
    ...assessment, location_scope: scope,
    // The explanation can name a place that was removed.
    guidance: { ...assessment.guidance!, geography: { ...geography, ...kept, explanation: removed ? PLACES_REMOVED : geography.explanation } },
  };
}

export interface PolicyChanges {
  /** The minimum age the limits set, and whether it raised the range; null when no limit sets one. */
  age: (MinimumAge & { raised: boolean }) | null;
  location_scope: BriefLocationScope | null;
  /** Null without a country limit. absent_evidence: there was no place to check. */
  location_outcome: "absent_evidence" | "all_excluded" | "all_unresolvable" | "partially_kept" | null;
  locations: { removed_excluded: number; removed_unresolvable: number; kept: number } | null;
}

/**
 * The brief's targeting and assessment under the limits. The age range is incompatible when its maximum is below the
 * minimum age: it is refused, never widened (R3-1).
 */
export function applyPolicyConstraints(input: {
  constraints: readonly PolicyConstraint[]; targetCountry: string | null; recommendations: MetaRecommendations; assessment: BriefAssessment | null;
}): { ok: true; recommendations: MetaRecommendations; assessment: BriefAssessment | null; changes: PolicyChanges } | { ok: false; code: "policy_age_range_incompatible" } {
  const { constraints } = input;
  const scope = locationScopeOf(constraints);
  const locations = { removed_excluded: 0, removed_unresolvable: 0, kept: 0 };
  const keep = (country: unknown): boolean => {
    const code = iso(country);
    const outcome = code === null ? "removed_unresolvable" : targetingFor(constraints, code).excluded ? "removed_excluded" : "kept";
    locations[outcome] += 1;
    return outcome === "kept";
  };

  let targeting: Targeting = { ...input.recommendations.targeting };
  let assessment = input.assessment;
  if (scope) {
    for (const list of LOCATION_LISTS) {
      const entries = targeting[list] as unknown[] | undefined;
      if (Array.isArray(entries)) targeting = { ...targeting, [list]: entries.filter((entry) => keep(countryOf(entry))) };
    }
    assessment = assessment && constrainAssessment(assessment, constraints, keep);
  }

  const minimum = minimumAge(constraints, targetedCountries(input.targetCountry, targeting, assessment));
  const guidance = input.recommendations.advantage_plus_guidance;
  let seed = guidance?.seed_audience_suggestions;
  let raised = false;
  if (minimum) {
    const reason = `The minimum age is ${minimum.age}${minimum.country ? ` for ${countryName(minimum.country)}` : ""}: advertising policy rule ${minimum.rule} sets it.`;
    for (const range of [targeting, ...(seed ? [seed] : [])]) {
      if (!Number.isFinite(range.age_min) || !Number.isFinite(range.age_max) || range.age_max < minimum.age) return { ok: false, code: "policy_age_range_incompatible" };
    }
    if (targeting.age_min < minimum.age) { targeting = { ...targeting, age_min: minimum.age, age_reasoning: reason }; raised = true; }
    if (seed && seed.age_min < minimum.age) { seed = { ...seed, age_min: minimum.age, demographic_justification: reason }; raised = true; }
  }

  const { kept, removed_excluded, removed_unresolvable } = locations;
  return {
    ok: true,
    recommendations: { ...input.recommendations, targeting, ...(guidance && seed ? { advantage_plus_guidance: { ...guidance, seed_audience_suggestions: seed } } : {}) },
    assessment,
    changes: {
      age: minimum && { ...minimum, raised },
      location_scope: scope,
      location_outcome: !scope ? null : kept ? "partially_kept" : removed_excluded ? "all_excluded" : removed_unresolvable ? "all_unresolvable" : "absent_evidence",
      locations: scope && locations,
    },
  };
}

/** What a brief keeps about its assessment, in `brief_data.policy`. The database fixes it when the version is written (0072). */
export interface BriefPolicyRecord extends PolicyChanges {
  version: 1;
  channel: "meta";
  assessment_id: string;
  assessment_key: string;
  assessed_at: string;
  decision: "allow" | "allow_with_constraints";
  constraints: PolicyConstraint[];
  ruleset: { version: number; sha256: string };
  /** The stored package that was assessed: the brief's own, before its economics and assessment runs were added. */
  evidence_package_sha256: string | null;
  /** The answer and authorisation rows the assessment read. */
  inputs: { answer_ids: string[]; authorisation_ids: string[] };
}

/**
 * What the limits forbid in the objects about to be saved; empty when they hold. A second check, on the objects
 * themselves: `original` is what the model gave, whose maximum ages must be unchanged.
 */
export function validatePolicyConstraints(input: {
  constraints: readonly PolicyConstraint[]; targetCountry: string | null; original: MetaRecommendations;
  saved: { aiInsights: MetaRecommendations; assessment: BriefAssessment | null; policy: Pick<BriefPolicyRecord, "location_scope" | "constraints"> };
}): string[] {
  const { constraints, original, saved } = input;
  const problems: string[] = [];
  const { targeting } = saved.aiInsights;
  const seed = saved.aiInsights.advantage_plus_guidance?.seed_audience_suggestions;
  const originalSeed = original.advantage_plus_guidance?.seed_audience_suggestions;

  const minimum = minimumAge(constraints, targetedCountries(input.targetCountry, targeting, saved.assessment));
  for (const [name, now, before] of [["targeting", targeting, original.targeting], ["seed audience", seed, originalSeed]] as const) {
    if (!now) continue;
    if (minimum && !(now.age_min >= minimum.age)) problems.push(`${name}: age_min is below ${minimum.age}`);
    if (now.age_max !== before?.age_max) problems.push(`${name}: age_max changed`);
    if (now.age_min < (before?.age_min ?? 0)) problems.push(`${name}: age_min was lowered`);
  }

  if (canonicalJson(saved.policy.constraints) !== canonicalJson(constraints)) problems.push("the recorded constraints are not the assessment's");
  const scope = locationScopeOf(constraints);
  if (!scope) return problems;
  const forbidden = (country: string | null) => country === null || targetingFor(constraints, country).excluded;
  for (const list of LOCATION_LISTS) {
    if (((targeting[list] ?? []) as unknown[]).some((entry) => forbidden(countryOf(entry)))) problems.push(`${list}: a location outside the limits`);
  }
  const geography = saved.assessment?.guidance?.geography;
  if ([...(geography?.regions ?? []), ...(geography?.cities ?? []), ...(geography?.cross_border ?? [])].some((place) => forbidden(iso(place.country)))) {
    problems.push("geography: a place outside the limits");
  }
  for (const [name, recorded] of [["policy", saved.policy.location_scope], ["assessment", saved.assessment?.location_scope]] as const) {
    if (canonicalJson(recorded ?? null) !== canonicalJson(scope)) problems.push(`${name}: location_scope is missing or wrong`);
  }
  return problems;
}

/** A saved brief's recorded limits, for an assessment made again later (a changed budget): the same places stay out. */
export function constrainForBrief(assessment: BriefAssessment, briefData: unknown): BriefAssessment {
  const constraints = (briefData as { policy?: { constraints?: unknown } } | null | undefined)?.policy?.constraints;
  return Array.isArray(constraints) ? constrainAssessment(assessment, constraints as PolicyConstraint[]) : assessment;
}
