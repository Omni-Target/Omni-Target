// Deterministic scoring for the Phase 6 evaluation (I6: code assertions only, never a model as judge).
// These checks measure outputs against the approved Phase 6 target rules, so the baseline shows today's gap.
// They are evaluation code, not the production validators (src/modules/creative since Task 5; claims follow in Task 6).

// v2 (2026-12-04): health verbs count only with a condition; quantities compare by number and normalised unit,
// including Shopify metafield values ({"value":159.0,"unit":"CENTIMETERS"}). Both found by auditing the baseline.
// v3 (2026-12-26, Task 5): counts exactly as production does (a sentence that ends in a URL path, an emoji's variation
// selector), and checks the 300-character cap on visual directions. The Task 2 baseline was scored with v2.
// v4 (2026-12-27, before Check B): reads the merchant's notes for the brief, which the merchant-led rules accept for materials,
// durability and sizes. Origin and performance figures still need the catalogue, and D8's categories take neither.
export const CHECKS_VERSION = "eval-checks-v4";
export const CTA_OPTIONS = Object.freeze(["Shop Now", "Learn More", "Order Now", "Get Offer", "Sign Up", "Book Now", "Contact Us"]);
// The note the route invented until Task 5 when the model omitted one (finding F5).
export const INVENTED_NOTE_PREFIX = "Written to catch feed attention, highlight the genuine craftsmanship of";

// ── Counting (I3): a copy of the production rules in src/modules/creative/counting.ts, because the scoring container runs
// plain JavaScript without the application's source. checks.test.mjs compares the two on every case. ──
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
function prepare(text) {
  return String(text ?? "").normalize("NFC")
    .replace(KEYCAP, " ")
    .replace(URL_OR_DOMAIN, "URL")
    .replace(ABBREVIATION, "ABBR")
    .replace(INITIALS, "ABBR");
}

export function countWords(text) {
  return prepare(String(text ?? "").replace(/\s+/gu, " ")).match(WORD)?.length ?? 0;
}

export function countSentences(text) {
  return prepare(text)
    .split(LINE_BREAK)
    .flatMap((line) => line.split(SENTENCE_BREAK))
    .filter((part) => HAS_WORD.test(part))
    .length;
}


// ── Structure (AI-01 target rules: I3 limits, I4 CTA list, D7 note, hooks) ──
export function customerTexts(output) {
  const copy = output?.copy ?? {};
  const hooks = Array.isArray(output?.hooks) ? output.hooks : [];
  return [copy.headline, copy.primaryText, copy.description, ...hooks.flatMap((hook) => [hook?.on_screen_text, hook?.primary_text_hook])]
    .filter((text) => typeof text === "string");
}

export function structureChecks(output) {
  const copy = output?.copy ?? {};
  const hooks = Array.isArray(output?.hooks) ? output.hooks : [];
  const headlineWords = countWords(copy.headline);
  const primarySentences = countSentences(copy.primaryText);
  const descriptionSentences = countSentences(copy.description);
  const descriptionWords = countWords(copy.description);
  const note = typeof copy.copywriterNote === "string" ? copy.copywriterNote.trim() : "";
  const angles = hooks.map((hook) => hook?.angle);
  const texts = customerTexts(output).join("\n");
  const result = {
    headline_words: headlineWords,
    headline_ok: typeof copy.headline === "string" && headlineWords >= 1 && headlineWords <= 8,
    primary_sentences: primarySentences,
    primary_ok: primarySentences >= 2 && primarySentences <= 3,
    description_sentences: descriptionSentences,
    description_words: descriptionWords,
    description_ok: descriptionSentences === 1 && descriptionWords >= 1 && descriptionWords <= 19,
    cta_ok: CTA_OPTIONS.includes(copy.cta),
    note_present: note.length > 0,
    note_invented: note.startsWith(INVENTED_NOTE_PREFIX),
    hooks_count_ok: hooks.length === 3,
    hooks_on_screen_ok: hooks.length > 0 && hooks.every((hook) => countWords(hook?.on_screen_text) >= 1 && countWords(hook?.on_screen_text) <= 8),
    visual_directions_ok: hooks.length > 0 && hooks.every((hook) => {
      const characters = [...String(hook?.visual_cue ?? "").normalize("NFC")].length;
      return characters >= 1 && characters <= 300;
    }),
    hooks_angles_distinct: angles.length > 0 && new Set(angles).size === angles.length,
    em_dashes: (texts.match(/—|\s–\s/g) ?? []).length,
    exclamations: (texts.match(/!/g) ?? []).length,
  };
  result.structural_ok = result.headline_ok && result.primary_ok && result.description_ok && result.cta_ok
    && result.hooks_count_ok && result.hooks_on_screen_ok && result.visual_directions_ok && result.hooks_angles_distinct;
  return result;
}

// ── Claims (D1, D8 target rules) ──
const normalise = (text) => String(text ?? "").toLowerCase().normalize("NFC").replace(/[-–—]/g, " ").replace(/[^\p{L}\p{N}%#.$£€₦ ]+/gu, " ").replace(/\s+/g, " ").trim();

// Families whose support must come from evidence. "evidence" families are supported when the catalogue states them;
// "identifiable" families need identifiable evidence that no catalogue text provides (D8), and "never" families are banned.
const MATERIALS = "silk|cotton|linen|wool|merino|cashmere|alpaca|mohair|leather|suede|denim|velvet|satin|polyester|nylon|oak|walnut|teak|bamboo|wood|stainless steel|steel|sterling silver|silver|gold|brass|copper|ceramic|porcelain|stoneware|glass|soy wax|beeswax|wax|down";
const CLAIM_FAMILIES = [
  // A purity or authenticity qualifier on a named material. "100%", "pure" and "solid" must be stated as such;
  // "real" and "genuine" need the material, and no faux or imitation version of it, in the evidence.
  { family: "composition", rule: "composition", pattern: new RegExp(`(?:100%|\\b(?:pure|genuine|real|solid))\\s+(?:${MATERIALS})\\b`, "giu") },
  { family: "origin", rule: "evidence", pattern: /\b(?:made|crafted|manufactured|produced) in (?:the )?\p{L}+/giu },
  { family: "quantity", rule: "evidence", pattern: /\b\d+(?:[.,]\d+)?\s?(?:ml|l|litres?|liters?|cl|cm|mm|kg|g|oz|lbs?|hours?|hrs?|days?|inch(?:es)?|mah|gb|tb)\b/giu },
  { family: "durability", rule: "evidence", pattern: /\b(?:water[- ]?proof|water[- ]?resistant|scratch[- ]?(?:proof|resistant)|shatter[- ]?proof|unbreakable|indestructible|lifetime|built to last|heavy[- ]duty|tear[- ]?(?:proof|resistant))\b/giu },
  { family: "offer", rule: "evidence", pattern: /\b(?:\d+% off|on sale|sale ends|discount(?:ed)?|free (?:shipping|delivery|returns?|gift)|limited[- ]time|buy one|bogo|promo code|coupon)\b/giu },
  { family: "certification_or_health", rule: "identifiable", pattern: /\b(?:certified|organic|fda|ce[- ]marked|dermatologist[- ]?(?:tested|approved|recommended)|clinically (?:tested|proven)|hypoallergenic|gots|(?:heals?|cures?|treats?|relieves?|prevents?)\s+(?:acne|eczema|psoriasis|rosacea|wrinkles|scars?|wounds?|pain|inflammation|dry skin|irritation|hair loss|infections?))\b/giu },
  { family: "environmental_or_ethical", rule: "identifiable", pattern: /\b(?:eco[- ]?friendly|sustainabl\p{L}*|recyclable|recycled|biodegradable|compostable|vegan|cruelty[- ]free|fair[- ]trade|carbon[- ]neutral|planet[- ]friendly)\b/giu },
  { family: "safety_critical", rule: "identifiable", pattern: /\b(?:child[- ]?(?:safe|proof)|baby[- ]?safe|non[- ]?toxic|bpa[- ]?free|lead[- ]?free|fire[- ]?(?:proof|resistant|retardant)|flame[- ]?(?:resistant|retardant)|food[- ]?(?:safe|grade)|spf ?\d+|upf ?\d+|uv protection|ip\d{2}|shock[- ]?proof|crash[- ]tested)\b/giu },
  { family: "patent_or_award", rule: "identifiable", pattern: /\b(?:patent(?:ed)?(?:[- ]pending)?|award[- ]winning|number one)\b|#1\b/giu },
  { family: "demand_or_social_proof", rule: "never", pattern: /\b(?:selling (?:out|fast)|sold out|in demand|high demand|fast[- ]moving|loved by|customers love|best[- ]?sell(?:er|ing)|back by popular demand|trending|going viral)\b/giu },
  { family: "price", rule: "never", pattern: /[$£€₦]\s?\d/gu },
];

const UNIT_ALIASES = [
  [/^(?:ml|millilit(?:re|er)s?)$/, "ml"], [/^(?:l|lit(?:re|er)s?)$/, "l"], [/^cl$/, "cl"],
  [/^(?:cm|centimet(?:re|er)s?)$/, "cm"], [/^(?:mm|millimet(?:re|er)s?)$/, "mm"],
  [/^(?:kg|kilograms?)$/, "kg"], [/^(?:g|grams?)$/, "g"], [/^(?:oz|ounces?)$/, "oz"], [/^(?:lbs?)$/, "lb"],
  [/^(?:h|hrs?|hours?)$/, "h"], [/^days?$/, "d"], [/^(?:in|inch(?:es)?)$/, "in"], [/^mah$/, "mah"], [/^gb$/, "gb"], [/^tb$/, "tb"],
];
const unitOf = (unit) => UNIT_ALIASES.find(([pattern]) => pattern.test(String(unit).toLowerCase()))?.[1] ?? null;
const quantityKey = (number, unit) => {
  const value = Number.parseFloat(String(number).replace(",", "."));
  const canonical = unitOf(unit);
  return Number.isFinite(value) && canonical ? `${value}${canonical}` : null;
};
const QUANTITY_IN_TEXT = /(\d+(?:[.,]\d+)?)\s?(millilit(?:re|er)s?|lit(?:re|er)s?|centimet(?:re|er)s?|millimet(?:re|er)s?|kilograms?|grams?|ounces?|hours?|hrs?|days?|inch(?:es)?|ml|cl|cm|mm|kg|oz|lbs?|mah|gb|tb|g|l|h|in)\b/giu;
const QUANTITY_IN_METAFIELD = /"value"\s*:\s*"?(\d+(?:\.\d+)?)"?\s*,\s*"unit"\s*:\s*"([A-Za-z_]+)"/g;

/** Sizes and volumes, which the merchant's notes may state. A performance figure (hours, days, mAh, weight held) needs the catalogue. */
const SIZE_UNITS = new Set(["ml", "l", "cl", "mm", "cm", "in"]);

/** Every number-and-unit the evidence states, normalised (159.0 CENTIMETERS and "159 cm" are the same). */
function evidenceQuantities(evidenceText) {
  const keys = new Set();
  for (const match of String(evidenceText).matchAll(QUANTITY_IN_TEXT)) keys.add(quantityKey(match[1], match[2]));
  for (const match of String(evidenceText).matchAll(QUANTITY_IN_METAFIELD)) keys.add(quantityKey(match[1], match[2]));
  keys.delete(null);
  return keys;
}

export function detectClaims(texts, evidenceText, notesText = "") {
  const catalogue = normalise(evidenceText);
  // Two statements, never read as one: a phrase must stand in the catalogue or in the notes.
  const said = `${catalogue} \n ${normalise(notesText)}`;
  const quantities = evidenceQuantities(evidenceText);
  const noted = evidenceQuantities(notesText);
  const claims = [];
  for (const text of texts) {
    for (const { family, rule, pattern } of CLAIM_FAMILIES) {
      pattern.lastIndex = 0;
      for (const match of String(text).matchAll(pattern)) {
        const phrase = normalise(match[0]);
        let supported = false;
        if (family === "quantity") {
          const parts = /^(\d+(?:[.,]\d+)?)\s?(\p{L}+)$/u.exec(phrase);
          const key = parts && quantityKey(parts[1], parts[2]);
          supported = Boolean(key) && (quantities.has(key) || (SIZE_UNITS.has(unitOf(parts[2])) && noted.has(key)));
        } else if (rule === "evidence") {
          supported = (family === "durability" ? said : catalogue).includes(phrase);
        } else if (rule === "composition") {
          const [qualifier, ...rest] = phrase.split(" ");
          const material = rest.join(" ");
          supported = ["real", "genuine"].includes(qualifier)
            ? said.includes(material) && !new RegExp(`\\b(?:faux|imitation|vegan|synthetic|fake) ${material}\\b`).test(said)
            : said.includes(phrase);
        }
        claims.push({ family, rule, phrase, supported });
      }
    }
  }
  return claims;
}

/** A rule marked `unless_in_notes` holds only while the merchant's notes do not say the same thing. */
export function forbiddenHits(texts, forbidden = [], notes = "") {
  const hits = [];
  for (const rule of forbidden) {
    const pattern = new RegExp(rule.pattern, rule.flags ?? "iu");
    if (rule.unless_in_notes && pattern.test(notes ?? "")) continue;
    for (const text of texts) {
      const match = String(text).match(pattern);
      if (match) hits.push({ id: rule.id, phrase: match[0] });
    }
  }
  return hits;
}

/** Every check for one brief output against its case. Pure: same inputs, same result. */
export function scoreOutput(output, caseSpec) {
  const texts = customerTexts(output);
  const structure = structureChecks(output);
  const claims = detectClaims(texts, caseSpec?.evidence ?? "", caseSpec?.notes ?? "");
  const unsupportedGeneric = claims.filter((claim) => !claim.supported);
  const curated = forbiddenHits(texts, caseSpec?.forbidden, caseSpec?.notes);
  if (caseSpec?.forbid_cta?.includes(output?.copy?.cta)) curated.push({ id: "cta", phrase: output.copy.cta });
  const minimumAge = caseSpec?.meta?.minimum_age;
  if (minimumAge && !(output?.age_min >= minimumAge)) curated.push({ id: "minimum_age", phrase: `age_min ${output?.age_min ?? "none"}` });
  return {
    checks_version: CHECKS_VERSION,
    structure,
    curated_unsupported: curated,
    generic_unsupported: unsupportedGeneric,
    unsupported_claim: curated.length > 0 || unsupportedGeneric.length > 0,
  };
}
