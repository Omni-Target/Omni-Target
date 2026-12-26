import { countCharacters, countSentences, countWords } from "./counting";

/**
 * The approved limits on generated text (Phase 6, task 5; I3), checked here because the API enforces no count or length.
 * Text over a limit is refused and regenerated once, never cut. Each broken rule has an ID, recorded with the attempt in
 * `failed_rule_ids`, and a message for the retry.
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

export function copyLimitErrors(copy: { headline: string; primaryText: string; description: string; angleUsed: string }): BrokenRule[] {
  const broken: BrokenRule[] = [];
  const headlineWords = countWords(copy.headline);
  if (headlineWords < 1 || headlineWords > TEXT_LIMITS.headlineWords) {
    broken.push({ id: "headline_words", message: `The headline has ${headlineWords} words. It must have 1 to ${TEXT_LIMITS.headlineWords}.` });
  }
  const { min, max } = TEXT_LIMITS.primaryTextSentences;
  const sentences = countSentences(copy.primaryText);
  if (sentences < min || sentences > max) {
    broken.push({ id: "primary_text_sentences", message: `The primary text has ${sentences} sentence(s). It must have ${min} or ${max}.` });
  }
  const descriptionSentences = countSentences(copy.description);
  if (descriptionSentences !== 1) {
    broken.push({ id: "description_sentences", message: `The description has ${descriptionSentences} sentences. It must have exactly 1.` });
  }
  const descriptionWords = countWords(copy.description);
  if (descriptionWords > TEXT_LIMITS.descriptionWords) {
    broken.push({ id: "description_words", message: `The description has ${descriptionWords} words. It must have at most ${TEXT_LIMITS.descriptionWords}.` });
  }
  if (countWords(copy.angleUsed) < 1) broken.push({ id: "angle_used_missing", message: "angleUsed is empty. Name the angle the copy leads on." });
  return broken;
}

/** The limits on hooks that are otherwise usable: their number, angles and claims are checked by validate-brief.ts. */
export function hookLimitErrors(hooks: ReadonlyArray<{ angle: string; on_screen_text: string; visual_cue: string }>): BrokenRule[] {
  return hooks.flatMap((hook) => {
    const broken: BrokenRule[] = [];
    const words = countWords(hook.on_screen_text);
    if (words < 1 || words > TEXT_LIMITS.hookOnScreenWords) {
      broken.push({ id: "hook_on_screen_words", message: `Hook ${hook.angle}: ${words} on-screen words; 1 to ${TEXT_LIMITS.hookOnScreenWords} allowed.` });
    }
    const characters = countCharacters(hook.visual_cue);
    if (characters > TEXT_LIMITS.visualDirectionCharacters) {
      broken.push({ id: "visual_direction_characters", message: `Hook ${hook.angle}: visual direction of ${characters} characters; at most ${TEXT_LIMITS.visualDirectionCharacters} allowed.` });
    }
    return broken;
  });
}

/**
 * Whether a whole set of hooks meets the rules: exactly three, with distinct angles and no empty text, each within its
 * limits. Used for hooks saved with an earlier version, which may be older than these rules.
 */
export function hookSetErrors(hooks: ReadonlyArray<{ angle: string; on_screen_text: string; visual_cue: string; primary_text_hook: string }>): BrokenRule[] {
  const broken: BrokenRule[] = [];
  if (hooks.length !== TEXT_LIMITS.hooks) broken.push({ id: "hook_count", message: `${hooks.length} hooks; exactly ${TEXT_LIMITS.hooks} required.` });
  if (new Set(hooks.map((hook) => hook.angle)).size !== hooks.length) broken.push({ id: "hook_angles_distinct", message: "Two hooks share an angle." });
  if (hooks.some((hook) => !hook.visual_cue.trim() || !hook.primary_text_hook.trim())) broken.push({ id: "hook_text_missing", message: "A hook has an empty text." });
  return [...broken, ...hookLimitErrors(hooks)];
}

/** Each broken rule's ID once, for the attempt's record. */
export const ruleIds = (broken: readonly BrokenRule[]): string[] => [...new Set(broken.map((rule) => rule.id))].sort();
