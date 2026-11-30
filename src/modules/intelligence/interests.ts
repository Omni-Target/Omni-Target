import { META_API_VERSION } from "@/lib/meta-api";

/**
 * Meta interest research (Phase 5, task 7; architecture/phase-5-intelligence.md, "Meta interests"). Which of Meta's
 * detailed-targeting interests fit a product, found from the product's own evidence and confirmed by Meta's Marketing API.
 *
 *  - Seeds come only from what Shopify holds for the product: its category path, product type, specifications
 *    (metafields) and the nouns of its title. There is no "Online shopping" default and no fashion-only rule. Terms an AI
 *    proposes may be passed as hypotheses: they are searched like any seed and labelled as such.
 *  - Every interest is verified through interest search (search?type=adinterest) or Meta's suggestions
 *    (adinterestsuggestion, each then confirmed by interest search), and carries Meta's ID, the API version and when Meta
 *    answered. A term Meta does not know is recorded as not found; one it could not be asked about as unchecked. Neither
 *    is ever presented as an interest.
 *  - Relevance guards: Meta's audience lower bound, a buying topic or a commercial disambiguation, gender only from the
 *    product's own evidence, and a price tier only when the product's and the shop's prices are known.
 *  - Interests are suggestions for Advantage+ audience, never limits on delivery: since Marketing API v24.0 (October 2025)
 *    Meta consolidates detailed-targeting interests and, for conversion objectives, treats them as signals.
 *  - Research older than 30 days is verified again before it is shown. A recomputation decides from the stored answers
 *    and never calls Meta.
 * Pure and versioned; the Meta client is meta-interest-search.ts and the orchestration interest-research.ts.
 */
export const INTEREST_RULES = {
  version: 1,
  /** Meta's audience lower bound below which an interest is not suggested (kept from the earlier resolver). */
  minAudienceLowerBound: 200_000,
  /** Research is verified with Meta again before it is shown once it is older than this: Meta consolidates interests. */
  reverifyAfterDays: 30,
  /** Research Meta could not finish (a failed or rate-limited request) is tried again after this. */
  retryPartialAfterHours: 24,
  maxSeeds: 8,
  searchLimit: 10,
  /** Meta's suggestions are asked for when search found at least one interest and fewer than this, from at most suggestionSeeds of them. */
  suggestWhenFewerThan: 4,
  suggestionSeeds: 3,
  suggestionLimit: 10,
  /** Suggested interests confirmed through interest search (for their topic and audience bounds), at most. */
  suggestionLookups: 3,
  /** Premium: the product's lowest price is at least this multiple of the shop's median product price. */
  premiumPriceRatio: 1.5,
} as const;

/** What interests are, to Meta and to the merchant (shown with every result). */
export const ADVANTAGE_PLUS_NOTE =
  "Suggestions for Advantage+ audience: Meta treats interests as signals and can deliver beyond them, so they never limit who sees an ad.";

// ── Evidence ──────────────────────────────────────────────────────────────────────────────────────────────────────────

export type SeedSource = "category" | "product_type" | "specification" | "title" | "hypothesis";
export interface InterestSeed { term: string; source: SeedSource; evidence: string }

export interface InterestSpecification { namespace: string; key: string; type: string; name: string | null; value: string | null; references: string[] }
export interface InterestProduct {
  product_id: number; title: string; product_type: string | null; vendor: string | null; category: string | null; status: string | null;
  is_gift_card: boolean;
  /** The product's lowest variant price above zero; null when none is recorded. */
  price: number | null;
  specifications: InterestSpecification[];
}
/** product_interest_evidence's JSON (0063). */
export interface InterestEvidence { store_median_price: number | null; products: InterestProduct[] }

export type Gender = "female" | "male" | "unisex";
/** Everything the research decides from, besides Meta's answers. Stored with each research run. */
export interface InterestInputs {
  rules_version: number;
  product_id: number;
  /** Why no research is run (a gift card, or nothing to search from); null when it is. */
  not_researched: string | null;
  seeds: InterestSeed[];
  gender: { value: Gender | null; evidence: string | null };
  price_tier: { tier: "premium" | "standard" | "unknown"; price: number | null; store_median_price: number | null };
}

// ── Meta's answers ────────────────────────────────────────────────────────────────────────────────────────────────────

/** One interest as Meta returns it (search answers carry bounds and a topic; suggestion answers an audience size only). */
export interface MetaInterest {
  id: string; name: string; path: string[]; topic: string | null; disambiguation_category: string | null;
  audience_size_lower_bound: number | null; audience_size_upper_bound: number | null; audience_size: number | null;
}
export type MetaRequest = { kind: "search"; q: string } | { kind: "suggestion"; interest_list: string[] };
export interface MetaAnswer {
  request: MetaRequest;
  api_version: string;
  answered_at: string;
  ok: boolean;
  http_status: number | null;
  error: { code: number | null; type: string | null; message: string } | null;
  data: MetaInterest[];
}

// ── Output ────────────────────────────────────────────────────────────────────────────────────────────────────────────

export type TermOutcome = "verified" | "not_found" | "rejected" | "unchecked";
export interface InterestTerm {
  outcome: TermOutcome;
  /** What was asked of Meta: the seed, or a suggested interest's name. */
  term: string;
  /** The seed that found it; for Meta's suggestions, the interests they were suggested from. */
  seed: { term: string; source: SeedSource | "meta_suggestion" };
  found_by: "search" | "suggestion" | null;
  /** Meta's record: the verified interest, or the match a guard rejected. */
  interest: MetaInterest | null;
  api_version: string;
  /** When Meta gave the answer this term rests on; null only for a term never checked. */
  verified_at: string | null;
  reason: string | null;
}
export interface InterestOutput { rules_version: number; product_id: number; status: "complete" | "partial"; terms: InterestTerm[] }

/** A recorded research run, as stored (0063). */
export interface StoredInterestResearch {
  id: string; product_id: number; rules_version: number; api_version: string; token_kind: "merchant" | "app";
  status: "complete" | "partial"; researched_at: string; inputs: InterestInputs; output: InterestOutput; answers: MetaAnswer[] | null;
}

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

const stemWord = (word: string) => {
  if (word.length <= 3) return word;
  if (word.endsWith("ies") && word.length > 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith("ses") && word.length > 4) return word.slice(0, -2);       // dresses → dress
  if (word.endsWith("es") && word.length > 4) return word.slice(0, -1);        // blouses → blouse
  if (word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
};
/** A phrase reduced for matching: lower case, "&" as "and", punctuation removed, simple plurals singular. */
export function interestStem(phrase: string): string {
  return phrase.toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/).filter(Boolean).map(stemWord).join(" ");
}
/** Meta's name without its trailing disambiguation: "Snowboarding (skiing and snowboarding)" → "Snowboarding". */
export function cleanInterestName(name: string): string {
  const stripped = name.replace(/\s*\([^)]*\)\s*$/, "").trim();
  return stripped || name.trim();
}
const parenthetical = (name: string) => /\(([^)]*)\)\s*$/.exec(name)?.[1] ?? "";

/** Product types and title words that name nothing a buyer is interested in. */
const GENERIC = /^(general|default|main|all|none|n\/?a|other|others|misc|miscellaneous|uncategori[sz]ed|unknown|product|products|item|items|goods|merchandise|gift ?cards?|giftcard|(test|sample|demo)\b.*)$/i;
const TITLE_STOP = new Set(["the", "a", "an", "and", "or", "for", "with", "of", "in", "on", "by", "to", "new", "set", "pack", "edition", "series",
  "version", "limited", "original", "official"]);
const SIZES = new Set(["xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl", "small", "medium", "large"]);
const COLOURS = new Set(["black", "white", "red", "blue", "green", "yellow", "pink", "purple", "orange", "brown", "grey", "gray", "beige", "navy",
  "ivory", "cream", "gold", "silver", "tan", "khaki", "olive", "burgundy", "maroon", "teal", "mocha", "nude"]);
/** Specification attributes that name an activity, use, style or material a buyer can be interested in. */
const INTEREST_ATTRIBUTE = /^(activity|activities|sport|sports|hobby|hobbies|style|theme|occasion|recommended use|suitable for|material|materials|fabric|cuisine|pet type|animal type|flavou?r)$/i;
const GENDER_ATTRIBUTE = /^(target gender|gender)$/i;
const FEMALE = /\b(women|women['’]?s|womens|woman|ladies|lady|female|girls?|bridal|maternity)\b/i;
const MALE = /\b(men|men['’]?s|mens|man|male|boys?|gentlemen)\b/i;

// ── Seeds ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The nouns of a title: its last word and, when the word before it is not a colour, the two together. */
export function titleTerms(title: string, vendor: string | null): string[] {
  let main = (title.split(/\s[-–—|]\s|:\s|\s\(|\s\[/)[0] ?? title).trim();
  if (vendor && main.toLowerCase().startsWith(`${vendor.toLowerCase()} `)) main = main.slice(vendor.length).trim();
  const words = main.split(/\s+/)
    .filter((raw) => !/\d/.test(raw))
    .map((raw) => raw.replace(/^[^\p{L}]+|[^\p{L}'’]+$/gu, ""))
    .filter((w) => w.length >= 2 && !TITLE_STOP.has(w.toLowerCase()) && !SIZES.has(w.toLowerCase()));
  const head = words.at(-1);
  if (!head || GENERIC.test(head)) return [];
  const before = words.at(-2);
  return before && !COLOURS.has(before.toLowerCase()) ? [`${before} ${head}`, head] : [head];
}

/** A category level's terms: "Skiing & Snowboarding" → Skiing, Snowboarding. */
const levelTerms = (level: string) => level.split(/\s*(?:&|,)\s*/).map((t) => t.trim()).filter((t) => t.length >= 2 && !GENERIC.test(t));

function specificationValues(s: InterestSpecification): string[] {
  let values: string[] = [];
  if (s.type.includes("metaobject_reference")) values = s.references;
  else if (s.value !== null && s.type.startsWith("list.")) {
    try {
      const parsed: unknown = JSON.parse(s.value);
      values = Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
    } catch {
      values = [];
    }
  } else if (s.value !== null) values = [s.value];
  return values.map((v) => v.trim()).filter((v) => v.length >= 2 && v.length <= 40 && v.split(/\s+/).length <= 4 && /\p{L}/u.test(v) && !/^[[{]/.test(v));
}
const attributeLabels = (s: InterestSpecification) => [s.name ?? "", s.key.replace(/[-_]/g, " ")].map((l) => l.trim()).filter(Boolean);

function genderOf(product: InterestProduct): InterestInputs["gender"] {
  for (const s of product.specifications) {
    if (!attributeLabels(s).some((l) => GENDER_ATTRIBUTE.test(l))) continue;
    const values = specificationValues(s);
    const female = values.some((v) => FEMALE.test(v));
    const male = values.some((v) => MALE.test(v));
    const value: Gender | null = values.some((v) => /unisex/i.test(v)) || (female && male) ? "unisex" : female ? "female" : male ? "male" : null;
    if (value) return { value, evidence: `Specification "${s.name ?? s.key}": ${values.join(", ")}` };
  }
  const text = [product.category, product.product_type, product.title].filter(Boolean).join(" · ");
  const female = FEMALE.test(text);
  const male = MALE.test(text);
  if (!female && !male) return { value: null, evidence: null };
  return { value: female && male ? "unisex" : female ? "female" : "male", evidence: `Category, type or title: ${text}` };
}

function priceTierOf(price: number | null, median: number | null): InterestInputs["price_tier"] {
  if (price === null || median === null || !(price > 0) || !(median > 0)) return { tier: "unknown", price, store_median_price: median };
  return { tier: price >= median * INTEREST_RULES.premiumPriceRatio ? "premium" : "standard", price, store_median_price: median };
}

/** The research inputs for one product, from its own evidence. AI-proposed terms, when given, are hypotheses. */
export function interestInputs(product: InterestProduct, storeMedianPrice: number | null, hypotheses: string[] = []): InterestInputs {
  const base = { rules_version: INTEREST_RULES.version, product_id: product.product_id, gender: genderOf(product),
    price_tier: priceTierOf(product.price, storeMedianPrice) };
  if (product.is_gift_card) return { ...base, not_researched: "A gift card: interests do not apply.", seeds: [] };

  const candidates: InterestSeed[] = [];
  const levels = (product.category ?? "").split(/\s*>\s*/).map((l) => l.trim()).filter(Boolean);
  const categoryEvidence = `Shopify category: ${levels.join(" > ")}`;
  // The deepest level is the product's own kind; the level above it its family. A top-level root is too broad.
  if (levels.length >= 2) for (const term of levelTerms(levels.at(-1)!)) candidates.push({ term, source: "category", evidence: categoryEvidence });
  const type = product.product_type?.trim();
  if (type && !GENERIC.test(type)) candidates.push({ term: type, source: "product_type", evidence: `Product type: ${type}` });
  for (const s of product.specifications) {
    if (!attributeLabels(s).some((l) => INTEREST_ATTRIBUTE.test(l))) continue;
    for (const value of specificationValues(s).slice(0, 2)) {
      candidates.push({ term: value, source: "specification", evidence: `Specification "${s.name ?? s.key}": ${value}` });
    }
  }
  for (const term of titleTerms(product.title, product.vendor)) candidates.push({ term, source: "title", evidence: `Title: ${product.title}` });
  if (levels.length >= 3) for (const term of levelTerms(levels.at(-2)!)) candidates.push({ term, source: "category", evidence: categoryEvidence });
  for (const raw of hypotheses) {
    const term = raw.replace(/\s*\([^)]*\)\s*/g, " ").trim();
    if (term.length >= 2 && term.length <= 60) candidates.push({ term, source: "hypothesis", evidence: "Proposed by the AI; a hypothesis until Meta confirms it" });
  }

  const seen = new Set<string>();
  const seeds = candidates.filter((s) => {
    const stem = interestStem(s.term);
    if (!stem || seen.has(stem)) return false;
    seen.add(stem);
    return true;
  }).slice(0, INTEREST_RULES.maxSeeds);
  return { ...base, seeds,
    not_researched: seeds.length ? null : "Nothing in the product's category, type, specifications or title gives a term to search for." };
}

// ── Relevance guards ──────────────────────────────────────────────────────────────────────────────────────────────────

/** Meta's topics that are about buying something. "News and entertainment" and "People" are not. */
const BUYING_TOPICS = new Set(["Shopping and fashion", "Sports and outdoors", "Fitness and wellness", "Hobbies and activities", "Home and garden",
  "Food and drink", "Family and relationships", "Business and industry", "Technology", "Travel, places and events"]);
/** A disambiguation that names a product or retail sense ("Skiing and snowboarding equipment and clothing (sporting goods)"). */
const COMMERCIAL = /^(clothing|retail|retailers|accessories|design|cosmetics|personal care|footwear|jewell?ery|jewelry|home (&|and) garden|furnishings|skin care|hair care|health|fitness|food|beverages|e-commerce|shopping|luxury|bags|luggage|watches|eyewear|fragrance|perfume|beauty|decor|furniture|sporting goods|sports equipment|outdoor recreation|consumer electronics|electronics|appliances|home appliances|tools|hardware|toys|baby products|pet supplies|pets|automotive|auto parts|bicycles|cycling|camping|hiking|gardening|kitchen|cookware|stationery|office supplies|crafts|arts and crafts|musical instruments)$/i;
/** A sense that is not a product: a band, a publication, a place, a company, a part. */
const OFF_TOPIC = /\b(band|musician|singer|rapper|album|song|movie|film|television|tv show|tv series|actor|actress|athlete|public figure|politician|author|novel|magazine|newspaper|publisher|news|media|radio|podcast|video game|tabletop game|esports|sports team|airline|airport|university|college|high school|hospital|church|charity|non-profit|government|county|city|province|town|village|local business|company|electrical component|chemical compound|chemical element|mineral|medical condition|disease|software|website)s?\b/i;
/** Marketplaces and retailers other than the merchant. */
const OTHER_RETAILERS = /\b(daraz|aliexpress|temu|shein|wish\.com|jumia|konga|amazon)\b/i;
const DOWNMARKET = /\b(discount|coupon|bargain|clearance|thrift|second-hand|used|wholesale|cheap|dollar store|flea market|fast fashion|outlet)\b/i;
const MALE_ONLY = /\b(men|men['’]s|mens|male|boy|boys|gentlemen)\b/i;
const FEMALE_ONLY = /\b(women|women['’]s|womens|female|lady|ladies|girl|girls|bridal|maternity)\b/i;

const count = (n: number) => n.toLocaleString("en-GB");

/** Meta files behaviours ("Facebook access (mobile)"), demographics and job titles apart from interests, under their own root. */
const isInterestEntry = (item: MetaInterest) => item.path.length === 0 || item.path[0] === "Interests";

/** Why an interest does not fit the product; null when it does. Applied to every interest before it is presented. */
export function guardInterest(item: MetaInterest, inputs: Pick<InterestInputs, "gender" | "price_tier">): string | null {
  if (!isInterestEntry(item)) return `not an interest (${item.path[0]})`;
  const lower = item.audience_size_lower_bound;
  if (lower === null) return "Meta gave no audience size";
  if (lower < INTEREST_RULES.minAudienceLowerBound) return `audience of ${count(lower)} is below ${count(INTEREST_RULES.minAudienceLowerBound)}`;
  const sense = parenthetical(item.name);
  const disambiguation = item.disambiguation_category ?? "";
  if (OFF_TOPIC.test(sense) || OFF_TOPIC.test(disambiguation)) return `not a product interest (${disambiguation || sense})`;
  if (OTHER_RETAILERS.test(item.name)) return "names another retailer";
  if (!(item.topic ? BUYING_TOPICS.has(item.topic) || COMMERCIAL.test(sense) : COMMERCIAL.test(sense))) {
    return item.topic ? `topic "${item.topic}" is not about buying` : "no topic and no commercial category";
  }
  // Gender only from the product's own evidence: an interest for one gender is kept only when the evidence names it.
  const name = cleanInterestName(item.name);
  const forWomen = FEMALE_ONLY.test(name) && !MALE_ONLY.test(name);
  const forMen = MALE_ONLY.test(name) && !FEMALE_ONLY.test(name);
  const gender = inputs.gender.value;
  const product = gender === null ? "the product's evidence names no gender" : gender === "unisex" ? "the product is unisex" : `the product is for ${gender === "female" ? "women" : "men"}`;
  if (forWomen && gender !== "female") return `for women; ${product}`;
  if (forMen && gender !== "male") return `for men; ${product}`;
  if (inputs.price_tier.tier === "premium" && DOWNMARKET.test(name)) return "a bargain interest for a premium-priced product";
  return null;
}

// ── Deciding from Meta's answers ──────────────────────────────────────────────────────────────────────────────────────

const requestKey = (r: MetaRequest) => r.kind === "search" ? `search:${r.q.trim().toLowerCase()}`
  : `suggestion:${JSON.stringify(r.interest_list.map((n) => n.trim().toLowerCase()))}`;
const answerFor = (answers: MetaAnswer[], request: MetaRequest) => {
  const key = requestKey(request);
  return answers.find((a) => requestKey(a.request) === key) ?? null;
};
const failure = (a: MetaAnswer) => `Meta's search did not answer (${a.error?.code ?? a.http_status ?? a.error?.type ?? "no response"})`;
const NOT_ASKED = "Not checked: Meta's requests were limited, so it was not asked";

/** Meta's answers that mean "too many requests": nothing more is asked in the run. */
export const isRateLimited = (a: MetaAnswer) => a.http_status === 429 || [4, 17, 32, 613, 80004].includes(a.error?.code ?? -1);
/** Meta's answers that mean the token was refused (invalid or expired, or without permission). */
export const isTokenRefused = (a: MetaAnswer) => [10, 102, 190, 200].includes(a.error?.code ?? -1);

/** The interest searches a research run starts with: one per seed. */
export function searchRequests(inputs: InterestInputs): MetaRequest[] {
  return inputs.not_researched ? [] : inputs.seeds.map((s) => ({ kind: "search", q: s.term }));
}

/** Pass 1: each seed against its search answer. A seed matches an interest whose name, without its disambiguation, is the seed. */
function searchTerms(inputs: InterestInputs, answers: MetaAnswer[]): InterestTerm[] {
  const terms: InterestTerm[] = [];
  const verified = new Set<string>();
  for (const seed of inputs.seeds) {
    const base = { term: seed.term, seed: { term: seed.term, source: seed.source }, api_version: META_API_VERSION };
    const a = answerFor(answers, { kind: "search", q: seed.term });
    if (!a) { terms.push({ ...base, outcome: "unchecked", found_by: null, interest: null, verified_at: null, reason: NOT_ASKED }); continue; }
    if (!a.ok) {
      terms.push({ ...base, api_version: a.api_version, outcome: "unchecked", found_by: null, interest: null, verified_at: null, reason: failure(a) });
      continue;
    }
    const at = { api_version: a.api_version, verified_at: a.answered_at };
    const stem = interestStem(seed.term);
    const matches = a.data.filter((item) => interestStem(cleanInterestName(item.name)) === stem);
    if (!matches.length) { terms.push({ ...base, ...at, outcome: "not_found", found_by: null, interest: null, reason: "Not found in Meta's targeting options" }); continue; }
    const fresh = matches.filter((m) => !verified.has(m.id));
    if (!fresh.length) continue;   // the interest another seed already found
    const pass = fresh.find((m) => guardInterest(m, inputs) === null);
    if (pass) {
      verified.add(pass.id);
      terms.push({ ...base, ...at, outcome: "verified", found_by: "search", interest: pass, reason: null });
    } else {
      terms.push({ ...base, ...at, outcome: "rejected", found_by: "search", interest: fresh[0], reason: guardInterest(fresh[0], inputs) });
    }
  }
  return terms;
}

/** Meta's suggestions are asked for from the interests search verified, when there are some but few. */
export function suggestionRequest(inputs: InterestInputs, answers: MetaAnswer[]): MetaRequest | null {
  const found = searchTerms(inputs, answers).filter((t) => t.outcome === "verified");
  if (!found.length || found.length >= INTEREST_RULES.suggestWhenFewerThan) return null;
  return { kind: "suggestion", interest_list: found.slice(0, INTEREST_RULES.suggestionSeeds).map((t) => t.interest!.name) };
}

/** The suggested interests worth confirming: new, plausibly sized and not obviously off topic, in Meta's order. */
function suggestionCandidates(inputs: InterestInputs, answers: MetaAnswer[]): MetaInterest[] {
  const request = suggestionRequest(inputs, answers);
  const a = request ? answerFor(answers, request) : null;
  if (!a?.ok) return [];
  const known = new Set(searchTerms(inputs, answers).flatMap((t) => (t.interest ? [t.interest.id] : [])));
  return a.data.filter((item) => {
    if (known.has(item.id)) return false;
    known.add(item.id);
    const size = item.audience_size_lower_bound ?? item.audience_size;
    return isInterestEntry(item) && (size === null || size >= INTEREST_RULES.minAudienceLowerBound) && !OFF_TOPIC.test(parenthetical(item.name))
      && !OFF_TOPIC.test(item.disambiguation_category ?? "") && !OTHER_RETAILERS.test(item.name);
  }).slice(0, INTEREST_RULES.suggestionLookups);
}

/**
 * Suggested interests are confirmed by interest search, for the topic and audience bounds suggestions do not carry. The
 * search is for the name without its disambiguation (Meta's search does not find "Snowboarding (skiing and snowboarding)"
 * by its full name, but does by "Snowboarding"), and the answer is matched by Meta's ID.
 */
const lookupFor = (item: MetaInterest): MetaRequest => ({ kind: "search", q: cleanInterestName(item.name) });
export function lookupRequests(inputs: InterestInputs, answers: MetaAnswer[]): MetaRequest[] {
  return suggestionCandidates(inputs, answers).map(lookupFor);
}

/** The research result from Meta's answers. Deterministic: a recomputation from stored answers gives the same output. */
export function decideInterests(inputs: InterestInputs, answers: MetaAnswer[]): InterestOutput {
  const terms = searchTerms(inputs, answers);
  let complete = terms.every((t) => t.outcome !== "unchecked");
  const request = suggestionRequest(inputs, answers);
  if (request?.kind === "suggestion") {
    if (!answerFor(answers, request)?.ok) complete = false;
    const seed = { term: request.interest_list.join(", "), source: "meta_suggestion" as const };
    const verified = new Set(terms.flatMap((t) => (t.outcome === "verified" ? [t.interest!.id] : [])));
    for (const candidate of suggestionCandidates(inputs, answers)) {
      const base = { term: candidate.name, seed, found_by: "suggestion" as const, api_version: META_API_VERSION };
      const lookup = answerFor(answers, lookupFor(candidate));
      if (!lookup || !lookup.ok) {
        complete = false;
        terms.push({ ...base, api_version: lookup?.api_version ?? META_API_VERSION, outcome: "unchecked", interest: null, verified_at: null,
          reason: lookup ? failure(lookup) : NOT_ASKED });
        continue;
      }
      const at = { api_version: lookup.api_version, verified_at: lookup.answered_at };
      const full = lookup.data.find((item) => item.id === candidate.id);
      if (!full) { terms.push({ ...base, ...at, outcome: "not_found", interest: null, reason: "Suggested by Meta, but interest search did not return it" }); continue; }
      if (verified.has(full.id)) continue;
      const reason = guardInterest(full, inputs);
      if (!reason) verified.add(full.id);
      terms.push({ ...base, ...at, outcome: reason ? "rejected" : "verified", interest: full, reason });
    }
  }
  return { rules_version: INTEREST_RULES.version, product_id: inputs.product_id, status: complete ? "complete" : "partial", terms };
}

/**
 * Runs one product's research against Meta through `ask` (meta-interest-search.ts, or a test double): its searches, then
 * Meta's suggestions when search found few, then the searches that confirm them. Stops asking once Meta limits requests.
 */
export async function runInterestResearch(inputs: InterestInputs, ask: (request: MetaRequest) => Promise<MetaAnswer>): Promise<MetaAnswer[]> {
  const answers: MetaAnswer[] = [];
  let limited = false;
  const askAll = async (requests: MetaRequest[]) => {
    const fresh = requests.filter((r, i) => !answerFor(answers, r) && requests.findIndex((o) => requestKey(o) === requestKey(r)) === i);
    if (limited || !fresh.length) return;
    const got = await Promise.all(fresh.map((r) => ask(r)));
    answers.push(...got);
    if (got.some(isRateLimited)) limited = true;
  };
  await askAll(searchRequests(inputs));
  const suggestion = suggestionRequest(inputs, answers);
  if (suggestion) await askAll([suggestion]);
  await askAll(lookupRequests(inputs, answers));
  return answers;
}

// ── Reuse, presentation, recomputation ────────────────────────────────────────────────────────────────────────────────

/** JSON with object keys sorted, so values read back from jsonb (which reorders keys) compare exactly. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().filter((k) => record[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(record[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/**
 * What the decision depends on: the terms searched and their sources, the gender and the price tier. The prices behind
 * the tier and the evidence text are recorded but do not force new research (the shop's median price moves with any
 * product's price).
 */
const decisionKey = (i: InterestInputs) => canonicalJson({ not_researched: i.not_researched, seeds: i.seeds.map((s) => [s.term, s.source]),
  gender: i.gender.value, price_tier: i.price_tier.tier });

export type ReuseReason = "fresh" | "missing" | "rules_changed" | "evidence_changed" | "stale" | "partial_retry";
/** Whether stored research can be shown as it is, or Meta must be asked again first. */
export function reuseDecision(stored: Pick<StoredInterestResearch, "rules_version" | "inputs" | "status" | "researched_at"> | null,
  inputs: InterestInputs, now: Date): { reuse: boolean; reason: ReuseReason } {
  if (!stored) return { reuse: false, reason: "missing" };
  if (stored.rules_version !== INTEREST_RULES.version) return { reuse: false, reason: "rules_changed" };
  if (decisionKey(stored.inputs) !== decisionKey(inputs)) return { reuse: false, reason: "evidence_changed" };
  const ageHours = (now.getTime() - Date.parse(stored.researched_at)) / 3_600_000;
  if (!(ageHours <= INTEREST_RULES.reverifyAfterDays * 24)) return { reuse: false, reason: "stale" };
  if (stored.status === "partial" && ageHours > INTEREST_RULES.retryPartialAfterHours) return { reuse: false, reason: "partial_retry" };
  return { reuse: true, reason: "fresh" };
}

export interface PresentedInterest {
  meta_id: string; name: string; display_name: string; path: string[]; topic: string | null; disambiguation: string | null;
  audience_lower: number; audience_upper: number | null; found_by: "search" | "suggestion"; seed: InterestTerm["seed"];
  api_version: string; verified_at: string;
}
export interface InterestPresentation {
  product_id: number;
  status: "verified" | "none_relevant" | "not_researched" | "stale" | "unavailable";
  framing: "advantage_plus_suggestions";
  interests: PresentedInterest[];
  not_found: string[];
  rejected: Array<{ term: string; name: string; reason: string }>;
  unchecked: string[];
  researched_at: string | null;
  token_kind: "merchant" | "app" | null;
  explanation: string;
}

const day = (iso: string) => iso.slice(0, 10);
/**
 * What may be shown. Only interests Meta verified within the last 30 days: research older than that is "stale" and shows
 * nothing until Meta is asked again. Terms not found, rejected or unchecked are listed apart, never as interests.
 */
export function presentInterests(inputs: InterestInputs,
  research: Pick<StoredInterestResearch, "output" | "researched_at" | "token_kind"> | null, now: Date, unavailable?: string): InterestPresentation {
  const base = { product_id: inputs.product_id, framing: "advantage_plus_suggestions" as const, interests: [], not_found: [], rejected: [], unchecked: [],
    researched_at: research?.researched_at ?? null, token_kind: research?.token_kind ?? null };
  if (inputs.not_researched) return { ...base, status: "not_researched", explanation: inputs.not_researched };
  if (!research) return { ...base, status: "unavailable", explanation: unavailable ?? "Meta interest search has not been run for this product." };
  const maxAgeMs = INTEREST_RULES.reverifyAfterDays * 86_400_000;
  const terms = research.output.terms;
  const verified = terms.filter((t) => t.outcome === "verified" && t.interest && t.verified_at);
  if (now.getTime() - Date.parse(research.researched_at) > maxAgeMs || verified.some((t) => now.getTime() - Date.parse(t.verified_at!) > maxAgeMs)) {
    return { ...base, status: "stale",
      explanation: `Meta last confirmed these interests on ${day(research.researched_at)}, more than ${INTEREST_RULES.reverifyAfterDays} days ago; they are verified again before they are shown.` };
  }
  const interests: PresentedInterest[] = verified.map((t) => ({
    meta_id: t.interest!.id, name: t.interest!.name, display_name: cleanInterestName(t.interest!.name), path: t.interest!.path,
    topic: t.interest!.topic, disambiguation: t.interest!.disambiguation_category, audience_lower: t.interest!.audience_size_lower_bound!,
    audience_upper: t.interest!.audience_size_upper_bound, found_by: t.found_by!, seed: t.seed, api_version: t.api_version, verified_at: t.verified_at!,
  }));
  const notFound = terms.filter((t) => t.outcome === "not_found").map((t) => t.term);
  const rejected = terms.filter((t) => t.outcome === "rejected").map((t) => ({ term: t.term, name: t.interest?.name ?? t.term, reason: t.reason ?? "" }));
  const unchecked = terms.filter((t) => t.outcome === "unchecked").map((t) => t.term);
  const version = verified[0]?.api_version ?? terms[0]?.api_version ?? META_API_VERSION;
  const explanation = (interests.length
    ? `${interests.length} interest${interests.length === 1 ? "" : "s"} confirmed in Meta's targeting options on ${day(research.researched_at)} (Marketing API ${version}). ${ADVANTAGE_PLUS_NOTE}`
    : "Meta's targeting options hold no interest that both matches this product's evidence and passes the relevance checks.")
    + (notFound.length ? ` Not found in Meta's targeting options: ${notFound.join(", ")}.` : "")
    + (unchecked.length ? ` Not checked with Meta: ${unchecked.join(", ")}.` : "");
  return { ...base, status: interests.length ? "verified" : "none_relevant", interests, not_found: notFound, rejected, unchecked, explanation };
}

/** Recomputes a stored run from its recorded inputs and Meta's recorded answers (never calling Meta); true when identical. */
export function recomputesExactly(stored: Pick<StoredInterestResearch, "inputs" | "answers" | "output">): boolean {
  if (!stored.answers) throw new Error("recomputation needs the stored answers");
  return canonicalJson(decideInterests(stored.inputs, stored.answers)) === canonicalJson(stored.output);
}

// ── Reading the database's JSON ───────────────────────────────────────────────────────────────────────────────────────

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number.isFinite(Number(v)) ? Number(v) : null);
const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

/** product_interest_evidence's JSON (0063) as typed evidence. */
export function normaliseInterestEvidence(raw: unknown): InterestEvidence {
  const r = (raw ?? {}) as Record<string, unknown>;
  const products = Array.isArray(r.products) ? (r.products as Record<string, unknown>[]) : [];
  return {
    store_median_price: num(r.store_median_price),
    products: products.map((p) => ({
      product_id: Number(p.product_id), title: String(p.title ?? ""), product_type: str(p.product_type), vendor: str(p.vendor),
      category: str(p.category), status: str(p.status), is_gift_card: p.is_gift_card === true, price: num(p.price),
      specifications: (Array.isArray(p.specifications) ? (p.specifications as Record<string, unknown>[]) : []).map((s) => ({
        namespace: String(s.namespace ?? ""), key: String(s.key ?? ""), type: String(s.type ?? ""), name: str(s.name), value: str(s.value),
        references: Array.isArray(s.references) ? (s.references as unknown[]).filter((v): v is string => typeof v === "string") : [],
      })),
    })),
  };
}

/** A latest_product_interest_research row (0063). researched_at is kept as the ISO string the research recorded. */
export function normaliseStoredResearch(raw: Record<string, unknown>): StoredInterestResearch {
  return {
    id: String(raw.id), product_id: Number(raw.product_id), rules_version: Number(raw.rules_version), api_version: String(raw.api_version),
    token_kind: raw.token_kind === "merchant" ? "merchant" : "app", status: raw.status === "complete" ? "complete" : "partial",
    researched_at: new Date(String(raw.researched_at)).toISOString(),
    inputs: raw.inputs as InterestInputs, output: raw.output as InterestOutput,
    answers: Array.isArray(raw.answers) ? (raw.answers as MetaAnswer[]) : null,
  };
}
