import {
  AWARD_CLAIM, AWARD_EVIDENCE, BARE_MODEL, CLAIM_CATEGORIES, COMPATIBILITY_CLAIM, CONDITION, CREATIVE_RULES_VERSION, DETECTORS, FREE_SERVICE, HANDLING_TIME, IDIOMS,
  LOAD_IS_A_CAPACITY, MATERIAL_CLAIM, MODEL_CLAIM, OFFER_GENERIC, OFFER_UNSUPPORTABLE, OFFER_VALUE, ORIGIN_CLAIM, ORIGIN_UNLISTED, ORIGIN_VERBS, OTHER_VERSION, PATENT_CLAIM, PATENT_NUMBER,
  PEOPLE_OF, POLICY_TYPES, RANKING_CLAIM, SCENERY, THRESHOLD, UNCONDITIONAL_SCOPE, WATER_CLAIM, WATER_IS_A_QUALITY,
  type ClaimCategory, type EvidenceRoute,
} from "./claim-rules";
import {
  clean, escapeRegExp, isDenied, matches, measureOf, named, numberOf, POLICY_MEASURES, positiveMatches, quantities, readableMeasurement, sameQuantity, sameWords, statements,
  type Quantity,
} from "./claim-text";

/**
 * Finds every claim the rule table recognises in a brief's text and decides whether the evidence supports it (Phase 6,
 * task 6). Deterministic and pure: no model, clock or database. The caller supplies the evidence, already limited to what
 * is current (briefs/evidence-package/claim-evidence.ts).
 *
 * A claim is supported only when one single fact states it positively. Everything else is unsupported, with a reason:
 * nothing is repaired, removed or let through with a warning.
 */

export type ClaimSurface =
  | "headline" | "primary_text" | "description"
  | "hook_on_screen_text" | "hook_primary_text" | "hook_visual_direction"
  | "writers_note";

export interface ClaimText { surface: ClaimSurface; text: string }

/** Directions for the merchant's team, not text a customer reads: the claim categories apply, the copy-only rules do not. */
const INTERNAL: readonly ClaimSurface[] = ["hook_visual_direction", "writers_note"];

export interface CatalogueFact {
  id: string;
  /** The metafield's or metaobject's key: says what a value is about. Null for the description. */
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
  /** Names the product. It supports nothing. */
  title: string;
  /** The product's Shopify standard category path, or null when unknown (the stricter reading then applies). */
  category: string | null;
  catalogue: readonly CatalogueFact[];
  /** Discounts a brief may state now. `unavailable` says why there are none to compare with. */
  offers: { facts: readonly OfferFact[]; unavailable: "source_unavailable" | "source_stale" | null };
  policies: { facts: readonly PolicyFact[]; unavailable: "source_unavailable" | "source_stale" | null };
}

export type UnsupportedReason =
  | "not_available" | "not_in_evidence" | "contradicted" | "source_unavailable" | "source_stale" | "threshold_not_available" | "names_nothing";

interface FoundClaim {
  surface: ClaimSurface;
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
  discount: "From your active Shopify discounts",
  store_policy: "From your published Shopify store policies",
};

type Verdict = { fact_ids: string[]; valid_until?: string } | { reason: UnsupportedReason };
interface Hit { category: ClaimCategory; start: number; end: number; verdict: Verdict; bare?: boolean }

const NOT_FOUND: Verdict = { reason: "not_in_evidence" };
const UNAVAILABLE: Verdict = { reason: "not_available" };

export function checkClaims(texts: readonly ClaimText[], evidence: ClaimEvidence): ClaimReview {
  const facts = evidence.catalogue.map(prepareFact);
  const supported = new Map<string, SupportedClaim>();
  const unsupported = new Map<string, UnsupportedClaim>();
  for (const { surface, text } of texts) {
    const source = clean(text);
    for (const hit of findClaims(source, surface, evidence, facts)) {
      const claim = source.slice(hit.start, hit.end).trim();
      const key = `${surface}|${hit.category}|${claim.toLowerCase()}`;
      const found = { surface, claim, category: hit.category };
      if ("reason" in hit.verdict) unsupported.set(key, { ...found, reason: hit.verdict.reason });
      else {
        const route = CLAIM_CATEGORIES[hit.category].routes[0];
        supported.set(key, { ...found, route, fact_ids: hit.verdict.fact_ids, source_label: SOURCE_LABELS[route], valid_until: hit.verdict.valid_until ?? null });
      }
    }
  }
  return { rules_version: CREATIVE_RULES_VERSION, supported: [...supported.values()], unsupported: [...unsupported.values()] };
}

export function copyClaimTexts(copy: { headline: string; primaryText: string; description: string; copywriterNote: string | null }): ClaimText[] {
  return [
    { surface: "headline", text: copy.headline }, { surface: "primary_text", text: copy.primaryText }, { surface: "description", text: copy.description },
    ...(copy.copywriterNote ? [{ surface: "writers_note" as const, text: copy.copywriterNote }] : []),
  ];
}
export function hookClaimTexts(hooks: ReadonlyArray<{ on_screen_text: string; primary_text_hook: string; visual_cue: string }>): ClaimText[] {
  return hooks.flatMap((hook) => [
    { surface: "hook_on_screen_text" as const, text: hook.on_screen_text },
    { surface: "hook_primary_text" as const, text: hook.primary_text_hook },
    { surface: "hook_visual_direction" as const, text: hook.visual_cue },
  ]);
}

/** What to tell the model on its retry, and the merchant when it fails again. */
export function claimMessage(claim: UnsupportedClaim): string {
  const why: Partial<Record<UnsupportedReason, string>> = {
    contradicted: "The product's Shopify data says otherwise.",
    source_stale: "The store data that would prove it is out of date.",
    source_unavailable: "The store data that would prove it could not be read.",
    threshold_not_available: "Omnitarget does not read the store's free-shipping threshold yet.",
    names_nothing: "It does not name the exact product or standard.",
  };
  return [`Unsupported claim in the ${claim.surface.replaceAll("_", " ")}: "${claim.claim}".`, why[claim.reason], CLAIM_CATEGORIES[claim.category].needs, "Remove it or rephrase."].filter(Boolean).join(" ");
}

/** A refusal as the brief page receives it: the claims, and a message that names them. */
export function refusal(claims: readonly UnsupportedClaim[], ending: string): { message: string; claims: Array<Omit<UnsupportedClaim, "reason"> & { reason: string; needs: string }> } {
  const phrases = [...new Set(claims.map((claim) => `"${claim.claim}"`))];
  const more = phrases.length > 3 ? ` and ${phrases.length - 3} more` : "";
  return {
    message: `Your Shopify data does not support: ${phrases.slice(0, 3).join(", ")}${more}. ${ending}`,
    claims: claims.map((claim) => ({ ...claim, needs: CLAIM_CATEGORIES[claim.category].needs })),
  };
}

/** The rules a review broke, for `failed_rule_ids`. */
export const claimRuleIds = (review: Pick<ClaimReview, "unsupported">): string[] =>
  [...new Set(review.unsupported.map((claim) => `claim_${claim.category}`))].sort();

// ── Finding claims ───────────────────────────────────────────────────────────────────────────────────────────────────

function findClaims(text: string, surface: ClaimSurface, evidence: ClaimEvidence, facts: readonly PreparedFact[]): Hit[] {
  const internal = INTERNAL.includes(surface);
  const hits: Hit[] = [];
  const add = (category: ClaimCategory, start: number, length: number, verdict: Verdict, bare = false) => hits.push({ category, start, end: start + length, verdict, ...(bare ? { bare } : {}) });

  for (const detector of DETECTORS) {
    if (internal && detector.customerCopyOnly) continue;
    for (const match of matches(text, detector.pattern)) {
      const verdict = CLAIM_CATEGORIES[detector.category].routes.length === 0 ? UNAVAILABLE
        : detector.category === "store_policy" ? policyPhrase(match[0], evidence)
          : described(text, match, facts, detector.evidence ?? sameWords(match[0]));
      if (verdict) add(detector.category, match.index!, match[0].length, verdict, detector.bare);
    }
  }

  const scenery = surface === "hook_visual_direction" ? matches(text, SCENERY) : [];
  for (const match of matches(text, MATERIAL_CLAIM)) {
    if (scenery.some((place) => contains(place, match) && !shares(place[0], evidence.title))) continue;
    const verdict = material(text, match, facts);
    if (verdict) add("materials", match.index!, match[0].length, verdict);
  }
  for (const match of matches(text, WATER_CLAIM)) {
    const quality = evidence.category !== null && WATER_IS_A_QUALITY.test(evidence.category);
    const verdict = quality ? described(text, match, facts, sameWords(match[0])) : UNAVAILABLE;
    if (verdict) add(quality ? "durability" : "safety", match.index!, match[0].length, verdict);
  }
  for (const match of matches(text, COMPATIBILITY_CLAIM)) add("compatibility", match.index!, match[0].length, compatible(match, facts));
  for (const match of matches(text, ORIGIN_CLAIM)) add("origin", match.index!, match[0].length, origin(match, facts));
  for (const match of matches(text, ORIGIN_UNLISTED)) {
    if (!overlaps(hits, "origin", match)) add("origin", match.index!, match[0].length, origin(match, facts));
  }
  for (const match of matches(text, PATENT_CLAIM)) add("patent", match.index!, match[0].length, patent(match[0], facts));
  for (const pattern of [RANKING_CLAIM, AWARD_CLAIM]) for (const match of matches(text, pattern)) add("award", match.index!, match[0].length, award(text, match, facts));
  offers(text, internal, evidence, add);
  for (const match of matches(text, FREE_SERVICE)) add("store_policy", match.index!, match[0].length, freeService(match, evidence));
  for (const match of matches(text, MODEL_CLAIM)) add("model_number", match.index!, match[0].length, stated(facts, sameWords(match.groups!.number)));

  const titles = evidence.title.trim() ? matches(text, sameWords(clean(evidence.title.trim()))) : [];
  const taken = (start: number, length: number) => hits.some((hit) => hit.start < start + length && start < hit.end);
  for (const match of matches(text, BARE_MODEL)) {
    if (!taken(match.index!, match[0].length) && !titles.some((title) => contains(title, match))) add("model_number", match.index!, match[0].length, stated(facts, sameWords(match[0])));
  }

  measurements(text, internal, evidence, facts, taken, add);

  if (!internal) {
    const free = [...matches(text, IDIOMS), ...titles];
    for (const match of matches(text, /\d[\d.,/:]*(?<=\d)(?: ?%)?(?:[\s-]*[\p{L}]+)?/gu)) {
      if (!taken(match.index!, match[0].length) && !free.some((span) => contains(span, { ...match, 0: /^\d[\d.,/:]*/.exec(match[0])![0], index: match.index }))) {
        add("unclassified", match.index!, match[0].length, UNAVAILABLE);
      }
    }
  }
  return resolve(hits);
}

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

// ── Comparing with the catalogue ─────────────────────────────────────────────────────────────────────────────────────

interface PreparedFact { id: string; key: string; statements: string[]; /** A yes/no field: its key is the statement. */ flag: boolean | null }

/**
 * A sentence that points at another product says nothing about this one ("Pairs well with a leather belt"), so the rest of
 * it is not evidence.
 */
const CROSS_REFERENCE = /\b(?:pairs?|paired|pairing|wear(?:s|ing)?|worn|goes|match(?:es|ed|ing)?|styled?|styling|team(?:s|ed)?|layer(?:s|ed)?|complements?|try it|looks (?:great|good))\b[^.;\n]{0,40}?\b(?:with|over|under|alongside|to our)\b.*$/iu;

function prepareFact(fact: CatalogueFact): PreparedFact {
  const text = clean(readableMeasurement(fact.text)).trim();
  const flag = fact.key === null ? null : /^(?:true|yes)$/i.test(text) ? true : /^(?:false|no|none)$/i.test(text) ? false : null;
  return {
    id: fact.id,
    key: clean((fact.key ?? "").replace(/[_.]+/g, " ")).trim(),
    statements: statements(text).map((part) => part.text.replace(CROSS_REFERENCE, "")),
    flag,
  };
}

/** The facts that state this positively; a yes/no field that says no overrules the rest. */
function stated(facts: readonly PreparedFact[], pattern: RegExp, also: (statement: string) => boolean = () => true): Verdict {
  if (facts.some((fact) => fact.flag === false && matches(fact.key, pattern).length > 0)) return { reason: "contradicted" };
  const fact_ids = facts.filter((fact) => fact.flag === true
    ? positiveMatches(fact.key, pattern).length > 0
    : fact.flag === null && fact.statements.some((statement) => positiveMatches(statement, pattern).length > 0 && also(statement))).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids } : NOT_FOUND;
}

const LOADED = "(?:(?:cheap|stiff|sweaty|synthetic|scratchy|heavy|plastic|fussy|fiddly|bulky|tight|thin|any|a|an|the|more)\\s+){0,2}";
const DENIAL = new RegExp(`\\b(?:not|no|never|without|ditch(?:ing)?|skip(?:s|ping)?|forget(?:ting)?|goodbye to|free of|zero|neither|nor)\\s+${LOADED}$`, "i");
/** Words about the alternatives, not the product: "unlike plastic", "a flimsy plastic bottle", "ordinary cotton". */
const ALTERNATIVE = new RegExp(`\\b(?:unlike|instead of|rather than|(?:flimsy|ordinary|generic|typical|conventional|regular|cheap|disposable|mass-produced|average|other)[,]?)\\s+(?:\\w+[,]?\\s+)?${LOADED}$`, "i");

/**
 * A described quality. A denial ("no polyester") or a contrast with the alternatives claims nothing about the product, so
 * it needs no evidence (null). A denial of something the product's data does state is false, and refused.
 */
function described(text: string, match: RegExpMatchArray, facts: readonly PreparedFact[], pattern: RegExp): Verdict | null {
  const verdict = stated(facts, pattern);
  const before = text.slice(0, match.index);
  if (DENIAL.test(before)) return "fact_ids" in verdict ? { reason: "contradicted" } : null;
  return "fact_ids" in verdict || !ALTERNATIVE.test(before) ? verdict : null;
}

function material(text: string, match: RegExpMatchArray, facts: readonly PreparedFact[]): Verdict | null {
  const { grade = match.groups?.grade2, material: name = match.groups?.material2 ?? match.groups?.material3 ?? match.groups?.material4 } = match.groups ?? {};
  if (!name) return described(text, match, facts, /^(?:faux|vegan|imitation|synthetic|artificial|pu)/i.test(match[0]) ? imitation(match[0]) : sameWords(match[0]));
  const word = sameWords(name.replace(/s$/i, "")).source;
  if (!grade) return described(text, match, facts, new RegExp(word, "giu"));
  const share = /^(\d+(?:\.\d+)?) ?(?:%|percent)$/i.exec(grade)?.[1] ?? (/^pure$/i.test(grade) ? "100" : null);
  if (share) {
    const figure = `(?<![\\d.])${escapeRegExp(share)}(?:\\.0+)? ?(?:%|percent)`;
    const between = "(?:(?!(?:and|or|with|plus|to)\\b)[\\p{L}-]+\\s+){0,2}";
    return described(text, match, facts, new RegExp(`${figure}\\s+${between}${word}|${word}\\s*[:(-]?\\s*${figure}${/^pure$/i.test(grade) ? `|\\bpure\\s+${word}` : ""}`, "giu"));
  }
  const same = /^(?:genuine|real)$/i.test(grade) ? "(?:genuine|real)" : sameWords(grade).source;
  return described(text, match, facts, new RegExp(`${same}[\\s-]+(?:[\\p{L}-]+\\s+)?${word}`, "giu"));
}

const imitation = (phrase: string) => new RegExp(`(?:faux|vegan|imitation|synthetic|artificial|pu)[\\s-]+${sameWords(phrase.split(/[\s-]+/).at(-1)!).source}`, "giu");

function compatible(match: RegExpMatchArray, facts: readonly PreparedFact[]): Verdict {
  const name = match.groups?.named ?? match.groups?.named2 ?? match.groups?.named3 ?? match.groups?.named4;
  if (!name) return { reason: "names_nothing" };
  const pattern = new RegExp(sameWords(name).source.replace("(?:e?s)?", ""), "giu");
  return stated(facts, pattern, (statement) => positiveMatches(statement, pattern).some((found) => !OTHER_VERSION.test(statement.slice(found.index! + found[0].length))));
}

function origin(match: RegExpMatchArray, facts: readonly PreparedFact[]): Verdict {
  const { verb, verb2, place, people } = match.groups ?? {};
  if (!place && !people) return stated(facts, sameWords(match[0]));
  const bare = (place ?? "").toLowerCase().replace(/^the /, "").replaceAll(".", "");
  const nation = people?.toLowerCase() ?? Object.keys(PEOPLE_OF).find((name) => PEOPLE_OF[name].split("|").includes(bare));
  const places = nation ? `(?:the\\s+)?(?:${PEOPLE_OF[nation] ?? ""})` : `(?:the\\s+)?${escapeRegExp(bare).replaceAll(" ", "\\s+")}`;
  const act = (verb ?? verb2 ?? "").toLowerCase().replace(/-| /g, "");
  const field = facts.filter((fact) => /\b(?:origin|made in|manufactured in|country of manufacture)\b/i.test(fact.key));
  if (/^(?:leather|linen|wool|cotton|silk|denim|lace|marble|oak|steel|coffee|craftsmanship|craft|fabric|textiles?)$/.test(act)) return stated(facts, sameWords(match[0]));
  const verbs = /^designed$/.test(act) ? "designed" : ORIGIN_VERBS.grown.test(act) ? "(?:grown|sourced|harvested|farmed|picked|imported)" : "(?:hand-?)?(?:made|manufactured|crafted|produced|built|constructed|sewn|woven|knitted|assembled|fabricated|cut|milled|tanned|poured|brewed|roasted|distilled|bottled)";
  const said = stated(facts, new RegExp(`\\b${verbs}\\s+(?:\\p{L}+\\s+){0,2}(?:in|from)\\s+${places}(?![\\p{L}])${nation ? `|\\b${nation}[\\s-]+${verbs}\\b` : ""}`, "giu"));
  if ("fact_ids" in said || verbs === "designed") return said;
  // A field for the origin holds the place alone.
  return stated(field, new RegExp(`^\\s*${places}\\s*$`, "giu"));
}

/** A statement about a patent or an award that denies anything is no proof of either. */
const DENIES = /\b(?:not|never|no longer|expired|neither|without)\b/i;

function patent(claim: string, facts: readonly PreparedFact[]): Verdict {
  const pending = /pending/i.test(claim);
  return stated(facts, /\bpatent(?:ed|s)?\b/giu, (statement) => PATENT_NUMBER.test(statement) && !DENIES.test(statement) && /\b(?:pending|application|applied)\b/i.test(statement) === pending);
}

/** The awarding body and the year, in the same statement as the award; and any year or name the copy gives. */
function award(text: string, match: RegExpMatchArray, facts: readonly PreparedFact[]): Verdict {
  const ranking = /#|number|no\.|top|highest|voted|ranked/i.test(match[0]);
  const near = text.slice(Math.max(0, match.index! - 40), match.index! + match[0].length + 40);
  const years = near.match(/\b(?:19|20)\d{2}\b/g) ?? [];
  const kind = ranking ? new RegExp(/#|number|no\./i.test(match[0]) ? "#\\s?1\\b|\\bnumber one\\b|\\bno\\. ?1\\b" : sameWords(match[0].split(" ")[0]).source, "giu") : new RegExp(AWARD_EVIDENCE.source, "giu");
  return stated(facts, kind, (statement) => !DENIES.test(statement) && /\b(?:19|20)\d{2}\b/.test(statement) && years.every((year) => statement.includes(year)) && namesBody(statement));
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
    return found.length ? { fact_ids: found.map((offer) => offer.id), valid_until: found[0].valid_until } : NOT_FOUND;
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
  return fact_ids.length ? { fact_ids } : NOT_FOUND;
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
  return fact_ids.length ? { fact_ids } : NOT_FOUND;
}

/** A period the copy promises: the policy must state the same period for the same right, and not as handling time. */
function policyPeriod(term: string, claimed: Quantity, evidence: ClaimEvidence): Verdict {
  if (evidence.policies.unavailable) return { reason: evidence.policies.unavailable };
  const fact_ids = policiesOf(evidence, term).filter((fact) => policyStatements(fact).some((statement) =>
    !HANDLING_TIME.test(statement)
    && named(statement).some((measure) => measure.name === term && !isDenied(statement, measure.start, measure.end - measure.start))
    && quantities(statement).some((stated) => sameQuantity(claimed, stated) && !isDenied(statement, stated.start, stated.end - stated.start)))).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids } : NOT_FOUND;
}

// ── Figures ──────────────────────────────────────────────────────────────────────────────────────────────────────────

const FILMING = /\b(?:lens|shot|frame|clip|cut|fps|zoom|pan|camera|angle|video|scene|seconds?|slow[\s-]*motion|loop|aspect|vertical|overlay|text|hold)\b/i;
const FACTORS = /(?<![\p{L}\p{N}.])(?:\d+(?:\.\d+)? ?x|twice|double|triple|(?:two|three|four|five|ten) times) (?:(?:as|the|more|less) [\p{L}-]+|[\p{L}-]+er)(?![\p{L}\p{N}])/giu;

function measurements(
  text: string, internal: boolean, evidence: ClaimEvidence, facts: readonly PreparedFact[],
  taken: (start: number, length: number) => boolean, add: Add,
): void {
  for (const match of matches(text, FACTORS)) {
    if (!taken(match.index!, match[0].length)) add("performance", match.index!, match[0].length, stated(facts, sameWords(match[0])));
  }
  for (const part of statements(text)) {
    const all = quantities(part.text);
    for (const [index, quantity] of all.entries()) {
      const near = measureOf(part.text, all, index);
      // "Hold for 3 seconds" is a direction; only a weight can be a load.
      const measure = near?.name === "load" && quantity.dimension !== "mass" ? null : near;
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
      if (quantity.worded && (measure ? isDenied(part.text, quantity.start, length) : timed || quantity.values[0] === 1 || isDenied(part.text, quantity.start, length))) continue;
      if (internal && !measure && (timed || quantity.worded || FILMING.test(part.text))) continue;
      // "Two people at the table" is a scene; "seats two" and "2-person" describe the product.
      if ((internal || quantity.worded) && /(?:people|guests|adults)$/i.test(part.text.slice(0, quantity.end))) continue;
      const verdict = measured(quantity, measure?.name ?? null, facts);
      if (quantity.dimension === "mass" && measure?.name === "load") {
        const storage = evidence.category !== null && LOAD_IS_A_CAPACITY.test(evidence.category);
        add(storage ? "performance" : "safety", start, length, storage ? verdict : UNAVAILABLE);
      } else {
        const performance = timed || /^(?:decibel|celsius|fahrenheit|lumen|rpm|mph|kph)$/.test(quantity.dimension) || measure?.name === "battery" || measure?.name === "charging";
        add(performance ? "performance" : "dimensions", start, length, verdict);
      }
    }
  }
  for (const match of matches(text, /(?<![\p{L}\p{N}.])(\d+(?:\.\d+)?) ?(?:%|percent)\s+(?!of\b)([\p{L}-]+)/gu)) {
    if (!taken(match.index!, match[0].length) && !internal) {
      add("performance", match.index!, match[0].length, stated(facts, new RegExp(`(?<![\\d.])${escapeRegExp(String(numberOf(match[1])))} ?(?:%|percent)\\s+${sameWords(match[2]).source}`, "giu")));
    }
  }
}

/** The same figure and unit in one fact and, where the copy says what the figure measures, measuring the same thing. */
function measured(claimed: Quantity, measure: string | null, facts: readonly PreparedFact[]): Verdict {
  const fact_ids = facts.filter((fact) => fact.statements.some((statement) => {
    const all = quantities(statement);
    return all.some((stated, index) => sameQuantity(claimed, stated) && !isDenied(statement, stated.start, stated.end - stated.start)
      && (measure === null || claimed.values.length > 1 || (measureOf(statement, all, index)?.name ?? named(fact.key)[0]?.name) === measure));
  })).map((fact) => fact.id);
  return fact_ids.length ? { fact_ids } : NOT_FOUND;
}

// ── Spans ────────────────────────────────────────────────────────────────────────────────────────────────────────────

const contains = (outer: RegExpMatchArray, inner: RegExpMatchArray) =>
  outer.index! <= inner.index! && inner.index! + inner[0].length <= outer.index! + outer[0].length;
const overlaps = (hits: readonly Hit[], category: ClaimCategory, match: RegExpMatchArray) =>
  hits.some((hit) => hit.category === category && hit.start < match.index! + match[0].length && match.index! < hit.end);
/** The scenery is the product itself: "on the oak table" in a brief for an oak table. */
const shares = (place: string, title: string) => {
  const last = place.toLowerCase().split(/[\s-]+/).at(-1)!;
  return title.toLowerCase().split(/[^\p{L}]+/u).some((word) => word.length > 2 && (word === last || `${word}s` === last || word === `${last}s`));
};
