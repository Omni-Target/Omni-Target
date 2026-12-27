/**
 * The claim rules (Phase 6, task 6; D1 as amended 2026-12-26, D8): one versioned table of what counts as a claim, which
 * sources may state it and how the two are compared. It implements the categories table of
 * architecture/phase-6-ai-reliability.md. Pure data; claims.ts applies it. Raise the version on any change to a result:
 * each brief records the version it was checked under (`brief_data.evidence.claimRulesVersion`), and a brief without one
 * was checked under the earlier rules, which briefs/evidence-package/revalidate.ts keeps.
 *
 * The merchant owns how their product is described. An ordinary statement (what it is made of, how, its size, what it
 * works with, an everyday quality) may rest on anything the merchant said about the product: its Shopify description and
 * catalogue claims, its title and options, and their notes for the brief. The rules check that the copy stays faithful to
 * it. They do not check whether it is true, and nothing here is ever called verified.
 *
 * The categories D8 restricts keep their restriction: some accept only the store's Shopify product data, not a note typed
 * for a brief, and some accept nothing yet, because the documents and attestations of tasks 7 and 8 do not exist. Offers
 * and store policies rest on Shopify alone. Tags, product type, category and a picture state nothing.
 *
 * Version 2 (2026-12-27, after the live evaluation): a restricted claim is also found when it is told as a use or a story
 * ("straight from microwave to hand", "athletes pushed it through testing", "the size people reach for"), and words about
 * a prop or another product, the merchant's own option counts and short device names are no longer taken for claims.
 *
 * Version 3 (2026-12-27, performance step 3): the weight of what a container is sold with ("each jar holds 200 g of soy wax")
 * is the merchant's figure and no load rating; a nation's craft ("Portuguese craftsmanship") is compared with where the
 * product is made; and the model that corrects a line may keep an ordinary one, for a reason the code checks (claims.ts, `mayKeep`).
 *
 * Version 4 (2026-12-27, brief quality): others are also found choosing the product as "they", as professionals who wear or use
 * it, or picked over the alternatives; a saving told as a half is a figure of performance. A number a question only asks about,
 * something the reader no longer struggles with, what a thing is free of, and an ingredient of a blend the merchant lists are
 * no longer taken for claims, and "hand-thrown" supports "handmade".
 */
export const CREATIVE_RULES_VERSION = 4 as const;

/**
 * Where a claim may rest. The first three are the merchant's own statements, most detailed first: when two disagree, the
 * earlier one holds.
 */
export const MERCHANT_SOURCES = ["catalogue", "notes", "title"] as const;
export type MerchantSource = (typeof MERCHANT_SOURCES)[number];
export type EvidenceRoute = MerchantSource | "discount" | "store_policy";

export type ClaimCategory =
  | "materials" | "construction" | "dimensions" | "model_number" | "compatibility" | "durability" | "statement"
  | "performance" | "origin" | "patent" | "award" | "offer" | "store_policy"
  | "health" | "certification" | "environmental" | "safety" | "price" | "demand" | "unclassified";

export interface CategoryRule {
  /** The only sources accepted. None: nothing available in this phase supports the claim. */
  routes: readonly EvidenceRoute[];
  /** Strictest first, for a phrase that fits several categories. */
  strictness: number;
  /** What would support the claim, for the merchant and for the correction. */
  needs: string;
}

/** An ordinary product statement: the merchant's word is enough, wherever they gave it. */
const MERCHANT: readonly EvidenceRoute[] = MERCHANT_SOURCES;
/** D8: the published Shopify product data is enough; a note typed for this brief is not. */
const SHOPIFY: readonly EvidenceRoute[] = ["catalogue", "title"];
const NONE: readonly EvidenceRoute[] = [];

export const CLAIM_CATEGORIES: Readonly<Record<ClaimCategory, CategoryRule>> = Object.freeze({
  safety: { routes: NONE, strictness: 0, needs: "Safety claims are not available in generated copy, in any words: they need confirmation from the body that issued the rating." },
  health: { routes: NONE, strictness: 1, needs: "Health claims need an identifiable study, issuing body or registration, which Omnitarget cannot accept yet." },
  certification: { routes: NONE, strictness: 2, needs: "Certifications, approvals and testing, by anyone and in any words, need a document, which Omnitarget cannot accept yet." },
  environmental: { routes: NONE, strictness: 3, needs: "Environmental and ethical claims need a supporting document, which Omnitarget cannot accept yet." },
  demand: { routes: NONE, strictness: 4, needs: "Demand, scarcity and what other people choose, use or think are never allowed, in any words." },
  unclassified: { routes: NONE, strictness: 5, needs: "Claims of proof, universal fit or being the best are not allowed." },
  price: { routes: NONE, strictness: 6, needs: "Amounts of money are not allowed here: prices change after the ad is published, and planning figures are internal." },
  offer: { routes: ["discount"], strictness: 7, needs: "An offer needs an active Shopify discount with exactly this value, for this product and every buyer, with an end date, read in the last 24 hours." },
  store_policy: { routes: ["store_policy"], strictness: 8, needs: "A store policy claim needs the same term in the store's published Shopify policy, read in the last 7 days." },
  patent: { routes: SHOPIFY, strictness: 9, needs: "The product's Shopify data must state the patent or application number." },
  award: { routes: SHOPIFY, strictness: 10, needs: "The product's Shopify data must name the awarding body and the year." },
  origin: { routes: SHOPIFY, strictness: 11, needs: "The product's Shopify data must state this origin." },
  performance: { routes: SHOPIFY, strictness: 12, needs: "The product's Shopify data must state exactly this figure and unit." },
  compatibility: { routes: MERCHANT, strictness: 13, needs: "Name only what the merchant says it works with." },
  model_number: { routes: MERCHANT, strictness: 14, needs: "Use only the model number the merchant gives." },
  dimensions: { routes: MERCHANT, strictness: 15, needs: "Use only the merchant's own figure, with its unit." },
  materials: { routes: MERCHANT, strictness: 16, needs: "Name only the material the merchant names, and no better grade of it." },
  construction: { routes: MERCHANT, strictness: 17, needs: "State only the construction details the merchant gives." },
  durability: { routes: MERCHANT, strictness: 18, needs: "State only the qualities the merchant gives, and no more strongly." },
  statement: { routes: MERCHANT, strictness: 19, needs: "Use only the figures and statements the merchant gives." },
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
  chemical: claim("food[\\s-]*(?:safe|grade)|(?:bpa|lead|phthalates?|parabens?|sul(?:f|ph)ates?|pfas|pfoa|ptfe|toxins?|chemicals?|formaldehyde|nickel|latex|gluten|nuts?|dairy|lactose|allergens?|cadmium|mercury|fragrance)[\\s-]*free|(?:free (?:of|from)|no|without) (?:any |harmful |harsh |added )?(?:bpa|lead|phthalates?|parabens?|sul(?:f|ph)ates?|pfas|toxins?|chemicals?|formaldehyde|gluten|allergens?)|non[\\s-]*toxic|toxin[\\s-]*free"),
  skin: claim("spf(?:[\\s-]*\\d+\\+?)?|upf(?:[\\s-]*\\d+\\+?)?|uv[ab]?(?:/uv[ab])?[\\s-]*(?:protect(?:ion|ive|ed|s)|block(?:ing|s|er)?|filter(?:ing|s)?|resistant|rated|400)|(?:blocks|protects? (?:you |skin )?(?:from|against)) (?:\\w+ ){0,3}(?:uv|sun|rays)|sun[\\s-]*protect(?:ion|ive)|hypo[\\s-]*allergenic|allergy[\\s-]*(?:tested|friendly|safe)|non[\\s-]*irritating"),
  ingress: claim("ipx?\\d{1,2}k?|\\d+ ?(?:atm|bar)|(?:water|splash|swim|dive|shower|dust|weather)[\\s-]*(?:proof|resistant|resistance)?[\\s-]*(?:down |up )?(?:to|at) (?:a depth of )?\\d+ ?(?:m|met(?:er|re)s?|ft|feet)"),
  load: claim("anti[\\s-]*tip(?:ping)?|tip[\\s-]*(?:resistant|proof)|(?:load|weight)[\\s-]*(?:bearing|rated|tested)|won't (?:tip|topple|collapse)"),
  vehicle: claim("(?:dot|ece|nhtsa)[\\s-]*(?:approved|certified|compliant|rated)|e[\\s-]*mark(?:ed)?|road[\\s-]*(?:legal|worthy)|street[\\s-]*legal|car seat (?:approved|certified)"),
});
/** The everyday qualities a merchant can state ("scratch-resistant"), and the water words that depend on the product. */
export const QUALITIES = "scratch|scuff|stain|wrinkle|crease|fade|tear|abrasion|rust|corrosion|tarnish|odou?r|wind|heat|smudge|chip|dent|slip|sweat|mou?ld|moisture|pill(?:ing)?|leak|spill|shrink|sound";
export const WATER = "water|splash|shower|weather|rain|dust|snow";
/** "Safe", "-proof", "rated" and "protective" are safety words unless a rule places them elsewhere. */
const SAFETY_WORDS = claim(
  "(?:\\w+[\\s-]+)?(?<!(?:dishwasher|microwave|oven|freezer|play it)[\\s-]*)safe(?:ly|ty)?(?![\\s-]+(?:zones?|areas?|margins?)|\\s+(?:for|in|to use in) (?:the |your |use in (?:the )?)?(?:dishwasher|microwave|oven|freezer)s?(?![\\p{L}]))"
  + `|(?!(?:fool|future|${QUALITIES}|${WATER})-?proof)\\w+-?proof(?:ed)?`
  + "|(?:\\w+[\\s-]+)?(?<!(?:top|highest)[\\s-]+)rated",
);

// ── What a product is made of and how ────────────────────────────────────────────────────────────────────────────────

/** Always a claim about the product, unless the words around it make it a look, a feel or a comparison. */
const MATERIALS = [
  "linen", "cotton", "wool", "cashmere", "merino", "mohair", "alpaca", "angora", "leather", "suede", "nubuck", "denim", "nylon", "polyester", "rayon", "viscose", "elastane", "spandex",
  "lycra", "lyocell", "tencel", "chiffon", "tweed", "organza", "tulle", "crepe", "georgette", "brocade", "twill", "poplin", "corduroy", "fleece", "sherpa", "microfib(?:er|re)", "hemp", "jute", "rattan",
  "ankara", "adire", "aso oke", "wicker", "mahogany", "teak", "beechwood", "birch", "acacia", "plywood", "mdf", "bamboo", "stainless steel", "steel", "alumini?um", "titanium", "brass", "pewter", "sterling silver", "platinum",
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
const GRADE = "(?:\\d+(?:\\.\\d+)? ?(?:%|percent)|pure|genuine|real|original|authentic|solid|full[\\s-]grain|top[\\s-]grain|mulberry|egyptian|pima|supima|turkish|belgian|harris|virgin|tempered|hand[\\s-]?blown|cast|wrought|freshwater|1\\d ?k(?:t|arat)?|2\\d ?k(?:t|arat)?|goose|duck)";
const PART = "(?:fabric|textile|shell|body|frame|top|base|lining|blend|weave|construction|build|handles?|legs?|hardware|chain|case|casing|upper|sole|fill|filled|filling|plated|plating|vermeil|buttons?|beads?|beading|dress|shirt|skirt|pants?|trousers|jacket|blazer|coat|robe|scarf|garment|piece|layer|wrap|set|suit|item|apparel|outfit|pillowcases?|sheets?|cushions?|ring|necklace|bracelet|earrings|pendant|bottle|jar|mug|cup|bowl|vase|table|desk|shelf|chair|lamp|tray|board|veneer|material)";
const LOOK_ALIKE = "(?![\\s-]*(?:look|like|feel|finish|effect|touch|tones?|hues?|shades?|soft|smooth|sheen|colou?r(?:ed)?|inspired|sensation|dream))";
const COMPARED = "(?<!\\b(?:like|than|as soft as|as smooth as|feels like)\\s+(?:a |fine |pure |real )?)";

const listed = MATERIALS.map((word) => word.replaceAll(" ", "[\\s-]+")).join("|");
const inContext = MATERIALS_IN_CONTEXT.map((word) => word.replaceAll(" ", "[\\s-]+")).join("|");
/** After a material, these say the product is only partly made of it: "oak veneer", "gold-plated", "linen blend". */
export const PARTLY = "(?:veneer(?:ed|s)?|plat(?:ed|ing)|coat(?:ed|ing)|blend(?:ed|s)?|mix|effect|print(?:ed)?|laminate[ds]?)";
/** A general word for a material, and the materials that are one. */
export const KINDS: ReadonlyArray<readonly [general: RegExp, kinds: string]> = [
  [/^wood(?:en)?$/i, "wood(?:en)?|timber|oak|walnut|maple|pine|cherry|ash|cedar|beech(?:wood)?|mahogany|teak|birch|acacia"],
  [/^stone$/i, "stone|marble|slate|granite|quartz"],
];
const IMITATION = "(?:faux|vegan|imitation|synthetic|artificial|pu)[\\s-]+(?:leather|suede|fur|silk|pearls?)";

/** `grade` and `material` are compared apart: a percentage must match exactly, and "solid" or "full-grain" must be stated. */
export const MATERIAL_CLAIM = claim(
  `${IMITATION}|${COMPARED}(?:(?<grade>${GRADE})[\\s-]+(?:\\w+[\\s-]+)?)?(?<material>${listed})${LOOK_ALIKE}`
  + `|(?<grade2>${GRADE})[\\s-]+(?<material2>${inContext})${LOOK_ALIKE}`
  + `|(?<=\\b${MADE_OF} (?:from|in|with|of|out of) (?:[\\w%-]+ ){0,3})(?<material3>${inContext})${LOOK_ALIKE}`
  + `|(?<material4>${inContext})(?=[\\s-]+${PART}(?![\\p{L}]))`,
);
/** Where a visual direction puts the product, not what the product is: "on an oak table", "against a linen backdrop". */
export const SCENERY = /\b(?:on|onto|against|over|atop|beside|near|by|behind|across|upon|above|beneath|under)\s+(?:(?:a|an|the|some)\s+)?(?:[\w-]+\s+){0,4}(?:table|tabletop|desk|counter|countertop|surface|floor|wall|backdrop|background|chair|bench|door|shelf|tray|sofa|bed|bedding|sheets?|board|railing|stairs|steps|deck|slab|plinth|pedestal|ledge|sill|window|street|curtain|cloth|tablecloth|rug|mat|armchair|stool|rail|hanger|cutting board|worktop)\b/gi;

/** Water beads on a surface: "droplets beading on the steel" is no beadwork. */
const LIQUID = "(?:water|droplets?|drops|rain|sweat|moisture|condensation|dew)";
/** Ways of making the whole thing by hand: each says that it is handmade. "Hand-stitched" or "hand-painted" may be said of a part alone. */
const HAND_WORK = "woven|poured|blown|knit(?:ted)?|forged|thrown";
/** Construction words, and the forms of each that say the same thing. "Re-lace your boots" is a thing people do, not a fabric. */
const CONSTRUCTION: ReadonlyArray<readonly [pattern: string, evidence?: string]> = [
  ["zips?|zipper(?:s|ed)?|zipped", "zips?|zipper(?:s|ed)?|zipped"],
  ["drawstrings?"], ["elastic(?:ated|i[sz]ed)?", "elastic(?:ated|i[sz]ed)?"],
  ["buttons|buttoned|button[\\s-]+(?:up|down|front|closure|placket|fastening|detail(?:s|ing)?|through)", "buttons?|buttoned"],
  ["buckles?|buckled", "buckles?|buckled"], ["velcro|hook[\\s-]and[\\s-]loop", "velcro|hook[\\s-]and[\\s-]loop"],
  ["snap[\\s-]+(?:closures?|buttons?|front|fasten\\w*)", "snaps?"],
  ["hook[\\s-]and[\\s-]eye"], ["lace[\\s-]up"], ["magnetic", "magnetic|magnets?"],
  ["embroider(?:y|ed)", "embroider(?:y|ed)"], [`(?<!${LIQUID}\\s+(?:\\w+\\s+)?)bead(?:ed|ing|work)(?!\\s+with\\s+${LIQUID})`, "bead(?:s|ed|ing|work)?"], ["cowrie", "cowries?"], ["sequin(?:s|ed)?", "sequin(?:s|ed)?"],
  ["(?<!\\bre[\\s-]?)lace(?![\\s-]*(?:up|jobs?|your|them|it)\\b)", "lace"], ["crochet(?:ed)?", "crochet(?:ed)?"], ["smock(?:ed|ing)", "smock(?:ed|ing)"], ["pleat(?:s|ed|ing)", "pleat(?:s|ed|ing)?"], ["ruffle(?:s|d)?", "ruffle(?:s|d)?"],
  ["fringe[ds]?", "fringe[ds]?"], ["tassel(?:s|led)?", "tassel(?:s|led)?"], ["quilted"], ["ribbed"],
  ["(?:hidden|side|deep|inner|interior|patch|zip|zipped|cargo) pockets?", "pockets?"],
  ["hand[\\s-]*made|hand[\\s-]*craft(?:ed)?", `hand[\\s-]*(?:made|craft(?:ed)?|${HAND_WORK})`],
  ...[...HAND_WORK.split("|"), "stitched", "sewn", "painted", "dyed", "beaded", "finished", "carved", "tooled", "rolled", "embroidered", "assembled", "cut", "tied", "polished"]
    .map((verb) => [`hand[\\s-]*${verb}`, `hand[\\s-]*${verb}`] as const),
  ["dovetail(?:ed)?(?:[\\s-]+joint(?:s|ed)?|[\\s-]+joinery)?", "dovetail(?:ed)?"], ["mortise[\\s-]and[\\s-]tenon"], ["(?:double|triple|twin|saddle|blind|lock)[\\s-]*stitch(?:ed|ing)", ""],
  ["welded", "welded"], ["rivet(?:s|ed)", "rivet(?:s|ed)?"], ["(?:goodyear|blake)[\\s-]+(?:welt(?:ed)?|stitch(?:ed)?)"], ["bias[\\s-]*cut"], ["cold[\\s-]*pressed"], ["small[\\s-]*batch(?:es)?", "small[\\s-]*batch(?:es)?"],
  ["slow[\\s-]*roasted"], ["fully[\\s-]*lined"], ["\\d[\\s-]*in[\\s-]*(?:1|one)"], ["adjustable (?:\\w+ )?(?:straps?|waist(?:band)?|hem|height|cuffs?|band|belt)", "adjustable"],
  ["precision[\\s-]*(?:milled|machined|cut)"], ["cnc[\\s-]*(?:milled|machined)"],
];

/** "Dishwasher-safe", alone or in a list ("microwave, freezer and dishwasher safe"), or "safe in the dishwasher". */
const careIn = (place: string): string => {
  const listed = "(?:dishwasher|microwave|oven|freezer|fridge|refrigerator|stove(?:top)?|hob|grill|broiler)";
  const next = "(?:\\s*[,/&]\\s*|\\s+)(?:(?:and|or|&)\\s+)?";
  return `${place}(?:${next}${listed}){0,4}[\\s-]*(?:safe|friendly)|safe (?:for|in|to use in) (?:the |your |use in (?:the )?)?(?:${listed}${next}(?:the )?){0,4}${place}`;
};
/** "Built to last", "stitched to actually last", "engineered to hold up". Not "made to last 40 hours", which is a figure. */
const MADE_TO_LAST = "(?:built|made|designed|engineered|crafted|constructed|stitched|sewn|meant) to (?:\\w+ )?(?:last(?!\\s+(?:up to |about |over )?\\d)|outlast|endure|survive|withstand|stand up to|hold up(?!\\s+(?:a|an|the|your)\\b))";
/** Everyday qualities a merchant can state. Those that say what a product withstands are in RESISTS. */
const DURABILITY: ReadonlyArray<readonly [pattern: string, evidence?: string]> = [
  ["(?:anti|non)[\\s-]*(?:slip|skid|stick|pill(?:ing)?|static|fade)"], ["fade[\\s-]*less"],
  [`durable|hard[\\s-]*wearing|heavy[\\s-]*duty|long[\\s-]*lasting|${MADE_TO_LAST}|sturdy|(?:robust|rugged)(?!\\s+(?:\\w+\\s+)?(?:terrain|trails?|paths?|coast\\w*|landscapes?|country|mountains?|outdoors|flavou?rs?|aroma|coffee|roast))`,
    `durab(?:le|ility)|hard[\\s-]*wearing|heavy[\\s-]*duty|long[\\s-]*lasting|${MADE_TO_LAST}|sturdy|robust|rugged`],
  ["indestructible|unbreakable|virtually unbreakable", "indestructible|unbreakable"], ["(?:lasts?|lasting) (?:for )?(?:years|decades|generations|a lifetime|forever|all day|all night|longer)"],
  ["reinforced", "reinforced|reinforcement"], ["breathab(?:le|ility)", "breathab(?:le|ility)"], ["moisture[\\s-]*wicking|sweat[\\s-]*wicking|wicks (?:away )?(?:moisture|sweat)", "wick(?:s|ing)"],
  ["quick[\\s-]*dry(?:ing)?|fast[\\s-]*drying|dries (?:quickly|fast)", "(?:quick|fast)[\\s-]*dry(?:ing)?|dries (?:quickly|fast)"], ["(?:well[\\s-]*|vacuum[\\s-]*)?insulated", "insulated|insulation"],
  ["noise[\\s-]*cancell?(?:ing|ation)", "noise[\\s-]*cancell?(?:ing|ation)"], ["shape[\\s-]*retain(?:ing)?|(?:holds|keeps|retains) its shape", "shape[\\s-]*retain\\w*|(?:hold|keep|retain)s? its shape"],
  ["machine[\\s-]*wash(?:able)?|washable", "machine[\\s-]*wash(?:able)?|washable"], ["colou?r[\\s-]*(?:fast|safe)"],
  // Everyday care on any product. "Microwave-safe" and "oven-safe" depend on the product: COOKING_CARE.
  ...["dishwasher", "freezer"].map(careIn).map((said) => [said, said] as const),
  ["wireless(?:ly)?", "wireless(?:ly)?|bluetooth"], ["cordless"], ["rechargeable", "rechargeable|recharges?"], ["thermal", "thermal"], ["stretch(?:y|able)|(?:two|four|2|4)[\\s-]*way stretch", "stretch(?:y|able)?"],
];
/**
 * What a product withstands, in two strengths: "scratch-proof" and "wrinkle-free" say more than "scratch-resistant" and
 * "resists wrinkles". The stronger statement supports the weaker, never the other way round (claims.ts).
 */
export const RESISTS = claim(
  `(?<what>${QUALITIES})[\\s-]*(?:(?<full>proof(?:ed|ing)?|free)|resist(?:ant|ance)|repell[ea]nt)|(?<what2>${WATER})[\\s-]*(?:(?<full2>proof(?:ed|ing)?|tight)|resist(?:ant|ance)|repell[ea]nt)`
  + `|(?:resist(?:s|ant to)?|repels?) (?<what3>${QUALITIES}|${WATER})(?:s|es|ing)?|(?<never>never|won't|will not|doesn't|does not|can't|cannot|no dey) (?<what4>${QUALITIES})(?:s|es)?`,
);
/**
 * Known Shopify categories in which a water word is an ingress rating, not a quality of the material: electronics, and
 * watches, which sit under "Apparel & Accessories > Jewelry". A product whose category is unknown gets this reading too (D8).
 */
export const WATER_IS_A_RATING = /^(?:Electronics|Cameras & Optics)\b|^Apparel & Accessories > Jewelry\b|\b(?:Watch|Smart|Protective|Electronic|Heated|Lighting)/i;
/**
 * The same statement told as a use: "goes straight from microwave to hand", "pop it in the oven", "reheat your coffee in the
 * microwave". What goes in must be the product: unnamed, "it", or a vessel. "Bread straight from the oven" is about bread.
 */
const usedIn = (place: string): string => {
  const vessel = "(?:mug|cup|bowl|plate|dish|pan|pot|jar|container|bottle|skillet|casserole|lid)s?";
  const inside = `(?:(?:straight|right|directly|safely|back|easily)\\s+)*(?:in|into|inside|from|out of|through|to)\\s+(?:the\\s+|your\\s+|a\\s+|any\\s+)?${place}`;
  return `(?:put|pop|slide|stick|place|take|pull|lift|move|use|set|toss)(?:s|ting|ping|ing)?\\s+(?:(?:it|this|these|them|this one|(?:the|your|this|that) ${vessel})\\s+)?${inside}`
    + `|(?:it|this|that|which|one|these|they|and|${vessel})\\s+(?:(?:can|also|just|even|simply|then)\\s+)*go(?:es)?\\s+${inside}`
    + `|(?:re)?(?:heat|warm)(?:s|ed|ing)?(?:\\s+(?!in\\b)[\\w'-]+){0,3}\\s+in\\s+(?:the\\s+|your\\s+)?${place}`
    + `|from\\s+(?:the\\s+|your\\s+)?${place}\\s+(?:(?:and\\s+)?(?:straight|right)\\s+)?to\\s+(?:the\\s+|your\\s+|a\\s+)?[\\p{L}]+|${place}[\\s-]to[\\s-](?:table(?:top)?|hands?|plate|counter|desk|fridge|freezer)`
    + `|from\\s+(?:the\\s+)?[\\p{L}]+\\s+(?:straight\\s+)?to\\s+(?:the\\s+|your\\s+)?${place}`
    + `|(?:handles?|survives?|loves?|ready for|made for|built for|at home in)\\s+(?:the\\s+|your\\s+)?${place}|${place}[\\s-]*ready`
    + (place === "microwave" ? "|microwave\\s+(?:it|this|them|your)" : "");
};
/**
 * "Microwave-safe" and "oven-safe" (owner decision 2026-12-27): care statements on what food is cooked, stored or served in,
 * and nowhere else. A kitchen appliance, a tool, an unknown category and one no closer than "Kitchen & Dining" keep D8's
 * safety reading, and so does anything the merchant describes as electrical, whatever its category.
 */
export const COOKING_CARE: ReadonlyArray<{ said: RegExp; used: RegExp; ofThePlace: RegExp }> = (["microwave", "oven"] as const).map((place) => ({
  said: claim(place === "microwave" ? `${careIn(place)}|microwav(?:e)?able` : careIn(place)),
  used: claim(usedIn(place)),
  // A microwave cover, an oven tray or the oven itself: the place is what the product is about, not something it survives.
  ofThePlace: new RegExp(`\\b${place}s?\\b(?![\\s-]*(?:and\\b|&|safe|friendly|proof))`, "i"),
}));
export const FOOD_IS_HEATED_IN_IT = /^Home & Garden > Kitchen & Dining > (?:Cookware & Bakeware|Tableware|Food Storage)(?: >|$)/i;
export const IS_ELECTRICAL = claim(
  "(?<!\\bgas(?:[\\s,/&]+(?:and|or))?[\\s,/&]+)electric(?:al)?(?![\\s,/&]+(?:(?:and|or) )?(?:gas|ceramic|induction|hobs?|stoves?|stovetops?|cook(?:er|top)s?|ovens?|ranges?|burners?)(?![\\p{L}]))"
  + "|cordless|rechargeable|batter(?:y|ies)|plug[\\s-]*in|mains[\\s-]*powered|usb(?:-?[abc])?|\\d+ ?(?:w|watts?|v|volts?|mah)|heating element",
);
/** Shopify categories in which "holds 20 kg" describes storage. Anywhere else, unknown included, it is a load rating. */
export const LOAD_IS_A_CAPACITY = /^(?:Luggage & Bags|Office Supplies)(?: >|$)|\b(?:Household Storage|Storage & Organization)\b/i;
/**
 * "Each jar holds 200 g of scented soy wax": before the figure, a container that is sold with something in it; after it, what
 * that is. A thing that is itself loaded by the customer (a shelf, a basket, a bag) is not one.
 */
export const SOLD_FILLED = /\b(?:jar|tin|tub|tube|sachet|packet|pouch|bottle|canister|carton|vial|candle)s?\s+(?:(?:that|which)\s+)?(?:holds?|holding)\s*$/i;
export const FILLED_WITH = new RegExp(
  "^\\s+of\\s+(?:(?!(?:and|or|with|for|in|on|to|that|which|from)\\b)[\\p{L}'-]+\\s+){0,4}?(?<contents>[\\p{L}'-]+)(?=\\s*(?:$|[.,;:!?)-]|(?:and|or|with|for|in|on|to|that|which|from|per|inside)\\b))", "iu",
);

// ── Named things ─────────────────────────────────────────────────────────────────────────────────────────────────────

const DEVICES = "iphones?|ipads?|ipods?|macbooks?|imacs?|airpods?|apple watch(?:es)?|androids?|samsung|galaxy|pixel|huawei|xiaomi|oneplus|macos|ios|usb(?:-?[abc])?|bluetooth|magsafe|qi|wi-?fi|hdmi|thunderbolt|alexa|google home|homekit|siri|nespresso|keurig|dyson|kitchenaid|gopro|kindle|playstation|ps[45]|xbox|nintendo(?: switch)?|tesla|toyota|honda|ford|bmw|lego|vesa|zigbee|chromebooks?";
const VERSION = "(?:\\d+(?!(?:st|nd|rd|th))\\w*|pro|max|plus|mini|ultra|air|se|series|gen|classic|[a-z]\\d+)";
const NAME = `(?:${DEVICES})(?:[\\s-]+${VERSION}(?![\\p{L}\\p{N}]))*(?: \\(?\\d(?:st|nd|rd|th) gen(?:eration)?\\)?)?`;
const VAGUE = "(?:all|any|most|every|other|many|various|standard|universal)\\s+(?:\\w+\\s+){0,2}(?:devices?|phones?|laptops?|tablets?|machines?|cars?|vehicles?|models?|brands?|systems?|sizes?|apps?|chargers?|consoles?|headphones?)";
/** "Reach for your AirPods", "digging through a bag for AirPods": what someone looks for, not what the product fits. */
const LOOKING = "(?<!\\b(?:reach(?:es|ed|ing)?|fumbl(?:e|es|ed|ing)|dig(?:s|ging)?|search(?:es|ed|ing)?|hunt(?:s|ed|ing)?|rummag(?:e|es|ed|ing)|looking)\\s+(?:[\\w']+\\s+){0,4})";
/** `named` is what the product is said to work with; without it the claim names nothing and is refused. */
export const COMPATIBILITY_CLAIM = claim(
  `(?:fits?|works? with|made for|designed for|built for|for use with|connects? (?:to|with)|pairs? with|syncs? with|charges?|${LOOKING}for)\\s+(?:your |the |an? )?(?:apple |google |samsung |sony )?(?<named>${NAME})`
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
const MADE = "(?:hand[\\s-]?)?(?:made|manufactured|crafted|produced|built|constructed|sewn|woven|knitted|knit|assembled|fabricated|cut and sewn|cut|milled|tanned|poured|brewed|roasted|distilled|bottled"
  + "|thrown|blown|carved|cast|forged|mou?lded|stitched|tailored|spun|loomed|turned|rolled|fired|hammered|crocheted|braided|welded|pressed|baked)";
/** Work on a product that may have been made elsewhere: "finished in Italy" is never "made in Italy". */
const FINISHED = "(?:hand[\\s-]?)?(?:finished|dyed|painted|printed|embroidered|glazed|polished|engraved|decorated|beaded)";
const GROWN = "(?:grown|sourced|harvested|imported|farmed|picked)";
export const ORIGIN_VERBS = { made: MADE, grown: new RegExp(`^${GROWN}$`, "i"), finished: new RegExp(`^${FINISHED}$`, "i") };
/** Between the verb and "in": "proudly", "by hand", "by artisans", "to order". Never a new thought: "by hand for evenings in". */
export const ORIGIN_MANNER = "(?:\\s+(?:\\w+ly|to order|right here|by(?:\\s+(?!(?:for|to|and|or|with|of|from|on|at|in|that|who|which)\\b)[\\p{L}'\u2019-]+){1,4}))?";
const WORKPLACE = "(?:studio|workshop|factor(?:y|ies)|mill|atelier|kiln|foundr(?:y|ies)|potter(?:y|ies)|tanner(?:y|ies)|forge|kitchen|baker(?:y|ies)|roaster(?:y|ies)|brewer(?:y|ies)|distiller(?:y|ies)|farm)s?";
const AREA = "(?:heart|hills|highlands|foothills|mountains|valleys?|villages?|towns?|city|streets|outskirts|region|north|south|east|west|coast)";
/** Before the place: "the", "the heart of", "a small workshop in". */
export const ORIGIN_WHERE = `(?:(?:the|a|an|our|their|one)\\s+(?:[\\p{L}-]+\\s+){0,3}?(?:${AREA}\\s+of|(?:${WORKPLACE}|village|town)\\s+(?:in|near|outside))\\s+)?(?:the\\s+)?`;
/**
 * Origin. `verb` and `place` are compared apart, so "designed in London" never supports "made in London". A place that is not
 * listed here is read by placeNamed(), below.
 */
export const ORIGIN_CLAIM = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?<verb>${MADE}|${FINISHED}|${GROWN}|designed)${ORIGIN_MANNER}\\s+(?:in|from)\\s+${ORIGIN_WHERE}(?<place>${COUNTRIES}|${CITIES})`
  + `|(?<people>${Object.keys(PEOPLE_OF).join("|")})[\\s-]+(?<verb2>made|crafted|designed|built|sourced|grown|leather|linen|wool|cotton|silk|denim|lace|marble|oak|steel|coffee|craftsmanship|craft|fabric|textiles?)`
  + `|(?<local>(?:locally|domestically|ethically and locally)[\\s-]+(?:made|sourced|produced|crafted|grown)|(?:made|produced|sourced|crafted) locally|country of origin))(?![\\p{L}\\p{N}])`,
  "giu",
);
/** "Hand-thrown in ...": a verb of making and "in". What follows decides whether it states an origin. */
export const ORIGIN_IN = new RegExp(`(?<![\\p{L}\\p{N}])(?<verb>${MADE}|${FINISHED}|${GROWN})${ORIGIN_MANNER}\\s+in\\s+${ORIGIN_WHERE}(?=(?<after>\\p{L}[^.,;:!?()\\n]*))`, "giu");

const COLOURS = "black|white|gr[ae]y|red|blue|green|yellow|orange|purple|violet|pink|brown|beige|cream|ivory|navy|indigo|teal|turquoise|burgundy|maroon|crimson|scarlet|olive|khaki|tan|mustard|ochre|rust|coral|lavender|taupe|colou?rs?";
const SUBSTANCE = `${listed}|${inContext}|${COLOURS}`;
/**
 * Words that "in" can open besides a place, which a title-case headline writes with a capital too: "Made in Small Batches".
 * Many are also part of a place's name ("Black Forest", "High Wycombe"), so one of them alone decides nothing: placeNamed().
 */
const FORMS = [
  // In what form, manner or time.
  "batch(?:es)?|bulk|days?|details?|editions?|go|halves|hours?|layers?|lots?|minutes?|months?|numbers?|order|pairs?|parts?|pieces?|quantit(?:y|ies)|rows?|runs?|season|sections?|sets?|shapes?|sitting|sizes?|stages?|steps?|strips?|style|time|weeks?|years?",
  "always|bloom|daily|forever|today|weekly",
  // In what cloth, pattern or finish.
  "blends?|burl|cables?|checks?|coats?|colou?rways?|finish(?:es)?|fits?|flannel|foil|folds?|gauge|gauze|grain|herringbone|hues?|jacquard|knits?|leaf|lines?|muslin|panels?|patina|patterns?|percale|prints?|ribs?|sateen|shades?|sheen|shine|stripes?|textures?|tones?|veneers?|weaves?",
].join("|");
const DESCRIBING = [
  SUBSTANCE, "clay|fabrics?|metals?|threads?|yarns?|paint|ink|enamel|lacquer|glaze|varnish",
  "half|several|single|one|two|three|four|five|six|seven|eight|nine|ten",
  "january|february|march|april|may|june|july|august|september|october|november|december|spring|summer|autumn|fall|winter",
  "big|bold|classic|contrast(?:ing)?|cool|custom|dark|deep|easy|extra|family|fine|fresh|front|full|gloss(?:y)?|heavy(?:weight)?|high|home|house|large|light(?:weight)?|limited|low|matte?|modern|muted|natural|neutral|original|pastel|perfect|plain|premium|pure|raw|rich|signature|simple|small|smooth|soft|solid|super|thick|thin|traditional|true|vibrant|warm|wide",
].join("|");
/** Grammar, which opens no name at all: "Made in Such Detail". */
const OPENS_NO_NAME = /^(?:an?|all|any|both|each|every|its|many|more|most|my|no|our|own|same|some|such|that|the|their|these|this|those|your|about|around|between|just|less|only|over|under)$/i;
const IS_FORM = new RegExp(`^(?:${FORMS})$`, "iu");
const IS_ORDINARY = new RegExp(`^(?:${FORMS}|${DESCRIBING})$`, "iu");
/** Before a colour or a material these make a place of it: "Cape Coral", "County Down". */
const OPENS_A_PLACE = /^(?:cape|county|fort|mount|port)$/i;
const IS_SUBSTANCE = new RegExp(`^(?:${SUBSTANCE})$`, "iu");
/** After a name, these make it a look or a material: "Oxford blue", "Oaxaca style", "Egyptian cotton". */
const MAKES_IT_A_LOOK = new RegExp(`^[\\s-]+(?:inspired|styled?|tones?|hues?|shades?|${SUBSTANCE})(?![\\p{L}])`, "iu");
/** A small word ends a name in a title-case headline ("Hand-Thrown in Nakuru For Slow Mornings"), unless it joins one ("San Miguel de Allende"). */
const ENDS_A_NAME = /^(?:and|or|for|with|by|from|to|at|in|on|since|that|this|your|you|our|every|each|its|is|are|as|so|then|when|where|who|we|it|the|an?|just|only|not|no|but|using|like)$/i;
const JOINS_A_NAME = /^(?:de|del|di|da|do|la|las|los|le|el|al|of|on|upon)$/;
const IS_WORKPLACE = new RegExp(`^${WORKPLACE}$`, "i");

/**
 * Whether capitalised words name something. They do when one of them is no ordinary word: "Forest" in "Black Forest", but
 * none in "Small Batches" or "Indigo Blue". What an ordinary phrase runs on to is no name ("Small Batches Made Easy"), and a
 * colour or a material after the name makes it a look ("Oxford Blue").
 */
function isName(words: readonly string[]): boolean {
  const own = words.findIndex((word) => !IS_ORDINARY.test(word) && !JOINS_A_NAME.test(word));
  if (own < 0 || OPENS_NO_NAME.test(words[0]) || words.slice(1, own).some((word) => IS_FORM.test(word))) return false;
  return OPENS_A_PLACE.test(words[0]) || !words.slice(own + 1).some((word) => IS_SUBSTANCE.test(word));
}

/**
 * The place a verb of making names, however little known: a proper name straight after "in", or one before a workplace ("our
 * Nakuru studio"). Null when "in" opens something else: a material, a colour, a form or a time. No list of places is needed,
 * only the kinds of word that are not one. A name is told by its capital, so a place written in lower case is not found.
 */
export function placeNamed(after: string): string | null {
  const own = /^(?:our|their|an?)\s+/i.exec(after)?.[0] ?? "";
  const words = after.slice(own.length).split(/\s+/, 6);
  const name: string[] = [];
  for (const word of words) {
    const capital = /^\p{Lu}[\p{L}'\u2019-]*$/u.test(word) && !ENDS_A_NAME.test(word) && !IS_WORKPLACE.test(word);
    if (!capital && !(name.length && JOINS_A_NAME.test(word))) break;
    name.push(word);
  }
  while (name.length && JOINS_A_NAME.test(name.at(-1)!)) name.pop();
  if (!name.length || !isName(name) || /-(?:inspired|styled?)$/i.test(name.at(-1)!)) return null;
  if (own && !IS_WORKPLACE.test(words[name.length] ?? "")) return null;
  const place = name.join(" ");
  return MAKES_IT_A_LOOK.test(after.slice(own.length + place.length)) ? null : place;
}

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
/** An amount standing alone. "5 pounds" may be a weight, so it is left to the rules for figures. */
const AMOUNT = `(?:${MONEY_SIGN} ?${FIGURE}|${FIGURE} ?(?:${MONEY_SIGN}|dollars?|euros?|naira))`;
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
  "(?:next|same|two|2)[\\s-]*day (?:shipping|delivery|dispatch)", "(?:fast|express|priority|worldwide|nationwide|international|quick|rapid|discreet) (?:shipping|delivery|dispatch)", "ships (?:today|tomorrow|same day|next day|immediately|worldwide|internationally)", "(?:in[\\s-]*store|curbside|store) pick[\\s-]*up", "cash on delivery|pay(?:ment)? on delivery|pay (?:later|in \\d)",
  `(?:ships?|delivers?|shipping|delivery) (?:to|across|throughout|within|anywhere in) (?:${COUNTRIES}|${CITIES})`,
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
  + "|(?:improv(?:es?|ing)|boost(?:s|ing)?|build(?:s|ing)?|develop(?:s|ing)?|sharpen(?:s|ing)?|strengthen(?:s|ing)?|promot(?:es?|ing)|support(?:s|ing)?|enhanc(?:es?|ing)|restor(?:es?|ing)|aid(?:s|ing)?|help(?:s|ing)?(?: with| you)?)\\s+(?:your\\s+|better\\s+|healthy\\s+|deeper\\s+)?(?:sleep|circulation|digestion|posture|focus|concentration|immunity|mood|memory|recovery|fertility|libido|hair growth|collagen|gut|joints?|skin health|heart health|brain|hormones?|energy levels)"
  + "|(?:doctor|physician|dentist|vet|p(?:a)?ediatrician|chiropractor|physio(?:therapist)?|pharmacist)[\\s-]*(?:recommended|approved|formulated|developed|designed|endorsed)",
);
const CERTIFICATION = claim(
  "certif(?:ied|ication|ications|icates?)(?:[\\s-]+\\w+)?|(?:\\w+[\\s-]+)?(?<!client |award )accredited|ce[\\s-]*(?:mark(?:ed|ing)?|certified|approved)|fda(?:[\\s-]*(?:approved|cleared|registered|compliant))?|(?:dermatologist|dermatologically|ophthalmologist|gyn(?:a)?ecologist|laboratory|lab|independently|third[\\s-]*party)[\\s-]*(?:tested|approved|recommended|verified|proven)"
  + "|gots|oeko[\\s-]*tex(?:[\\s-]*standard)?(?: \\d+)?|fsc|b[\\s-]*corp|energy star|leed|usda(?: \\w+)?|nsf|rohs|reach compliant|iso ?\\d{3,5}(?:[:-]\\d+)?|(?:en|astm|bs|ansi|iec|ukca)[\\s-]*[a-z]?\\d{2,6}(?:[:.-]\\d+)*|gmp|kosher|halal|non[\\s-]*gmo|(?:meets|exceeds|complies with|compliant with|conforms to)(?: \\w+){0,4} (?:standards?|regulations?|requirements?)"
  + "|(?<!time[\\s-]*)(?<!road[\\s-]*)(?:rigorously |thoroughly |fully |safety |quality |stress |wear )?tested(?! by time)|(?<!pre)(?:\\w+[\\s-]+)?approved"
  + "|lab(?:oratory)?[\\s-]*(?:tests?|testing|results?|reports?)|(?:independent|third[\\s-]*party|safety|quality|stress)[\\s-]*(?:tests?|testing)|pass(?:ed|es) (?:\\w+ ){0,3}tests?(?! of time)",
);
/** Testing told as a story, in text customers read: "pushed through cold-weather testing". Not "put it to the test", which asks the reader. */
const TESTING = claim(
  "(?:field|trail|road|track|wear|user|athlete|product|performance|endurance|extreme|real[\\s-]*world|(?:cold|hot|wet|all)[\\s-]*(?:weather|conditions?))[\\s-]+(?:tests?|testing|trials?)"
  + "|(?:through|in|during|after|under|surviv(?:es?|ed)|pass(?:es|ed)|by|of|from|with) (?:[\\w-]+\\s+){0,4}testing(?!\\s+(?:the|your|it|its|them|a|an|how|what|whether|my|our|out|times?)\\b)"
  + "|(?:been|was|were|and) put through (?:its|their) paces",
);
const ENVIRONMENTAL = claim(
  "eco(?:[\\s-]*(?:friendly|conscious|logical|logically))?|environment(?:ally)?[\\s-]*(?:friendly|conscious|responsible|safe)|sustainab(?:le|ly|ility)|vegan|cruelty[\\s-]*free|not tested on animals|recycl(?:able|ed)|up[\\s-]*cycled|biodegradable|compostable|fair[\\s-]*trade"
  + "|(?<!certified[\\s-]*)organic(?:ally)?(?![\\s-]*(?:shapes?|forms?|curves?|lines?|silhouettes?|textures?|flow|movement|feel|look|traffic|reach|growth|search|social|discovery|prestige)\\b)|carbon[\\s-]*(?:neutral|negative|offset|free)|climate[\\s-]*(?:neutral|positive|friendly)|net[\\s-]*zero|zero[\\s-]*waste|plastic[\\s-]*free|low[\\s-]*impact"
  + "|(?:ethical(?:ly)?|responsibl[ey]|consciously|humanely)[\\s-]*(?:made|sourced|produced|manufactured|manufacturing|crafted|sourcing|production|traded|farmed|raised)?|(?:better|good|kind(?:er)?) (?:for|to) the (?:planet|earth|environment)|all[\\s-]*natural|100 ?% natural|plant[\\s-]*based|renewable|living wage",
);
const DEMAND = claim(
  "best[\\s-]*sell(?:er|ers|ing)|(?:top|fastest|hot)[\\s-]*sell(?:er|ers|ing)|sell(?:s|ing)?(?: out)? (?:out|fast|quickly)|(?:keeps?|always|nearly|almost|already) (?:selling|sold) out|sold out|going fast|(?:in )?(?:high|huge|popular|overwhelming) demand|in[\\s-]*demand|by popular (?:demand|request)"
  + "|(?:loved|adored|trusted|chosen|worn|used|recommended|raved about|approved) by (?:\\w+[\\s-]+){0,3}(?:thousands|millions|hundreds|customers|women|men|people|everyone|experts|professionals|celebrities|influencers|stylists|athletes|editors|chefs)|(?:thousands|millions|hundreds) of (?:\\w+[\\s-]+){0,2}(?:customers|buyers|women|men|people|reviews|fans|homes|orders)"
  + "|customers? (?:say|love|rave|adore|swear|keep coming back|agree|can't)|everyone(?:'s| is)? (?:talking|asking|wearing|buying|adding|obsessed)|(?:rave|glowing|five[\\s-]*star|5[\\s-]*star) reviews?|(?:five|5|4\\.\\d)[\\s-]*stars?|\\d[\\d,.]*\\+? (?:reviews?|happy customers|customers|sold)|(?:fan|crowd|cult|customer|staff|editor(?:'s|s)?)[\\s-]*(?:favou?rites?|picks?|classic)|most[\\s-]*(?:loved|wanted|wished|popular|gifted)|(?:as )?seen (?:on|in) (?:tv|tiktok|vogue|instagram|\\w+ magazine)|as featured in|gone viral|viral|trending|sell-out"
  + "|join (?:over |more than )?\\d[\\d,.]*\\+?(?: \\w+)?|only (?:\\d+|a few|a handful)(?: \\w+){0,2} (?:left|remaining|available|made)|(?:few|limited)[\\s-]*(?:left|remaining|stock|quantit(?:y|ies)|supply|supplies|availability|run|edition|batch(?:es)?|release|numbers?|inventory|drop)|(?:while|until) (?:stocks?|supplies|they) lasts?|(?:almost|nearly) gone|won't last|don't miss(?: out)?|hurry|act (?:fast|now|quickly)|before (?:it's|they're|it is) gone|last (?:chance|few|pieces|units)|running (?:low|out)|(?:final|ending) (?:stock|hours|days)|back in stock|once (?:it's|they're) gone",
);
/**
 * What other people choose, trust or did with the product, in text customers read: "the size people reach for again and
 * again", "athletes have pushed this headlamp". The people must be others and the thing theirs to choose: "the tee you reach
 * for" speaks to the reader, and "most people reach for three products" says nothing of this one.
 */
const OTHERS = "(?:(?:real|pro|professional|serious|elite|top|most|many|countless|other|first-time|repeat|loyal|discerning)\\s+)*(?:people|everyone|everybody|customers?|buyers?|shoppers?|owners|fans|women|men|parents|mums|moms|dads|athletes?|pros|professionals|experts|riders|runners|climbers|skiers|snowboarders|hikers|cyclists|campers|travell?ers|chefs|cooks|bakers|baristas|stylists|designers|editors)";
const CHOOSE = "(?:trust(?:s|ed)?|love[sd]?|adore[sd]?|chooses?|chose|pick(?:s|ed)?|prefer(?:s|red)?|recommend(?:s|ed)?|swears? by|rel(?:y|ies|ied) on|depends? on|reach(?:es|ed)? for|turn(?:s|ed)? to|ask(?:s|ed)? (?:for|about)|(?:comes?|came|go|goes|went) back (?:to|for)|keeps? (?:reaching for|coming back(?: to| for)?|choosing|picking|buying|asking (?:for|about)|returning to))";
/** People whose use of a product recommends it. Of anyone else, "people wear it loose" only says how. */
const PROFESSIONALS = "(?:(?:real|pro|professional|serious|elite|top|most|many)\\s+)*(?:athletes?|pros|professionals|experts|riders|runners|climbers|skiers|snowboarders|hikers|cyclists|chefs|cooks|bakers|baristas|stylists|designers)";
const CHOSEN_BY_OTHERS = claim(
  `(?:(?:the|a|an|one)\\s+(?:[\\p{L}\\p{N}'-]+\\s+){1,4}?(?:(?:that|which)\\s+)?|(?:that|which)\\s+|(?<=^|[.!?]\\s+)(?!(?:some|most|many|few|other|when|if|let|until|once|before|after|as|and|so|because|while|what|how|where)\\b)[\\p{L}-]+\\s+)${OTHERS}\\s+(?:(?:actually|always|really|still|already|all|just|now)\\s+)*${CHOOSE}(?=\\s*(?:$|[.,;:!?)"-])|\\s+(?:again|first|when|for|to|every|most|over|after|before|on|in|at|without|year|day|because|and|it|this|these|them|time)(?![\\p{L}]))`
  + `|(?<!\\b(?:when|if|let|until|once|before|after|as)\\s+)${OTHERS}\\s+(?:(?:actually|always|really|still|already|all|just|now)\\s+)*(?:${CHOOSE}|(?:have|has|had)\\s+(?:already\\s+)?(?:pushed|worn|used|taken|tried|carried|put)|pushed|took|tried)\\s+(?:it|this|these|them|ours)`
  + `|(?<!\\b(?:when|if|let|until|once|before|after|as)\\s+)${PROFESSIONALS}\\s+(?:(?:actually|always|really|still|already|all|just|now)\\s+)*(?:wear|use|carry)\\s+(?:it|this|these|them|ours)`
  + `|(?:the|a|an|one)\\s+(?:[\\p{L}\\p{N}'-]+\\s+){1,4}?(?:(?:that|which)\\s+)?they\\s+(?:(?:actually|always|really|still|already|all|just|now)\\s+)*${CHOOSE}(?=\\s*(?:$|[.,;:!?)"-])|\\s+(?:again|first|when|to|every|most|over|after|before|because|and)(?![\\p{L}]))`
  + "|keeps? (?:getting|being) (?:chosen|picked|asked for|asked about|recommended|reached for)|(?:chosen|picked|preferred|reached for) (?:over|ahead of|above) (?:every|any|all|the)(?: other)?",
);
const PRICE = claim(`(?:(?:only|just|now|from|for|under|below|at|was|were|starting at|priced at)\\s+)?${AMOUNT}|(?:lowest|best|unbeatable|cheapest|incredible|wholesale|factory) prices?|cheapest|price match(?:ed|ing)?`);

/** Scanned in this order. A phrase inside a stricter claim that is refused outright is reported once, as the stricter. */
export const DETECTORS: readonly ClaimDetector[] = Object.freeze([
  ...Object.values(SAFETY_GROUPS).map((pattern) => ({ category: "safety" as const, pattern })),
  { category: "health", pattern: HEALTH_CLAIM },
  { category: "certification", pattern: CERTIFICATION },
  { category: "certification", pattern: TESTING, customerCopyOnly: true },
  { category: "environmental", pattern: ENVIRONMENTAL },
  { category: "demand", pattern: DEMAND },
  { category: "demand", pattern: CHOSEN_BY_OTHERS, customerCopyOnly: true },
  { category: "safety", pattern: SAFETY_WORDS },
  { category: "unclassified", pattern: SUPERLATIVES },
  { category: "unclassified", pattern: claim("(?:scientifically |clinically )?proven(?! seller)|science[\\s-]*backed|backed by science|scientific(?:ally)?|stud(?:y|ies) (?:shows?|prove[sd]?)|research (?:shows?|proves?)|statistically|fits (?:every|all|any) (?:body|bodies)|works for everyone|(?:flatters|made for) (?:every|all) (?:body|bodies)") },
  { category: "statement", pattern: claim("one size fits (?:all|most)") },
  { category: "price", pattern: PRICE, customerCopyOnly: true, bare: true },
  // Nor may the writer's note or a visual direction repeat a price or a planning figure.
  { category: "price", pattern: claim(AMOUNT), bare: true },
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
 * What a sentence says about something worn or used with the product: "pair it with a leather belt", "over a linen shirt", "as easily with denim".
 * It describes that thing, not the product, so its material, construction, size or quality is no claim here.
 */
export const STYLED_WITH = /\b(?:pair(?:s|ed|ing)?|wear|worn|goes|match(?:es|ed)?|styl(?:e|es|ed|ing)|team(?:s|ed)?|layer(?:s|ed)?|tuck(?:s|ed)?)\b[^.,;:!?\n]{0,30}?\b(?:with|over|under|into|alongside|beside)\s+(?!(?:its|this|the same)\b)[^.,;:!?\n]*|\b(?:at home|at ease|as (?:easily|well|happily|comfortably|good))\s+with\s+[^.,;:!?\n]*/gi;
/**
 * A sentence about the alternatives ("Most bags are overdesigned with zippers"), up to where it turns to the product, and what
 * a contrast sets against it ("contrasted with someone struggling to buckle a stiffer shoe").
 */
export const ABOUT_OTHERS = /(?:(?<=^|[.!?;:\n]\s*)(?:Most|Many|Some|Other|Ordinary|Typical|Regular|Conventional|Cheap)\s+(?!of\b|(?:days?|mornings?|nights?|evenings?|weekends?|weeks?|seasons?|times?|moments?|linen|cotton|leather|silk|wool)\b)|\b(?:contrast(?:ed|ing|s)?|compar(?:ed|ing)|as opposed|versus|vs\.?)\s+(?:(?:with|to|against)\s+)?(?!(?:the|this|our|its)\b))[^.;!?\n]*?(?=[.;!?\n]|,?\s+(?:but|yet|while|whereas|this|these|ours?|its?|it's|here)\b|\s-\s|$)/gi;
/** Things a visual direction puts beside the product: "a clean velvet tray", "a backpack side pocket". */
export const PROP = "(?:trays?|box(?:es)?|cases?|pouch(?:es)?|bags?|backpacks?|rucksacks?|totes?|suitcases?|purses?|wallets?|baskets?|bowls?|plates?|cups?|mugs?|glass(?:es)?|jars?|vases?|napkins?|blankets?|throws?|pillows?|cushions?|towels?|coats?|jackets?|blazers?|cardigans?|jumpers?|sweaters?|shirts?|t-?shirts?|tees?|jeans|trousers|pants|skirts?|dress(?:es)?|scar(?:f|ves)|belts?|hats?|gloves?|boots?|shoes?|sneakers?|trainers?|socks?|sandals?|chairs?|tables?|benches|bench|sofas?|rugs?|curtains?|cloths?|boards?|walls?|floors?|doors?|cars?|seats?)";
/** Words for how a thing was made. In an ad they are said of the product, never of what stands beside it. */
export const HOW_IT_IS_MADE = /\bhand[\s-]*\p{L}|batch|stitch|weld|rivet|dovetail|tenon|pressed|roasted|milled|machined|\bcut\b/iu;
export const STYLED_CATEGORIES: readonly ClaimCategory[] = ["materials", "construction", "durability", "dimensions"];

/**
 * What the model is told, so that a brief rarely needs a correction. The code decides: this text only states the rules
 * above, and changes with them. Used by the copy, targeting, hooks and correction prompts.
 */
export const CLAIM_GUIDANCE = `The merchant is your source for this product. Use what they tell you with confidence: the title, the Shopify description, the catalogue claims, the options and their notes for this brief. You do not need outside proof of an ordinary statement: "scratch-resistant", "handmade", "solid oak" or "500 ml" is yours to use when the merchant says it. These are the merchant's own statements, so never write that anything is verified, certified, tested or guaranteed.
Paraphrase freely, and stay faithful. Code compares every field you write with what the merchant said:
- Add no fact they did not give: no material, feature, size, figure, use or result. "In half the time" is a result, and "where others fail" is a comparison.
- Add no quality either. "Built to last", "durable", "sturdy", "holds its shape", "reinforced" and "breathable" are facts too, and a good material does not make them true. Write them only when the merchant does. To praise a material, name it and say how it looks or what using it is like.
- Make nothing stronger. "Scratch-resistant" is not "scratch-proof", "oak" is not "solid oak", and "linen blend" is not "linen". Do not add "100%", "pure" or "solid".
- Give a figure exactly, with its unit. Never contradict what they said.
- Write the product's title and the brand's name exactly as given.
Some statements stay out even when the merchant makes them, because an advertising rule or a missing document stands in the way:
- safety, health and any effect on a body, a mood or a child's development ("builds concentration"), certification or testing, and the environment or ethics ("organic", "vegan" and "recycled" included). "Food-safe", "BPA-free" and "non-toxic" are safety. Never say who tested, tried or used the product, or what it went through. Care is not safety: "dishwasher-safe" and "freezer-safe" are yours when the merchant says them, and so are "microwave-safe" and "oven-safe" on cookware, tableware and food storage, never on an appliance;
- demand, popularity, scarcity and customer opinion: nothing about what people, customers or professionals choose, trust, wear or reach for, however it is told. "The candle they reach for", "why athletes wear it" and "keeps getting chosen" all say it. Speak to the reader instead;
- prices and other amounts of money.
Leave such a statement out altogether. Do not say it in other words: "straight from microwave to hand" is still microwave-safe, and "pushed through cold-weather trials" is still tested.
State where it is made, a figure for performance, a patent or an award only when the Shopify title, description or catalogue claims give it, with the place, the figure and unit, the patent number, or the awarding body and year. For these the notes are not enough.
State a discount only when it is listed for you as an offer you may state, with exactly that value. Never add a code, a deadline or a condition. Do not state store policies: no returns, shipping, warranty or guarantee terms.
The tags, the category and the picture are not statements: write no fact from them alone. In a visual direction, describe the action, light and framing.
When the merchant says little, write about the moment of use, the look or the feeling. Do not fill the gap with facts.`;
