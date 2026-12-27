// @vitest-environment node
import { describe, expect, it } from "vitest";
import { getForbiddenSiblingProducts, sanitizeLeakedTokens, siblingTitlesIn, tokenize, withoutSiblingTitles, type CatalogItem, type TargetProductContext } from "@/lib/validate-brief";
import { canHold, wordsOf } from "./name-words";
import { wordingErrors } from "./validate-copy";

/**
 * The word check that comes before the name patterns saves time and changes nothing (Phase 6, generation performance). The
 * searches as they were, a pattern for every name, are repeated here, and both must agree on every text.
 */
const words = (title: string) => title.toLowerCase().match(/[a-z0-9]+/g);
const patternOf = (title: string) => (words(title)?.length ? new RegExp(`\\b${words(title)!.join("[^a-z0-9]+")}\\b`, "gi") : null);
const before = {
  withoutSiblingTitles(description: string, title: string, siblings: readonly string[]) {
    const own = tokenize(title);
    let text = description;
    for (const sibling of siblings) {
      if (sibling.trim().toLowerCase() === title.trim().toLowerCase()) continue;
      const tokens = [...tokenize(sibling)];
      if (tokens.length === 0 || tokens.every((token) => own.has(token))) continue;
      const pattern = patternOf(sibling);
      if (pattern) text = text.replace(pattern, " ");
    }
    return text;
  },
  replaced(text: string, target: TargetProductContext, catalog: CatalogItem[]) {
    for (const sibling of getForbiddenSiblingProducts(target, catalog)) {
      const pattern = patternOf(sibling.title);
      if (pattern) text = text.replace(pattern, target.title);
    }
    return text;
  },
  namedIn(text: string, names: readonly string[]) {
    return names.map((name) => name.trim()).filter((name) => name.length >= 4 && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text));
  },
};

/** The same sequence in every run. */
function sequence(seed: number) {
  let state = seed;
  const next = (below: number) => { state = (state * 1_103_515_245 + 12_345) % 2_147_483_648; return Math.floor((state / 2_147_483_648) * below); };
  return { next, pick: <T>(from: readonly T[]) => from[next(from.length)] };
}
// Other scripts, accents, signs that fold to a Latin letter (the Kelvin sign, the long s), underscores, digits and marks.
const PIECES = ["Silk", "silk", "BLAZER", "Blazer", "Café", "CAFÉ", "Ọmọ", "Àdìrẹ", "Naïve", "丝绸", "шёлк", "\u212Ailt", "Kilt", "\u017Filk", "İstanbul", "istanbul", "snake_case", "snake", "2", "02", "No.", "(Noir)", "Noir",
  "Ego", "Pants", "Dress", "the", "of", "T-Shirt", "T", "Shirt", "O'Neil", "50%", "$&", "$1", "A.B", "—", "é", "s"];
const GLUE = [" ", " ", " ", "-", " - ", "'s ", "_", "", ", ", "\n", "/"];

describe("the word check before a name is searched for", () => {
  it("knows a name's words however they are written, and always lets a name without Latin letters through", () => {
    expect([...wordsOf("The Café-Dress, no. 2_b")]).toEqual(["the", "caf", "dress", "no", "2", "b"]);
    expect(canHold(wordsOf("a silk blazer"), ["silk", "blazer"])).toBe(true);
    expect(canHold(wordsOf("silky blazers"), ["silk", "blazer"])).toBe(false);
    expect(canHold(wordsOf("anything"), [...wordsOf("丝绸")])).toBe(true);
  });

  it("finds, takes out and replaces the same names as a search for every one, over thousands of texts", () => {
    const { next, pick } = sequence(20_261_227);
    const joined = (count: number) => Array.from({ length: count }, () => pick(PIECES) + pick(GLUE)).join("");
    let [found, removed, replaced] = [0, 0, 0];
    for (let round = 0; round < 3_000; round += 1) {
      const names = Array.from({ length: 12 }, () => joined(1 + next(3)));
      const text = Array.from({ length: 4 }, () => (next(2) ? pick(names) : joined(2)) + pick(GLUE)).join("");
      const target: TargetProductContext = { id: "target", title: joined(2), description: joined(3), tags: [] };
      const catalog = names.map((title, index) => ({ id: `p-${index}`, title }));

      const without = withoutSiblingTitles(text, target.title, names);
      expect(without).toBe(before.withoutSiblingTitles(text, target.title, names));
      expect(siblingTitlesIn(text, target.title, names)).toEqual(names.filter((name) => before.withoutSiblingTitles(text, target.title, [name]) !== text));

      const reported = wordingErrors(text, names).filter((error) => error.startsWith("Sibling product reference")).map((error) => /"([^]*)"$/.exec(error)![1]);
      expect(reported).toEqual(before.namedIn(text, names));

      const hook = { hook_type: "", angle: "", angle_source_product: "", visual_cue: text, on_screen_text: "", primary_text_hook: "" };
      const [cleaned] = sanitizeLeakedTokens({ target_product_title: "", creative_hooks: [hook] } as unknown as Parameters<typeof sanitizeLeakedTokens>[0], target, catalog).creative_hooks!;
      expect(cleaned.visual_cue).toBe(before.replaced(text, target, catalog));

      found += reported.length;
      removed += Number(without !== text);
      replaced += Number(cleaned.visual_cue !== text);
    }
    // The texts really do hold names: agreeing on nothing would prove nothing.
    for (const times of [found, removed, replaced]) expect(times).toBeGreaterThan(1_000);
  });
});
