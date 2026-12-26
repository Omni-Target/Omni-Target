import { describe, expect, it } from "vitest";
import { copyLimitErrors, hookLimitErrors, hookSetErrors, ruleIds, TEXT_LIMITS } from "./structure";

// The approved limits on generated text (Phase 6, task 5; I3). Over a limit is refused, never cut.

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");
const GOOD = { headline: "Linen that breathes", primaryText: "It is cut wide. It moves with you.", description: "Wide-leg linen pants.", angleUsed: "Comfort" };
const copy = (changes: Partial<typeof GOOD>) => ruleIds(copyLimitErrors({ ...GOOD, ...changes }));
const HOOK = { angle: "Problem / Friction", on_screen_text: "Too hot to think", visual_cue: "Close-up of the weave." };
const hook = (changes: Partial<typeof HOOK>) => ruleIds(hookLimitErrors([{ ...HOOK, ...changes }]));

it("holds the approved limits", () => {
  expect(TEXT_LIMITS).toEqual({ headlineWords: 8, primaryTextSentences: { min: 2, max: 3 }, descriptionWords: 19, hooks: 3, hookOnScreenWords: 8, visualDirectionCharacters: 300 });
});

describe("copy", () => {
  it("passes within every limit", () => {
    expect(copyLimitErrors(GOOD)).toEqual([]);
    expect(copy({ headline: words(8), primaryText: "One here. Two here. Three here.", description: words(19) })).toEqual([]);
  });

  it.each([
    [{ headline: words(9) }, ["headline_words"]],
    [{ headline: "✨" }, ["headline_words"]],
    [{ primaryText: "Only one." }, ["primary_text_sentences"]],
    [{ primaryText: "One. Two. Three. Four." }, ["primary_text_sentences"]],
    [{ description: "One here. Two here." }, ["description_sentences"]],
    [{ description: "" }, ["description_sentences"]],
    [{ description: words(20) }, ["description_words"]],
    [{ description: `${words(12)}. ${words(12)}.` }, ["description_sentences", "description_words"]],
    [{ angleUsed: " " }, ["angle_used_missing"]],
    [{ headline: words(9), primaryText: "Only one." }, ["headline_words", "primary_text_sentences"]],
  ])("%j breaks %j", (changes, ids) => expect(copy(changes)).toEqual(ids));

  it("tells the retry the count and the limit", () => {
    expect(copyLimitErrors({ ...GOOD, headline: words(11) })[0].message).toBe("The headline has 11 words. It must have 1 to 8.");
  });
});

describe("hooks", () => {
  it("caps the on-screen text at 8 words and refuses an empty one", () => {
    expect(hook({ on_screen_text: words(8) })).toEqual([]);
    expect(hook({ on_screen_text: words(9) })).toEqual(["hook_on_screen_words"]);
    expect(hook({ on_screen_text: "…" })).toEqual(["hook_on_screen_words"]);
  });

  it("caps the visual direction at 300 code points after NFC", () => {
    expect(hook({ visual_cue: "x".repeat(300) })).toEqual([]);
    expect(hook({ visual_cue: "x".repeat(301) })).toEqual(["visual_direction_characters"]);
    expect(hook({ visual_cue: "🧵".repeat(300) })).toEqual([]);          // 600 UTF-16 units
    expect(hook({ visual_cue: "e\u0301".repeat(300) })).toEqual([]);     // 600 code points before NFC
    expect(hook({ visual_cue: "🧵".repeat(301) })).toEqual(["visual_direction_characters"]);
  });

  it("checks every hook and names each broken rule once", () => {
    const long = { ...HOOK, on_screen_text: words(9) };
    const broken = hookLimitErrors([long, HOOK, { ...long, angle: "Identity / Status", visual_cue: "x".repeat(301) }]);
    expect(broken).toHaveLength(3);
    expect(ruleIds(broken)).toEqual(["hook_on_screen_words", "visual_direction_characters"]);
  });
});

describe("a set of hooks", () => {
  const full = (angle: string, changes = {}) => ({ ...HOOK, angle, primary_text_hook: "See the weave.", ...changes });
  const SET = [full("Problem / Friction"), full("Identity / Status"), full("Material / Craftsmanship")];
  const set = (hooks: typeof SET) => ruleIds(hookSetErrors(hooks));

  it("is exactly three, with distinct angles", () => {
    expect(set(SET)).toEqual([]);
    expect(set([])).toEqual(["hook_count"]);
    expect(set(SET.slice(0, 2))).toEqual(["hook_count"]);
    expect(set([...SET, full("Offer / Risk Reversal")])).toEqual(["hook_count"]);
    expect(set([SET[0], SET[0], SET[2]])).toEqual(["hook_angles_distinct"]);
  });

  it("has no empty text, and every hook within its limits", () => {
    expect(set([full("Problem / Friction", { visual_cue: " " }), SET[1], SET[2]])).toEqual(["hook_text_missing"]);
    expect(set([full("Problem / Friction", { primary_text_hook: "" }), SET[1], SET[2]])).toEqual(["hook_text_missing"]);
    expect(set([SET[0], SET[1], full("Material / Craftsmanship", { on_screen_text: words(9), visual_cue: "x".repeat(301) })]))
      .toEqual(["hook_on_screen_words", "visual_direction_characters"]);
  });
});
