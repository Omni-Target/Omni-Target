/**
 * A cheap first question before a text is searched for a product's name (Phase 6, generation performance): does the text
 * hold every word of the name? A shop can have thousands of other products, and each name needs a pattern of its own, which
 * is slow to build for every name, text and check. A name can only be found where all of its words stand, so a name that
 * lacks one is not searched for, and the result is the same.
 *
 * The words are the unbroken runs of ASCII letters and digits, because that is what the name patterns are bounded by. A name
 * without any (another script) is always searched for.
 */
export function wordsOf(text: string): Set<string> {
  return new Set((text.match(/[a-z0-9]+/gi) ?? []).map((word) => word.toLowerCase()));
}

/** Whether a text with these words can hold a name made of those. */
export function canHold(words: ReadonlySet<string>, name: readonly string[]): boolean {
  for (const word of name) if (!words.has(word)) return false;
  return true;
}
