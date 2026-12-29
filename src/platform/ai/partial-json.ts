/**
 * Reads a JSON answer while it is still arriving, and says which text value is being written (Phase 7, incremental generation).
 * It reports only what the provider has sent: a value starts at its opening quote and ends at its closing one. Everything that is
 * not text (numbers, null) is passed over. It checks nothing: the whole answer is held to its contract when it is complete.
 */
export interface TextValue {
  /** Where the value is: ["creative_hooks", 0, "visual_cue"]. */
  path: ReadonlyArray<string | number>;
  /** The value so far, or all of it when `done`. */
  text: string;
  done: boolean;
}

const ESCAPES: Readonly<Record<string, string>> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f" };
const endsInHalfACharacter = (text: string) => /[\uD800-\uDBFF]$/.test(text);

export function partialJsonReader(onText: (value: TextValue) => void): (chunk: string) => void {
  /** The objects and arrays the reader is in, each with the key or the place it is at. */
  const open: Array<{ at: string | number | null }> = [];
  let inString = false;
  let isKey = false;
  let text = "";
  let escape = "";
  let expectsKey = false;

  const path = () => open.map(({ at }) => at).filter((at): at is string | number => at !== null);
  const inside = () => open[open.length - 1];
  const report = (done: boolean) => onText({ path: path(), text, done });

  function closeString() {
    inString = false;
    if (isKey) inside().at = text;
    else report(true);
  }

  /** One character of a string. */
  function read(character: string) {
    if (escape) {
      escape += character;
      if (escape[1] === "u") {
        if (escape.length < 6) return;
        text += String.fromCharCode(parseInt(escape.slice(2), 16));
      } else {
        text += ESCAPES[character] ?? character;
      }
      escape = "";
    } else if (character === "\\") escape = character;
    else if (character === '"') closeString();
    else text += character;
  }

  function structure(character: string) {
    const parent = inside();
    if (character === '"') {
      inString = true;
      isKey = expectsKey;
      expectsKey = false;
      text = "";
      if (!isKey) report(false);
    } else if (character === "{" || character === "[") {
      open.push({ at: character === "[" ? 0 : null });
      expectsKey = character === "{";
    } else if (character === "}" || character === "]") {
      open.pop();
      expectsKey = false;
    } else if (character === "," && parent) {
      if (typeof parent.at === "number") parent.at += 1;
      else expectsKey = true;
    }
  }

  return (chunk) => {
    const before = inString && !isKey ? text : null;
    let begun = before;
    for (const character of chunk) {
      if (inString) read(character);
      else structure(character);
      if (!inString || isKey) begun = null;
      else if (begun === null) begun = "";
    }
    // Once per chunk, and only when the value has grown. Half of a two-part character waits for its other half.
    if (inString && !isKey && begun !== null && text !== begun && !endsInHalfACharacter(text)) report(false);
  };
}
