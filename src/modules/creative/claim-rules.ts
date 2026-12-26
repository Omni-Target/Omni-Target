/**
 * The claim rules (Phase 6, task 6; D8): one versioned table of what counts as a claim, which evidence may support it and
 * how the two are compared. It implements the approved categories table of architecture/phase-6-ai-reliability.md. Pure
 * data; claims.ts applies it. Raise the version on any change to a result: each brief records the version it was checked
 * under (`brief_data.evidence.claimRulesVersion`), and a brief without one was checked under the earlier rules, which
 * briefs/evidence-package/revalidate.ts keeps.
 *
 * What supports a claim here: the product's Shopify description and its catalogue claims, a current Shopify discount, or
 * the store's current policy text. The title names the product and proves nothing. Neither do tags, product type,
 * category, the merchant's own notes or a picture. Owner attestations and documents do not exist yet (tasks 7 and 8), so a
 * claim that needs one is unsupported.
 */
export const CREATIVE_RULES_VERSION = 1 as const;

export type EvidenceRoute = "catalogue" | "discount" | "store_policy";

export type ClaimCategory =
  | "materials" | "construction" | "dimensions" | "model_number" | "compatibility" | "durability" | "performance" | "origin"
  | "patent" | "award" | "offer" | "store_policy"
  | "health" | "certification" | "environmental" | "safety" | "price" | "demand" | "unclassified";

export interface CategoryRule {
  /** The only evidence accepted. None: no evidence available in this phase supports the claim. */
  routes: readonly EvidenceRoute[];
  /** Strictest first, for a phrase that fits several categories. */
  strictness: number;
  /** What would support the claim, for the merchant and for the retry. */
  needs: string;
}

const CATALOGUE: readonly EvidenceRoute[] = ["catalogue"];
const NONE: readonly EvidenceRoute[] = [];

export const CLAIM_CATEGORIES: Readonly<Record<ClaimCategory, CategoryRule>> = Object.freeze({
  safety: { routes: NONE, strictness: 0, needs: "Safety claims are not available in generated copy: they need confirmation from the body that issued the rating." },
  health: { routes: NONE, strictness: 1, needs: "Health claims need an identifiable study, issuing body or registration, which Omnitarget cannot accept yet." },
  certification: { routes: NONE, strictness: 2, needs: "Certifications and approvals need the certificate, which Omnitarget cannot accept yet." },
  environmental: { routes: NONE, strictness: 3, needs: "Environmental and ethical claims need a supporting document, which Omnitarget cannot accept yet." },
  demand: { routes: NONE, strictness: 4, needs: "Demand, scarcity and customer-opinion claims are never allowed." },
  unclassified: { routes: NONE, strictness: 5, needs: "This reads as a factual claim that no rule covers, so it is not allowed." },
  price: { routes: NONE, strictness: 6, needs: "Prices are not allowed in copy: they change after the ad is published." },
  offer: { routes: ["discount"], strictness: 7, needs: "An offer needs an active Shopify discount with exactly this value, for this product and every buyer, with an end date, read in the last 24 hours." },
  store_policy: { routes: ["store_policy"], strictness: 8, needs: "A store policy claim needs the same term in the store's published Shopify policy, read in the last 7 days." },
  patent: { routes: CATALOGUE, strictness: 9, needs: "The Shopify description or a metafield must state the patent or application number." },
  award: { routes: CATALOGUE, strictness: 10, needs: "The Shopify description or a metafield must name the awarding body and the year." },
  origin: { routes: CATALOGUE, strictness: 11, needs: "The Shopify description or a metafield must state this origin." },
  performance: { routes: CATALOGUE, strictness: 12, needs: "The Shopify description or a metafield must state exactly this figure and unit." },
  compatibility: { routes: CATALOGUE, strictness: 13, needs: "The Shopify description or a metafield must name the exact compatible product or standard." },
  model_number: { routes: CATALOGUE, strictness: 14, needs: "The Shopify description or a metafield must state this model number." },
  dimensions: { routes: CATALOGUE, strictness: 15, needs: "The Shopify description or a metafield must state exactly this measurement and unit." },
  materials: { routes: CATALOGUE, strictness: 16, needs: "The Shopify description or a metafield must state this material. The title alone does not count." },
  construction: { routes: CATALOGUE, strictness: 17, needs: "The Shopify description or a metafield must state this construction detail. The title alone does not count." },
  durability: { routes: CATALOGUE, strictness: 18, needs: "The Shopify description or a metafield must state this quality. The title alone does not count." },
});

/** How old the store's data may be when a claim rests on it. Catalogue facts are the captured package's. */
export const OFFER_MAX_AGE_HOURS = 24;
export const POLICY_MAX_AGE_DAYS = 7;

export interface ClaimDetector {
  category: ClaimCategory;
  pattern: RegExp;
  /** How the evidence may state the same thing. Absent: the same words. */
  evidence?: RegExp;
  /** Only in text customers read: a visual direction or the writer's note may use these words about something else. */
  customerCopyOnly?: true;
  /** Dropped when a fuller claim already holds it ("warranty" in "1-year warranty", "£5" in "£5 off"). */
  bare?: true;
}

const claim = (source: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${source})(?![\\p{L}\\p{N}])`, "giu");

// ── Safety-critical: refused whatever the evidence says ──────────────────────────────────────────────────────────────

const PEOPLE = "(?:kids?|children|child|bab(?:y|ies)|infants?|toddlers?|newborns?)";
/** One list per approved group. */
export const SAFETY_GROUPS: Readonly<Record<string, RegExp>> = Object.freeze({
  fire: claim("(?:fire|flame|burn)[\\s-]*(?:resist(?:ant|ance)|retard(?:ant|ancy)|proof(?:ed)?|safe|rated)|(?:resistant to|resists|withstands?) (?:fire|flames?)|self[\\s-]*extinguish(?:ing|es)|(?:non|in)[\\s-]*(?:flammable|combustible)|won't (?:burn|catch fire)"),
  child: claim(`${PEOPLE}[\\s-]*(?:safe|proof(?:ed)?)|child[\\s-]*resistant|chok(?:e|ing)[\\s-]*(?:safe|proof|free)|(?:safe|suitable) for (?:\\w+ ){0,2}${PEOPLE}|toy[\\s-]*safety|safety standards?`),
  protective: claim("(?:impact|cut|slash|stab|puncture|crash|ballistic|bullet)[\\s-]*(?:rated|resistant|resistance|proof|tested)|protective(?: \\w+)?|protection (?:against|from) (?:\\w+ ){0,2}(?:impact|injury|falls?|cuts?|heat)|shatter[\\s-]*(?:proof|resistant)"),
  electrical: claim("shock[\\s-]*proof|(?:overheat(?:ing)?|over[\\s-]*charg(?:e|ing)|surge|short[\\s-]*circuit|over[\\s-]*voltage)[\\s-]*protect(?:ion|ed)|(?:ul|etl|csa)[\\s-]*(?:listed|certified|approved|recogni[sz]ed)|safe to (?:charge|leave|use)|charge[sd]? safely"),
  chemical: claim("food[\\s-]*(?:safe|grade)|(?:bpa|lead|phthalates?|parabens?|sul(?:f|ph)ates?|pfas|pfoa|ptfe|toxins?|chemicals?|formaldehyde|nickel|latex|gluten|nuts?|dairy|lactose|allergens?|cadmium|mercury|fragrance)[\\s-]*free|(?:free (?:of|from)|no|without) (?:any |harmful |harsh |added )?(?:bpa|lead|phthalates?|parabens?|sul(?:f|ph)ates?|pfas|toxins?|chemicals?|formaldehyde|gluten|allergens?)|non[\\s-]*toxic|toxin[\\s-]*free|(?:microwave|oven|freezer)[\\s-]*safe"),
  skin: claim("spf(?:[\\s-]*\\d+\\+?)?|upf(?:[\\s-]*\\d+\\+?)?|uv[ab]?(?:/uv[ab])?[\\s-]*(?:protect(?:ion|ive|ed|s)|block(?:ing|s|er)?|filter(?:ing|s)?|resistant|rated|400)|(?:blocks|protects? (?:you |skin )?(?:from|against)) (?:\\w+ ){0,3}(?:uv|sun|rays)|sun[\\s-]*protect(?:ion|ive)|hypo[\\s-]*allergenic|allergy[\\s-]*(?:tested|friendly|safe)|non[\\s-]*irritating"),
  ingress: claim("ipx?\\d{1,2}k?|\\d+ ?(?:atm|bar)|(?:water|splash|swim|dive|shower|dust|weather)[\\s-]*(?:proof|resistant|resistance)?[\\s-]*(?:down |up )?(?:to|at) (?:a depth of )?\\d+ ?(?:m|met(?:er|re)s?|ft|feet)"),
  load: claim("anti[\\s-]*tip(?:ping)?|tip[\\s-]*(?:resistant|proof)|(?:load|weight)[\\s-]*(?:bearing|rated|tested)|won't (?:tip|topple|collapse)"),
  vehicle: claim("(?:dot|ece|nhtsa)[\\s-]*(?:approved|certified|compliant|rated)|e[\\s-]*mark(?:ed)?|road[\\s-]*(?:legal|worthy)|street[\\s-]*legal|car seat (?:approved|certified)"),
});
/** The everyday qualities a merchant can state ("scratch-resistant"), and the water words that depend on the product. */
const QUALITIES = "scratch|scuff|stain|wrinkle|crease|fade|tear|abrasion|rust|corrosion|tarnish|odou?r|wind|heat|smudge|chip|dent|slip|sweat|mou?ld|moisture|pill(?:ing)?|leak|spill|shrink|sound";
const WATER = "water|splash|shower|weather|rain|dust|snow";
/** "Safe", "-proof", "rated" and "protective" are safety words unless a rule places them elsewhere. */
const SAFETY_WORDS = claim(
  "(?:\\w+[\\s-]+)?(?<!(?:dishwasher|play it)[\\s-]*)safe(?:ly|ty)?(?![\\s-]+(?:zones?|areas?|margins?))"
  + `|(?!(?:fool|future|${QUALITIES}|${WATER})-?proof)\\w+-?proof(?:ed)?`
  + "|(?:\\w+[\\s-]+)?(?<!(?:top|highest)[\\s-]+)rated",
);

// ── What a product is made of and how ────────────────────────────────────────────────────────────────────────────────

/** Always a claim about the product, unless the words around it make it a look, a feel or a comparison. */
const MATERIALS = [
  "linen", "cotton", "wool", "cashmere", "merino", "mohair", "alpaca", "angora", "leather", "suede", "nubuck", "denim", "nylon", "polyester", "rayon", "viscose", "elastane", "spandex",
  "lycra", "lyocell", "tencel", "chiffon", "tweed", "organza", "tulle", "crepe", "georgette", "brocade", "twill", "poplin", "corduroy", "fleece", "sherpa", "microfib(?:er|re)", "hemp", "jute", "rattan",
  "wicker", "mahogany", "teak", "beechwood", "birch", "acacia", "plywood", "mdf", "bamboo", "stainless steel", "steel", "alumini?um", "titanium", "brass", "pewter", "sterling silver", "platinum",
  "zinc alloy", "carbon fib(?:er|re)", "ceramic", "porcelain", "stoneware", "earthenware", "terracotta", "borosilicate", "granite", "silicone", "neoprene", "memory foam", "acrylic", "polycarbonate", "pvc",
  "abs plastic", "polyurethane", "cubic zirconia", "moissanite", "diamonds?", "sapphires?", "rub(?:y|ies)", "emeralds?", "shea butter", "cocoa butter", "aloe vera", "hyaluronic acid", "retinol", "niacinamide",
  "salicylic acid", "glycolic acid", "argan oil", "jojoba oil", "coconut oil", "rosehip oil", "tea tree oil", "castor oil", "beeswax", "soy wax", "arabica", "robusta", "keratin",
];
/** Also colours, looks or everyday words: a claim only where the text says the product is made of them. */
const MATERIALS_IN_CONTEXT = [
  "silk", "satin", "velvet", "jersey", "modal", "canvas", "gold", "silver", "copper", "bronze", "iron", "glass", "crystals?", "marble", "slate", "concrete", "stone", "oak", "walnut", "maple", "pine", "cherry",
  "ash", "cedar", "beech", "wood", "wooden", "rubber", "latex", "foam", "plastic", "resin", "wax", "pearls?", "feathers?", "down", "fur", "collagen", "caffeine", "charcoal", "vitamin [a-e]\\d*",
];
const MADE_OF = "(?:made|cut|crafted|handcrafted|handmade|woven|tailored|stitched|spun|built|carved|cast|forged|knitted|knit|sewn|constructed|fashioned|milled|lined|trimmed|filled|upholstered|infused|wrapped|enriched|formulated|blended)";
const GRADE = "(?:\\d+(?:\\.\\d+)? ?(?:%|percent)|pure|genuine|real|solid|full[\\s-]grain|top[\\s-]grain|mulberry|egyptian|pima|supima|turkish|belgian|harris|virgin|tempered|hand[\\s-]?blown|cast|wrought|freshwater|1\\d ?k(?:t|arat)?|2\\d ?k(?:t|arat)?|goose|duck)";
const PART = "(?:fabric|textile|shell|body|frame|top|base|lining|blend|weave|construction|build|handles?|legs?|hardware|chain|case|casing|upper|sole|fill|filled|filling|plated|plating|vermeil|buttons?|beads?|beading|dress|shirt|skirt|pants?|trousers|jacket|blazer|coat|robe|scarf|garment|piece|layer|wrap|set|suit|item|apparel|outfit|pillowcases?|sheets?|cushions?|ring|necklace|bracelet|earrings|pendant|bottle|jar|mug|cup|bowl|vase|table|desk|shelf|chair|lamp|tray|board|veneer|material)";
const LOOK_ALIKE = "(?![\\s-]*(?:look|like|feel|finish|effect|touch|tones?|hues?|shades?|soft|smooth|sheen|colou?r(?:ed)?|inspired|sensation|dream))";
const COMPARED = "(?<!\\b(?:like|than|as soft as|as smooth as|feels like)\\s+(?:a |fine |pure |real )?)";

const listed = MATERIALS.map((word) => word.replaceAll(" ", "[\\s-]+")).join("|");
const inContext = MATERIALS_IN_CONTEXT.map((word) => word.replaceAll(" ", "[\\s-]+")).join("|");
const IMITATION = "(?:faux|vegan|imitation|synthetic|artificial|pu)[\\s-]+(?:leather|suede|fur|silk|pearls?)";

/** `grade` and `material` are compared apart: a percentage must match exactly, and "solid" or "genuine" must be stated. */
export const MATERIAL_CLAIM = claim(
  `${IMITATION}|${COMPARED}(?:(?<grade>${GRADE})[\\s-]+(?:\\w+[\\s-]+)?)?(?<material>${listed})${LOOK_ALIKE}`
  + `|(?<grade2>${GRADE})[\\s-]+(?<material2>${inContext})${LOOK_ALIKE}`
  + `|(?<=\\b${MADE_OF} (?:from|in|with|of|out of) (?:[\\w%-]+ ){0,3})(?<material3>${inContext})${LOOK_ALIKE}`
  + `|(?<material4>${inContext})(?=[\\s-]+${PART}(?![\\p{L}]))`,
);
/** Where a visual direction puts the product, not what the product is: "on an oak table", "against a linen backdrop". */
export const SCENERY = /\b(?:on|onto|against|over|atop|beside|near|by|behind|across|upon|above|beneath|under)\s+(?:(?:a|an|the|some)\s+)?(?:[\w-]+\s+){0,4}(?:table|tabletop|desk|counter|countertop|surface|floor|wall|backdrop|background|chair|bench|door|shelf|tray|sofa|bed|bedding|sheets?|board|railing|stairs|steps|deck|slab|plinth|pedestal|ledge|sill|window|street|curtain|cloth|tablecloth|rug|mat|armchair|stool|rail|hanger|cutting board|worktop)\b/gi;

/** Construction words, and the forms of each that say the same thing. */
const CONSTRUCTION: ReadonlyArray<readonly [pattern: string, evidence?: string]> = [
  ["zips?|zipper(?:s|ed)?|zipped", "zips?|zipper(?:s|ed)?|zipped"],
  ["drawstrings?"], ["elastic(?:ated|i[sz]ed)?", "elastic(?:ated|i[sz]ed)?"],
  ["buttons|buttoned|button[\\s-]+(?:up|down|front|closure|placket|fastening|detail(?:s|ing)?|through)", "buttons?|buttoned"],
  ["buckles?|buckled", "buckles?|buckled"], ["velcro|hook[\\s-]and[\\s-]loop", "velcro|hook[\\s-]and[\\s-]loop"],
  ["snap[\\s-]+(?:closures?|buttons?|front|fasten\\w*)", "snaps?"],
  ["hook[\\s-]and[\\s-]eye"], ["lace[\\s-]up"], ["magnetic", "magnetic|magnets?"],
  ["embroider(?:y|ed)", "embroider(?:y|ed)"], ["bead(?:ed|ing|work)", "bead(?:s|ed|ing|work)?"], ["cowrie", "cowries?"], ["sequin(?:s|ed)?", "sequin(?:s|ed)?"],
  ["lace(?![\\s-]*up)", "lace"], ["crochet(?:ed)?", "crochet(?:ed)?"], ["smock(?:ed|ing)", "smock(?:ed|ing)"], ["pleat(?:s|ed|ing)", "pleat(?:s|ed|ing)?"], ["ruffle(?:s|d)?", "ruffle(?:s|d)?"],
  ["fringe[ds]?", "fringe[ds]?"], ["tassel(?:s|led)?", "tassel(?:s|led)?"], ["quilted"], ["ribbed"],
  ["(?:hidden|side|deep|inner|interior|patch|zip|zipped|cargo) pockets?", "pockets?"],
  ["hand[\\s-]*made|hand[\\s-]*craft(?:ed)?", "hand[\\s-]*(?:made|craft(?:ed)?)"],
  ...["stitched", "sewn", "woven", "painted", "dyed", "beaded", "finished", "carved", "poured", "blown", "knit(?:ted)?", "forged", "thrown", "tooled", "rolled", "embroidered", "assembled", "cut", "tied", "polished"]
    .map((verb) => [`hand[\\s-]*${verb}`, `hand[\\s-]*${verb}`] as const),
  ["dovetail(?:ed)?(?:[\\s-]+joint(?:s|ed)?|[\\s-]+joinery)?", "dovetail(?:ed)?"], ["mortise[\\s-]and[\\s-]tenon"], ["(?:double|triple|twin|saddle|blind|lock)[\\s-]*stitch(?:ed|ing)", ""],
  ["welded", "welded"], ["rivet(?:s|ed)", "rivet(?:s|ed)?"], ["(?:goodyear|blake)[\\s-]+(?:welt(?:ed)?|stitch(?:ed)?)"], ["bias[\\s-]*cut"], ["cold[\\s-]*pressed"], ["small[\\s-]*batch(?:es)?", "small[\\s-]*batch(?:es)?"],
  ["slow[\\s-]*roasted"], ["fully[\\s-]*lined"], ["\\d[\\s-]*in[\\s-]*(?:1|one)"], ["adjustable (?:\\w+ )?(?:straps?|waist(?:band)?|hem|height|cuffs?|band|belt)", "adjustable"],
  ["precision[\\s-]*(?:milled|machined|cut)"], ["cnc[\\s-]*(?:milled|machined)"],
];

/** Everyday qualities a merchant can state. Water words are here too: claims.ts moves them to safety by product category. */
const DURABILITY: ReadonlyArray<readonly [pattern: string, evidence?: string]> = [
  ...QUALITIES.split("|").map((what) => `${what}[\\s-]*(?:resist(?:ant|ance)|proof(?:ed|ing)?|free|repell[ea]nt)|resist(?:s|ant to)? ${what}(?:s|es|ing)?`).map((form) => [form, form] as const),
  ["(?:anti|non)[\\s-]*(?:slip|skid|stick|pill(?:ing)?|static|fade)"], ["fade[\\s-]*less"],
  ["durable|hard[\\s-]*wearing|heavy[\\s-]*duty|long[\\s-]*lasting|built to last|made to last", "durab(?:le|ility)|hard[\\s-]*wearing|heavy[\\s-]*duty|long[\\s-]*lasting|(?:built|made) to last"],
  ["indestructible|unbreakable|virtually unbreakable", "indestructible|unbreakable"], ["(?:lasts?|lasting) (?:for )?(?:years|decades|generations|a lifetime|forever|all day|all night|longer)"],
  ["reinforced", "reinforced|reinforcement"], ["breathab(?:le|ility)", "breathab(?:le|ility)"], ["moisture[\\s-]*wicking|sweat[\\s-]*wicking|wicks (?:away )?(?:moisture|sweat)", "wick(?:s|ing)"],
  ["quick[\\s-]*dry(?:ing)?|fast[\\s-]*drying|dries (?:quickly|fast)", "(?:quick|fast)[\\s-]*dry(?:ing)?|dries (?:quickly|fast)"], ["(?:well[\\s-]*|vacuum[\\s-]*)?insulated", "insulated|insulation"],
  ["noise[\\s-]*cancell?(?:ing|ation)", "noise[\\s-]*cancell?(?:ing|ation)"], ["shape[\\s-]*retain(?:ing)?|(?:holds|keeps|retains) its shape", "shape[\\s-]*retain\\w*|(?:hold|keep|retain)s? its shape"],
  ["machine[\\s-]*wash(?:able)?|washable", "machine[\\s-]*wash(?:able)?|washable"], ["dishwasher[\\s-]*(?:safe|friendly)", "dishwasher[\\s-]*(?:safe|friendly)"], ["colou?r[\\s-]*(?:fast|safe)"],
  ["wireless(?:ly)?", "wireless(?:ly)?|bluetooth"], ["cordless"], ["rechargeable", "rechargeable|recharges?"], ["thermal", "thermal"], ["stretch(?:y|able)|(?:two|four|2|4)[\\s-]*way stretch", "stretch(?:y|able)?"],
];
/** Outerwear can be waterproof; on electronics or a watch the same word is an ingress rating. */
export const WATER_CLAIM = claim(`(?:${WATER})[\\s-]*(?:proof|resist(?:ant|ance)|repell[ea]nt|tight)|(?:resists?|repels?) (?:${WATER})`);
/** Shopify categories in which a water word describes the fabric. Watches sit under "Apparel & Accessories > Jewelry". */
export const WATER_IS_A_QUALITY = /^(?:Apparel & Accessories|Luggage & Bags)(?! > Jewelry)(?!.*\b(?:Watch|Smart|Protective|Electronic|Heated))/i;
/** Shopify categories in which "holds 20 kg" describes storage. Anywhere else, unknown included, it is a load rating. */
export const LOAD_IS_A_CAPACITY = /^(?:Luggage & Bags|Office Supplies)(?: >|$)|\b(?:Household Storage|Storage & Organization)\b/i;

// ── Named things ─────────────────────────────────────────────────────────────────────────────────────────────────────

const DEVICES = "iphones?|ipads?|ipods?|macbooks?|imacs?|airpods?|apple watch(?:es)?|androids?|samsung|galaxy|pixel|huawei|xiaomi|oneplus|macos|ios|usb(?:-?[abc])?|bluetooth|magsafe|qi|wi-?fi|hdmi|thunderbolt|alexa|google home|homekit|siri|nespresso|keurig|dyson|kitchenaid|gopro|kindle|playstation|ps[45]|xbox|nintendo(?: switch)?|tesla|toyota|honda|ford|bmw|lego|vesa|zigbee|chromebooks?";
const VERSION = "(?:\\d+(?!(?:st|nd|rd|th))\\w*|pro|max|plus|mini|ultra|air|se|series|gen|classic|[a-z]\\d+)";
const NAME = `(?:${DEVICES})(?:[\\s-]+${VERSION}(?![\\p{L}\\p{N}]))*(?: \\(?\\d(?:st|nd|rd|th) gen(?:eration)?\\)?)?`;
const VAGUE = "(?:all|any|most|every|other|many|various|standard|universal)\\s+(?:\\w+\\s+){0,2}(?:devices?|phones?|laptops?|tablets?|machines?|cars?|vehicles?|models?|brands?|systems?|sizes?|apps?|chargers?|consoles?|headphones?)";
/** `named` is what the product is said to work with; without it the claim names nothing and is refused. */
export const COMPATIBILITY_CLAIM = claim(
  `(?:fits?|works? with|made for|designed for|built for|for use with|connects? (?:to|with)|pairs? with|syncs? with|charges?|for)\\s+(?:your |the |an? )?(?:apple |google |samsung |sony )?(?<named>${NAME})`
  + `|(?<named2>${NAME})[\\s-]+(?:compatible|ready|enabled|certified|compatibility)`
  + `|(?<named4>(?:${DEVICES})(?:[\\s-]+${VERSION}(?![\\p{L}\\p{N}]))*[\\s-]+(?:\\d+(?!st|nd|rd|th)(?:[\\s-]+${VERSION}(?![\\p{L}\\p{N}]))*|\\(?\\d(?:st|nd|rd|th) gen(?:eration)?\\)?))`
  + `|(?:compatible|interchangeable) with\\s+(?:your |the |an? )?(?:apple |google |samsung |sony )?(?<named3>${NAME}|(?!(?:${VAGUE}))[\\w.-]+(?: \\d[\\w.-]*)?)`
  + `|(?:compatible with|works? with|fits?|works? on|works? across)\\s+${VAGUE}|universal(?:ly)? (?:fit|compatib(?:le|ility)|compatible)|compatib(?:le|ility)`,
);
/** A longer name in the evidence is another product: "iPhone 15 Pro" does not support "iPhone 15". */
export const OTHER_VERSION = /^[\s-]+(?:pro|max|plus|mini|ultra|air|se|series|gen|classic|fe|lite|xl)\b/i;

/** With the word "model" the number is a claim. Alone it may be the product's own name (claims.ts). */
export const MODEL_CLAIM = new RegExp(
  "(?<![\\p{L}\\p{N}])(?:model|part|item|style|reference|ref|sku|serial|article|art)\\.?(?:\\s+(?:no|number|num|code)\\.?)?\\s*[:#]?\\s*(?<number>(?=[\\w./-]*\\d)[A-Za-z0-9][\\w./-]*[A-Za-z0-9]|\\d)(?![\\p{L}\\p{N}])",
  "giu",
);
export const BARE_MODEL = /(?<![\p{L}\p{N}.-])(?=[A-Z0-9-]*\d)(?=[A-Z0-9-]*[A-Z])(?:[A-Z]{1,6}-?\d{1,6}[A-Z0-9-]*|\d{1,4}[A-Z]{1,4}-?\d+[A-Z0-9-]*)(?![\p{L}\p{N}])/gu;

const COUNTRIES = "portugal|italy|france|spain|germany|austria|switzerland|belgium|(?:the )?netherlands|holland|denmark|sweden|norway|finland|iceland|ireland|scotland|england|wales|britain|great britain|(?:the )?(?:united kingdom|uk|u\\.k\\.)|(?:the )?(?:united states(?: of america)?|usa|us|u\\.s\\.a?\\.?|america)|canada|mexico|brazil|argentina|chile|colombia|peru|guatemala|costa rica|jamaica|cuba|china|hong kong|taiwan|japan|(?:south )?korea|india|pakistan|bangladesh|sri lanka|nepal|vietnam|thailand|indonesia|malaysia|singapore|(?:the )?philippines|cambodia|turkey|t\u00FCrkiye|greece|poland|czechia|(?:the )?czech republic|slovakia|hungary|romania|bulgaria|croatia|serbia|slovenia|estonia|latvia|lithuania|ukraine|russia|israel|jordan|lebanon|egypt|morocco|tunisia|algeria|nigeria|ghana|kenya|ethiopia|rwanda|uganda|tanzania|senegal|cameroon|south africa|zimbabwe|zambia|madagascar|mauritius|australia|new zealand|europe|africa|asia|(?:the )?eu";
const CITIES = "lagos|abuja|accra|nairobi|london|paris|milan|florence|new york|los angeles|california|brooklyn|tokyo|porto|lisbon|istanbul|cape town|johannesburg";
/** "Portuguese-made" and "made in Portugal" say the same. */
export const PEOPLE_OF: Readonly<Record<string, string>> = {
  portuguese: "portugal", italian: "italy", french: "france", spanish: "spain", german: "germany", austrian: "austria", swiss: "switzerland", belgian: "belgium", dutch: "netherlands", danish: "denmark",
  swedish: "sweden", norwegian: "norway", finnish: "finland", irish: "ireland", scottish: "scotland", english: "england", welsh: "wales", british: "britain|uk|united kingdom", american: "usa|us|united states|america", canadian: "canada",
  mexican: "mexico", brazilian: "brazil", colombian: "colombia", peruvian: "peru", chinese: "china", taiwanese: "taiwan", japanese: "japan", korean: "korea", indian: "india", pakistani: "pakistan", nepalese: "nepal", vietnamese: "vietnam",
  thai: "thailand", indonesian: "indonesia", turkish: "turkey|t\u00FCrkiye", greek: "greece", polish: "poland", czech: "czechia|czech republic", hungarian: "hungary", romanian: "romania", moroccan: "morocco", egyptian: "egypt",
  tunisian: "tunisia", nigerian: "nigeria", ghanaian: "ghana", kenyan: "kenya", ethiopian: "ethiopia", rwandan: "rwanda", senegalese: "senegal", "south african": "south africa", australian: "australia", european: "europe|eu", african: "africa",
};
const MADE = "(?:made|manufactured|handmade|hand-?made|crafted|handcrafted|hand-?crafted|produced|built|constructed|sewn|woven|knitted|assembled|fabricated|cut and sewn|cut|milled|tanned|poured|brewed|roasted|distilled|bottled)";
const GROWN = "(?:grown|sourced|harvested|imported|farmed|picked)";
export const ORIGIN_VERBS = { made: new RegExp(`^${MADE}$|^crafted$|^built$`, "i"), grown: new RegExp(`^${GROWN}$`, "i") };
/**
 * Origin. `verb` and `place` are compared apart, so "designed in London" never supports "made in London". The third form
 * takes any capitalised place the list does not hold.
 */
export const ORIGIN_CLAIM = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?<verb>${MADE}|${GROWN}|designed)(?:\\s+(?:entirely|exclusively|proudly|by hand|lovingly|locally|\\w+ly))?\\s+(?:in|from)\\s+(?<place>${COUNTRIES}|${CITIES})`
  + `|(?<people>${Object.keys(PEOPLE_OF).join("|")})[\\s-]+(?<verb2>made|crafted|designed|built|sourced|grown|leather|linen|wool|cotton|silk|denim|lace|marble|oak|steel|coffee|craftsmanship|craft|fabric|textiles?)`
  + `|(?<local>(?:locally|domestically|ethically and locally)[\\s-]+(?:made|sourced|produced|crafted|grown)|(?:made|produced|sourced|crafted) locally|country of origin))(?![\\p{L}\\p{N}])`,
  "giu",
);
export const ORIGIN_UNLISTED = new RegExp(`(?<![\\p{L}\\p{N}])(?:[Mm]ade|[Mm]anufactured|[Hh]andmade|[Hh]andcrafted|[Cc]rafted|[Pp]roduced|[Ww]oven|[Ss]ewn)\\s+in\\s+(?:the\\s+)?(?<place>[A-Z][\\p{Ll}]+(?:\\s+[A-Z][\\p{Ll}]+)?)`, "gu");

/** Not "patent leather". */
export const PATENT_CLAIM = claim("patent(?:ed|s)?(?![\\s-]+leather)(?:[\\s-]+(?:pending|design|technology|formula|mechanism|system))?");
/** A patent or application number near the word "patent". */
export const PATENT_NUMBER = /\b[Pp]atent(?:ed|s)?\b[^.;\n]{0,60}?\b(?:[A-Z]{2}[\s-]?)?\d[\d,./]{4,}\d(?:\s?[A-Z]\d?)?\b|\b(?:[A-Z]{2}[\s-]?)\d[\d,./]{4,}\d(?:\s?[A-Z]\d?)?\b[^.;\n]{0,40}\b[Pp]atent/;

export const RANKING_CLAIM = claim("#\\s?1|number one|no\\. ?1|top[\\s-]*(?:rated|ranked)|highest[\\s-]*rated|voted(?: \\w+){0,2}|ranked(?: \\w+){0,2}");
export const AWARD_CLAIM = claim("(?:multi[\\s-]*)?award(?:s|ed)?(?:[\\s-]*winning)?|prize[\\s-]*winning|(?:winner|finalist|runner-up)(?: of)?|shortlisted");
export const AWARD_EVIDENCE = /\b(?:award(?:s|ed)?|winner|won|finalist|shortlisted|prize|medal)\b/i;
/** No evidence can name who measured these. */
const SUPERLATIVES = claim("world(?:'s|s)?[\\s-]+(?:best|finest|first|only|leading|most \\w+|lightest|thinnest|strongest|softest)|best in (?:class|the (?:world|business|market|country))|(?:market|industry|world|class)[\\s-]*leading|leading brand|unrivall?ed|unmatched|second to none");

// ── Offers, policies and prices ──────────────────────────────────────────────────────────────────────────────────────

const MONEY_SIGN = "(?:(?:us|ca|au|nz|hk|sg|a|c)?\\$|\u00A3|\u20AC|\u20A6|\u20B9|\u00A5|usd|gbp|eur|ngn|cad|aud|nzd|inr|jpy|zar|kes|ghs|aed|sar|chf|sek|nok|dkk)";
const FIGURE = "\\d[\\d,]*(?:\\.\\d+)?";
const MONEY = `(?:${MONEY_SIGN} ?${FIGURE}|${FIGURE} ?(?:${MONEY_SIGN}|dollars?|pounds?|euros?|naira))`;
/** An offer with a value: `percent`, `money` or half. "Up to" and "over" never equal one discount, so they are refused. */
export const OFFER_VALUE = claim(
  `(?<hedge>up to |over |at least |more than )?(?:(?<percent>\\d+(?:\\.\\d+)?) ?(?:%|percent)(?: (?:off|discount|savings?|reduction|less|cheaper|sale)|-off)|(?<money>${MONEY})(?: (?:off|discount|savings?|reduction|less)|-off))`
  + `|(?:save|saving|savings of|take|get|enjoy|extra|discount of|reduced by)\\s+(?:an? )?(?:extra )?(?<hedge2>up to |over |at least )?(?:(?<percent2>\\d+(?:\\.\\d+)?) ?(?:%|percent)(?! of)|(?<money2>${MONEY}))(?: off)?`
  + "|(?<half>half[\\s-]*(?:price|off))",
);
/** Offers whose product or terms the synced data cannot establish, and codes, which it does not hold. */
export const OFFER_UNSUPPORTABLE = claim(
  "buy (?:one|two|three|\\d+)[, ]+(?:and )?get (?:one|two|three|\\d+)(?: \\w+){0,2}|bogo|b\\d?g\\d?1|(?:two|three|2|3|4|5) for (?:one|two|the price of \\w+|1|2|3)|free (?:gift|sample|item|bonus|mini|travel size)s?|gift with (?:every )?purchase|bundle (?:and|&|to) save"
  + "|(?:use|with|enter|apply) (?:the )?(?:promo |discount |coupon )?code(?: \\w+)?|(?:promo|coupon|discount|voucher)[\\s-]*codes?|coupons?|vouchers?|clearance"
  + "|(?:sale|offer|deal|promotion|discount|event)s? (?:ends?|ending|expires?|closes?)(?: \\w+){0,2}|ends? (?:today|tonight|tomorrow|soon|midnight|(?:this )?(?:weekend|week|month)|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|today only|this week(?:end)? only|one day only|\\d+[\\s-]*hours? only|introductory (?:price|offer)|launch (?:price|offer)|black friday|cyber monday|flash sale",
);
/** An offer with no value of its own: true while any discount this product gets is on. */
export const OFFER_GENERIC = claim("on sale|sale(?! (?:ends|price))|(?:limited[\\s-]*time|special|exclusive) (?:offers?|deals?|prices?|pricing|discounts?|savings)|limited[\\s-]*time|discount(?:s|ed)?|promotions?|deals?(?! with)|sale price|reduced price|marked down|price drop");

export const FREE_SERVICE = claim("free (?:\\w+[\\s-]+){0,2}(?<service>shipping|delivery|returns?|exchanges?|postage)(?: (?:on|for|over|above|to|across|when you spend|when you order)(?: (?!and\\b|plus\\b|with\\b|within\\b)[\\w$\u00A3\u20AC\u20A6.,]+){1,5})?|ships? (?:for )?free|(?<service2>shipping|delivery|returns?|exchanges?)(?: is| are)? (?:always |totally )?(?:free|on us|complimentary)|complimentary (?<service3>shipping|delivery|returns?)");
export const THRESHOLD = new RegExp(`\\b(?:over|above|from|minimum|min|when you spend|spend|orders? of|exceed\\w*)\\b[^.;]{0,20}\\d|${MONEY}`, "iu");
/** A condition that a plain "free shipping" would hide. */
export const CONDITION = /\b(?:over|above|exceed\w*|minimum|min|spend\w*|when|if|unless|except\w*|exclud\w*|only|select(?:ed)?|eligible|members?|subscribers?|within|domestic|local|until|up to|from|to|in|for|first|qualifying|certain|some|may|might|can)\b|\d/i;
export const UNCONDITIONAL_SCOPE = /\b(?:on|for|with) (?:all|every|any) (?:orders?|purchases?|items?|products?|deliver(?:y|ies))\b|\bworldwide\b|\beverywhere\b/gi;

/** Policy phrases, each needing the same words in the policy. */
const POLICY_PHRASES: readonly string[] = [
  "money[\\s-]*back(?:[\\s-]+guarantee)?", "life[\\s-]*time (?:guarantee|warranty|replacement)", "satisfaction[\\s-]+guaranteed?|guaranteed satisfaction", "risk[\\s-]*free(?: \\w+)?", "(?:hassle|worry|stress)[\\s-]*free (?:returns?|exchanges?|refunds?|shipping|delivery)",
  "(?:easy|simple|instant|unlimited|extended) (?:returns?|exchanges?|refunds?)", "no[\\s-]+questions[\\s-]+asked", "full refunds?", "free trials?", "try (?:it|them) (?:free|risk[\\s-]*free|at home)",
  "(?:next|same|two|2)[\\s-]*day (?:shipping|delivery|dispatch)", "(?:fast|express|priority|worldwide|international|quick|rapid|discreet) (?:shipping|delivery|dispatch)", "ships (?:today|tomorrow|same day|next day|immediately|worldwide|internationally)", "(?:in[\\s-]*store|curbside|store) pick[\\s-]*up", "cash on delivery|pay (?:on delivery|later|in \\d)",
];
/** Policy types that may state each term. Shopify's contact, legal and privacy pages state none. */
export const POLICY_TYPES: Readonly<Record<string, RegExp>> = {
  delivery: /^SHIPPING_POLICY$/, return: /^(?:REFUND_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE)$/, refund: /^(?:REFUND_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE)$/,
  exchange: /^(?:REFUND_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE)$/, warranty: /^(?:REFUND_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE)$/, trial: /^(?:REFUND_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE|SUBSCRIPTION_POLICY)$/,
  any: /^(?:REFUND_POLICY|SHIPPING_POLICY|TERMS_OF_SERVICE|TERMS_OF_SALE|SUBSCRIPTION_POLICY)$/,
};
/** A period in the policy that is about handling, not the customer's right: "refunds are processed within 10 days". */
export const HANDLING_TIME = /\b(?:process\w*|credited|appear\w*|issued?|bank|business days|working days|receive your refund|reflect\w*|inspect\w*)\b/i;

// ── The detectors ────────────────────────────────────────────────────────────────────────────────────────────────────

const CONDITIONS = "(?:pains?|aches?|inflammation|arthritis|migraines?|headaches?|eczema|psoriasis|acne|insomnia|anxiety|depression|stress|allerg(?:y|ies)|infections?|diseases?|cancer|diabetes|cramps?|nausea|bloating|fatigue|hypertension|asthma|autism|alzheimer's|parkinson's|als|hiv|herpes|ebola|thyroid \\w+|sciatica|tension|swelling|soreness|scars?|cellulite|hair loss|snoring|constipation|menopause|adhd)";
export const HEALTH_CLAIM = claim(
  `(?:reliev\\w+|sooth(?:es?|ing)|eas(?:es|ing|e)|reduc(?:es?|ing)|prevent(?:s|ing)?|treat(?:s|ing)?|heal(?:s|ing)?|cur(?:es?|ing)|fight(?:s|ing)?|combat(?:s|ing)?|eliminat(?:es?|ing)|allevia\\w+|banish(?:es)?|calm(?:s|ing)?)\\s+(?:\\w+\\s+){0,3}${CONDITIONS}`
  + `|(?:pain|back pain|joint|stress|tension|migraine|headache|anxiety|allergy)[\\s-]+relie(?:f|ving)|(?:back|joint|neck|knee|muscle|chronic) pain|anti[\\s-]*(?:inflammatory|bacterial|microbial|viral|fungal|ag(?:e)?ing|wrinkle|acne)`
  + "|medical(?:ly)?[\\s-]*(?:grade|tested|proven|approved)?(?![\\s-]+(?:students?|scrubs))|clinic(?:al|ally)(?:[\\s-]+\\w+)?|therapeutic(?:ally)?|medicinal|orthop(?:a)?edic|remed(?:y|ies)|heals?|healing|cures?|detox(?:es|ify|ifies|ifying|ification)?"
  + "|(?:lose|losing|shed) (?:weight|pounds|inches|fat)|weight[\\s-]*loss|(?:burns?|burning) (?:fat|calories)|fat[\\s-]*burning|slims? (?:you|your)|immun(?:e|ity)(?:[\\s-]+\\w+)?|metabolism|cholesterol|blood (?:pressure|sugar|flow)"
  + "|(?:improv(?:es?|ing)|boost(?:s|ing)?|promot(?:es?|ing)|support(?:s|ing)?|enhanc(?:es?|ing)|restor(?:es?|ing)|aid(?:s|ing)?|help(?:s|ing)?(?: with| you)?)\\s+(?:your\\s+|better\\s+|healthy\\s+|deeper\\s+)?(?:sleep|circulation|digestion|posture|focus|concentration|immunity|mood|memory|recovery|fertility|libido|hair growth|collagen|gut|joints?|skin health|heart health|brain|hormones?|energy levels)"
  + "|(?:doctor|physician|dentist|vet|p(?:a)?ediatrician|chiropractor|physio(?:therapist)?|pharmacist)[\\s-]*(?:recommended|approved|formulated|developed|designed|endorsed)",
);
const CERTIFICATION = claim(
  "certif(?:ied|ication|ications|icates?)(?:[\\s-]+\\w+)?|(?:\\w+[\\s-]+)?(?<!client |award )accredited|ce[\\s-]*(?:mark(?:ed|ing)?|certified|approved)|fda(?:[\\s-]*(?:approved|cleared|registered|compliant))?|(?:dermatologist|dermatologically|ophthalmologist|gyn(?:a)?ecologist|laboratory|lab|independently|third[\\s-]*party)[\\s-]*(?:tested|approved|recommended|verified|proven)"
  + "|gots|oeko[\\s-]*tex(?:[\\s-]*standard)?(?: \\d+)?|fsc|b[\\s-]*corp|energy star|leed|usda(?: \\w+)?|nsf|rohs|reach compliant|iso ?\\d{3,5}(?:[:-]\\d+)?|(?:en|astm|bs|ansi|iec|ukca)[\\s-]*[a-z]?\\d{2,6}(?:[:.-]\\d+)*|gmp|kosher|halal|non[\\s-]*gmo|(?:meets|exceeds|complies with|compliant with|conforms to)(?: \\w+){0,4} (?:standards?|regulations?|requirements?)"
  + "|(?<!time[\\s-]*)(?<!road[\\s-]*)(?:rigorously |thoroughly |fully |safety |quality |stress |wear )?tested(?! by time)|(?<!pre)(?:\\w+[\\s-]+)?approved",
);
const ENVIRONMENTAL = claim(
  "eco(?:[\\s-]*(?:friendly|conscious|logical|logically))?|environment(?:ally)?[\\s-]*(?:friendly|conscious|responsible|safe)|sustainab(?:le|ly|ility)|vegan|cruelty[\\s-]*free|not tested on animals|recycl(?:able|ed)|up[\\s-]*cycled|biodegradable|compostable|fair[\\s-]*trade"
  + "|(?<!certified[\\s-]*)organic(?:ally)?(?![\\s-]*(?:shapes?|forms?|curves?|lines?|silhouettes?|textures?|flow|movement|feel|look|traffic|reach|growth|search|social|discovery|prestige))|carbon[\\s-]*(?:neutral|negative|offset|free)|climate[\\s-]*(?:neutral|positive|friendly)|net[\\s-]*zero|zero[\\s-]*waste|plastic[\\s-]*free|low[\\s-]*impact"
  + "|(?:ethical(?:ly)?|responsibl[ey]|consciously|humanely)[\\s-]*(?:made|sourced|produced|manufactured|manufacturing|crafted|sourcing|production|traded|farmed|raised)?|(?:better|good|kind(?:er)?) (?:for|to) the (?:planet|earth|environment)|all[\\s-]*natural|100 ?% natural|plant[\\s-]*based|renewable|living wage",
);
const DEMAND = claim(
  "best[\\s-]*sell(?:er|ers|ing)|(?:top|fastest|hot)[\\s-]*sell(?:er|ers|ing)|sell(?:s|ing)?(?: out)? (?:out|fast|quickly)|(?:keeps?|always|nearly|almost|already) (?:selling|sold) out|sold out|going fast|(?:in )?(?:high|huge|popular|overwhelming) demand|in[\\s-]*demand|by popular (?:demand|request)"
  + "|(?:loved|adored|trusted|chosen|worn|used|recommended|raved about|approved) by (?:\\w+[\\s-]+){0,3}(?:thousands|millions|hundreds|customers|women|men|people|everyone|experts|professionals|celebrities|influencers|stylists|athletes|editors|chefs)|(?:thousands|millions|hundreds) of (?:\\w+[\\s-]+){0,2}(?:customers|buyers|women|men|people|reviews|fans|homes|orders)"
  + "|customers? (?:say|love|rave|adore|swear|keep coming back|agree|can't)|everyone(?:'s| is)? (?:talking|asking|wearing|obsessed)|(?:rave|glowing|five[\\s-]*star|5[\\s-]*star) reviews?|(?:five|5|4\\.\\d)[\\s-]*stars?|\\d[\\d,.]*\\+? (?:reviews?|happy customers|customers|sold)|(?:fan|crowd|cult|customer|staff|editor(?:'s|s)?)[\\s-]*(?:favou?rites?|picks?|classic)|most[\\s-]*(?:loved|wanted|wished|popular|gifted)|(?:as )?seen (?:on|in) (?:tv|tiktok|vogue|instagram|\\w+ magazine)|as featured in|gone viral|viral|trending|sell-out"
  + "|only (?:\\d+|a few|a handful)(?: \\w+){0,2} (?:left|remaining|available|made)|(?:few|limited)[\\s-]*(?:left|remaining|stock|quantit(?:y|ies)|supply|supplies|availability|run|edition|batch(?:es)?|release|numbers?|inventory|drop)|(?:while|until) (?:stocks?|supplies|they) lasts?|(?:almost|nearly) gone|won't last|don't miss(?: out)?|hurry|act (?:fast|now|quickly)|before (?:it's|they're|it is) gone|last (?:chance|few|pieces|units)|running (?:low|out)|(?:final|ending) (?:stock|hours|days)|back in stock|once (?:it's|they're) gone",
);
const PRICE = claim(`(?:(?:only|just|now|from|for|under|below|at|was|were|starting at|priced at)\\s+)?${MONEY}|(?:lowest|best|unbeatable|cheapest|incredible|wholesale|factory) prices?|cheapest|price match(?:ed|ing)?`);

/** Scanned in this order. A phrase inside a stricter claim that is refused outright is reported once, as the stricter. */
export const DETECTORS: readonly ClaimDetector[] = Object.freeze([
  ...Object.values(SAFETY_GROUPS).map((pattern) => ({ category: "safety" as const, pattern })),
  { category: "health", pattern: HEALTH_CLAIM },
  { category: "certification", pattern: CERTIFICATION },
  { category: "environmental", pattern: ENVIRONMENTAL },
  { category: "demand", pattern: DEMAND },
  { category: "safety", pattern: SAFETY_WORDS },
  { category: "unclassified", pattern: SUPERLATIVES },
  { category: "unclassified", pattern: claim("(?:scientifically |clinically )?proven(?! seller)|science[\\s-]*backed|backed by science|scientific(?:ally)?|stud(?:y|ies) (?:shows?|prove[sd]?)|research (?:shows?|proves?)|statistically|fits (?:every|all|any) (?:body|bodies)|one size fits all|works for everyone|(?:flatters|made for) (?:every|all) (?:body|bodies)"), },
  { category: "price", pattern: PRICE, customerCopyOnly: true, bare: true },
  // The writer's note may discuss durability as an angle; "durable" is a claim anywhere.
  { category: "durability", pattern: claim("durability"), evidence: claim("durab(?:le|ility)|hard[\\s-]*wearing|heavy[\\s-]*duty|long[\\s-]*lasting"), customerCopyOnly: true },
  ...POLICY_PHRASES.map((phrase) => ({ category: "store_policy" as const, pattern: claim(phrase) })),
  { category: "store_policy", pattern: claim("guarantee(?:s|d)?|warrant(?:y|ies)"), bare: true as const },
  ...CONSTRUCTION.map(([pattern, evidence]) => ({ category: "construction" as const, pattern: claim(pattern), ...(evidence ? { evidence: claim(evidence) } : {}) })),
  ...DURABILITY.map(([pattern, evidence]) => ({ category: "durability" as const, pattern: claim(pattern), ...(evidence ? { evidence: claim(evidence) } : {}) })),
] satisfies ClaimDetector[]);

/** Everyday figures that say nothing about a product. */
export const IDIOMS = claim("24/7|9[\\s-]*to[\\s-]*5|\\d{1,2}(?::\\d{2})? ?(?:am|pm)");

/**
 * What the model is told, so that a brief rarely needs its retry. The code decides: this text only states the rules above,
 * and changes with them. Used by the copy, targeting and hooks prompts.
 */
export const CLAIM_GUIDANCE = `Every claim is checked by code against the store's Shopify data, in every field you write, including visual directions and the writer's note. One unsupported claim refuses the whole answer.
- The Shopify description and the catalogue claims are the only proof of a product fact. The title names the product but proves nothing: a material, feature or size that appears only in the title, the tags, the category or the image must not be stated.
- Repeat a recorded fact at its recorded strength. If the data says "oak", do not write "solid oak"; do not add "100%", "pure", "real" or "genuine". Give a figure exactly, with its unit, or leave it out.
- State how it is made, and any quality such as durable, long-lasting, breathable, reinforced, water-resistant or keeps its shape, only when the data says so.
- State where it is made, what it works with, a patent or an award only when the data names the place, the exact product, the patent number, or the awarding body and year.
- Never make a claim about safety, health, certification or testing, the environment or ethics, demand, popularity, scarcity, customer opinion, or price, even if the data does.
- State a discount only when it is listed for you as an offer you may state, with exactly that value. Never add a code, a deadline or a condition. Do not state store policies: no returns, shipping, warranty or guarantee terms.
- In a visual direction, describe the action, light and framing. Do not name the material of the product unless the data does.
When nothing recorded supports a point, write about the moment of use, the look or the feeling instead.`;
