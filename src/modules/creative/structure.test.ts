import { expect, it } from "vitest";
import { fieldLimitErrors, ruleIds, TEXT_LIMITS, type LimitedField } from "./structure";

// The approved limits on generated text (Phase 6, task 5; I3). Text over one is corrected, never cut inside a sentence.

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
const broken = (field: LimitedField, text: string) => ruleIds(fieldLimitErrors(field, text));

it("holds the approved limits", () => {
  expect(TEXT_LIMITS).toEqual({ headlineWords: 8, primaryTextSentences: { min: 2, max: 3 }, descriptionWords: 19, hooks: 3, hookOnScreenWords: 8, visualDirectionCharacters: 300 });
});

it.each<[LimitedField, string, string[]]>([
  ["headline", "Linen that breathes", []],
  ["headline", words(8), []],
  ["headline", words(9), ["headline_words"]],
  ["headline", "✨", ["headline_words"]],
  ["primaryText", "It is cut wide. It moves with you.", []],
  ["primaryText", "One here. Two here. Three here.", []],
  ["primaryText", "Only one.", ["primary_text_sentences"]],
  ["primaryText", "One. Two. Three. Four.", ["primary_text_sentences"]],
  ["description", words(19), []],
  ["description", "One here. Two here.", ["description_sentences"]],
  ["description", words(20), ["description_words"]],
  ["description", `${words(12)}. ${words(12)}.`, ["description_sentences", "description_words"]],
  ["on_screen_text", words(8), []],
  ["on_screen_text", words(9), ["hook_on_screen_words"]],
  ["on_screen_text", "…", ["hook_on_screen_words"]],
  // Code points after NFC.
  ["visual_cue", "x".repeat(300), []],
  ["visual_cue", "x".repeat(301), ["visual_direction_characters"]],
  ["visual_cue", "🧵".repeat(300), []],          // 600 UTF-16 units
  ["visual_cue", "e\u0301".repeat(300), []],     // 600 code points before NFC
  ["visual_cue", "🧵".repeat(301), ["visual_direction_characters"]],
])("%s %j breaks %j", (field, text, ids) => expect(broken(field, text)).toEqual(ids));

it("tells the correction the count and the limit", () => {
  expect(fieldLimitErrors("headline", words(11))[0].message).toBe("The headline has 11 words. It must have 1 to 8.");
});
