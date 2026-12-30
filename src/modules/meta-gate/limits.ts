import { CHECKED_META_RULES, uncheckedMetaRules } from "@/modules/creative/meta-wording";
import type { PolicyAssessment, RecordedConstraint } from "@/modules/policy/contract";
import type { COUNTRIES_CONFIRMED } from "@/modules/policy/engine";

/**
 * The conditions an `allow_with_constraints` result sets, and whether a brief can keep them (OT-ONEOFF-01, R3-5; owner
 * decision RA-5, 2026-12-27). Pure: no I/O, no clock.
 */
export type PolicyConstraint = RecordedConstraint;

/**
 * The wording rules that turn on meaning or on the picture, with what the merchant has to look at (RA-5). The model is told
 * each one, the brief says that it was not checked, and the merchant confirms it. The other five are read by code
 * (creative/meta-wording.ts). A rule in neither list cannot be kept, so it refuses the brief.
 */
export const MERCHANT_CHECKED_RULES: Readonly<Record<string, string>> = Object.freeze({
  no_inferiority_statements: "Nothing in the ad makes people feel bad about their body, looks or hygiene.",
  health_focus_not_pleasure: "The ad is about health, not sexual pleasure.",
  no_pinching_fat_directions: "The photo or video has no close-up of someone pinching body fat.",
});

const SUPPORTED_LIMITS = new Set(["min_age", "excluded_countries", "allowed_countries_only"]);
export const countriesOf = (constraint: PolicyConstraint): string[] | null => {
  const countries = constraint.constraint.countries;
  return Array.isArray(countries) && countries.every((c) => typeof c === "string") ? (countries as string[]) : null;
};

/** The wording rules among the constraints, each once, in order. */
export const textRulesOf = (constraints: readonly PolicyConstraint[]): string[] =>
  [...new Set(constraints.filter((c) => c.constraint.type === "text_rule").map((c) => String(c.constraint.rule)))];

const knownTextRule = (rule: string) => CHECKED_META_RULES.includes(rule) || Object.hasOwn(MERCHANT_CHECKED_RULES, rule);
/** The wording rules the merchant has to confirm: those no computer check covers. */
export const merchantRulesOf = (constraints: readonly PolicyConstraint[]): string[] => uncheckedMetaRules(textRulesOf(constraints));

export type LimitsSupport =
  | { ok: true }
  | { ok: false; reason: "constraint_unsupported" | "no_permitted_country" | "permitted_geography_unknown" | "target_market_excluded" };

/** The engine's own reason. This file reads the policy module's types only, so the type checker keeps the two the same. */
const COUNTRIES_CONFIRMED_REASON: typeof COUNTRIES_CONFIRMED = "audience_countries_confirmed";

/**
 * Whether an allow_with_constraints result can be honoured (R3-5): every constraint is a supported type, the permitted
 * set P (every country, minus every excluded one, within every allowed-only list) is established to be non-empty, and
 * a known Phase 5 target market is in P. An unknown target market is absent evidence, never an exclusion. A wording rule
 * is supported when code checks it or the merchant confirms it (RA-5).
 *
 * P is established non-empty only from evidence (review finding D-1). With an allowed-only list, P is that list's
 * intersection with the others minus the exclusions: finite, so computed exactly. With exclusions only, P is "every
 * country" minus them, and no authoritative country domain exists to subtract from (the ruleset schema admits any two
 * capital letters, ruleset.ts; nothing bounds an exclusion list), so P is known to be non-empty only when a known
 * target market lies outside every exclusion. Otherwise it fails closed: `permitted_geography_unknown`.
 */
export function limitsSupport({ constraints, reasons }: Pick<PolicyAssessment, "constraints" | "reasons">, targetCountry: string | null): LimitsSupport {
  // The merchant will show the ad only where Meta allows it (ruleset v4), so the shop's own country rules nothing out.
  const confirmed = reasons.includes(COUNTRIES_CONFIRMED_REASON);
  const excluded = new Set<string>();
  const allowLists: Array<Set<string>> = [];
  for (const constraint of constraints) {
    const { type } = constraint.constraint;
    if (type === "text_rule" && knownTextRule(String(constraint.constraint.rule))) continue;
    if (!SUPPORTED_LIMITS.has(type)) return { ok: false, reason: "constraint_unsupported" };
    if (type === "min_age") continue;
    const countries = countriesOf(constraint);
    if (!countries) return { ok: false, reason: "constraint_unsupported" };
    if (type === "excluded_countries") countries.forEach((c) => excluded.add(c));
    else allowLists.push(new Set(countries));
  }
  const permitted = (country: string) => !excluded.has(country) && allowLists.every((list) => list.has(country));
  const target = targetCountry?.trim().toUpperCase() || null;
  if (allowLists.length > 0 && ![...allowLists[0]].some(permitted)) return { ok: false, reason: "no_permitted_country" };
  if (confirmed) return { ok: true };
  if (target && !permitted(target)) return { ok: false, reason: "target_market_excluded" };
  if (allowLists.length === 0 && excluded.size > 0 && !target) return { ok: false, reason: "permitted_geography_unknown" };
  return { ok: true };
}
