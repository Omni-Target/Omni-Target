import { HEALTH_CLAIM } from "./claim-rules";
import { clean, positiveMatches, statements } from "./claim-text";
import type { ClaimText } from "./claims";

/**
 * Meta's wording restrictions that words alone can check (Phase 6, task 6; decision A3-b), by the rule IDs the Meta
 * ruleset gives a restricted product (`constraint_catalogue.text_rules`). NOT WIRED: which rules apply to a product is the
 * Meta gate's answer, and the gate is separate work. Until it calls this, no brief is checked against these rules.
 *
 * These read words in English, not meaning: a pass says only that none of the listed wording was found. It is not Meta's
 * approval. The other rules (inferiority, sexual pleasure, pinching fat) turn on meaning, so `uncheckedMetaRules` names
 * them instead of passing them.
 */
export const META_WORDING_RULES_VERSION = 1 as const;

const DISEASE = "(?:diabet\\w+|herpes|(?:hypo|hyper)?thyroid\\w*|psoriasis|ebola|cancers?|tumou?rs?|autis\\w+|alzheimer\\w*|parkinson\\w*|als|hiv|aids)";
const CURE = "(?:cur(?:es?|ed|ing)|heal(?:s|ed|ing)?|eliminat(?:es?|ed|ing)|revers(?:es?|ed|ing)|eradicat(?:es?|ed|ing)|get(?:s|ting)? rid of|remed(?:y|ies))";
const CURES_DISEASE = new RegExp(`\\b${CURE}\\b[^.!?\\n]{0,60}\\b${DISEASE}\\b|\\b${DISEASE}\\b[^.!?\\n]{0,30}\\b(?:cures?|cured|healed|eliminated|reversed|remed(?:y|ies))\\b|\\b${DISEASE}[\\s-]+free\\b`, "gi");

const WEIGHT_LOSS = /\b(?:los(?:e|es|ing|t)|shed(?:s|ding)?|burn(?:s|ing)?|melt(?:s|ing)?|drop(?:s|ping)?) (?:[\w-]+ ){0,3}(?:weight|fat|pounds|lbs?|kilos?|kg|inches|sizes?)\b|\b(?:weight|fat)[\s-]*loss\b|\bslim(?:s|ming| down)\b/gi;
const WEARING = /\b(?:wear(?:s|ing|able)?|worn|put(?:ting)? (?:it|this) on|belts?|waist (?:trainer|cincher)s?|corsets?|shapewear|leggings|bands?|patch(?:es)?|bracelets?|rings?|insoles?)\b/i;
const ALONE = /\b(?:just|only|simply|solely|alone|all you (?:need|do)|nothing (?:else|more)|(?:no|without|zero) (?:\w+ ){0,2}(?:diet(?:s|ing)?|exercis(?:e|ing)|work(?:ing)?[\s-]*outs?|gym|effort))\b/i;

const WEAPON = "(?:guns?|firearms?|handguns?|pistols?|rifles?|shotguns?|revolvers?|ammo|ammunition|bullets|explosives?|grenades?|tasers?|stun guns?|pepper spray|switchblades?|daggers?|swords?|crossbows?|weapons?)";
/** A weapon named to say what an accessory is for is not a weapon offered. */
const FOR_WEAPONS = "(?![\\s-]+(?:safes?|cases?|bags?|holsters?|slings?|scopes?|sights?|optics?|mounts?|racks?|lights?|lasers?|grips?|rests?|cleaning|care|locks?|belts?|cabinets?|storage|accessor(?:y|ies)|parts?|cans?|box(?:es)?|owners?|range)\\b)";
const OFFERS_WEAPON = new RegExp(`\\b(?:buy|shop|order|get|grab|own|purchase|sell(?:s|ing)?|sale on|deals? on|new|your (?:new|next|first))\\b (?:(?!for\\b|to\\b|with\\b)[\\w-]+ ){0,3}${WEAPON}\\b${FOR_WEAPONS}|\\b${WEAPON}\\b${FOR_WEAPONS} (?:for sale|in stock|on sale|available)\\b`, "gi");

/** "Non-alcoholic wine" and "alcohol-free gin" name the product as it is. */
const WITHOUT_ALCOHOL = /\b(?:non[\s-]*alcoholic|(?:alcohol|booze)[\s-]*free|(?:zero|no|without|0(?:\.0)? ?%) (?:alcohol|proof)|zero[\s-]*proof|de-?alcoholi[sz]ed|free (?:of|from) alcohol|virgin)\b(?:[\s-]+(?:\w+[\s-]+)?(?:beers?|wines?|spirits?|gins?|rums?|vodkas?|whisk(?:e)?ys?|tequilas?|champagnes?|proseccos?|cocktails?|ales?|lagers?|ciders?|liquors?|drinks?))?/gi;
const ALCOHOL = /\b(?:alcohol(?:ic)?|booz[ey]\w*|beers?|wines?|gin|rum|vodka|whisk(?:e)?y|tequila|bourbon|champagne|prosecco|cocktails?|lagers?|liquors?|spirits|sak[eé]|drunk|tipsy|buzzed|hangovers?|get(?:ting)? (?:drunk|a buzz)|\d+(?:\.\d+)? ?% (?:abv|alcohol))\b/gi;

type Check = (statement: string) => string | null;
const first = (pattern: RegExp): Check => (statement) => positiveMatches(statement, pattern)[0]?.[0] ?? null;

const CHECKS: Readonly<Record<string, Check>> = Object.freeze({
  no_cure_claims_11_diseases: first(CURES_DISEASE),
  no_wearable_only_weight_claims: (statement) => (WEARING.test(statement) && ALONE.test(statement) ? first(WEIGHT_LOSS)(statement) : null),
  no_health_claims_cannabis: first(HEALTH_CLAIM),
  no_weapon_offered: first(OFFERS_WEAPON),
  no_alcohol_depiction: (statement) => first(ALCOHOL)(statement.replace(WITHOUT_ALCOHOL, (found) => " ".repeat(found.length))),
});

export const CHECKED_META_RULES: readonly string[] = Object.keys(CHECKS);

/** The restrictions that cannot be checked by words, for the caller to refuse or show: never read as passed. */
export const uncheckedMetaRules = (rules: readonly string[]): string[] => rules.filter((rule) => !Object.hasOwn(CHECKS, rule));

export interface MetaWordingProblem { rule: string; surface: ClaimText["surface"]; text: string }

export function metaWordingProblems(texts: readonly ClaimText[], rules: readonly string[]): MetaWordingProblem[] {
  return rules.filter((rule) => Object.hasOwn(CHECKS, rule)).flatMap((rule) => texts.flatMap(({ surface, text }) =>
    statements(clean(text)).flatMap((statement) => {
      const found = CHECKS[rule](statement.text);
      return found ? [{ rule, surface, text: found }] : [];
    })));
}
