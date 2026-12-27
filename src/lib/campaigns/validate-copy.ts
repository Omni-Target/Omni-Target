import { validateFactualClaims, type ProductFactualEvidence } from "./factual-claims";
import { canHold, wordsOf } from "./name-words";

interface CopyOutput {
  headline?: string;
  primaryText?: string;
  primary_text?: string;
  description?: string;
  cta?: string;
  copywriterNote?: string | null;
}

/** Repair punctuation-only violations before spending tokens on a retry. */
export function normalizeCopyPunctuation<T extends CopyOutput>(copy: T): T {
  const normalized = { ...copy } as unknown as Record<string, unknown>;
  for (const field of ["headline", "primaryText", "primary_text", "description"]) {
    const value = normalized[field];
    if (typeof value === "string") {
      normalized[field] = value
        .replace(/\?+!+/g, "?")
        .replace(/!+(?=\?)/g, "")
        .replace(/!+/g, ".")
        .replace(/\.{2,}/g, ".");
    }
  }
  return normalized as T;
}

// Terms that assert a specific, non-obvious material composition or closure. Fit descriptors, styling suggestions, and
// generic properties (e.g. stretch, unisex, adjustable, belt, pockets) are intentionally excluded so natural, evocative
// copywriting is never falsely flagged.
export const VERIFIABLE_TERMS: readonly string[] = [
  // Closures & fastenings
  "zipper", "zip", "drawstring", "elastic", "button", "buttons",
  "buckle", "velcro", "snap", "hook-and-eye", "lace-up",
  // Fabrics & materials
  "linen", "silk", "cotton", "wool", "cashmere", "satin", "chiffon",
  "velvet", "leather", "denim", "suede", "nylon", "polyester", "rayon",
  "viscose", "modal", "bamboo", "jersey", "tweed", "organza", "tulle",
  "crepe", "georgette", "brocade", "twill", "poplin",
  // Embellishments & specialized construction
  "embroidery", "embroidered", "beaded", "beading", "cowrie", "sequin",
  "sequined", "lace", "crochet", "smocking", "pleated", "pleats",
  "ruffle", "ruffles", "fringe", "tassels",
];

const LEMMA_VARIANTS: Readonly<Record<string, string[]>> = {
  zip: ["zip", "zipper", "zippers", "zipped"],
  zipper: ["zip", "zipper", "zippers", "zipped"],
  button: ["button", "buttons", "buttoned"],
  buttons: ["button", "buttons", "buttoned"],
  beaded: ["bead", "beads", "beaded", "beading"],
  beading: ["bead", "beads", "beaded", "beading"],
  embroidered: ["embroidery", "embroidered", "embroider"],
  embroidery: ["embroidery", "embroidered", "embroider"],
  pleats: ["pleat", "pleats", "pleated", "pleating"],
  pleated: ["pleat", "pleats", "pleated", "pleating"],
  ruffles: ["ruffle", "ruffles", "ruffled"],
  ruffle: ["ruffle", "ruffles", "ruffled"],
  sequin: ["sequin", "sequins", "sequined"],
  sequined: ["sequin", "sequins", "sequined"],
  elastic: ["elastic", "elasticated", "waistband", "smocked", "smocking", "stretch"],
};

const FABRIC_MATERIALS = new Set([
  "linen", "silk", "cotton", "wool", "cashmere", "satin", "chiffon",
  "velvet", "leather", "denim", "suede", "nylon", "polyester", "rayon",
  "viscose", "modal", "bamboo", "jersey", "tweed", "organza", "tulle",
  "crepe", "georgette", "brocade", "twill", "poplin",
]);

function isFabricCompositionClaim(term: string, text: string): boolean {
  const pattern = new RegExp(
    `\\b(?:(?:cut|crafted|made|woven|tailored|stitched|spun)\\s+(?:from|in|with|of)\\s+(?:(?:pure|fine|raw|heavy|lightweight)\\s+)?${term}|(?:100%|pure|genuine|all)\\s+${term}|(?:our|this|the|a|an)\\s+${term}\\s+(?:dress|top|shirt|skirt|pant|pants|trousers|jacket|blazer|coat|robe|scarf|garment|piece|layer|wrap|set|suit|item|apparel|outfit|fabric|textile|material))\\b`,
    "i"
  );
  return pattern.test(text);
}

const NON_APPAREL_REGEX = /\b(?:coffee|tea|food|beverage|snack|skincare|serum|cream|cosmetic|makeup|beauty|fragrance|candle|soap|perfume|electronics|gadget|software|digital|book|audio)\b/i;

/** Offer and guarantee phrases that must appear in the product description. */
export const OFFER_CLAIM_PATTERNS: readonly RegExp[] = [
  /\b(?:free (?:shipping|delivery|returns|exchanges)|lifetime guarantee|money[- ]back guarantee)\b/gi,
];

export interface CheckedEvidenceTerm {
  term: string;
  /** The forms of the term that count as support when found in the evidence. */
  variants: string[];
  /** Used in a negative contrast ("no polyester"): claims nothing about the product. */
  negated: boolean;
}

/**
 * The closure, material and construction terms Pass 2 checks in this copy: present in it; for fabrics, only where the
 * copy says the product is made of the fabric (not "satin finish"); and none but fabrics for a non-apparel product.
 * Exported so the evidence package's claim mapping (Phase 6, task 4) checks exactly what the validator checks.
 */
export function checkedEvidenceTerms(copyText: string, factualEvidence?: ProductFactualEvidence): CheckedEvidenceTerm[] {
  const copyLower = copyText.toLowerCase();
  // Category hints only: product type, tags and title, plus an evidence package's type and category (never evidence).
  const isNonApparel = NON_APPAREL_REGEX.test(
    `${factualEvidence?.product_type || ""} ${(factualEvidence?.tags || []).join(" ")} ${factualEvidence?.title || ""} ${(factualEvidence?.category_hints || []).join(" ")}`
  );
  const terms: CheckedEvidenceTerm[] = [];
  for (const term of VERIFIABLE_TERMS) {
    if (!new RegExp(`\\b${term}\\b`, "i").test(copyLower)) continue;
    // If it's a fabric material, only check it when the copy asserts the product is composed of that fabric, avoiding
    // false positives on finish/texture metaphors (e.g. "satin finish", "velvety texture").
    if (FABRIC_MATERIALS.has(term) && !isFabricCompositionClaim(term, copyLower)) continue;
    // Non-apparel products (coffee, skincare, electronics, etc.) do not have garment closures/embellishments.
    if (isNonApparel && !FABRIC_MATERIALS.has(term)) continue;
    const negativeContrastRegex = new RegExp(
      `\\b(?:not|no|never|unlike|without|instead of|goodbye to|ditch(?:ing)?|forget(?:ting)?|skip(?:s|ping)?|stop wearing|free of|zero)\\s+(?:(?:cheap|stiff|sweaty|synthetic|scratchy|heavy|plastic)\\s+)?${term}\\b`,
      "i"
    );
    terms.push({ term, variants: LEMMA_VARIANTS[term] || [term], negated: negativeContrastRegex.test(copyLower) });
  }
  return terms;
}

/** Nothing missing, and the wording rules over the copy as one text: how `validateCopy` below read it. */
function copyWordingErrors(copy: CopyOutput, forbiddenProductNames: readonly string[] = []): string[] {
  const errors: string[] = [];
  for (const field of ["headline", "primaryText", "description", "cta"] as const) {
    if (typeof copy[field] !== "string" || !copy[field]?.trim()) errors.push(`Missing ${field}`);
  }
  const allText = [copy.headline, copy.primaryText, copy.description]
    .filter((value) => typeof value === "string")
    .join(" ");
  return [...errors, ...wordingErrors(allText, forbiddenProductNames)];
}

/** Each name's words, worked out once for a list: one brief is checked against the same list many times. */
const listedWords = new WeakMap<readonly string[], string[][]>();
function wordsOfNames(names: readonly string[]): string[][] {
  let words = listedWords.get(names);
  if (!words) listedWords.set(names, words = names.map((name) => [...wordsOf(name)]));
  return words;
}

/**
 * The wording rules for a text customers read: no other product named, and none of the phrases the system prompt bans.
 * What the text claims is checked apart, by modules/creative/claims.ts (Phase 6, task 6).
 */
export function wordingErrors(allText: string, forbiddenProductNames: readonly string[] = []): string[] {
  const errors: string[] = [];
  const held = wordsOf(allText);
  const names = wordsOfNames(forbiddenProductNames);
  for (const [index, productName] of forbiddenProductNames.entries()) {
    if (!canHold(held, names[index])) continue;
    const normalized = productName.trim();
    if (normalized.length < 4) continue;
    const escaped = normalized.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`\\b${escaped}\\b`, "i").test(allText)) {
      errors.push(`Sibling product reference detected: "${normalized}"`);
    }
  }

  const bannedPatterns: Array<{ pattern: RegExp; message: string }> = [
    { pattern: /!/,                                          message: "Exclamation mark detected — banned for premium copy" },
    { pattern: /\bIntroducing\b/i,                           message: "Banned announcement phrase: 'Introducing'" },
    { pattern: /\bMeet the\b/i,                              message: "Banned announcement phrase: 'Meet the'" },
    // Only as an announcement, which opens with "The": "so fresh wax arrives before the season" announces nothing.
    { pattern: /\bThe .{1,40} (?:[Ii]s [Hh]ere|[Aa]rrives|[Hh]as [Aa]rrived)\b/, message: "Banned passive announcement headline" },
    { pattern: /\bflatters (all|every) body\b/i,             message: "Universal fit claim" },
    { pattern: /\bmade for every body\b/i,                   message: "Universal fit claim" },
    { pattern: /\bloved by thousands\b/i,                    message: "Social proof claim" },
    { pattern: /\b(selling|sold) out fast\b/i,               message: "Scarcity claim" },
    { pattern: /\bback by popular demand\b/i,                message: "Demand claim" },
    { pattern: /\b(our |the )?fastest.selling\b/i,           message: "Demand claim: 'fastest-selling'" },
    { pattern: /\bkeep(s)? selling out\b/i,                  message: "Demand claim: 'keeps selling out'" },
    { pattern: /\balways sold out\b/i,                       message: "Demand claim: 'always sold out'" },
    { pattern: /\bgame.?changer\b/i,                         message: "Banned cliché: 'game changer'" },
    { pattern: /\bElevate your\b/i,                          message: "Banned cliché: 'Elevate your'" },
    { pattern: /\bStep into\b/i,                             message: "Banned cliché: 'Step into'" },
    { pattern: /\bThere is a version of you\b/i,             message: "Banned abstract cliché" },
    { pattern: /\bImagine a world\b/i,                       message: "Banned abstract cliché" },
    { pattern: /\bLook no further\b/i,                       message: "Banned cliché: 'Look no further'" },
  ];

  for (const { pattern, message } of bannedPatterns) {
    if (pattern.test(allText)) {
      errors.push(message);
    }
  }

  return errors;
}

/**
 * The copy checks as they were before the claim rules of task 6: the wording rules, then the material, closure, factual
 * and offer phrases that had to appear in the product evidence. No new brief is checked with this function. They stay so that a
 * brief saved under them can be checked again exactly as it was (briefs/evidence-package/revalidate.ts).
 */
export function validateCopy(
  copy: CopyOutput,
  productDescription: string,
  forbiddenProductNames: string[] = [],
  factualEvidence?: ProductFactualEvidence,
): string[] {
  const errors = copyWordingErrors(copy, forbiddenProductNames);
  const allText = [copy.headline, copy.primaryText, copy.description]
    .filter((value) => typeof value === "string")
    .join(" ");

  const evidenceLower = [
    productDescription,
    factualEvidence?.title,
    factualEvidence?.product_type,
    factualEvidence?.catalog_claims,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  for (const { term, variants, negated } of checkedEvidenceTerms(allText, factualEvidence)) {
    const isSupportedInDesc = variants.some((v) => new RegExp(`\\b${v}\\b`, "i").test(evidenceLower));
    // A negative contrast ("no polyester", "unlike synthetic polyester") claims nothing about the product.
    if (!isSupportedInDesc && !negated) {
      errors.push(`Possible hallucination: "${term}" is in copy but not in product evidence`);
    }
  }

  errors.push(...validateFactualClaims(
    [copy.headline, copy.primaryText, copy.description]
      .filter((value): value is string => typeof value === "string"),
    factualEvidence ?? { description: productDescription },
  ));

  const descLower = (productDescription || "").toLowerCase();
  const normalizedDescription = descLower.replace(/-/g, " ");

  for (const pattern of OFFER_CLAIM_PATTERNS) {
    for (const match of allText.matchAll(pattern)) {
      const matchNorm = match[0].toLowerCase().replace(/-/g, " ");
      if (!normalizedDescription.includes(matchNorm)) {
        errors.push(`Unsupported claim: "${match[0]}"`);
      }
    }
  }
  return errors;
}
