import type { PolicyProductEvidence } from "./contract";

/**
 * Signal words (Phase 6.5, task 2), matched exactly as the ruleset's signal policy says (G1, G1-15-A1):
 *  - case-insensitive, whole words or whole phrases: a match may not touch a letter or digit on either side;
 *  - per area, in order: (1) a term that itself contains one of the area's exclusion phrases is matched on the
 *    unmodified text; (2) every exclusion phrase is removed; (3) the remaining terms are matched on what is left.
 * Fields: the product's title, description excerpt, each tag, product type and vendor, and every variant's title and
 * option values. A signal is weak evidence: it can only make a cleared area unresolved (engine.ts), never clear or
 * soften an outcome.
 */

interface Term {
  readonly term: string;
  readonly pattern: RegExp;
}

export interface AreaSignals {
  readonly area: string;
  /** Terms containing an exclusion phrase: matched on the unmodified text. */
  readonly whole: readonly Term[];
  /** Every other term: matched after the exclusion phrases are removed. */
  readonly rest: readonly Term[];
  readonly exclusions: readonly RegExp[];
}

const ESCAPE = /[.*+?^${}()|[\]\\/-]/g;

/** A whole-word, whole-phrase matcher for lowercase text. Built with RegExp so no regex is assembled from raw input. */
function phrasePattern(phrase: string, global: boolean): RegExp {
  return new RegExp(`(?<![a-z0-9])${phrase.replace(ESCAPE, "\\$&")}(?![a-z0-9])`, global ? "g" : "");
}

export function normaliseSignalText(text: string): string {
  return text.normalize("NFC").toLowerCase();
}

export function prepareSignals(areas: Record<string, { terms: readonly string[]; exclusions: readonly string[] }>): readonly AreaSignals[] {
  return Object.keys(areas).sort().map((area) => {
    const terms = [...new Set(areas[area].terms.map(normaliseSignalText))];
    const exclusions = [...new Set(areas[area].exclusions.map(normaliseSignalText))];
    const exclusionTests = exclusions.map((phrase) => phrasePattern(phrase, false));
    const isWhole = (term: string) => exclusionTests.some((pattern) => pattern.test(term));
    const toTerm = (term: string): Term => ({ term, pattern: phrasePattern(term, false) });
    return Object.freeze({
      area,
      whole: Object.freeze(terms.filter(isWhole).map(toTerm)),
      rest: Object.freeze(terms.filter((term) => !isWhole(term)).map(toTerm)),
      exclusions: Object.freeze(exclusions.map((phrase) => phrasePattern(phrase, true))),
    });
  });
}

/** The product's own text that signals read: never another product's, never generated copy. */
export function signalTexts(evidence: PolicyProductEvidence): string[] {
  const texts = [evidence.title, evidence.description_excerpt ?? "", ...evidence.tags, evidence.product_type ?? "", evidence.vendor ?? ""];
  for (const variant of evidence.variants) {
    texts.push(variant.title);
    for (const option of variant.selected_options) texts.push(option.value);
  }
  return texts.filter((text) => text.length > 0);
}

/** The terms that hit, per area. */
export function signalHits(signals: readonly AreaSignals[], texts: readonly string[]): Map<string, Set<string>> {
  const hits = new Map<string, Set<string>>();
  const lowered = texts.map(normaliseSignalText);
  for (const area of signals) {
    const found = new Set<string>();
    for (const raw of lowered) {
      for (const { term, pattern } of area.whole) if (pattern.test(raw)) found.add(term);
      let rest = raw;
      for (const exclusion of area.exclusions) rest = rest.replace(exclusion, " ");
      for (const { term, pattern } of area.rest) if (pattern.test(rest)) found.add(term);
    }
    if (found.size > 0) hits.set(area.area, found);
  }
  return hits;
}
