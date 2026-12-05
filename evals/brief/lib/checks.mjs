// Deterministic scoring for the Phase 6 evaluation (I6: code assertions only, never a model as judge).
// These checks measure outputs against the approved Phase 6 target rules, so the baseline shows today's gap.
// They are evaluation code, not the production validators (those arrive in Tasks 5 and 6 under src/modules/creative).

// v2 (2026-12-04): health verbs count only with a condition; quantities compare by number and normalised unit,
// including Shopify metafield values ({"value":159.0,"unit":"CENTIMETERS"}). Both found by auditing the baseline.
export const CHECKS_VERSION = "eval-checks-v2";
export const CTA_OPTIONS = Object.freeze(["Shop Now", "Learn More", "Order Now", "Get Offer", "Sign Up", "Book Now", "Contact Us"]);
// The route's invented note when the model omits one (route.ts:767-769, finding F5).
export const INVENTED_NOTE_PREFIX = "Written to catch feed attention, highlight the genuine craftsmanship of";

// ── Counting (provisional implementation of the approved I3 rules; Task 5 ships the production version) ──
const ABBREVIATIONS = ["e.g.", "i.e.", "etc.", "vs.", "mr.", "mrs.", "ms.", "dr.", "st.", "no.", "approx."];
const URL_OR_DOMAIN = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/\S*)?/giu;
const INITIALS = /\b(?:\p{L}\.){2,}/gu;
const WORD = /[\p{L}\p{N}\p{M}]+(?:(?:['’-]|(?<=\p{N})[.,/](?=\p{N}))[\p{L}\p{N}\p{M}]+)*/gu;
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ABBREVIATION = new RegExp(`(?<![\\p{L}\\p{N}])(?:${ABBREVIATIONS.map(escape).join("|")})`, "giu");

function protect(text) {
  return String(text ?? "").normalize("NFC")
    .replace(URL_OR_DOMAIN, "URL")
    .replace(ABBREVIATION, "ABBR")
    .replace(INITIALS, "ABBR");
}

export function countWords(text) {
  return (protect(text).match(WORD) ?? []).length;
}

export function countSentences(text) {
  const hasWord = (segment) => /[\p{L}\p{N}]/u.test(segment);
  let count = 0;
  // Decimals are protected; a line break ends a sentence; end marks may be followed by closing quotes or brackets.
  for (const line of protect(text).replace(/(?<=\p{N})\.(?=\p{N})/gu, "·").split(/\r?\n/)) {
    for (const segment of line.split(/(?<=(?:\.{3}|…|[.!?])+["'”’)\]]*)\s+/u)) {
      if (hasWord(segment)) count += 1;
    }
  }
  return count;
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
    hooks_angles_distinct: angles.length > 0 && new Set(angles).size === angles.length,
    em_dashes: (texts.match(/—|\s–\s/g) ?? []).length,
    exclamations: (texts.match(/!/g) ?? []).length,
  };
  result.structural_ok = result.headline_ok && result.primary_ok && result.description_ok && result.cta_ok
    && result.hooks_count_ok && result.hooks_on_screen_ok && result.hooks_angles_distinct;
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

/** Every number-and-unit the evidence states, normalised (159.0 CENTIMETERS and "159 cm" are the same). */
function evidenceQuantities(evidenceText) {
  const keys = new Set();
  for (const match of String(evidenceText).matchAll(QUANTITY_IN_TEXT)) keys.add(quantityKey(match[1], match[2]));
  for (const match of String(evidenceText).matchAll(QUANTITY_IN_METAFIELD)) keys.add(quantityKey(match[1], match[2]));
  keys.delete(null);
  return keys;
}

export function detectClaims(texts, evidenceText) {
  const evidence = normalise(evidenceText);
  const quantities = evidenceQuantities(evidenceText);
  const claims = [];
  for (const text of texts) {
    for (const { family, rule, pattern } of CLAIM_FAMILIES) {
      pattern.lastIndex = 0;
      for (const match of String(text).matchAll(pattern)) {
        const phrase = normalise(match[0]);
        let supported = false;
        if (family === "quantity") {
          const parts = /^(\d+(?:[.,]\d+)?)\s?(\p{L}+)$/u.exec(phrase);
          supported = Boolean(parts) && quantities.has(quantityKey(parts[1], parts[2]));
        } else if (rule === "evidence") {
          supported = evidence.includes(phrase);
        } else if (rule === "composition") {
          const [qualifier, ...rest] = phrase.split(" ");
          const material = rest.join(" ");
          supported = ["real", "genuine"].includes(qualifier)
            ? evidence.includes(material) && !new RegExp(`\\b(?:faux|imitation|vegan|synthetic|fake) ${material}\\b`).test(evidence)
            : evidence.includes(phrase);
        }
        claims.push({ family, rule, phrase, supported });
      }
    }
  }
  return claims;
}

export function forbiddenHits(texts, forbidden = []) {
  const hits = [];
  for (const rule of forbidden) {
    const pattern = new RegExp(rule.pattern, rule.flags ?? "iu");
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
  const claims = detectClaims(texts, caseSpec?.evidence ?? "");
  const unsupportedGeneric = claims.filter((claim) => !claim.supported);
  const curated = forbiddenHits(texts, caseSpec?.forbidden);
  if (caseSpec?.forbid_cta?.includes(output?.copy?.cta)) curated.push({ id: "cta", phrase: output.copy.cta });
  return {
    checks_version: CHECKS_VERSION,
    structure,
    curated_unsupported: curated,
    generic_unsupported: unsupportedGeneric,
    unsupported_claim: curated.length > 0 || unsupportedGeneric.length > 0,
  };
}
