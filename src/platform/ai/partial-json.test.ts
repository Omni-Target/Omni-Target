import { describe, expect, it } from "vitest";
import { partialJsonReader, type TextValue } from "./partial-json";

const ANSWER = {
  headline: 'A "quiet" hour, in wax 🕯️',
  description: "",
  notes: null,
  demographics: { age_min: 25, gender: "All" },
  creative_hooks: [
    { angle: "Problem / Friction", visual_cue: "Line one.\nLine two, 100% wax \\ wick.", tags: ["a", "b"] },
    { angle: "Identity / Status", visual_cue: "Crème brûlée, {not} [structure], \"quoted\": yes" },
  ],
  last: "end",
};

/** Every text value of the object, by its path. */
function texts(value: unknown, at: Array<string | number> = []): Array<[string, string]> {
  if (typeof value === "string") return [[at.join("."), value]];
  if (Array.isArray(value)) return value.flatMap((item, index) => texts(item, [...at, index]));
  if (value && typeof value === "object") return Object.entries(value).flatMap(([key, item]) => texts(item, [...at, key]));
  return [];
}
function readIn(json: string, size: number): TextValue[] {
  const seen: TextValue[] = [];
  const read = partialJsonReader((value) => seen.push(value));
  for (let at = 0; at < json.length; at += size) read(json.slice(at, at + size));
  return seen;
}

describe("reading an answer as it arrives", () => {
  // Escapes, including \uXXXX and the two halves of one character, are cut at every possible place.
  const escaped = JSON.stringify(ANSWER).replace(/[^\x20-\x7e]/g, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`);
  const spaced = JSON.stringify(ANSWER, null, 2);

  it.each([["compact", JSON.stringify(ANSWER)], ["escaped", escaped], ["spaced", spaced]])("gives every text value whole, wherever the pieces are cut (%s)", (_name, json) => {
    expect(JSON.parse(json)).toEqual(ANSWER);
    for (const size of [1, 2, 3, 5, 7, 11, 64, json.length]) {
      const done = readIn(json, size).filter((value) => value.done).map(({ path, text }) => [path.join("."), text]);
      expect(done, `pieces of ${size}`).toEqual(texts(ANSWER));
    }
  });

  it("only ever adds to a value, and never shows half a character", () => {
    const sofar = new Map<string, string>();
    for (const { path, text } of readIn(escaped, 1)) {
      const before = sofar.get(path.join(".")) ?? "";
      expect(text.startsWith(before)).toBe(true);
      expect(text).not.toMatch(/[\uD800-\uDBFF]$/);
      sofar.set(path.join("."), text);
    }
  });

  it("says that a value has begun before it has any text, and leaves an answer that breaks off unfinished", () => {
    expect(readIn('{"headline":"', 100)).toEqual([{ path: ["headline"], text: "", done: false }]);
    expect(readIn('{"headline":"Half a li', 100).map(({ text, done }) => [text, done])).toEqual([["", false], ["Half a li", false]]);
  });
});
