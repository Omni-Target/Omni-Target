import { describe, expect, it } from "vitest";
import { countCharacters, countSentences, countWords, sentences, TEXT_COUNT_RULES_VERSION } from "./counting";

// The approved counting rules (Phase 6, task 5; I3). A changed expectation here means a new TEXT_COUNT_RULES_VERSION.

it("is version 1", () => expect(TEXT_COUNT_RULES_VERSION).toBe(1));

describe("words", () => {
  it.each([
    // The specification's own examples.
    ["hand-stitched", 1], ["don't", 1], ["don’t", 1], ["3.5mm", 1], ["24/7", 1], ["500 ml", 2], ["30 × 40 cm", 3], ["#1", 1], ["e.g.", 1],
    ["shop.example.com", 1], ["https://shop.example.com/linen?size=m&c=2#top", 1],
    // Punctuation and emoji are no words; what they stand between still is.
    ["Calm — cool – easy", 3], ["Calm—cool", 2], ["...", 0], ["& / + ×", 0], ["✨", 0], ["Love it ❤️", 2], ["👩🏽‍🎨 made", 1], ["1️⃣ size", 1], ["$45", 1], ["20% off", 2],
    // Numbers, initials and joined words.
    ["1.5-litre bottle", 2], ["the U.S. cut", 3], ["black/white", 2], ["rock 'n' roll", 3], ["the makers' mark", 3],
    // A comma is not one of the approved joiners, between digits included.
    ["1,000 pieces", 3], ["1,000,000", 3], ["3,5 mm", 3], ["red,blue", 2],
    // Other scripts, with their combining marks.
    ["Ọmọ Yorùbá", 2], ["कपास की कमीज़", 3], ["ÀDÌRẸ", 1],
    ["", 0], ["   \n\t ", 0],
  ])("%j has %i", (text, words) => expect(countWords(text)).toBe(words));

  it("collapses every kind of whitespace, line breaks and no-break spaces included", () => {
    expect(countWords("one\n two\t\tthree\u00a0four\r\nfive\u2028six")).toBe(6);
  });

  it("gives composed and decomposed text the same count", () => {
    const text = "Crème brûlée, à côté";
    expect(countWords(text.normalize("NFD"))).toBe(countWords(text.normalize("NFC")));
    expect(countWords(text)).toBe(4);
  });
});

describe("sentences", () => {
  it("returns them whole and in order, exactly as written", () => {
    expect(sentences('See shop.example.com, e.g. for a 3.5 l jug. She said "go." Really?!\nSoft… ✨')).toEqual(["See shop.example.com, e.g. for a 3.5 l jug.", 'She said "go."', "Really?!", "Soft…"]);
    expect(sentences("  ✨ ")).toEqual([]);
  });

  it.each([
    ["One. Two.", 2], ["One! Two? Three…", 3], ["Wait... then go.", 2], ["Really?! Yes.", 2], ["No end mark", 1], ["Ends here. And trails", 2],
    // What does not end a sentence.
    ["It holds 3.5 litres.", 1], ["See shop.example.com today.", 1], ["See https://shop.example.com/a.b?c=1. Then go.", 2],
    ["Soft fibres, e.g. linen, cotton, etc. in one weave.", 1], ["Dr. Ama and Mr. Obi wear it.", 1], ["Size approx. 40 cm vs. 30 cm.", 1], ["Made in the U.S. today.", 1],
    // A lone initial is an ordinary word; two or more together are initials.
    ["She wears a size M. It fits.", 2],
    // Closing quotes and brackets stay with their sentence.
    ['She said "go." He went.', 2], ["(It is linen.) It breathes.", 2], ["“Soft.” “Light.”", 2],
    // Nothing without a word is a sentence.
    ["", 0], ["   ", 0], ["...", 0], ["✨ ✨", 0], ["Soft. ✨", 1], ["Soft. — Light.", 2], ["!!! Soft.", 1],
  ])("%j has %i", (text, sentences) => expect(countSentences(text)).toBe(sentences));

  it("ends a sentence at a line break when the line holds a word", () => {
    expect(countSentences("Line one\nLine two")).toBe(2);
    expect(countSentences("Line one\n\n\nLine two\n")).toBe(2);
    expect(countSentences("Line one\n✨\nLine two")).toBe(2);
  });

  it("never counts an end mark and the line break after it as two", () => {
    for (const lineBreak of ["\n", "\r\n", "\r", " \n", "\n\n", "\n \n", "\u2028", "\u2029", "\u0085"]) {
      expect(countSentences(`Ends here.${lineBreak}Starts again.`), JSON.stringify(lineBreak)).toBe(2);
      expect(countSentences(`Only one.${lineBreak}`), JSON.stringify(lineBreak)).toBe(1);
    }
  });
});

describe("characters", () => {
  it("are Unicode code points after NFC", () => {
    expect(countCharacters("abc")).toBe(3);
    expect(countCharacters("e\u0301")).toBe(1);   // e + combining acute becomes é
    expect(countCharacters("🧵")).toBe(1);          // two UTF-16 units, one code point
    expect("🧵".length).toBe(2);
    expect(countCharacters("")).toBe(0);
  });
});
