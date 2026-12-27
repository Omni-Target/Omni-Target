/**
 * How claims are read from text (Phase 6, task 6): one way for the generated copy and for the evidence it is compared
 * with, so a figure, a unit or a negation means the same on both sides. English only. Part of `CREATIVE_RULES_VERSION`.
 */

/** Compatibility forms, dashes, quotes, multiplication signs and spaces made uniform. Positions below are in this text. */
export function clean(text: string): string {
  return text
    .replace(/[\u2033\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019\u2032]/g, "'")
    .normalize("NFKC")
    .replace(/\u2044/g, "/")
    .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    .replace(/\u00D7/g, "x")
    .replace(/[^\S\n]+/g, " ");
}

export interface Statement { text: string; start: number }

/** A text's sentences, list items and lines. A decimal point ends none. */
export function statements(text: string): Statement[] {
  const parts: Statement[] = [];
  let start = 0;
  for (const match of text.matchAll(/(?<=[.!?;])\s+|\s*[\n|\u2022]+\s*|\s+-\s+/g)) {
    parts.push({ text: text.slice(start, match.index), start });
    start = match.index + match[0].length;
  }
  parts.push({ text: text.slice(start), start });
  return parts.filter((part) => /[\p{L}\p{N}]/u.test(part.text));
}

export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");

/** The same words, whole, with any mix of spaces, hyphens and brackets between them, and a plural `s` or none. */
export function sameWords(phrase: string): RegExp {
  const words = phrase.toLowerCase().split(/[\s()-]+/).filter(Boolean).map((word) => escapeRegExp(word));
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.join("[\\s()-]*")}(?:e?s)?(?![\\p{L}\\p{N}])`, "giu");
}

// ── Negation ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Words that turn what follows into a denial or a contrast. "Not only" and "not just" do not, and "non-" and "no-" deny only their own word: "non-stick, oven-safe". */
const DENIED_BEFORE = /\bnon?-?\s*$|(?:\b(?:not(?! (?:only|just)\b)|no(?!-)|never|without|cannot|neither|nor|lacks?|excludes?|excluding|except|unlike|instead of|rather than|free (?:of|from)|less|removed)|\b\w+n't)(?:[\s-]+(?!(?:but|just|only|instead)\b)[\w%'&/,-]+){0,4}[\s:-]*$/i;
/** An imitation of what follows. It reaches the material it names, not what comes with it: "faux leather bag with a zip". */
const IMITATED = /\b(?:faux|fake|imitation|artificial|synthetic|simulated|mock|vegan)(?:[\s-]+(?!(?:with|featuring|has|have|plus)\b)[\w%'&/-]+){0,4}[\s:-]*$/i;
const DENIED_AFTER = /^(?:[\s:="'-]*(?:false|no|none|not|n\/a|0|0 ?%)(?![\w.])|[\s-]*(?:free|look|like|effect|style|substitute|alternative)\b|\s+(?:is|are|was|were|has|have)(?: not\b|n't\b))/i;

/** Every place `pattern` is stated positively in the statement. */
export function positiveMatches(statement: string, pattern: RegExp): RegExpMatchArray[] {
  return matches(statement, pattern).filter((match) => !isDenied(statement, match.index!, match[0].length));
}

export function isDenied(statement: string, index: number, length: number): boolean {
  return IMITATED.test(statement.slice(0, index)) || isFigureDenied(statement, index, length);
}

/** A figure is denied, never imitated: "faux leather, four card slots" states four slots. */
export function isFigureDenied(statement: string, index: number, length: number): boolean {
  return DENIED_BEFORE.test(statement.slice(0, index)) || DENIED_AFTER.test(statement.slice(index + length));
}

/** Words straight before a statement that deny it, unlike "never settle for less than leather". */
const DENIED_CLOSE = /(?:\b(?:not|no|non|without|free (?:of|from)|faux|fake|imitation|artificial|synthetic|simulated|mock|vegan|isn't|aren't|doesn't|don't)(?:[\s-]+(?:a|an|any|the|real|genuine|fully|completely|made of|contain))*[\s-]*)$/i;

/** Whether the statement speaks of `pattern` only to deny it. */
export function isContradicted(statement: string, pattern: RegExp): boolean {
  return matches(statement, pattern).some((match) => DENIED_CLOSE.test(statement.slice(0, match.index)) || DENIED_AFTER.test(statement.slice(match.index! + match[0].length)));
}

export const matches = (text: string, pattern: RegExp): RegExpMatchArray[] =>
  [...text.matchAll(pattern.global ? pattern : new RegExp(pattern.source, `${pattern.flags}g`))];

// ── Quantities ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Each unit's aliases, its dimension and its size in the dimension's base unit. Only exact conversions. */
const UNITS: ReadonlyArray<readonly [aliases: string, dimension: string, factor: number]> = [
  ["mm|millimet(?:er|re)s?", "length", 1], ["cm|cms|centimet(?:er|re)s?", "length", 10], ["m|met(?:er|re)s?", "length", 1000],
  ["km|kilomet(?:er|re)s?", "length", 1_000_000], ["inch(?:es)?|in(?=\\s*(?:x\\s*\\d|[.,;:)/]|$|(?:wide|tall|high|long|deep|thick|in)\\b))|\"", "length", 25.4],
  ["ft|foot|feet", "length", 304.8], ["yds?|yards?", "length", 914.4],
  ["mcg|micrograms?", "mass", 0.000001], ["mg|milligrams?", "mass", 0.001], ["g|gr|grams?|grammes?", "mass", 1], ["kgs?|kilos?|kilograms?", "mass", 1000],
  ["oz|ounces?", "mass", 28.349523125], ["lbs?|pounds?", "mass", 453.59237],
  ["ml|millilit(?:er|re)s?", "volume", 1], ["cl|centilit(?:er|re)s?", "volume", 10], ["l|ltrs?|lit(?:er|re)s?", "volume", 1000],
  ["fl\\.? ?oz|fluid ounces?", "fluid ounce", 1], ["cups?", "cup", 1], ["pints?", "pint", 1], ["quarts?|qt", "quart", 1], ["gallons?|gal", "gallon", 1],
  ["secs?|seconds?", "time", 1], ["mins?|minutes?", "time", 60], ["h|hrs?|hours?", "time", 3600], ["days?|nights?", "time", 86_400], ["weeks?|wks?", "time", 604_800],
  ["months?", "calendar", 1], ["years?|yrs?", "calendar", 12],
  ["w|watts?", "watt", 1], ["kw|kilowatts?", "watt", 1000], ["v|volts?", "volt", 1], ["mah", "charge", 1], ["ah", "charge", 1000], ["wh", "watt hour", 1],
  ["hz|hertz", "frequency", 1], ["khz", "frequency", 1000], ["mhz", "frequency", 1_000_000], ["ghz", "frequency", 1_000_000_000],
  ["db|decibels?", "decibel", 1], ["lm|lumens?", "lumen", 1], ["nits?", "nit", 1], ["rpm", "rpm", 1], ["psi", "psi", 1], ["mph", "mph", 1], ["km/h|kph", "kph", 1],
  ["\u00B0 ?c|degrees? celsius", "celsius", 1], ["\u00B0 ?f|degrees? fahrenheit", "fahrenheit", 1],
  ["mb|megabytes?", "data", 1], ["gb|gigabytes?", "data", 1000], ["tb|terabytes?", "data", 1_000_000], ["mp|megapixels?", "megapixel", 1], ["dpi", "dpi", 1], ["ppi", "ppi", 1],
  ["gsm|g/m2", "gsm", 1], ["thread[- ]counts?|tc", "thread count", 1], ["denier", "denier", 1], ["momme", "momme", 1], ["ply", "ply", 1], ["gauge", "gauge", 1], ["togs?", "tog", 1],
  ["sq\\.? ?ft|square feet|square foot", "square foot", 1], ["sq\\.? ?m|m2|square met(?:er|re)s?", "square metre", 1],
  ["ct|carats?", "carat", 1], ["k|kt|karats?", "karat", 1], ["kcal|calories|cals?", "calorie", 1],
  ["packs?|pk", "pack", 1], ["people|persons?|guests|adults|seaters?", "people", 1],
  ...["piece", "pc", "pocket", "compartment", "layer", "colou?r", "shade", "setting", "speed", "mode", "blade", "shelf", "shelve", "drawer", "seat", "wheel", "light", "led",
    "bulb", "stone", "bead", "strand", "sheet", "page", "capsule", "tablet", "serving", "sachet", "slot", "port", "outlet", "tier", "panel", "strap", "handle", "hook",
    "ingredient", "vitamin", "mineral", "nutrient", "button", "zip", "stitch(?:es)?", "coat", "flavou?r", "scent", "candle", "bag", "bottle", "bar"]
    .map((noun) => [`(?:(?!and\\b|or\\b|in\\b)[\\p{L}]+\\s)?${noun}s?`, `count of ${noun.replace(/\W.*$/, "")}`, 1] as const),
];
const NUMBER_WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, fifteen: 15,
  twenty: 20, "twenty-four": 24, thirty: 30, forty: 40, "forty-eight": 48, fifty: 50, sixty: 60, ninety: 90, hundred: 100,
};
const UNIT_SOURCE = UNITS.map(([aliases]) => `(?:${aliases})`).join("|");
const DIGITS = "(?:\\d+ )?\\d+/\\d+|\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:[.,]\\d+)?|\\.\\d+";
const NUMBER = `(?:${DIGITS}|${Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length).join("|")})`;
const COMPARATOR = "(?:(up to|as much as|max(?:imum)?(?: of)?|at least|min(?:imum)?(?: of)?|over|more than|under|less than|almost|nearly|approx(?:\\.|imately)?|about|around)\\s+)?";
const AXIS = "(?:\\s*\\(?\\b[whdl]\\)?(?![\\w]))?";
const QUANTITY = new RegExp(
  `(?<![\\p{L}\\p{N}.,/#-])${COMPARATOR}(?:[whdl]\\s?)?(${NUMBER}(?:[\\s-]?(?:${UNIT_SOURCE})(?![\\p{L}\\p{N}])${AXIS})?(?:\\s*(?:x|by)\\s*(?:[whdl]\\s?)?${NUMBER}(?:[\\s-]?(?:${UNIT_SOURCE})(?![\\p{L}\\p{N}])${AXIS})?){0,2})(\\+|\\s+or more\\b)?`,
  "giu",
);
const ONE_PART = new RegExp(`(${NUMBER})(?:[\\s-]?(${UNIT_SOURCE})(?![\\p{L}\\p{N}]))?`, "giu");

type Comparator = "" | "at most" | "at least" | "about";

export interface Quantity {
  /** In base units, smallest first; two or three for "30 x 40 cm". */
  values: number[];
  dimension: string;
  comparator: Comparator;
  /** The number was written as a word ("two pockets"). */
  worded: boolean;
  start: number;
  end: number;
}

/** How many people something is for, where no unit follows the figure: "seats six", "sleeps 4". */
const FOR_PEOPLE = new RegExp(`\\b(seats|sleeps|serves) (?:up to )?(${NUMBER})(?=\\s*(?:$|[.,;:!?)]|(?:comfortably|easily|with|at|and|or|in)\\b))`, "giu");

/** Every figure with its unit. A figure without one is not a quantity, except after "seats", "sleeps" or "serves". */
export function quantities(text: string): Quantity[] {
  const people = matches(text, FOR_PEOPLE).map((match): Quantity => ({
    values: [numberOf(match[2])], dimension: "people", comparator: / up to /i.test(match[0]) ? "at most" : "", worded: false,
    start: match.index!, end: match.index! + match[0].length,
  }));
  return [...people, ...measured(text)].sort((one, other) => one.start - other.start);
}

function measured(text: string): Quantity[] {
  return matches(text, QUANTITY).flatMap((match) => {
    const parts = matches(match[2], ONE_PART).filter((part) => part[1]);
    const units = parts.map((part) => (part[2] ? unitOf(part[2]) : null));
    const last = units.at(-1) ?? units.find(Boolean);
    if (!last || !parts.length) return [];
    const values: number[] = [];
    for (const [index, part] of parts.entries()) {
      const unit = units[index] ?? last;
      if (unit.dimension !== last.dimension) return [];
      values.push(round(numberOf(part[1]) * unit.factor));
    }
    const lead = match[1] ?? "";
    return [{
      values: values.sort((a, b) => a - b),
      dimension: last.dimension,
      comparator: match[3] || /at least|min|over|more/i.test(lead) ? "at least" as const
        : /up to|as much|max|under|less/i.test(lead) ? "at most" as const
          : lead ? "about" as const : "" as const,
      worded: !/\d/.test(match[2]),
      start: match.index!,
      end: match.index! + match[0].length,
    }];
  });
}

/**
 * Whether evidence states the same quantity: the same dimension and figures, never rounded, and nothing the source hedges
 * said plainly. "Up to" in the copy is weaker than a plain figure, so a plain figure supports it.
 */
export function sameQuantity(claim: Quantity, stated: Quantity): boolean {
  return claim.dimension === stated.dimension
    // One side of "180 x 70 cm" may be quoted alone ("180 cm of wrap").
    && (claim.values.length === 1 ? stated.values.includes(claim.values[0])
      : claim.values.length === stated.values.length && claim.values.every((value, index) => value === stated.values[index]))
    && (claim.comparator === stated.comparator || (stated.comparator === "" && (claim.comparator === "at most" || claim.comparator === "about")));
}

function unitOf(alias: string): { dimension: string; factor: number } | null {
  const unit = UNITS.find(([aliases]) => new RegExp(`^(?:${aliases})$`, "iu").test(alias));
  return unit ? { dimension: unit[1], factor: unit[2] } : null;
}

export function numberOf(text: string): number {
  const word = NUMBER_WORDS[text.toLowerCase()];
  if (word !== undefined) return word;
  const fraction = /^(?:(\d+) )?(\d+)\/(\d+)$/.exec(text);
  if (fraction) return Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3]);
  if (/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(text)) return Number(text.replaceAll(",", ""));
  return Number(text.replace(",", "."));
}

/** Enough to absorb floating-point noise in a conversion, never enough to round a figure. */
const round = (value: number) => Number(value.toPrecision(12));

/** Shopify's measurement values ({"value":159.0,"unit":"CENTIMETERS"}), as the words a merchant would write. */
export function readableMeasurement(text: string): string {
  return text.replace(/\{\s*"value"\s*:\s*"?([\d.]+)"?\s*,\s*"unit"\s*:\s*"([A-Za-z_ ]+)"\s*\}/g, (_, value: string, unit: string) =>
    `${Number(value)} ${unit.toLowerCase().replaceAll("_", " ")}`);
}

// ── What a figure measures ───────────────────────────────────────────────────────────────────────────────────────────

/** The words that say what a figure is about. The first match wins, so "weight capacity" is a load, not a weight. */
const MEASURES: ReadonlyArray<readonly [measure: string, pattern: string]> = [
  ["return", "returns?|returned|returning"], ["refund", "refund(?:s|ed)?|money[- ]back"], ["exchange", "exchanges?|exchanged"],
  ["warranty", "warrant(?:y|ies)|guarantee[ds]?"], ["trial", "trials?"], ["delivery", "deliver(?:y|ed|s)|shipping|ships?|shipped|dispatch(?:ed|es)?"],
  ["charging", "charg(?:es?|ing) (?:time|in|fully)|fully charg(?:es?|ed)|recharg(?:es?|ing)|(?:fast|quick)[- ]charg(?:es?|ing)"],
  ["battery", "battery(?: life)?|playtime|playback|run ?time|listening|(?:per|a|one|single) charge|talk time|standby"],
  ["load", "weight (?:capacity|limit)|max(?:imum)? (?:weight|load)|load(?: capacity)?|holds?|holding|supports?|supporting|carr(?:y|ies)|bears?|withstands?"],
  ["weight", "weighs?|weighing|weight"],
  ["height", "tall|high|height"], ["width", "wide|width"], ["depth", "deep|depth"], ["length", "long|length"], ["thickness", "thick|thickness"], ["diameter", "diameter|across"],
  ["heel", "heels?"], ["inseam", "inseam"], ["strap drop", "strap|drop"], ["screen", "(?<!split[\\s-])screen|display"], ["waist", "waist"], ["chest", "chest|bust"],
  ["protein", "protein"], ["sugar", "sugars?"], ["fat", "fat"], ["fibre", "fib(?:er|re)"], ["carbohydrate", "carb(?:s|ohydrates?)"], ["caffeine", "caffeine"], ["collagen", "collagen"],
  ["lasting", "lasts?|lasting|stays?"],
];
const MEASURE = new RegExp(`\\b(?:${MEASURES.map(([, pattern]) => `(${pattern})`).join("|")})\\b`, "giu");
export const POLICY_MEASURES: readonly string[] = ["return", "refund", "exchange", "warranty", "trial", "delivery"];

export interface Measure { name: string; start: number; end: number }

const LENGTHS: readonly string[] = ["height", "width", "depth", "length", "thickness", "diameter", "heel", "inseam", "strap drop", "screen", "waist", "chest"];
const PERIODS: readonly string[] = [...POLICY_MEASURES, "charging", "battery", "lasting"];

/** Whether a figure of this dimension can say that much: "straps carry the weight, two front pockets" gives no weight. */
function canMeasure(name: string, dimension: string): boolean {
  if (dimension.startsWith("count of ")) return false;
  if (dimension === "time" || dimension === "calendar") return PERIODS.includes(name);
  if (dimension === "length") return LENGTHS.includes(name);
  if (dimension === "mass") return !LENGTHS.includes(name) && !PERIODS.includes(name);
  return name === "battery" || name === "charging";
}

/** What the quantity at `index` measures: the word straight after it, else the nearest before it, else the nearest after. */
export function measureOf(text: string, all: readonly Quantity[], index: number): Measure | null {
  const quantity = all[index];
  const from = all[index - 1]?.end ?? 0;
  const to = all[index + 1]?.start ?? text.length;
  const fits = (measure: Measure) => canMeasure(measure.name, quantity.dimension);
  const before = named(text.slice(from, quantity.start), from).filter(fits);
  const after = named(text.slice(quantity.end, to), quantity.end).filter(fits);
  const gap = (a: number, b: number) => text.slice(a, b).split(/\s+/).filter((word) => /[\p{L}\p{N}]/u.test(word)).length;
  if (after[0] && /^[\s-]*$/.test(text.slice(quantity.end, after[0].start))) return after[0];
  const previous = before.at(-1);
  if (previous && gap(previous.end, quantity.start) <= 4) return previous;
  // "Cold for 24 hours, so your water stays fresh": what lasts in the next clause is not what the figure measures.
  const next = after.find(({ name, start }) => name !== "lasting" || !/[,;]/.test(text.slice(quantity.end, start)));
  return next && gap(quantity.end, next.start) <= 4 ? next : null;
}

export function named(text: string, offset = 0): Measure[] {
  return matches(text, MEASURE).map((match) => ({
    name: MEASURES[match.slice(1).findIndex((group) => group !== undefined)][0],
    start: offset + match.index!,
    end: offset + match.index! + match[0].length,
  }));
}
