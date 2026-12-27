import {
  ABOUT_OTHERS, AWARD_CLAIM, AWARD_EVIDENCE, BARE_MODEL, CLAIM_CATEGORIES, COMPATIBILITY_CLAIM, CONDITION, COOKING_CARE, CREATIVE_RULES_VERSION, DETECTORS, FILLED_WITH, FOOD_IS_HEATED_IN_IT, FREE_SERVICE, HANDLING_TIME, HOW_IT_IS_MADE,
  IDIOMS, IS_ELECTRICAL, KINDS,
  LOAD_IS_A_CAPACITY, MATERIAL_CLAIM, MERCHANT_SOURCES, MODEL_CLAIM, OFFER_GENERIC, OFFER_UNSUPPORTABLE, OFFER_VALUE, ORIGIN_CLAIM, ORIGIN_IN, ORIGIN_MANNER, ORIGIN_VERBS, ORIGIN_WHERE, OTHER_VERSION, PARTLY,
  PATENT_CLAIM, PATENT_NUMBER, PEOPLE_OF, POLICY_TYPES, PROP, QUALITIES, RANKING_CLAIM, RESISTS, SCENERY, SOLD_FILLED, STYLED_CATEGORIES, STYLED_WITH, THRESHOLD, UNCONDITIONAL_SCOPE, WATER,
  WATER_IS_A_RATING, placeNamed,
  type ClaimCategory, type EvidenceRoute, type MerchantSource,
} from "./claim-rules";
import {
  clean, escapeRegExp, isContradicted, isDenied, isFigureDenied, matches, measureOf, named, numberOf, POLICY_MEASURES, positiveMatches, quantities, readableMeasurement, sameQuantity, sameWords,
  statements, type Quantity,
} from "./claim-text";

/**
 * Finds every claim the rule table recognises in a brief's text and decides whether the brief may state it (Phase 6,
 * task 6): an ordinary claim must be faithful to what the merchant said, and a restricted one needs the source D8 asks
 * for. Deterministic and pure: no model, clock or database. The caller supplies the sources, already limited to what is
 * current (briefs/evidence-package/claim-evidence.ts).
 *
 * A claim is supported only when one single statement makes it. Everything else is unsupported, with a reason and the
 * field it is in, so that only that field is corrected or left out (lib/campaigns/brief-repair.ts).
 */

export type ClaimSurface =
  | "headline" | "primary_text" | "description"
  | "hook_on_screen_text" | "hook_primary_text" | "hook_visual_direction"
  | "writers_note";

export interface ClaimText {
  surface: ClaimSurface;
  text: string;
  /** Which field of the brief this is, where a surface has several ("hook_2.on_screen_text"). */
  field?: string;
}

/** Directions for the merchant's team, not text a customer reads: the claim categories apply, the copy-only rules do not. */
const INTERNAL: readonly ClaimSurface[] = ["hook_visual_direction", "writers_note"];

/** Something the merchant said about the product, and where. Never "verified". */
export interface MerchantStatement {
  id: string;
  source: MerchantSource;
  /** The metafield's or metaobject's key: says what a value is about. Null for text. */
  key: string | null;
  text: string;
}
export interface OfferFact {
  id: string;
  value: { kind: "percentage"; percent: number } | { kind: "amount"; amount: number; currency: string };
  valid_until: string;
}
export interface PolicyFact {
  id: string;
  type: string;
  text: string;
  /** Only the start of the policy is held: what it states counts, but it cannot show that nothing qualifies it. */
  truncated?: boolean;
}

export interface ClaimEvidence {
  /** The names the brief writes exactly as given. A word inside one names the product or the brand; it claims nothing. */
  title: string;
  brand?: string | null;
  /** The product's Shopify standard category path, or null when unknown (the stricter reading then applies). */
  category: string | null;
  /** The product's title is one of them. */
  merchant: readonly MerchantStatement[];
  /** Discounts a brief may state now. `unavailable` says why there are none to compare with. */
  offers: { facts: readonly OfferFact[]; unavailable: "source_unavailable" | "source_stale" | null };
  policies: { facts: readonly PolicyFact[]; unavailable: "source_unavailable" | "source_stale" | null };
}

export type UnsupportedReason =
  | "not_available" | "not_in_evidence" | "contradicted" | "source_unavailable" | "source_stale" | "threshold_not_available" | "names_nothing";

interface FoundClaim {
  surface: ClaimSurface;
  field?: string;
  /** The words, as they stand in the text. */
  claim: string;
  category: ClaimCategory;
}
export interface SupportedClaim extends FoundClaim {
  route: EvidenceRoute;
  fact_ids: string[];
  /** Where the fact comes from, in words the brief may show. Never "verified". */
  source_label: string;
  /** An offer's end, for "Offer valid until". */
  valid_until: string | null;
}
export interface UnsupportedClaim extends FoundClaim { reason: UnsupportedReason }

export interface ClaimReview {
  rules_version: typeof CREATIVE_RULES_VERSION;
  supported: SupportedClaim[];
  unsupported: UnsupportedClaim[];
}

const SOURCE_LABELS: Readonly<Record<EvidenceRoute, string>> = {
  catalogue: "From your Shopify product data",
  title: "From your product's title or options in Shopify",
  notes: "From your notes for this brief",
  discount: "From your active Shopify discounts",
  store_policy: "From your published Shopify store policies",
};

type Verdict = { fact_ids: string[]; route: EvidenceRoute; valid_until?: string } | { reason: UnsupportedReason };
interface Hit { category: ClaimCategory; start: number; end: number; verdict: Verdict; bare?: boolean }

const NOT_FOUND: Verdict = { reason: "not_in_evidence" };
const UNAVAILABLE: Verdict = { reason: "not_available" };

export function checkClaims(texts: readonly ClaimText[], evidence: ClaimEvidence): ClaimReview {
  const said = evidence.merchant.map(prepare);
  const supported = new Map<string, SupportedClaim>();
  const unsupported = new Map<string, UnsupportedClaim>();
  for (const { surface, text, field } of texts) {
    const source = clean(text);
    for (const hit of findClaims(source, surface, evidence, said)) {
      const claim = source.slice(hit.start, hit.end).trim();
      const key = `${field ?? surface}|${hit.category}|${claim.toLowerCase()}`;
      const found = { surface, ...(field ? { field } : {}), claim, category: hit.category };
      if ("reason" in hit.verdict) unsupported.set(key, { ...found, reason: hit.verdict.reason });
      else {
        const { route, fact_ids, valid_until = null } = hit.verdict;
        supported.set(key, { ...found, route, fact_ids, source_label: SOURCE_LABELS[route], valid_until });
      }
    }
  }
  return { rules_version: CREATIVE_RULES_VERSION, supported: [...supported.values()], unsupported: [...unsupported.values()] };
}

/** The restricted words in the product's own title, which the brief must leave out: "Organic" in "The Organic Cotton Tee". */
export function restrictedTitleClaims(evidence: ClaimEvidence): UnsupportedClaim[] {
  return checkClaims([{ surface: "headline", text: evidence.title }], evidence).unsupported;
}
export const restrictedTitleWords = (evidence: ClaimEvidence): string[] => restrictedTitleClaims(evidence).map((claim) => claim.claim);

/**
 * Words about what a food or a material leaves out. Without its word such a name says something else ("vegan cheese" is not
 * cheese, nor is "vegan leather" leather), so the name is not shortened.
 */
const NAMES_ANOTHER_THING = /\b(?:vegan|vegetarian|plant[\s-]*based|(?:dairy|lactose|gluten|nuts?|allergens?)[\s-]*free)\b/i;

/**
 * The title without its restricted words, for text that may not state them: "Cotton Tee" for "Organic Cotton Tee". It adds
 * nothing. Null when no name is left, or when what is left would name another thing. The caller still checks it.
 */
export function neutralTitle(evidence: ClaimEvidence): string | null {
  const restricted = restrictedTitleWords(evidence);
  if (restricted.some((word) => NAMES_ANOTHER_THING.test(word))) return null;
  const left = restricted.reduce((title, word) => title.replace(sameWords(word), " "), evidence.title)
    .replace(/[([]\s*[)\]]/g, " ").replace(/\b(the|an?)\s+[,&/|+-]+\s*/gi, "$1 ").replace(/([,&/|+])\s*(?=[,&/|+])/g, " ")
    .replace(/\s+/g, " ").replace(/\s+(?=[,)\]])/g, "")
    .replace(/^(?:[\s,&/|:+-]|(?:and|or|with|from|in|of|for)\s)+|(?:[\s,&/|:+-]|\s(?:and|or|with|from|in|of|for|the|an?))+$/gi, "");
  return /\p{L}/u.test(left) ? left : null;
}

/** A text in which the product goes by its neutral title: "soft organic cotton" becomes "soft cotton". Any other use of the word stays, to be found. */
export function withNeutralTitle(text: string, evidence: ClaimEvidence): string {
  const restricted = restrictedTitleWords(evidence);
  const name = neutralTitle(evidence);
  if (!restricted.length || !name) return text;
  const article = (given: string | undefined, next: string) => (given ? `${given[0]}${/^[aeiou]/i.test(next) ? "n" : ""} ` : "");
  let changed = text;
  for (const word of [...restricted].reverse()) {
    const [at] = matches(evidence.title, sameWords(word));
    const next = at && /[\p{L}\p{N}]+/u.exec(restricted.reduce((rest, other) => rest.replace(sameWords(other), " "), evidence.title.slice(at.index! + at[0].length)))?.[0];
    if (next) {
      changed = changed.replace(new RegExp(`(?:(?<![\\p{L}\\p{N}])(?<article>an?)\\s+)?${sameWords(word).source}[\\s-]+(?=${escapeRegExp(next)}(?![\\p{L}\\p{N}]))`, "giu"),
        (...found) => article((found.at(-1) as { article?: string }).article, next));
    }
  }
  changed = changed.replace(sameWords(evidence.title), () => name);
  return /^\P{L}*\p{Lu}/u.test(text) ? changed.replace(/^\P{L}*\p{Ll}/u, (start) => start.toUpperCase()) : changed;
}

export function copyClaimTexts(copy: { headline: string; primaryText: string; description: string; copywriterNote: string | null }): ClaimText[] {
  return [
    { surface: "headline", text: copy.headline }, { surface: "primary_text", text: copy.primaryText }, { surface: "description", text: copy.description },
    ...(copy.copywriterNote ? [{ surface: "writers_note" as const, text: copy.copywriterNote }] : []),
  ];
}
export function hookClaimTexts(hooks: ReadonlyArray<{ on_screen_text: string; primary_text_hook: string; visual_cue: string }>): ClaimText[] {
  return hooks.flatMap((hook, index) => [
    { surface: "hook_on_screen_text" as const, field: `hook_${index + 1}.on_screen_text`, text: hook.on_screen_text },
    { surface: "hook_primary_text" as const, field: `hook_${index + 1}.primary_text_hook`, text: hook.primary_text_hook },
    { surface: "hook_visual_direction" as const, field: `hook_${index + 1}.visual_cue`, text: hook.visual_cue },
  ]);
}

const WHY: Partial<Record<UnsupportedReason, string>> = {
  not_in_evidence: "The merchant's information does not say this.",
  contradicted: "The merchant's information says otherwise.",
  source_stale: "The store data it rests on is out of date.",
  source_unavailable: "The store data it rests on could not be read.",
  threshold_not_available: "Omnitarget does not read the store's free-shipping threshold yet.",
  names_nothing: "It does not name the exact product or standard.",
};

/** What is wrong with a claim, for the model that corrects it. */
export const claimMessage = (claim: Pick<UnsupportedClaim, "claim" | "category" | "reason">): string =>
  [`"${claim.claim}":`, WHY[claim.reason], CLAIM_CATEGORIES[claim.category].needs].filter(Boolean).join(" ");

/** A refusal as the brief page receives it: the claims, and a message that names them. */
export function refusal(claims: readonly UnsupportedClaim[], ending: string): { message: string; claims: Array<Omit<UnsupportedClaim, "reason"> & { reason: string; needs: string }> } {
  const phrases = [...new Set(claims.map((claim) => `"${claim.claim}"`))];
  const more = phrases.length > 3 ? ` and ${phrases.length - 3} more` : "";
  return {
    message: `The brief could not be written without wording it may not use: ${phrases.slice(0, 3).join(", ")}${more}. ${ending}`,
    claims: claims.map((claim) => ({ ...claim, needs: CLAIM_CATEGORIES[claim.category].needs })),
  };
}

// ── A line the correcting model asks to keep ─────────────────────────────────────────────────────────────────────────

/** Why a line may stay although a rule found something in it: the rules read words, and are sometimes wrong about them. */
export const KEEP_REASONS = ["merchant_says_it", "about_another_thing"] as const;
export type KeepReason = (typeof KEEP_REASONS)[number];
export interface KeepRequest {
  reason: KeepReason;
  /** The merchant's own words, or the words of the line that name the other thing, with what the rule found in them. */
  quote: string;
}

/**
 * Whether this finding is one a model may ask to keep: a plain description (`STYLED_CATEGORIES`) that the merchant's
 * information does not hold in those words. Never a restricted category, a figure, a name or a grade of material, which the
 * rules compare exactly, nor anything the merchant contradicts.
 */
export function isKeepable(claim: UnsupportedClaim): boolean {
  return STYLED_CATEGORIES.includes(claim.category) && claim.reason === "not_in_evidence" && !/\d/.test(claim.claim)
    && !matches(claim.claim, MATERIAL_CLAIM).some(({ groups }) => groups!.grade ?? groups!.grade2);
}

/** Whether the reason holds. The code decides, on the merchant's words and the line's own: the model only points at them. */
export function mayKeep(claim: UnsupportedClaim, text: string, { reason, quote }: KeepRequest, evidence: ClaimEvidence): boolean {
  const words = clean(quote).replace(/^[\s"'.,;:!?]+|[\s"'.,;:!?]+$/g, "");
  if (!isKeepable(claim) || !words) return false;
  const quoted = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(words)}(?![\\p{L}\\p{N}])`, "giu");
  if (reason === "merchant_says_it") {
    return evidence.merchant.map(prepare).some((said) => said.statements.some((statement) => matches(statement, quoted).some((match) => saysAll(claim.claim, statement, match))));
  }
  // What lasts, holds or withstands, and how a thing is made, are read as the product's own whatever stands beside them.
  if (claim.category === "durability" || HOW_IT_IS_MADE.test(claim.claim)) return false;
  const own = [evidence.title, evidence.category ?? "", ...evidence.merchant.map((said) => said.text)].join(" ");
  return words.toLowerCase().includes(claim.claim.toLowerCase()) && matches(clean(text), quoted).length > 0 && !shares(words, own);
}

/** Every word of the claim stands in the merchant's words, in order and undenied, and they count the same. */
function saysAll(claim: string, statement: string, quote: RegExpMatchArray): boolean {
  const wordsOf = (text: string) => matches(text, /[\p{L}\p{N}']+/gu);
  const counts = (text: string) => wordsOf(text).map(([word]) => numberOf(word)).filter(Number.isFinite).sort().join();
  const stem = (word: string) => word.toLowerCase().replace(/(?<=\p{L}{3})(?:ing|ed|es|s)$/u, "");
  const given = wordsOf(quote[0]);
  const needed = wordsOf(claim).filter(([word]) => word.length > 2);
  let from = 0;
  return needed.length > 0 && counts(claim) === counts(quote[0]) && needed.every(([word]) => {
    const at = given.findIndex((one, index) => index >= from && stem(one[0]) === stem(word) && !isDenied(statement, quote.index! + one.index!, one[0].length));
    from = at + 1;
    return at >= 0;
  });
}

/** The rules a review broke, for `failed_rule_ids`. */
export const claimRuleIds = (review: Pick<ClaimReview, "unsupported">): string[] =>
  [...new Set(review.unsupported.map((claim) => `claim_${claim.category}`))].sort();

// ── Finding claims ───────────────────────────────────────────────────────────────────────────────────────────────────

function findClaims(text: string, surface: ClaimSurface, evidence: ClaimEvidence, all: readonly Prepared[]): Hit[] {
  const internal = INTERNAL.includes(surface);
  const hits: Hit[] = [];
  const add = (category: ClaimCategory, start: number, length: number, verdict: Verdict, bare = false) => hits.push({ category, start, end: start + length, verdict, ...(bare ? { bare } : {}) });
  const from = (category: ClaimCategory) => all.filter((said) => CLAIM_CATEGORIES[category].routes.includes(said.source));

  for (const detector of DETECTORS) {
    if (internal && detector.customerCopyOnly) continue;
    for (const match of matches(text, detector.pattern)) {
      const verdict = CLAIM_CATEGORIES[detector.category].routes.length === 0 ? UNAVAILABLE
        : detector.category === "store_policy" ? policyPhrase(match[0], evidence)
          : described(text, match, from(detector.category), detector.evidence ?? sameWords(match[0]));
      if (verdict) add(detector.category, match.index!, match[0].length, verdict, detector.bare);
    }
  }

  const scenery = surface === "hook_visual_direction" ? matches(text, SCENERY) : [];
  for (const match of matches(text, MATERIAL_CLAIM)) {
    if (scenery.some((place) => contains(place, match) && !shares(place[0], evidence.title))) continue;
    const verdict = material(text, match, from("materials"));
    if (verdict) add("materials", match.index!, match[0].length, verdict);
  }
  for (const match of matches(text, RESISTS)) {
    const what = match.groups!.what ?? match.groups!.what2 ?? match.groups!.what3 ?? match.groups!.what4;
    const rating = new RegExp(`^(?:${WATER})$`, "i").test(what) && (evidence.category === null || WATER_IS_A_RATING.test(evidence.category));
    const verdict = rating ? UNAVAILABLE : resists(text, match, what, from("durability"));
    if (verdict) add(rating ? "safety" : "durability", match.index!, match[0].length, verdict);
  }
  for (const { said, used, ofThePlace } of COOKING_CARE) {
    const either = new RegExp(`${said.source}|${used.source}`, "giu");
    for (const match of matches(text, ofThePlace.test(evidence.title) ? said : either)) {
      const ordinary = isForHeatingFood(evidence);
      const verdict = ordinary ? described(text, match, from("durability"), either) : UNAVAILABLE;
      if (verdict) add(ordinary ? "durability" : "safety", match.index!, match[0].length, verdict);
    }
  }
  for (const match of matches(text, COMPATIBILITY_CLAIM)) add("compatibility", match.index!, match[0].length, compatible(match, from("compatibility")));
  for (const match of matches(text, ORIGIN_CLAIM)) add("origin", match.index!, match[0].length, origin(match.groups!, match[0], from("origin")));
  for (const match of matches(text, ORIGIN_IN)) {
    const { verb, after } = match.groups!;
    const place = overlaps(hits, "origin", match) ? null : placeNamed(after);
    if (place) add("origin", match.index!, match[0].length + after.indexOf(place) + place.length, originIn(verb, place, from("origin")));
  }
  for (const match of matches(text, PATENT_CLAIM)) add("patent", match.index!, match[0].length, patent(match[0], from("patent")));
  for (const pattern of [RANKING_CLAIM, AWARD_CLAIM]) for (const match of matches(text, pattern)) add("award", match.index!, match[0].length, award(text, match, from("award")));
  offers(text, internal, evidence, add);
  for (const match of matches(text, FREE_SERVICE)) add("store_policy", match.index!, match[0].length, freeService(match, evidence));
  for (const match of matches(text, MODEL_CLAIM)) add("model_number", match.index!, match[0].length, stated(from("model_number"), sameWords(match.groups!.number)));

  const taken = (start: number, length: number) => hits.some((hit) => hit.start < start + length && start < hit.end);
  for (const match of matches(text, BARE_MODEL)) {
    if (!taken(match.index!, match[0].length)) add("model_number", match.index!, match[0].length, stated(from("model_number"), sameWords(match[0])));
  }

  measurements(text, internal, evidence, from, taken, add);

  if (!internal) {
    const free = matches(text, IDIOMS);
    // A small word after a figure says nothing of what it counts: "sizes 8 to 14".
    for (const match of matches(text, /\d[\d.,/:]*(?<=\d)(?: ?%)?(?:[\s-]*(?!(?:to|and|or|through|up|in|with|for)(?![\p{L}]))[\p{L}]+)?/gu)) {
      if (!taken(match.index!, match[0].length) && !free.some((span) => contains(span, { ...match, 0: /^\d[\d.,/:]*/.exec(match[0])![0], index: match.index }))) {
        add("statement", match.index!, match[0].length, optionCount(match[0], evidence) ?? figure(text, match, from("statement")));
      }
    }
  }

  const names = [evidence.title, evidence.brand ?? ""].filter((name) => name.trim()).flatMap((name) => matches(text, sameWords(clean(name.trim()))));
  const elsewhere = [...matches(text, STYLED_WITH), ...matches(text, ABOUT_OTHERS)];
  const ofAnotherThing = (hit: Hit) => STYLED_CATEGORIES.includes(hit.category) && (inside(hit, elsewhere) || (surface === "hook_visual_direction" && isOfAProp(text, hit, evidence)));
  const inside = (hit: Hit, spans: readonly RegExpMatchArray[]) => spans.some((span) => span.index! <= hit.start && hit.end <= span.index! + span[0].length);
  return resolve(hits.filter((hit) => !(CLAIM_CATEGORIES[hit.category].routes.includes("title") && inside(hit, names))
    && !("reason" in hit.verdict && (ofAnotherThing(hit) || (surface === "writers_note" && ABOUT_THE_WRITING.test(text.slice(hit.end)))))));
}

/** The writer's note on what the copy says: "rather than inventing ethical claims". The copy itself is checked apart. */
const ABOUT_THE_WRITING = /^[\s-]+(?:claims?|wording|language)\b/i;

/**
 * In a visual direction, a word that belongs to something else in the picture: "a clean velvet tray" beside the earrings, "a
 * backpack side pocket" for the bottle. A thing the merchant names, or the product's category, is taken for the product.
 */
function isOfAProp(text: string, hit: Hit, evidence: ClaimEvidence): boolean {
  const before = text.slice(0, hit.start);
  const own = [evidence.title, evidence.category ?? "", ...evidence.merchant.map((said) => said.text)].join(" ");
  const owner = new RegExp(`\\b(${PROP})(?:'s)?\\s+$`, "i").exec(before)?.[1];
  const thing = /\b(?:an?|another|someone's|their|his|her)\s+(?:[\w-]+,?\s+){0,3}$/i.test(before)
    ? new RegExp(`^[\\s-]+(?:[\\w-]+\\s+)?(${PROP})\\b`, "i").exec(text.slice(hit.end))?.[1] : undefined;
  return [owner, thing].some((prop) => prop !== undefined && !shares(prop, own));
}

/** Cookware, tableware or food storage by its Shopify category, with nothing the merchant says making it electrical. */
const isForHeatingFood = (evidence: ClaimEvidence): boolean => evidence.category !== null && FOOD_IS_HEATED_IN_IT.test(evidence.category)
  && ![evidence.category, evidence.title, ...evidence.merchant.map(({ text }) => text)].some((text) => positiveMatches(clean(text), IS_ELECTRICAL).length > 0);

/**
 * One finding per phrase. A claim inside a stricter one that is refused outright adds nothing to it ("certified organic
 * cotton" is a certification), and a bare word inside a fuller claim is that claim. Nothing else is dropped: a phrase of
 * several categories must pass all of them.
 */
function resolve(hits: Hit[]): Hit[] {
  const strictness = (hit: Hit) => CLAIM_CATEGORIES[hit.category].strictness;
  const refused = (hit: Hit) => CLAIM_CATEGORIES[hit.category].routes.length === 0;
  const covers = (a: Hit, b: Hit) => a.start <= b.start && b.end <= a.end;
  return hits
    .filter((hit, index) => !hits.some((other, at) => at !== index && (
      (other.category === hit.category && covers(other, hit) && !covers(hit, other) && "reason" in other.verdict)
      || (refused(other) && covers(other, hit) && (strictness(other) < strictness(hit) || (strictness(other) === strictness(hit) && (!covers(hit, other) || at < index))))
      || (hit.bare === true && !other.bare && other.start < hit.end && hit.start < other.end))))
    .sort((a, b) => a.start - b.start || a.end - b.end);
}

// ── Comparing with what the merchant said ────────────────────────────────────────────────────────────────────────────

interface Prepared { id: string; source: MerchantSource; key: string; statements: string[]; /** A yes/no field: its key is the statement. */ flag: boolean | null }

/**
 * A sentence that points at another product says nothing about this one ("Pairs well with a leather belt"), so the rest of
 * it is no source.
 */
const CROSS_REFERENCE = /\b(?:pairs?|paired|pairing|wear(?:s|ing)?|worn|goes|match(?:es|ed|ing)?|styled?|styling|team(?:s|ed)?|layer(?:s|ed)?|complements?|try it|looks (?:great|good))\b[^.;\n]{0,40}?\b(?:with|over|under|alongside|to our)\b.*$/iu;

function prepare(said: MerchantStatement): Prepared {
  const text = clean(readableMeasurement(said.text)).trim();
  const flag = said.key === null ? null : /^(?:true|yes)$/i.test(text) ? true : /^(?:false|no|none)$/i.test(text) ? false : null;
  return {
    id: said.id,
    source: said.source,
    key: clean((said.key ?? "").replace(/[_.]+/g, " ")).trim(),
    statements: statements(text).map((part) => part.text.replace(CROSS_REFERENCE, "")),
    flag,
  };
}

/**
 * The statements that say this positively, from the most detailed source that speaks of it. A source that says the
 * opposite, or only matches `against`, settles it: what the description denies, the title cannot claim.
 */
function stated(all: readonly Prepared[], pattern: RegExp, also: (statement: string) => boolean = () => true, against?: RegExp): Verdict {
  for (const source of MERCHANT_SOURCES) {
    const said = all.filter((one) => one.source === source);
    if (said.some((one) => one.flag === false && matches(one.key, pattern).length > 0)) return { reason: "contradicted" };
    const fact_ids = said.filter((one) => one.flag === true
      ? positiveMatches(one.key, pattern).length > 0
      : one.flag === null && one.statements.some((statement) => positiveMatches(statement, pattern).length > 0 && also(statement))).map((one) => one.id);
    // What the merchant typed for this brief is their latest word: a plain denial there ends an older statement.
    if (fact_ids.length) return all.some((one) => one.source === "notes" && one.statements.some((statement) => isContradicted(statement, pattern))) ? { reason: "contradicted" } : { fact_ids, route: source };
    if (said.some((one) => one.statements.some((statement) => isContradicted(statement, pattern) || (against !== undefined && matches(statement, against).length > 0)))) {
      return { reason: "contradicted" };
    }
  }
  return NOT_FOUND;
}

const LOADED = "(?:(?:cheap|stiff|sweaty|synthetic|scratchy|heavy|plastic|fussy|fiddly|bulky|tight|thin|any|a|an|the|more)\\s+){0,2}";
/** What the reader is spared: "no struggling with buckles", "without fussing over buttons". */
const STRUGGLE = "(?:(?:more\\s+)?(?:struggl|fight|fumbl|fuss|wrestl|mess|fiddl|battl|bother|deal)ing\\s+(?:with|over)\\s+)?";
const DENIAL = new RegExp(`\\b(?:not|no|never|without|ditch(?:ing)?|skip(?:s|ping)?|forget(?:ting)?|goodbye to|free of|zero|neither|nor)\\s+${STRUGGLE}${LOADED}$`, "i");
/** "Lace-free", "zip-free": the product has none. */
const FREE_OF_IT = /^-free\b/i;
/** Words about the alternatives, not the product: "unlike plastic", "a flimsy plastic bottle", "ordinary cotton". */
const ALTERNATIVE = new RegExp(`\\b(?:unlike|instead of|rather than|(?:flimsy|ordinary|generic|typical|conventional|regular|cheap|disposable|mass-produced|average|other|another|leak(?:ing|y)|sweating|dripping|soggy|broken|torn|tarnished|worn[\\s-]out|sagging|saggy)[,]?)\\s+(?:[\\w-]+[,]?\\s+)?${LOADED}$`, "i");

/**
 * A described quality. A denial ("no polyester") or a contrast with the alternatives claims nothing about the product, so
 * it needs no source (null). A denial of something the merchant does state is false, and refused.
 */
function described(text: string, match: RegExpMatchArray, all: readonly Prepared[], pattern: RegExp, against?: RegExp): Verdict | null {
  const verdict = stated(all, pattern, undefined, against);
  const before = text.slice(0, match.index);
  if (DENIAL.test(before) || FREE_OF_IT.test(text.slice(match.index! + match[0].length))) return "fact_ids" in verdict ? { reason: "contradicted" } : null;
  return "fact_ids" in verdict || !ALTERNATIVE.test(before) ? verdict : null;
}

/**
 * The same material, no better grade of it, and a general word only for one of its kinds ("wooden" for oak). A material
 * the merchant gives only as a veneer, a plating or a blend does not support the material itself; one of several they list
 * in a blend ("a wool and nylon blend") may be named, as they named it. "Real" or "genuine" leather claims no more than leather.
 */
function material(text: string, match: RegExpMatchArray, all: readonly Prepared[]): Verdict | null {
  const { grade = match.groups?.grade2, material: name = match.groups?.material2 ?? match.groups?.material3 ?? match.groups?.material4 } = match.groups ?? {};
  if (!name) return described(text, match, all, /^(?:faux|vegan|imitation|synthetic|artificial|pu)/i.test(match[0]) ? imitation(match[0]) : sameWords(match[0]));
  const kinds = KINDS.find(([general]) => general.test(name))?.[1];
  const word = kinds ? `(?<![\\p{L}\\p{N}])(?:${kinds})(?![\\p{L}\\p{N}])` : sameWords(name.replace(/s$/i, "")).source;
  const partly = new RegExp(`^[\\s-]*(${PARTLY})`, "i").exec(text.slice(match.index! + match[0].length))?.[1];
  if (partly) {
    const blend = described(text, match, all, new RegExp(`${word}[\\s-]*${partly.slice(0, 4)}`, "giu"));
    // "A jojoba oil and shea butter blend" lists what is in it, so the merchant's own list of ingredients supports it too.
    const listed = /^(?:blend|mix)/i.test(partly) && /(?:\band|&|\/)\s*$/i.test(text.slice(0, match.index));
    return blend !== NOT_FOUND || !listed ? blend : described(text, match, all, new RegExp(word, "giu"));
  }
  const listed = "(?:\\band|&|/|\\p{L}-)\\s*";
  const whole = `(?:${word}(?![\\s-]*${PARTLY}(?![\\p{L}]))|(?<=${listed})${word}(?=[\\s-]*(?:blend|mix)))`;
  const inPart = new RegExp(`(?<!${listed})${word}[\\s-]*${PARTLY}(?![\\p{L}])`, "giu");
  if (!grade || /^(?:genuine|real|original|authentic)$/i.test(grade)) return described(text, match, all, new RegExp(whole, "giu"), inPart);
  const share = /^(\d+(?:\.\d+)?) ?(?:%|percent)$/i.exec(grade)?.[1] ?? (/^pure$/i.test(grade) ? "100" : null);
  if (share) {
    const between = "(?:(?!(?:and|or|with|plus|to)\\b)[\\p{L}-]+\\s+){0,2}";
    const of = (figure: string) => `${figure}\\s+${between}${word}|${word}\\s*[:(-]?\\s*${figure}`;
    const figure = `(?<![\\d.])${escapeRegExp(share)}(?:\\.0+)? ?(?:%|percent)`;
    return described(text, match, all, new RegExp(`${of(figure)}${/^pure$/i.test(grade) ? `|\\bpure\\s+${word}` : ""}`, "giu"),
      new RegExp(`${of("\\d+(?:\\.\\d+)? ?(?:%|percent)")}|${inPart.source}`, "giu"));
  }
  return described(text, match, all, new RegExp(`${sameWords(grade).source}[\\s-]+(?:[\\p{L}-]+\\s+)?${whole}`, "giu"), inPart);
}

/** What the product withstands: "scratch-proof" supports "scratch-resistant", never the other way round. */
function resists(text: string, match: RegExpMatchArray, what: string, all: readonly Prepared[]): Verdict | null {
  const { full, full2, never } = match.groups!;
  const word = `${QUALITIES}|${WATER}`.split("|").find((form) => new RegExp(`^(?:${form})$`, "i").test(what)) ?? escapeRegExp(what);
  const fully = `${word}[\\s-]*(?:proof(?:ed|ing)?|free|tight)|(?:never|won't|will not|doesn't|does not|can't|cannot) ${word}(?:s|es)?`;
  const partly = `${word}[\\s-]*(?:resist(?:ant|ance)|repell[ea]nt)|(?:resist(?:s|ant to)?|repels?) ${word}(?:s|es|ing)?`;
  return described(text, match, all, new RegExp(`(?<![\\p{L}\\p{N}])(?:${full || full2 || never ? fully : `${fully}|${partly}`})(?![\\p{L}\\p{N}])`, "giu"));
}

/** A figure no other rule places ("since 1987", "7 spices"): the merchant's own, with the word before or after it. */
function figure(text: string, match: RegExpMatchArray, all: readonly Prepared[]): Verdict {
  const digits = escapeRegExp(/^\d[\d.,/:]*(?<=\d)(?: ?%)?/.exec(match[0])![0]);
  const before = /([\p{L}]+)[\s-]+$/u.exec(text.slice(0, match.index))?.[1];
  const forms = [sameWords(match[0]).source, ...(before ? [`(?<![\\p{L}])${before}[\\s-]+${digits}(?![\\d%])`] : []), ...(/^(?:19|20)\d{2}$/.test(digits) ? [`(?<!\\d)${digits}(?!\\d)`] : [])];
  return stated(all, new RegExp(forms.join("|"), "giu"));
}

const imitation = (phrase: string) => new RegExp(`(?:faux|vegan|imitation|synthetic|artificial|pu)[\\s-]+${sameWords(phrase.split(/[\s-]+/).at(-1)!).source}`, "giu");

/** The product or standard it names; or, where it names none ("fits most phones"), the merchant's own words. */
function compatible(match: RegExpMatchArray, all: readonly Prepared[]): Verdict {
  const name = match.groups?.named ?? match.groups?.named2 ?? match.groups?.named3 ?? match.groups?.named4;
  if (!name) {
    const verdict = stated(all, sameWords(match[0]));
    return verdict === NOT_FOUND ? { reason: "names_nothing" } : verdict;
  }
  const pattern = new RegExp(sameWords(name.replace(/\bgen(?:eration)?\b/gi, "gen")).source.replace("(?:e?s)?", "").replace(/\bgen\b/, "gen(?:eration)?"), "giu");
  return stated(all, pattern, (statement) => positiveMatches(statement, pattern).some((found) => !OTHER_VERSION.test(statement.slice(found.index! + found[0].length))));
}

/**
 * An origin in a place that is not listed. A title-case headline can run on past the name ("Hand-Thrown in Nakuru Daily"), so
 * its first words are tried too, where they are a name themselves and the source gives them as the whole of it: "made in orange
 * and blue" never supports "Made in Orange County".
 */
function originIn(verb: string, place: string, all: readonly Prepared[]): Verdict {
  const words = place.split(" ");
  const whole = origin({ verb, place }, place, all);
  for (let count = words.length - 1; !("fact_ids" in whole) && count > 0; count -= 1) {
    const name = words.slice(0, count).join(" ");
    if (!placeNamed(name)) continue;
    const longer = new RegExp(`(?<![\\p{L}])${escapeRegExp(name)}\\s+\\p{Lu}`, "u");
    const verdict = origin({ verb, place: name }, name, all, (statement) => !longer.test(statement));
    if ("fact_ids" in verdict) return verdict;
  }
  return whole;
}

function origin({ verb, verb2, place, people }: Record<string, string | undefined>, claim: string, all: readonly Prepared[], also?: (statement: string) => boolean): Verdict {
  if (!place && !people) return stated(all, sameWords(claim));
  const bare = (place ?? "").toLowerCase().replace(/^the /, "").replaceAll(".", "");
  const nation = people?.toLowerCase() ?? Object.keys(PEOPLE_OF).find((name) => PEOPLE_OF[name].split("|").includes(bare));
  const places = nation ? `(?:the\\s+)?(?:${PEOPLE_OF[nation] ?? ""})` : `(?:the\\s+)?${escapeRegExp(bare).replaceAll(" ", "\\s+")}`;
  const act = (verb ?? verb2 ?? "").toLowerCase().replace(/-| /g, "");
  const field = all.filter((one) => /\b(?:origin|made in|manufactured in|country of manufacture)\b/i.test(one.key));
  if (/^(?:leather|linen|wool|cotton|silk|denim|lace|marble|oak|steel|coffee|craftsmanship|craft|fabric|textiles?)$/.test(act)) {
    const same = stated(all, sameWords(claim));
    // "Portuguese craftsmanship" says the product is made there. A material's origin is another thing: only the same words say it.
    if ("fact_ids" in same || same.reason === "contradicted" || !act.startsWith("craft")) return same;
  }
  const finished = ORIGIN_VERBS.finished.test(act);
  const verbs = act === "designed" ? "designed"
    : finished ? `(?:hand[\\s-]?)?${act.replace(/^hand/, "")}`
      : ORIGIN_VERBS.grown.test(act) ? "(?:grown|sourced|harvested|farmed|picked|imported)" : ORIGIN_VERBS.made;
  const where = `(?:${ORIGIN_MANNER}|(?:\\s+\\p{L}+){0,2})\\s+(?:in|from)\\s+(?:${ORIGIN_WHERE}|(?:our|their|an?)\\s+)`;
  const said = stated(all, new RegExp(`\\b${verbs}${where}${places}(?![\\p{L}])${nation ? `|\\b${nation}[\\s-]+${verbs}\\b` : ""}`, "giu"), also);
  if ("fact_ids" in said || finished || verbs === "designed") return said;
  // A field for the origin holds the place alone, or its town first: "Murano, Italy".
  return stated(field, new RegExp(`^\\s*${places}\\s*(?=,|$)`, "giu"));
}

/** A statement about a patent or an award that denies anything is no proof of either. */
const DENIES = /\b(?:not|never|no longer|expired|neither|without)\b/i;

function patent(claim: string, all: readonly Prepared[]): Verdict {
  const pending = /pending/i.test(claim);
  return stated(all, /\bpatent(?:ed|s)?\b/giu, (statement) => PATENT_NUMBER.test(statement) && !DENIES.test(statement) && /\b(?:pending|application|applied)\b/i.test(statement) === pending);
}

/** The awarding body and the year, in the same statement as the award; and any year or name the copy gives. */
function award(text: string, match: RegExpMatchArray, all: readonly Prepared[]): Verdict {
  const ranking = /#|number|no\.|top|highest|voted|ranked/i.test(match[0]);
  const near = text.slice(Math.max(0, match.index! - 40), match.index! + match[0].length + 40);
  const years = near.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const kind = ranking ? new RegExp(/#|number|no\./i.test(match[0]) ? "#\\s?1\\b|\\bnumber one\\b|\\bno\\. ?1\\b" : sameWords(match[0].split(" ")[0]).source, "giu") : new RegExp(AWARD_EVIDENCE.source, "giu");
  return stated(all, kind, (statement) => !DENIES.test(statement) && /\b(?:19|20)\d{2}\b/.test(statement) && years.every((year) => statement.includes(year)) && namesBody(statement));
}

/** A capitalised name that is not the sentence's first word or a generic one. */
function namesBody(statement: string): boolean {
  const generic = /^(?:Award|Awards|Winner|Winners|Winning|Won|Finalist|Shortlisted|Best|Number|One|The|A|An|In|Of|By|Our|Product|Design|Year|Ranked|Voted|Top|Rated|Medal|Gold|Silver|Bronze|Prize)$/;
  return matches(statement, /\b\p{Lu}[\p{L}&]*/gu).some((word) => !generic.test(word[0]) && (word.index! > 0 || /^\p{Lu}{2,}$/u.test(word[0])));
}

// ── Offers and policies ──────────────────────────────────────────────────────────────────────────────────────────────

type Add = (category: ClaimCategory, start: number, length: number, verdict: Verdict, bare?: boolean) => void;

function offers(text: string, internal: boolean, evidence: ClaimEvidence, add: Add): void {
  const { facts, unavailable } = evidence.offers;
  const against = (same: (offer: OfferFact) => boolean): Verdict => {
    if (unavailable) return { reason: unavailable };
    const found = facts.filter(same).sort((a, b) => (a.valid_until < b.valid_until ? -1 : 1));
    // The earliest end: when several discounts carry the claim, it is safe only until the first one stops.
    return found.length ? { fact_ids: found.map((offer) => offer.id), route: "discount", valid_until: found[0].valid_until } : NOT_FOUND;
  };
  for (const match of matches(text, OFFER_UNSUPPORTABLE)) add("offer", match.index!, match[0].length, UNAVAILABLE);
  for (const match of matches(text, OFFER_VALUE)) {
    const { hedge, hedge2, percent, percent2, money, money2, half } = match.groups!;
    const stated = percent ?? percent2 ?? (half ? "50" : undefined);
    add("offer", match.index!, match[0].length, hedge || hedge2 ? NOT_FOUND
      : stated !== undefined ? against(({ value }) => value.kind === "percentage" && value.percent === Number(stated))
        : against(({ value }) => value.kind === "amount" && sameMoney(money ?? money2, value)));
  }
  if (!internal) for (const match of matches(text, OFFER_GENERIC)) add("offer", match.index!, match[0].length, against(() => true), true);
}

const CURRENCIES: Readonly<Record<string, RegExp>> = {
  "$": /^(?:USD|CAD|AUD|NZD|SGD|HKD|MXN)$/, "us$": /^USD$/, "ca$": /^CAD$/, "c$": /^CAD$/, "au$": /^AUD$/, "a$": /^AUD$/, "nz$": /^NZD$/, "hk$": /^HKD$/, "sg$": /^SGD$/,
  "\u00A3": /^GBP$/, "\u20AC": /^EUR$/, "\u20A6": /^NGN$/, "\u20B9": /^INR$/, "\u00A5": /^(?:JPY|CNY)$/, dollar: /^(?:USD|CAD|AUD|NZD)$/, pound: /^GBP$/, euro: /^EUR$/, naira: /^NGN$/,
};
function sameMoney(text: string, value: { amount: number; currency: string }): boolean {
  const figure = /\d[\d,]*(?:\.\d+)?/.exec(text)![0];
  const sign = text.replace(figure, "").trim().toLowerCase().replace(/s$/, "");
  return Number(figure.replaceAll(",", "")) === value.amount && (CURRENCIES[sign]?.test(value.currency) ?? sign === value.currency.toLowerCase());
}

function policiesOf(evidence: ClaimEvidence, term: string): PolicyFact[] {
  return evidence.policies.facts.filter((fact) => (POLICY_TYPES[term] ?? POLICY_TYPES.any).test(fact.type));
}
/** The sentence a cut policy stops in is not read. */
const policyStatements = (fact: PolicyFact) => statements(clean(fact.text)).map((part) => part.text).slice(0, fact.truncated ? -1 : undefined);

/** The same words in a policy, stated plainly: a statement that hangs on an amount does not support an unqualified claim. */
function policyPhrase(phrase: string, evidence: ClaimEvidence): Verdict {
  if (evidence.policies.unavailable) return { reason: evidence.policies.unavailable };
  const fact_ids = policiesOf(evidence, "any").filter((fact) => policyStatements(fact)
    .some((statement) => positiveMatches(statement, sameWords(phrase)).length > 0 && !THRESHOLD.test(statement))).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids, route: "store_policy" } : NOT_FOUND;
}

/**
 * Free shipping, returns or exchanges. With a threshold it needs the store's delivery settings, which are not read yet.
 * Without one, every sentence of the policy about it must say so with no condition and no denial.
 */
function freeService(match: RegExpMatchArray, evidence: ClaimEvidence): Verdict {
  if (THRESHOLD.test(match[0]) || /\d/.test(match[0])) return { reason: "threshold_not_available" };
  if (evidence.policies.unavailable) return { reason: evidence.policies.unavailable };
  const service = (match.groups?.service ?? match.groups?.service2 ?? match.groups?.service3 ?? "shipping").toLowerCase();
  const term = /^return/.test(service) ? "return" : /^exchange/.test(service) ? "exchange" : "delivery";
  const noun = { return: "returns?|return shipping", exchange: "exchanges?", delivery: "shipping|delivery|postage|ships?" }[term];
  const about = new RegExp(`\\bfree\\b[^.;]{0,30}\\b(?:${noun})\\b|\\b(?:${noun})\\b[^.;]{0,30}\\b(?:free|complimentary)\\b`, "giu");
  // Words the copy adds ("free express shipping") must be in the policy; words the policy adds limit it.
  const added = match[0].toLowerCase().split(/[\s-]+/).filter((word) => !/^(?:free|complimentary|shipping|delivery|postage|returns?|exchanges?|ships?|for|on|is|are|with|us|always|totally|all|every|any|orders?|purchases?|and|the)$/.test(word));
  const fact_ids = policiesOf(evidence, term).filter((fact) => {
    const relevant = policyStatements(fact).filter((statement) => matches(statement, about).length > 0);
    return !fact.truncated && relevant.length > 0 && relevant.every((statement) => {
      // The return period is the policy's own; the copy that names one is checked for it apart.
      const period = term === "delivery" ? [] : quantities(statement).filter((q) => q.dimension === "time" || q.dimension === "calendar");
      const plain = period.reduceRight((rest, q) => `${rest.slice(0, q.start).replace(/\bwithin\s*$/i, "")} ${rest.slice(q.end).replace(/^\s*(?:of|from)\b/i, "")}`, statement)
        .replace(UNCONDITIONAL_SCOPE, " ").replace(/\bfor free\b/gi, "free");
      return positiveMatches(statement, about).length > 0 && !CONDITION.test(plain)
        && added.every((word) => matches(statement, sameWords(word)).length > 0)
        && !matches(plain, /\b(?:express|priority|next|same|store|pick[\s-]*up)\b/gi).some((word) => !added.includes(word[0].toLowerCase()));
    });
  }).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids, route: "store_policy" } : NOT_FOUND;
}

/** A period the copy promises: the policy must state the same period for the same right, and not as handling time. */
function policyPeriod(term: string, claimed: Quantity, evidence: ClaimEvidence): Verdict {
  if (evidence.policies.unavailable) return { reason: evidence.policies.unavailable };
  const fact_ids = policiesOf(evidence, term).filter((fact) => policyStatements(fact).some((statement) =>
    !HANDLING_TIME.test(statement)
    && named(statement).some((measure) => measure.name === term && !isDenied(statement, measure.start, measure.end - measure.start))
    && quantities(statement).some((stated) => sameQuantity(claimed, stated) && !isDenied(statement, stated.start, stated.end - stated.start)))).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids, route: "store_policy" } : NOT_FOUND;
}

// ── Figures ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const FILMING = /\b(?:lens|shot|frame|clip|cut|fps|zoom|pan|camera|angle|video|scene|seconds?|slow[\s-]*motion|loop|aspect|vertical|overlay|text|hold)\b/i;
/** A saving told as a half: "in half the time", "half the effort". "Half the time" alone means often. */
const HALVES = /(?<![\p{L}\p{N}])(?:in half the (?:\p{L}+ )?(?:time|minutes|steps|space|effort|work)|half the (?:effort|work|weight|bulk|size|energy)|cut(?:s|ting)? (?:your |the )?(?:[\p{L}-]+ ){0,2}(?:time|effort|work|costs?) in half|halv(?:es|ing) (?:your |the )?(?:[\p{L}-]+ ){0,2}(?:time|effort|work|costs?))(?![\p{L}\p{N}])/giu;
const FACTORS = /(?<![\p{L}\p{N}.])(?:\d+(?:\.\d+)? ?x|twice|double|triple|(?:two|three|four|five|ten) times) (?:(?:as|the|more|less) [\p{L}-]+|[\p{L}-]+er)(?![\p{L}\p{N}])/giu;

function measurements(
  text: string, internal: boolean, evidence: ClaimEvidence, from: (category: ClaimCategory) => readonly Prepared[],
  taken: (start: number, length: number) => boolean, add: Add,
): void {
  for (const match of [...matches(text, FACTORS), ...matches(text, HALVES)]) {
    if (!taken(match.index!, match[0].length)) add("performance", match.index!, match[0].length, stated(from("performance"), sameWords(match[0])));
  }
  for (const part of statements(text)) {
    const all = quantities(part.text);
    for (const [index, quantity] of all.entries()) {
      const measure = measureOf(part.text, all, index);
      const start = part.start + quantity.start;
      const length = quantity.end - quantity.start;
      const timed = quantity.dimension === "time" || quantity.dimension === "calendar";
      if (measure && timed && POLICY_MEASURES.includes(measure.name)) {
        const from = Math.min(quantity.start, measure.start);
        add("store_policy", part.start + from, Math.max(quantity.end, measure.end) - from, policyPeriod(measure.name, quantity, evidence));
        continue;
      }
      if (taken(start, length)) continue;
      // "One day", "two minutes" and "one piece" are everyday words; a figure, or a word with what it measures, is a claim.
      if (quantity.worded && (measure ? isFigureDenied(part.text, quantity.start, length) : timed || quantity.values[0] === 1 || isFigureDenied(part.text, quantity.start, length))) continue;
      // "Why carry five bottles?", "Tired of juggling three layers?": a number in words that a question asks about states nothing.
      if (quantity.worded && !measure && /^[^.!?]*\?/.test(text.slice(start + length))) continue;
      if (internal && !measure && (timed || quantity.worded || FILMING.test(part.text))) continue;
      // "Two people at the table" is a scene; "seats two" and "2-person" describe the product.
      if ((internal || quantity.worded) && /(?:people|guests|adults)$/i.test(part.text.slice(0, quantity.end))) continue;
      const filled = measure?.name === "load" ? contents(part.text, quantity, from("dimensions")) : null;
      if (filled) add("dimensions", start, length, filled);
      else if (quantity.dimension === "mass" && measure?.name === "load") {
        const storage = evidence.category !== null && LOAD_IS_A_CAPACITY.test(evidence.category);
        add(storage ? "performance" : "safety", start, length, storage ? measured(quantity, "load", from("performance")) : UNAVAILABLE);
      } else {
        const category = timed || /^(?:decibel|celsius|fahrenheit|lumen|rpm|mph|kph)$/.test(quantity.dimension) || measure?.name === "battery" || measure?.name === "charging" ? "performance" : "dimensions";
        add(category, start, length, (quantity.comparator === "" ? optionCount(part.text.slice(quantity.start, quantity.end), evidence) : null) ?? measured(quantity, measure?.name ?? null, from(category)));
      }
    }
  }
  for (const match of matches(text, /(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?) ?(?:%|percent)\s+(?!of\b)([\p{L}-]+)/gu)) {
    if (!taken(match.index!, match[0].length) && !internal) {
      add("performance", match.index!, match[0].length, stated(from("performance"), new RegExp(`(?<![\\d.])${escapeRegExp(String(numberOf(match[1])))} ?(?:%|percent)\\s+${sameWords(match[2]).source}`, "giu")));
    }
  }
}

const IS_A_SIZE = /^(?:(?:size|eu|uk|us)\s*)?(?:\d+(?:[.,/-]\d+)?|x{0,4}[sl]|m|[2-6]xl|(?:extra[\s-]+)?(?:small|large)|medium|one size)$/i;

/** "Two quiet shades" and "4 sizes" count the merchant's own options, when there are exactly so many. Null when it counts nothing they list. */
function optionCount(phrase: string, evidence: ClaimEvidence): Verdict | null {
  const [, figure, noun] = /^\s*([\d.]+|[\p{L}-]+?)[\s-]+(?:[\p{L}-]+[\s-]+)?(sizes?|colou?rs?|colou?rways?|shades?|scents?|flavou?rs?|finish(?:es)?|styles?|options?)$/iu.exec(phrase) ?? [];
  if (!noun) return null;
  const options = evidence.merchant.filter((said) => said.source === "title" && said.key === null && said.text !== evidence.title);
  // Shopify names a variant by its options in order: "Sand / Small".
  const lists = options.map((said) => said.text.split(" / ")).reduce<Array<Set<string>>>((all, values) => {
    values.forEach((value, index) => (all[index] ??= new Set()).add(value.trim().toLowerCase()));
    return all;
  }, []);
  const counted = lists.some((values) => values.size === numberOf(figure) && (/^option/i.test(noun) || /^size/i.test(noun) === [...values].every((value) => IS_A_SIZE.test(value))));
  return counted ? { fact_ids: options.map((said) => said.id), route: "title" } : null;
}

/**
 * The weight of what a container is sold with, when the merchant gives that weight and names what it is. Null for anything
 * else: another figure, a hedged one, contents nobody named, or a weight the merchant gives as a load or as the product's own.
 */
function contents(text: string, claimed: Quantity, all: readonly Prepared[]): Verdict | null {
  const filledWith = (one: string, quantity: Quantity) => (SOLD_FILLED.test(one.slice(0, quantity.start)) ? FILLED_WITH.exec(one.slice(quantity.end))?.groups!.contents : undefined);
  const what = claimed.dimension === "mass" && claimed.comparator === "" ? filledWith(text, claimed) : undefined;
  if (!what || !("fact_ids" in stated(all, sameWords(what)))) return null;
  const states = (one: Prepared) => one.statements.some((statement) => {
    const said = quantities(statement);
    return said.some((given, index) => {
      if (!sameQuantity(claimed, given) || isFigureDenied(statement, given.start, given.end - given.start)) return false;
      const measure = measureOf(statement, said, index)?.name ?? named(one.key)[0]?.name;
      return !measure || (measure === "weight" && /\bnet\b/i.test(`${one.key} ${statement}`)) || filledWith(statement, given) !== undefined;
    });
  });
  for (const route of MERCHANT_SOURCES) {
    const fact_ids = all.filter((one) => one.source === route && states(one)).map((one) => one.id);
    if (fact_ids.length) return { fact_ids, route };
  }
  return null;
}

/** The same figure and unit in one statement and, where the copy says what the figure measures, measuring the same thing. */
function measured(claimed: Quantity, measure: string | null, all: readonly Prepared[]): Verdict {
  const states = (one: Prepared) => one.statements.some((statement) => {
    const said = quantities(statement);
    return said.some((stated, index) => sameQuantity(claimed, stated) && !isFigureDenied(statement, stated.start, stated.end - stated.start)
      && (measure === null || claimed.values.length > 1 || (measureOf(statement, said, index)?.name ?? named(one.key)[0]?.name ?? (one.source === "title" ? measure : null)) === measure));
  });
  for (const route of MERCHANT_SOURCES) {
    const fact_ids = all.filter((one) => one.source === route && states(one)).map((one) => one.id);
    if (fact_ids.length) return { fact_ids, route };
  }
  return NOT_FOUND;
}

// ── Spans ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const contains = (outer: RegExpMatchArray, inner: RegExpMatchArray) =>
  outer.index! <= inner.index! && inner.index! + inner[0].length <= outer.index! + outer[0].length;
const overlaps = (hits: readonly Hit[], category: ClaimCategory, match: RegExpMatchArray) =>
  hits.some((hit) => hit.category === category && hit.start < match.index! + match[0].length && match.index! < hit.end);
/** The scenery is the product itself: "on the oak table" in a brief for an oak table. */
const shares = (place: string, title: string) => {
  const one = (word: string) => word.replace(/(?<=ss|x|ch|sh)es$|(?<!s)s$/, "");
  const last = one(place.toLowerCase().split(/[\s-]+/).at(-1)!);
  return title.toLowerCase().split(/[^\p{L}]+/u).some((word) => word.length > 2 && one(word) === last);
};
