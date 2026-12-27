/**
 * How generated copy is counted (Phase 6, task 5; I3): our own rules, the same on every Node build. `Intl.Segmenter` is
 * not used, because its results depend on the ICU data bundled with Node. Raise the version on any change to a result.
 *
 * Words, over NFC text with its whitespace collapsed: a word starts with a letter or digit and may be joined inside by an
 * apostrophe or a hyphen, and between digits by a decimal point or a slash. A comma never joins: "1,000" is two words. A
 * URL or domain, and an abbreviation ("e.g.", "U.S."), is one word. Emoji and standalone punctuation are none.
 *
 * Sentences, over NFC text with its line breaks kept: a sentence ends at `.`, `!`, `?`, `…` or `...` followed by
 * whitespace or the end of the text, and at the end of a line. Closing quotes and brackets belong to the sentence they
 * close. A stretch without a word is no sentence, so an end mark followed by a line break ends one sentence, not two.
 * Decimals, domains, the abbreviations below and initials ("U.S.") end none. A lone initial ("size M.") is an ordinary
 * word, so its full stop does end the sentence.
 */
export const TEXT_COUNT_RULES_VERSION = 1;

const ABBREVIATIONS = ["e.g.", "i.e.", "etc.", "vs.", "mr.", "mrs.", "ms.", "dr.", "st.", "no.", "approx."];
const ABBREVIATION = new RegExp(`(?<![\\p{L}\\p{N}\\p{M}])(?:${ABBREVIATIONS.map((a) => a.replaceAll(".", "\\.")).join("|")})`, "giu");
const INITIALS = /(?<![\p{L}\p{N}\p{M}])(?:\p{L}\.){2,}/gu;
/** A path never takes the punctuation that ends the sentence it stands in. */
const URL_OR_DOMAIN = /(?<![\p{L}\p{N}\p{M}])(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/(?:\S*[^\s.,;:!?…'"”’»)\]])?|[?#]\S*[^\s.,;:!?…'"”’»)\]])?/giu;
/** A digit, # or * turned into an emoji ("1️⃣"). */
const KEYCAP = /[0-9#*]\uFE0F?\u20E3/gu;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?:(?:['’\u2010\u2011-]|(?<=\p{N})[./](?=\p{N}))[\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*/gu;
const HAS_WORD = /[\p{L}\p{N}]/u;
const LINE_BREAK = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/u;
const SENTENCE_BREAK = /(?<=[.!?…]["'”’»)\]]*)\s+/u;

/** The text in NFC, with every full stop that ends no sentence taken out of the way. */
function prepare(text: string): string {
  return text.normalize("NFC")
    .replace(KEYCAP, " ")
    .replace(URL_OR_DOMAIN, "URL")
    .replace(ABBREVIATION, "ABBR")
    .replace(INITIALS, "ABBR");
}

export function countWords(text: string): number {
  return prepare(text.replace(/\s+/gu, " ")).match(WORD)?.length ?? 0;
}

/** The text's sentences, whole and in order, by the rules that count them. */
export function sentences(text: string): string[] {
  const whole = text.normalize("NFC");
  // A full stop that ends no sentence is covered, at the same length, so the pieces are cut from the text itself.
  const cover = (fill: string) => (part: string) => fill.repeat(part.length);
  const covered = whole.replace(KEYCAP, cover(" ")).replace(URL_OR_DOMAIN, cover("x")).replace(ABBREVIATION, cover("x")).replace(INITIALS, cover("x"));
  const parts: string[] = [];
  let start = 0;
  for (const match of [...covered.matchAll(new RegExp(`${LINE_BREAK.source}|${SENTENCE_BREAK.source}`, "gu")), null]) {
    const end = match ? match.index : whole.length;
    if (HAS_WORD.test(covered.slice(start, end))) parts.push(whole.slice(start, end).trim());
    start = match ? match.index + match[0].length : end;
  }
  return parts;
}

export const countSentences = (text: string): number => sentences(text).length;

/** Unicode code points after NFC, so an emoji outside the basic plane is one, not two. */
export function countCharacters(text: string): number {
  return [...text.normalize("NFC")].length;
}
