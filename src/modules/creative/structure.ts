import { countCharacters, countSentences, countWords } from "./counting";

/**
 * The approved limits on generated text (Phase 6, task 5; I3), checked here because the API enforces no count or length.
 * Text over a limit is corrected once, never cut inside a sentence (lib/campaigns/brief-repair.ts). Each broken rule has an
 * ID, recorded with the attempt in `failed_rule_ids`, and a message for the correction.
 */
export const TEXT_LIMITS = Object.freeze({
  headlineWords: 8,
  primaryTextSentences: Object.freeze({ min: 2, max: 3 }),
  descriptionWords: 19,
  hooks: 3,
  hookOnScreenWords: 8,
  visualDirectionCharacters: 300,
});

export interface BrokenRule {
  id: string;
  message: string;
}

export type LimitedField = "headline" | "primaryText" | "description" | "on_screen_text" | "visual_cue";

/** The limits one field breaks. */
export function fieldLimitErrors(field: LimitedField, text: string): BrokenRule[] {
  const words = countWords(text);
  switch (field) {
    case "headline":
      return words < 1 || words > TEXT_LIMITS.headlineWords
        ? [{ id: "headline_words", message: `The headline has ${words} words. It must have 1 to ${TEXT_LIMITS.headlineWords}.` }] : [];
    case "primaryText": {
      const { min, max } = TEXT_LIMITS.primaryTextSentences;
      const count = countSentences(text);
      return count < min || count > max
        ? [{ id: "primary_text_sentences", message: `The primary text has ${count} sentence(s). It must have ${min} or ${max}.` }] : [];
    }
    case "description": {
      const count = countSentences(text);
      return [
        ...(count !== 1 ? [{ id: "description_sentences", message: `The description has ${count} sentences. It must have exactly 1.` }] : []),
        ...(words > TEXT_LIMITS.descriptionWords ? [{ id: "description_words", message: `The description has ${words} words. It must have at most ${TEXT_LIMITS.descriptionWords}.` }] : []),
      ];
    }
    case "on_screen_text":
      return words < 1 || words > TEXT_LIMITS.hookOnScreenWords
        ? [{ id: "hook_on_screen_words", message: `The on-screen text has ${words} words. It must have 1 to ${TEXT_LIMITS.hookOnScreenWords}.` }] : [];
    case "visual_cue": {
      const characters = countCharacters(text);
      return characters > TEXT_LIMITS.visualDirectionCharacters
        ? [{ id: "visual_direction_characters", message: `The visual direction has ${characters} characters. It must have at most ${TEXT_LIMITS.visualDirectionCharacters}.` }] : [];
    }
  }
}

/** Each broken rule's ID once, for the attempt's record. */
export const ruleIds = (broken: readonly BrokenRule[]): string[] => [...new Set(broken.map((rule) => rule.id))].sort();
