import { describe, expect, it } from "vitest";
import { CLAIM_CATEGORIES, CREATIVE_RULES_VERSION, SAFETY_GROUPS, STYLED_CATEGORIES, type ClaimCategory } from "./claim-rules";
import { checkClaims, claimMessage, claimRuleIds, copyClaimTexts, hookClaimTexts, isKeepable, mayKeep, refusal, type KeepReason, neutralTitle, restrictedTitleWords, withNeutralTitle, type ClaimEvidence, type ClaimSurface } from "./claims";

/** One product's sources: a description, metafields as [key, value], notes, the title, and current offers and policies. */
function evidence(description = "", over: Partial<Omit<ClaimEvidence, "merchant">> & { fields?: [string, string][]; notes?: string } = {}): ClaimEvidence {
  const { fields = [], notes, title = "Harbour Piece", ...rest } = over;
  return {
    title,
    category: "Home & Garden > Kitchen & Dining",
    merchant: [
      { id: "description", source: "catalogue", key: null, text: description },
      ...fields.map(([key, text]) => ({ id: `metafield:${key}`, source: "catalogue" as const, key, text })),
      ...(notes ? [{ id: "merchant_notes", source: "notes" as const, key: null, text: notes }] : []),
      { id: "title", source: "title", key: null, text: title },
    ],
    offers: { facts: [], unavailable: null },
    policies: { facts: [], unavailable: null },
    ...rest,
  };
}
const check = (text: string, proof: ClaimEvidence = evidence(), surface: ClaimSurface = "primary_text") => checkClaims([{ surface, text }], proof);
const refused = (text: string, proof?: ClaimEvidence, surface?: ClaimSurface) => check(text, proof, surface).unsupported.map((c) => c.category);
const policy = (text: string, type = "REFUND_POLICY") => evidence("", { policies: { facts: [{ id: `policy:${type}`, type, text }], unavailable: null } });
const offer = (...facts: ClaimEvidence["offers"]["facts"]) => evidence("", { offers: { facts, unavailable: null } });
const TWENTY = { id: "discount:1", value: { kind: "percentage" as const, percent: 20 }, valid_until: "2027-01-10T00:00:00.000Z" };
const FIVE_POUNDS = { id: "discount:2", value: { kind: "amount" as const, amount: 5, currency: "GBP" }, valid_until: "2027-01-08T00:00:00.000Z" };

/** Every category that the merchant's own words can support: [copy, a source that states it, one that does not, one that denies it]. */
const SUPPORTABLE: Array<[ClaimCategory, string, string, string, string]> = [
  ["materials", "Cut from 100% linen.", "Woven in 100% linen.", "Woven in 55% linen and 45% cotton.", "This is not 100% linen."],
  ["materials", "A board in solid oak.", "Solid oak, oiled by hand.", "Oak veneer on board.", "Not solid oak."],
  ["materials", "Stainless steel all the way through.", "Stainless steel body.", "Painted metal body.", "Contains no stainless steel."],
  ["materials", "Soft organic shapes in leather.", "Leather upper.", "Leather-look upper.", "Made without leather."],
  ["construction", "Dovetail-jointed at every corner.", "Drawers with dovetailed joints.", "Drawers with screwed joints.", "The drawers are not dovetailed."],
  ["construction", "Hand-stitched along the edge.", "Edges are hand stitched.", "Edges are machine stitched.", "Edges are never hand stitched."],
  ["construction", "A zip closure that stays put.", "Closes with a zipper.", "Closes with a button.", "There is no zipper."],
  ["dimensions", "Thirty minutes of quiet on a 30 x 40 cm tray, 500 ml jug beside it.", "Tray 30 x 40 cm, jug 500 ml, sets in 30 minutes.", "Tray 30 x 45 cm, jug 450 ml.", "The tray is not 30 x 40 cm and the jug is not 500 ml."],
  ["model_number", "Model X200, ready to go.", "Model number: X200.", "Model number: X2000.", "Not model X200."],
  ["compatibility", "Fits iPhone 15.", "A case for iPhone 15.", "A case for iPhone 14.", "Not compatible with iPhone 15."],
  ["durability", "Scratch-resistant, day after day.", "A scratch resistant finish.", "A glossy finish.", "The finish is not scratch-resistant."],
  ["durability", "Reinforced seams.", "Seams are reinforced.", "Seams are flat.", "Seams are not reinforced."],
  ["performance", "Runs for 12 hours on one charge.", "Battery life: 12 hours.", "Battery life: 10 hours.", "Does not run 12 hours on a charge."],
  ["origin", "Made in Portugal.", "Made in Portugal by a family workshop.", "Designed in Portugal, made in China.", "Not made in Portugal."],
  ["statement", "Baking since 1987.", "A family bakery since 1987.", "A family bakery since 1978.", "Not since 1987."],
  ["patent", "Patented hinge.", "Hinge covered by US patent 9,876,543.", "A patented hinge.", "Not covered by patent 9,876,543."],
  ["award", "Award-winning design.", "Winner of the Red Dot Award 2023.", "Award-winning design.", "Not a Red Dot Award 2023 winner."],
];

/** Categories D8 restricts: the store's Shopify product data counts, a note typed for one brief does not. */
const SHOPIFY_ONLY: ClaimCategory[] = ["performance", "origin", "patent", "award"];

describe("each category accepts only the sources it is allowed (Task 6)", () => {
  it.each(SUPPORTABLE)("%s: %s", (category, copy, states, silent, denies) => {
    const good = check(copy, evidence(states));
    expect(good.unsupported).toEqual([]);
    expect(good.supported).toContainEqual(expect.objectContaining({ category, route: "catalogue", fact_ids: ["description"], source_label: "From your Shopify product data" }));
    expect(refused(copy, evidence(silent))).toContain(category);
    expect(refused(copy, evidence(denies))).toContain(category);
  });

  it.each(SUPPORTABLE)("%s, from the title and from the merchant's notes: %s", (category, copy, states) => {
    const titled = check(copy, evidence("A plain piece.", { title: states }));
    expect(titled.unsupported).toEqual([]);
    const noted = check(copy, evidence("A plain piece.", { notes: states }));
    if (SHOPIFY_ONLY.includes(category)) return expect(noted.unsupported.map((c) => c.category)).toContain(category);
    expect(noted.supported).toContainEqual(expect.objectContaining({ category, route: "notes", fact_ids: ["merchant_notes"], source_label: "From your notes for this brief" }));
  });

  it("evidence, comparison and version come from one table with a rule for every category", () => {
    expect(CREATIVE_RULES_VERSION).toBe(4);
    const routes = Object.fromEntries(Object.entries(CLAIM_CATEGORIES).map(([name, rule]) => [name, rule.routes.join()]));
    expect(routes).toEqual({
      safety: "", health: "", certification: "", environmental: "", demand: "", unclassified: "", price: "",
      offer: "discount", store_policy: "store_policy",
      patent: "catalogue,title", award: "catalogue,title", origin: "catalogue,title", performance: "catalogue,title",
      ...Object.fromEntries(["compatibility", "model_number", "dimensions", "materials", "construction", "durability", "statement"].map((name) => [name, "catalogue,notes,title"])),
    });
    expect(new Set(Object.values(CLAIM_CATEGORIES).map((rule) => rule.strictness)).size).toBe(Object.keys(routes).length);
  });
});

describe("merchant-led copy (owner decision 2026-12-26)", () => {
  const merchant = evidence("Scratch-resistant surface. Solid oak construction. Handmade. 500 ml capacity. Works with MagSafe. Water-resistant finish. Never fades.", {
    title: "Mama Nkechi's Real Wood Serving Set", brand: "Pure Silk Co", notes: "Our customers like the hand-painted rim. One size fits all.",
  });

  it.each([
    "Scratch-resistant, so it stays on the table.", "It resists scratches.", "Solid oak, from edge to edge.", "A wooden set for the long table.", "Handmade, one at a time.", "Holds 500 ml.", "Room for half a litre: 0.5 L.",
    "Works with MagSafe.", "Compatible with MagSafe.", "A hand-painted rim.", "Resists water.", "Fade-resistant colour.", "One size fits all.",
    "Mama Nkechi's Real Wood Serving Set, on your table.", "Pure Silk Co brings it to dinner.",
  ])("uses what the merchant says, in its own words: %s", (copy) => expect(check(copy, merchant).unsupported).toEqual([]));

  it.each([
    ["Scratch-proof.", "durability"], ["It never scratches.", "durability"], ["Waterproof.", "durability"], ["Stain-resistant.", "durability"],
    ["Solid walnut.", "materials"], ["100% oak.", "materials"], ["Holds 750 ml.", "dimensions"], ["Works with iPhone 15.", "compatibility"], ["Hand-carved.", "construction"],
    ["Fire-resistant.", "safety"], ["Lab-tested.", "certification"], ["Guaranteed to last.", "store_policy"], ["Only 5 left.", "demand"], ["Loved by thousands.", "demand"],
    ["Doctor recommended.", "health"], ["Lasts 3x longer.", "performance"], ["Serving since 1987.", "statement"], ["Trusted by 200 chefs.", "demand"],
  ])("adds nothing and makes nothing stronger: %s", (copy, category) => expect(refused(copy, merchant)).toContain(category));

  it("the stronger word supports the weaker one, never the other way round", () => {
    expect(refused("Wrinkle-resistant.", evidence("Wrinkle-free."))).toEqual([]);
    expect(refused("Wrinkle-free.", evidence("Wrinkle-resistant."))).toEqual(["durability"]);
    expect(refused("Oak table.", evidence("Solid oak."))).toEqual([]);
    expect(refused("Solid oak table.", evidence("An oak table."))).toEqual(["materials"]);
    expect(refused("Oak legs.", evidence("Legs in oak veneer."))).toEqual(["materials"]);
    expect(refused("Oak veneer.", evidence("Legs in oak veneer."))).toEqual([]);
  });

  it("a plain denial in the notes ends what Shopify says, and a plain statement there does not undo a denial", () => {
    const denied = evidence("Solid oak top. Dishwasher-safe.", { notes: "It is not solid oak, it is oak veneer. Not dishwasher-safe." });
    for (const text of ["A solid oak top.", "It is dishwasher-safe."]) expect(check(text, denied).unsupported[0]).toMatchObject({ reason: "contradicted" });
    expect(check("It is dishwasher-safe.", evidence("Not dishwasher-safe.", { notes: "Dishwasher-safe." })).unsupported[0]).toMatchObject({ reason: "contradicted" });
    expect(refused("A solid oak top.", evidence("Solid oak top.", { notes: "Not a flat-pack. Made for small rooms." }))).toEqual([]);
  });

  it("the more detailed source settles a disagreement, and a contradiction is named as one", () => {
    const leather = evidence("Upper in faux leather.", { title: "Leather Loafer", notes: "Real leather." });
    expect(check("Cut from leather.", leather).unsupported).toEqual([expect.objectContaining({ category: "materials", reason: "contradicted" })]);
    expect(check("Pure cotton.", evidence("60% cotton, 40% polyester.", { title: "Pure Cotton Tee" })).unsupported[0]).toMatchObject({ reason: "contradicted" });
  });

  it("the product's and the brand's exact names are never rejected for an ordinary word in them", () => {
    const named = evidence("A blend of cotton and polyester.", { title: "The Silk Touch Zip Robe", brand: "Solid Oak & Sons" });
    expect(refused("The Silk Touch Zip Robe, by Solid Oak & Sons.", named)).toEqual([]);
    expect(refused("A zip robe in solid oak.", named)).toEqual(["materials"]);
  });

  it("a restricted word in a name stays restricted, and is listed for the prompt to avoid", () => {
    const organic = evidence("A soft tee.", { title: "The Organic Cotton Tee" });
    expect(refused("The Organic Cotton Tee.", organic)).toEqual(["environmental"]);
    expect(restrictedTitleWords(organic)).toEqual(["Organic"]);
    expect(restrictedTitleWords(evidence("", { title: "Solid Oak Zip Box 500 ml" }))).toEqual([]);
  });

  it("what is worn or used with the product is not the product", () => {
    for (const copy of ["Pair it with leather sandals.", "Wear it over a linen shirt.", "Style with a silk scarf."]) expect(check(copy, evidence("A cotton dress.")).unsupported, copy).toEqual([]);
    expect(refused("Wear it with its leather belt.", evidence("A cotton dress."))).toEqual(["materials"]);
    expect(refused("Pair it with organic socks.", evidence("A cotton dress."))).toEqual(["environmental"]);
  });

  it("reads Nigerian English the same way", () => {
    const naira = evidence("Hand-sewn from Ankara. Colour no dey fade.", { title: "Owambe Wrapper" });
    for (const copy of ["Ankara, sewn by hand for Saturday owambe.", "Ready for your owambe, no stress."]) expect(check(copy, naira).unsupported, copy).toEqual([]);
    for (const [copy, category] of [["Only \u20A615,000.", "price"], ["15,000 naira.", "price"], ["Pay on delivery.", "store_policy"], ["Nationwide delivery.", "store_policy"], ["Aso oke trim.", "materials"]] as const) {
      expect(refused(copy, naira), copy).toContain(category);
    }
  });

  it("an amount of money may not reach any field, so a planning figure cannot either", () => {
    for (const surface of ["primary_text", "hook_visual_direction", "writers_note"] as const) expect(refused("Break-even is $42.50 per order.", merchant, surface), surface).toEqual(["price"]);
  });

  it("does not promise delivery to a place", () => expect(refused("Ships to Ghana.", evidence("Ships to Ghana."))).toEqual(["store_policy"]));
});

/** Approved examples and their neighbours, by group. Each is refused though the catalogue states it word for word. */
const SAFETY: Record<string, string[]> = {
  fire: ["fire-resistant", "flame-retardant", "fireproof", "self-extinguishing", "non-flammable"],
  child: ["child-safe", "baby-safe", "choke-safe", "meets toy safety standards", "childproof", "safe for toddlers"],
  protective: ["impact-rated", "cut-resistant level 5", "protective eyewear", "bulletproof", "crash-tested"],
  electrical: ["shock-proof", "overheat protection", "UL listed", "safe to charge overnight"],
  chemical: ["food-safe", "food-grade", "BPA-free", "lead-free", "non-toxic", "phthalate-free"],
  skin: ["SPF 50", "UPF 50+", "UV protection", "hypoallergenic"],
  ingress: ["IP67", "waterproof to 30 m", "water-resistant 5 ATM"],
  load: ["anti-tip", "holds 150 kg", "weight-rated"],
  vehicle: ["crash-tested", "DOT-approved", "E-marked"],
};

describe("safety claims are refused by every route", () => {
  it("covers every approved group", () => expect(Object.keys(SAFETY).sort()).toEqual(Object.keys(SAFETY_GROUPS).sort()));

  it.each(Object.entries(SAFETY).flatMap(([group, claims]) => claims.map((claim) => [group, claim] as const)))("%s: %s", (_, claim) => {
    const proof = evidence(`This product is ${claim}.`, {
      title: `${claim} piece`, fields: [["custom.safety", claim], [`custom.${claim.replace(/\W+/g, "_")}`, "true"]],
      policies: { facts: [{ id: "policy:REFUND_POLICY", type: "REFUND_POLICY", text: `Our products are ${claim}.` }], unavailable: null },
    });
    for (const surface of ["headline", "hook_on_screen_text", "hook_visual_direction", "writers_note"] as const) {
      const review = check(`It is ${claim}, simply.`, proof, surface);
      expect(review.unsupported.map((c) => [c.category, c.reason]), surface).toContainEqual(["safety", "not_available"]);
    }
  });

  it("reads safety words strictly unless a rule places them elsewhere", () => {
    for (const phrase of ["a safe choice for the nursery", "drop-proof", "tamper-proof", "rated for winter", "protective shell"]) expect(refused(`It is ${phrase}.`), phrase).toContain("safety");
    for (const phrase of ["Keep the text in the safe zone.", "A foolproof gift.", "Play it safe."]) expect(refused(phrase), phrase).toEqual([]);
    // How an everyday product is cared for is the merchant's to say, and only what they said.
    for (const place of ["Dishwasher", "Freezer"]) {
      expect(refused(`${place} safe.`, evidence(`${place}-safe.`, { category: null })), place).toEqual([]);
      expect(refused(`${place} safe.`), place).toEqual(["durability"]);
    }
  });
});

/** No route in this phase: refused though the catalogue states it. */
const NO_ROUTE: Array<[ClaimCategory, string[]]> = [
  ["health", ["relieves back pain", "clinically tested", "medical-grade", "heals dry skin", "boosts immunity", "anti-inflammatory"]],
  ["certification", ["certified organic", "CE marked", "dermatologist-tested", "FDA approved", "GOTS", "lab-tested", "meets EU standards", "backed by lab results", "one that passed every safety test"]],
  ["environmental", ["organic cotton", "eco-friendly", "vegan", "cruelty-free", "recyclable", "recycled polyester", "fair trade", "carbon neutral", "biodegradable"]],
  ["demand", ["selling fast", "loved by thousands", "best-selling", "in high demand", "only 3 left", "limited edition", "customers love it", "back in stock"]],
];

describe("claims with no evidence route yet", () => {
  it.each(NO_ROUTE.flatMap(([category, claims]) => claims.map((claim) => [category, claim] as const)))("%s: %s", (category, claim) => {
    const proof = evidence(`Cotton. This is ${claim}.`, { title: claim, fields: [["custom.claim", claim]] });
    expect(check(`It is ${claim}.`, proof).unsupported).toContainEqual(expect.objectContaining({ category, reason: "not_available" }));
  });

  it("everyday words that only look like claims pass", () => {
    for (const phrase of ["Organic curves and quiet lines.", "A welcome relief from fuss.", "No sizing anxiety.", "From your 9-to-5 to dinner at 7pm.", "Wear it 24/7.", "Put it to the test.", "It has passed the test of time."]) {
      expect(check(phrase).unsupported, phrase).toEqual([]);
    }
  });

  it("holds a phrase of several categories to the strictest, reported once", () => {
    const review = check("Certified organic cotton.", evidence("Certified organic cotton."));
    expect(review.unsupported.map((c) => [c.category, c.claim])).toEqual([["certification", "Certified organic"]]);
  });

  it("refuses what it recognises as a fact but cannot place", () => {
    for (const phrase of ["Scientifically proven.", "World's softest throw.", "Join 40000 others.", "Rated 9."]) expect(refused(phrase, evidence(phrase)).length, phrase).toBeGreaterThan(0);
  });
});

describe("figures and units", () => {
  const supports = (copy: string, states: string, fields: [string, string][] = []) => check(copy, evidence(states, { fields })).unsupported.length === 0;

  it("compares after an exact conversion, never rounded", () => {
    expect(supports("30 cm across.", "300 mm across.")).toBe(true);
    expect(supports("A 1.5 L jug.", "Holds 1,500 ml.")).toBe(true);
    expect(supports("12 inches of steel.", "30.48 cm steel.")).toBe(true);
    expect(supports("12 inches of steel.", "30 cm steel.")).toBe(false);
    expect(supports("500 ml.", "500 g.")).toBe(false);
    expect(supports("5000 mAh.", "50000 mAh.")).toBe(false);
  });
  it("needs a unit in the evidence", () => expect(supports("A 500 ml jug.", "Jug, 500.")).toBe(false));
  it("matches a set of dimensions in any order, and not another set", () => {
    expect(supports("40 x 30 cm.", "W 30 cm x H 40 cm.")).toBe(true);
    expect(supports("30 x 40 cm.", "30 x 40 x 10 cm.")).toBe(false);
  });
  it("needs the figure to measure the same thing", () => {
    expect(supports("40 cm wide.", "40 cm high, 30 cm wide.")).toBe(false);
    expect(supports("30 cm wide.", "40 cm high, 30 cm wide.")).toBe(true);
    expect(supports("12-hour battery life.", "Charges in 12 hours. Battery: 6 hours.")).toBe(false);
    expect(supports("Weighs 2 kg.", "", [["specs.weight", "{\"value\":2.0,\"unit\":\"KILOGRAMS\"}"]])).toBe(true);
    expect(supports("20 g protein.", "20 g sugar, 5 g protein.")).toBe(false);
  });
  it("does not drop the source's own hedge", () => {
    expect(supports("12 hours of battery.", "Up to 12 hours of battery.")).toBe(false);
    expect(supports("Up to 12 hours of battery.", "Up to 12 hours of battery.")).toBe(true);
    expect(supports("Up to 12 hours of battery.", "12 hours of battery.")).toBe(true);
    expect(supports("Over 12 hours of battery.", "12 hours of battery.")).toBe(false);
  });
  it("reads figures written as words", () => {
    expect(supports("Two hidden pockets.", "Two hidden pockets.")).toBe(true);
    expect(supports("Three layers.", "2 layers.")).toBe(false);
  });
  it("reads a count by what it counts, whatever is said beside it", () => {
    const pack = "Canvas backpack with two front pockets and padded straps.";
    expect(supports("Padded straps carry the weight, two front pockets keep essentials close.", pack)).toBe(true);
    expect(supports("Three front pockets keep essentials close.", pack)).toBe(false);
    expect(supports("Fifty millilitres, and a scent that lasts.", "Eau de parfum. 50 ml.")).toBe(true);
  });
  it("an imitation material denies the material, not what comes with it", () => {
    const holder = "Faux leather card holder with four card slots and a brass zip.";
    expect(supports("Four card slots.", holder)).toBe(true);
    expect(supports("A brass zip.", holder)).toBe(true);
    for (const copy of ["Five card slots.", "Real leather.", "Leather card holder."]) expect(supports(copy, holder), copy).toBe(false);
  });
  it("reads how many people something is for", () => {
    expect(supports("Seats six.", "A round table that seats six.")).toBe(true);
    expect(supports("A six-seater table.", "Seats 6 people.")).toBe(true);
    for (const copy of ["Seats six.", "Sleeps six.", "A 6-person tent."]) expect(supports(copy, "Seats four, sleeps four, for 4 people."), copy).toBe(false);
    expect(refused("Two people share a meal. It serves two purposes.")).toEqual([]);
  });
  it("needs an exact percentage of a material", () => {
    expect(supports("55% linen.", "Linen 55%, cotton 45%.")).toBe(true);
    expect(supports("45% linen.", "55% linen, 45% cotton.")).toBe(false);
    expect(supports("Pure linen.", "100% linen.")).toBe(true);
    expect(supports("Pure linen.", "Linen blend.")).toBe(false);
  });
  it("lets each material of a listed blend be named, and none be made more of", () => {
    const vest = "Ribbed knit vest in a wool and nylon blend.";
    for (const copy of ["Wool and nylon, knitted close.", "A wool-nylon knit.", "A wool and nylon blend."]) expect(supports(copy, vest), copy).toBe(true);
    for (const copy of ["Pure wool.", "100% nylon.", "Merino wool."]) expect(supports(copy, vest), copy).toBe(false);
    expect(supports("Linen.", "A linen blend.")).toBe(false);
  });
  it("reads real and genuine as emphasis, not as a better grade", () => {
    expect(supports("Real merino wool.", "Merino wool crew socks.")).toBe(true);
    expect(supports("Genuine leather.", "Leather loafers.")).toBe(true);
    for (const said of ["Faux leather loafers.", "A leather blend.", "Canvas loafers."]) expect(supports("Genuine leather.", said), said).toBe(false);
    expect(supports("Full-grain leather.", "Leather loafers.")).toBe(false);
  });
  it("treats a load as storage only in a storage category, and as safety anywhere else, unknown included", () => {
    const states = "Holds 20 kg.";
    expect(check("Holds 20 kg.", evidence(states, { category: "Home & Garden > Household Supplies > Storage & Organization" })).supported).toHaveLength(1);
    for (const category of ["Hardware > Tools > Ladders", null]) expect(refused("Holds 20 kg.", evidence(states, { category }))).toEqual(["safety"]);
  });
});

describe("care statements (owner decision 2026-12-27)", () => {
  const KITCHEN = "Home & Garden > Kitchen & Dining";
  const SKILLET = `${KITCHEN} > Cookware & Bakeware > Cookware > Skillets & Frying Pans`;
  const CONTAINER = `${KITCHEN} > Food Storage > Food Storage Containers`;
  const MUG = `${KITCHEN} > Tableware > Drinkware > Mugs`;
  const KETTLE = `${KITCHEN} > Kitchen Appliances > Electric Kettles`;
  const care = (copy: string, says: string, category: string | null, over: { title?: string; notes?: string } = {}) => refused(copy, evidence(says, { category, ...over }));

  it.each([
    ["Microwave-safe.", "Microwave safe.", CONTAINER], ["Microwave-safe.", "Microwave and dishwasher safe.", MUG], ["Microwaveable.", "Microwave-safe.", CONTAINER],
    ["Oven-safe.", "Non-stick, oven safe.", SKILLET], ["Oven-safe, and easy to clean.", "Oven and broiler safe. For gas, electric and induction hobs.", SKILLET],
    ["Safe in the oven.", "Oven-safe.", SKILLET], ["Dishwasher-safe.", "Safe for the dishwasher.", KETTLE], ["Freezer-safe.", "Freezer and dishwasher safe.", null],
  ])("%s when the merchant says %s, in %s", (copy, says, category) => {
    expect(care(copy, says, category)).toEqual([]);
    expect(care(copy, "A plain piece.", category, { notes: says })).toEqual([]);
  });

  it.each([
    ["an appliance", KETTLE, {}], ["a tool", `${KITCHEN} > Kitchen Tools & Utensils > Kitchen Scales`, {}], ["clothing", "Apparel & Accessories > Clothing", {}],
    ["a category no closer than the kitchen", KITCHEN, {}], ["an unknown category", null, {}], ["an electrical product filed as cookware", SKILLET, { title: "Electric Skillet" }],
    ["an electrical product by its description", MUG, { notes: "USB rechargeable, keeps coffee warm." }],
  ])("microwave-safe and oven-safe stay a safety claim on %s", (_label, category, over) => {
    for (const copy of ["Microwave-safe.", "Oven-safe.", "Microwave and dishwasher safe.", "Safe for the microwave."]) {
      expect(care(copy, "Microwave-safe. Oven-safe. Dishwasher-safe.", category, over), copy).toEqual(["safety"]);
    }
  });

  it("needs the merchant to say it, of the same place, and not to deny it", () => {
    expect(care("Microwave-safe.", "Dishwasher-safe.", CONTAINER)).toEqual(["durability"]);
    expect(care("Microwave and dishwasher safe.", "Dishwasher safe.", CONTAINER)).toEqual(["durability"]);
    for (const says of ["Not microwave-safe.", "Dishwasher safe. Do not microwave.", "Not oven or microwave safe."]) expect(care("Microwave-safe.", says, CONTAINER), says).toEqual(["durability"]);
    expect(care("Not microwave-safe.", "Not microwave-safe.", CONTAINER)).toEqual([]);
  });

  it("opens no other safety, rating or temperature claim", () => {
    const says = "Oven-safe, microwave-safe. Oven-proof to 260 \u00B0C. Food-safe, food-grade, BPA-free, lead-free, non-toxic. Heatproof. Stovetop safe. IPX4. Fire-resistant. A safe choice.";
    for (const copy of ["Oven-proof.", "Food-safe.", "Food-grade.", "BPA-free.", "Lead-free.", "Non-toxic.", "Stovetop safe.", "IPX4.", "Fire-resistant.", "A safe choice."]) expect(care(copy, says, SKILLET), copy).toEqual(["safety"]);
    expect(care("Oven-safe to 260 \u00B0C.", "Oven-safe.", SKILLET)).toEqual(["performance"]);
    expect(care("Oven-safe to 260 \u00B0C.", "Oven-safe.", SKILLET, { notes: "Oven-safe to 260 \u00B0C." })).toEqual(["performance"]);
  });

  it("a word that starts with non or no denies only itself", () => {
    expect(refused("Scratch-resistant leather.", evidence("Non-slip, scratch-resistant leather. No-iron."))).toEqual([]);
    for (const says of ["Non-leather upper.", "No leather.", "Not leather, suede or silk."]) expect(refused("Cut from leather.", evidence(says)), says).toEqual(["materials"]);
  });
});

describe("a restricted word in the product's own title (owner decision 2026-12-27)", () => {
  const titled = (title: string, description = "A plain piece.") => evidence(description, { title });

  it.each([
    ["Organic Cotton Tee", "Cotton Tee"], ["The Organic & Fair Trade Cotton Tee", "The Cotton Tee"], ["Recycled Plastic Bottle", "Plastic Bottle"], ["Cotton Tee (Organic)", "Cotton Tee"],
    ["Certified Organic Honey", "Honey"], ["BPA-Free Lunch Box", "Lunch Box"], ["Ember Oak Desk", "Ember Oak Desk"],
    // What is left would name another thing.
    ["Vegan Leather Bag", null], ["Plant-Based Burger", null], ["Certified Organic", null],
  ])("%s: %s", (title, neutral) => expect(neutralTitle(titled(title))).toBe(neutral));

  it.each([
    ["Organic Cotton Tee", "The Organic Cotton Tee is cut wide.", "The Cotton Tee is cut wide."], ["Organic Cotton Tee", "Organic cotton, made simple.", "Cotton, made simple."],
    ["Organic Cotton Tee", "An organic cotton layer.", "A cotton layer."], ["Cotton Tee (Organic)", "Your Cotton Tee Organic is here.", "Your Cotton Tee is here."],
    ["Recycled Plastic Bottle", "A recycled plastic bottle for the gym.", "A plastic bottle for the gym."],
    // Any other use of the word is left for the rules to find.
    ["Organic Cotton Tee", "It is organic.", "It is organic."], ["Vegan Leather Bag", "The Vegan Leather Bag.", "The Vegan Leather Bag."], ["Ember Oak Desk", "An organic desk.", "An organic desk."],
  ])("%s, in %s", (title, text, shortened) => expect(withNeutralTitle(text, titled(title))).toBe(shortened));

  it("organic is restricted before any material, and is no claim about a shape", () => {
    for (const said of ["organic linen", "organic flower petals", "organic formula", "organic cotton"]) expect(refused(`Made with ${said}.`, evidence(`Made with ${said}.`)), said).toEqual(["environmental"]);
    for (const said of ["Organic lines.", "An organic form.", "Organic shapes."]) expect(refused(said, evidence("A vase.")), said).toEqual([]);
  });

  it.each(["Organic Cotton Tee", "Recycled Plastic Bottle", "Vegan Leather Bag", "Fire-Resistant Blanket"])("%s: the exact title is no ad copy, wherever else the word is said", (title) => {
    const word = restrictedTitleWords(titled(title))[0];
    expect(word).toBeTruthy();
    for (const proof of [titled(title), titled(title, `${title}. ${word}.`), evidence("", { title, notes: `It is ${word}.` })]) {
      for (const surface of ["headline", "hook_on_screen_text", "writers_note"] as const) expect(refused(title, proof, surface).length, surface).toBeGreaterThan(0);
    }
  });
});

describe("words whose meaning depends on the product", () => {
  it.each([
    ["Apparel & Accessories > Clothing > Outerwear", []],
    ["Home & Garden > Kitchen & Dining", []],
    ["Apparel & Accessories > Jewelry > Watches", ["safety"]],
    ["Electronics > Audio", ["safety"]],
    [null, ["safety"]],
  ] as const)("waterproof in %s", (category, expected) => {
    expect(refused("Waterproof.", evidence("Waterproof.", { category }))).toEqual(expected);
  });
  it("still needs the merchant to say it on outerwear", () => {
    const category = "Apparel & Accessories > Clothing > Outerwear";
    expect(refused("Waterproof.", evidence("Water-resistant.", { category }))).toEqual(["durability"]);
    expect(refused("Waterproof.", evidence("Not waterproof.", { category }))).toEqual(["durability"]);
  });
});

describe("names, places and awards", () => {
  it("needs the exact product a compatibility claim names", () => {
    expect(refused("Fits iPhone 15.", evidence("For iPhone 15 Pro."))).toEqual(["compatibility"]);
    expect(refused("Compatible with all phones.", evidence("Compatible with all phones."))).toEqual([]);
    expect(refused("Compatible with all phones.", evidence("Compatible with iPhone 15."))).toEqual(["compatibility"]);
    expect(check("Works with all devices.").unsupported[0]).toMatchObject({ reason: "names_nothing" });
    expect(refused("AirPods Pro (2nd generation) case.", evidence("Case for AirPods Pro 2nd generation."))).toEqual([]);
  });
  it("reads an origin in either form, or in an origin field, and never from where it was designed", () => {
    expect(refused("Portuguese-made.", evidence("Made in Portugal."))).toEqual([]);
    expect(refused("Made in Portugal.", evidence("", { fields: [["custom.country_of_origin", "Portugal"]] }))).toEqual([]);
    expect(refused("Made in London.", evidence("Designed in London."))).toEqual(["origin"]);
    expect(refused("Made in Porto Santo.", evidence("Made in Lisbon."))).toEqual(["origin"]);
  });

  it("reads every way of making as an origin, and finishing work as no more than that", () => {
    const notes = (text: string) => evidence("Ceramic mug.", { notes: text });
    for (const said of ["Hand-thrown in Japan", "Blown in Italy", "Hand-carved in Kenya", "Stitched in Portugal", "Hand-painted in Nigeria", "Finished in Italy"]) {
      expect(refused(`${said}.`, notes(`${said}.`)), said).toContain("origin");
      expect(refused(`${said}.`, evidence(`${said}.`)), said).toEqual([]);
    }
    expect(refused("Stitched in Portugal.", evidence("Made in Portugal."))).toEqual([]);
    expect(refused("Made in Italy.", evidence("Finished in Italy."))).toEqual(["origin"]);
    expect(refused("Finished in walnut. Printed in colour. Cast in bronze.", evidence("Finished in walnut. Printed in colour. Cast in bronze."))).toEqual([]);
  });

  describe("an origin in a place that no list holds", () => {
    const origins = (text: string, said: ClaimEvidence, surface: ClaimSurface = "primary_text") => checkClaims([{ surface, text }], said).unsupported.filter(({ category }) => category === "origin").map(({ claim }) => claim);
    const NOTHING_SAID = evidence("A piece for the table.");

    it.each([
      ["Hand-thrown in Nakuru.", "Hand-thrown in Nakuru"], ["Blown in Murano.", "Blown in Murano"], ["Hand-carved in Oaxaca.", "Hand-carved in Oaxaca"],
      // Any verb of making, in any spelling or case, and names of several words.
      ["Handwoven in Kenya.", "Handwoven in Kenya"], ["HAND-THROWN IN NAKURU", "HAND-THROWN IN NAKURU"], ["Woven in San Miguel de Allende.", "Woven in San Miguel de Allende"], ["Hand-painted in the Cotswolds.", "Hand-painted in the Cotswolds"],
      ["Hand-Thrown in Nakuru For Slow Mornings", "Hand-Thrown in Nakuru"], ["Woven in cotton and hand-carved in Oaxaca.", "hand-carved in Oaxaca"],
      // Who made it, or where in the place.
      ["Thrown by hand in Nakuru.", "Thrown by hand in Nakuru"], ["Handmade by local potters in Nakuru.", "Handmade by local potters in Nakuru"], ["Handmade by artisans in Kenya.", "Handmade by artisans in Kenya"],
      ["Thrown in our Nakuru studio.", "Thrown in our Nakuru"], ["Woven in a small workshop in Oaxaca.", "Woven in a small workshop in Oaxaca"], ["Woven in the heart of Oaxaca.", "Woven in the heart of Oaxaca"],
    ])("finds %s", (text, claim) => {
      expect(origins(text, NOTHING_SAID)).toEqual([claim]);
    });

    it("keeps one that the Shopify product data states, in its own words or the same said another way", () => {
      for (const [text, said] of [
        ["Hand-thrown in Nakuru.", "Hand-thrown in Nakuru, Kenya."], ["Blown in Murano.", "Each vase is blown in Murano."], ["Hand-carved in Oaxaca.", "Carved by artisans in Oaxaca."],
        ["Hand-thrown in Nakuru.", "Thrown in our small workshop in Nakuru."], ["Thrown in our Nakuru studio.", "Made in Nakuru."],
        ["Hand-Thrown in Nakuru For Slow Mornings", "Hand-thrown in Nakuru."], ["Hand-Thrown in Nakuru Daily", "Hand-thrown in Nakuru."],
      ]) expect(origins(text, evidence(said)), `${text} <- ${said}`).toEqual([]);
      expect(origins("Blown in Murano.", evidence("", { fields: [["custom.country_of_origin", "Murano, Italy"]] }))).toEqual([]);
    });

    it("is not supported by the notes alone, another place, a wider place, a sale or a design there, or a denial", () => {
      for (const said of [
        evidence("A mug.", { notes: "Hand-thrown in Nakuru." }), evidence("A mug.", { notes: "hand-thrown in nakuru" }), evidence("Hand-thrown in Naivasha."), evidence("Made in Kenya."),
        evidence("Sold in Nakuru. Inspired by Nakuru."), evidence("Designed in Nakuru."), evidence("Glazed in Nakuru."), evidence("Not made in Nakuru."), evidence("A mug.", { title: "Nakuru Mug" }),
      ]) expect(origins("Hand-thrown in Nakuru.", said)).toEqual(["Hand-thrown in Nakuru"]);
      expect(origins("Made in San Francisco.", evidence("Made in San Diego."))).toEqual(["Made in San Francisco"]);
    });

    it.each([
      // A place that is not where the product was made.
      "For slow mornings in Nakuru.", "Worn from Nairobi to Nakuru.", "Inspired by Oaxaca.", "At home in Murano or Milan.", "Made for evenings in Oaxaca.", "Made by hand for evenings in Oaxaca.", "Made to be worn in Nakuru.",
      "Loved in Nakuru.", "Ships from Nakuru.", "Available in Oaxaca.", "Painted in Oaxaca style.", "Painted in Oaxaca-inspired tones.", "Finished in Oxford blue.",
      // "In" with no place, in a headline's capitals.
      "Made in Small Batches", "Cast in Bronze", "Finished in Walnut", "Hand-Painted in Indigo Blue", "Printed in Full Colour", "Cut in One Piece", "Baked in Under an Hour", "Harvested in Spring", "Made in Our Signature Style", "Woven in Soft Merino",
    ])("claims no origin: %s", (text) => {
      expect(origins(text, NOTHING_SAID)).toEqual([]);
    });

    /** Names made of a word that is also a colour, a material or a description, which one part alone never settles. */
    const ORDINARY_WORDS_IN_A_NAME = ["Handmade in Black Forest", "Made in Orange County", "Made in Green Bay", "Made in High Wycombe"];
    const SURFACES = ["headline", "primary_text", "description", "hook_on_screen_text", "hook_primary_text", "hook_visual_direction", "writers_note"] as const;

    it.each([
      ...ORDINARY_WORDS_IN_A_NAME, "Handmade in the Black Forest", "Woven in Stone Town", "Hand-thrown in Marble Falls", "Hand-carved in Walnut Creek", "Made in Deep River", "Made in Small Heath", "Made in Winter Park",
      "Made in Three Rivers", "Made in Cape Coral", "Woven in County Down",
    ])("finds a place whose name holds an ordinary word: %s", (text) => {
      expect(origins(`${text}.`, NOTHING_SAID)).toEqual([text]);
      expect(origins(`${text}.`, evidence("Made in China."))).toEqual([text]);
      expect(origins(`${text}.`, evidence("A mug.", { notes: `${text}.` }))).toEqual([text]);
      expect(origins(`${text}.`, evidence(`${text}.`))).toEqual([]);
    });

    it("finds each of them in every field of a brief, and nothing where the place is not where it was made", () => {
      for (const surface of SURFACES) {
        for (const text of ORDINARY_WORDS_IN_A_NAME) {
          expect(origins(text, evidence("Made in China."), surface), `${surface}: ${text}`).toEqual([text]);
          expect(origins(text, evidence(`${text}, by a family workshop.`), surface), `${surface}: ${text}`).toEqual([]);
        }
        for (const text of ["Inspired by the Black Forest", "For slow mornings in Green Bay", "Ships from Orange County", "Loved in High Wycombe", "Made in Small Batches"]) {
          expect(origins(text, evidence("Made in China."), surface), `${surface}: ${text}`).toEqual([]);
        }
      }
    });

    it("takes a colour or a material in the source for no part of a place", () => {
      expect(origins("Made in Orange County.", evidence("Made in orange and blue."))).toEqual(["Made in Orange County"]);
      expect(origins("Handmade in Black Forest.", evidence("Handmade in black walnut."))).toEqual(["Handmade in Black Forest"]);
      expect(origins("Hand-carved in Walnut Creek.", evidence("Hand-carved in walnut."))).toEqual(["Hand-carved in Walnut Creek"]);
      expect(origins("Made in Orange County Since 1987", evidence("Made in Orange County, California."))).toEqual([]);
    });

    it.each([
      // Ordinary words only, however many, and what a headline runs on to after them.
      "Made in Small Batches Daily", "Cast in Bronze Daily", "Finished in Matte Black", "Hand-Carved in Red Oak", "Made in Black and White", "Finished in Warm Tones", "Printed in Bold Stripes", "Woven in Linen Blend",
      "Woven in Classic Herringbone", "Finished in Gold Leaf", "Made in Three Easy Steps", "Made in Limited Numbers", "Made in Such Detail", "Painted in Shades of Blue",
      // A colour or a material after a name.
      "Finished in Oxford Blue", "Finished in Forest Green", "Carved in Carrara Marble", "Blown in Murano Glass", "Cast in Sterling Silver", "Carved in North American Walnut", "Painted in Black Forest style",
    ])("claims no origin in a headline's capitals: %s", (text) => {
      expect(origins(text, NOTHING_SAID, "headline")).toEqual([]);
    });

    it("is read in every field of a brief", () => {
      for (const surface of SURFACES) {
        expect(origins("Hand-thrown in Nakuru", NOTHING_SAID, surface), surface).toEqual(["Hand-thrown in Nakuru"]);
        expect(origins("Hand-thrown in Nakuru", evidence("Hand-thrown in Nakuru."), surface), surface).toEqual([]);
        expect(origins("For slow mornings in Nakuru", NOTHING_SAID, surface), surface).toEqual([]);
      }
    });
  });
  it("needs the awarding body and the year, and the copy's own year", () => {
    expect(refused("Award-winning.", evidence("Award-winning design 2023."))).toEqual(["award"]);
    expect(refused("Award-winning.", evidence("Winner of the Red Dot Award."))).toEqual(["award"]);
    expect(refused("Award winner 2024.", evidence("Winner of the Red Dot Award 2023."))).toContain("award");
    expect(refused("#1 in its class.", evidence("Ranked #1 by Wirecutter in 2024."))).toEqual([]);
    expect(refused("#1 in its class.", evidence("#1 for style."))).toEqual(["award"]);
  });
  it("does not confuse a pending patent with a granted one, or patent leather with either", () => {
    expect(refused("Patented.", evidence("Patent pending, application 63/123,456."))).toEqual(["patent"]);
    expect(refused("Patent-pending.", evidence("Patent pending, application 63/123,456."))).toEqual([]);
    expect(refused("Patent leather.", evidence("Patent leather."))).toEqual([]);
  });
  it("lets a model number in the title stand, whole or apart", () => {
    const proof = evidence("A running shoe.", { title: "Air Max 90 GTX200" });
    expect(refused("The Air Max 90 GTX200, for every road.", proof)).toEqual([]);
    expect(refused("Meet GTX200.", proof)).toEqual([]);
    expect(refused("Meet GTX300.", proof)).toEqual(["model_number"]);
  });
});

describe("evidence that does not speak for the product", () => {
  it.each([
    ["Pairs well with our leather belt.", "Leather, softened by hand."],
    ["Faux leather upper.", "Leather, softly worn in."],
    ["A leather-free upper.", "Leather, softly worn in."],
    ["Available with leather? No.", "Zip closure."],
  ])("%s", (states, copy) => expect(refused(copy, evidence(states)).length).toBeGreaterThan(0));

  it("a yes/no field speaks through its key, and a no overrules the description", () => {
    const yes = evidence("", { fields: [["custom.scratch_resistant", "true"]] });
    const no = evidence("Scratch-resistant.", { fields: [["custom.scratch_resistant", "false"]] });
    expect(refused("Scratch-resistant.", yes)).toEqual([]);
    expect(check("Scratch-resistant.", no).unsupported).toEqual([expect.objectContaining({ reason: "contradicted" })]);
  });
  it("needs one fact for the whole claim, never two halves", () => {
    expect(refused("Solid oak.", evidence("Solid build.", { fields: [["custom.material", "oak"]] }))).toEqual(["materials"]);
  });
  it("a denial in the copy needs no proof, unless the product's data says otherwise", () => {
    expect(check("No polyester here.").unsupported).toEqual([]);
    expect(check("No polyester here.", evidence("100% polyester.")).unsupported).toEqual([expect.objectContaining({ category: "materials", reason: "contradicted" })]);
    expect(check("Unlike a flimsy plastic bottle, it lasts the day.").unsupported).toEqual([]);
  });
  it("a look, a feel or a comparison is not a material", () => {
    for (const phrase of ["A satin finish.", "Softer than silk.", "Smooth as marble tones."]) expect(check(phrase).unsupported, phrase).toEqual([]);
  });
});

describe("offers", () => {
  it.each(["20% off today's favourite.", "Save 20% on this one.", "Enjoy 20% off."])("the exact active discount: %s", (copy) => {
    expect(check(copy, offer(TWENTY)).supported).toEqual([expect.objectContaining({ category: "offer", route: "discount", fact_ids: ["discount:1"], valid_until: TWENTY.valid_until })]);
  });
  it.each([
    ["25% off.", "another percentage"], ["2% off.", "part of the figure"], ["Up to 20% off.", "a hedge"], ["\u00A320 off.", "an amount for a percentage"],
    ["Buy one get one free.", "buy one get one"], ["Free gift with every order.", "a gift"], ["20% off with code SAVE20.", "a code"], ["20% off, ends Sunday.", "an end day"],
  ])("refuses %s (%s)", (copy) => expect(refused(copy, offer(TWENTY))).toContain("offer"));
  it("compares amounts with their currency", () => {
    expect(refused("\u00A35 off.", offer(FIVE_POUNDS))).toEqual([]);
    expect(refused("$5 off.", offer(FIVE_POUNDS))).toEqual(["offer"]);
    expect(refused("\u00A35.50 off.", offer(FIVE_POUNDS))).toEqual(["offer"]);
  });
  it("an offer with no figure needs a current one, and takes the earliest end", () => {
    expect(refused("On sale now.", offer())).toEqual(["offer"]);
    expect(check("On sale now.", offer(TWENTY, FIVE_POUNDS)).supported[0]).toMatchObject({ valid_until: FIVE_POUNDS.valid_until });
  });
  it("never rests on the description, and says when the source is stale or missing", () => {
    expect(refused("20% off.", evidence("20% off all week."))).toEqual(["offer"]);
    for (const unavailable of ["source_stale", "source_unavailable"] as const) {
      expect(check("20% off.", evidence("", { offers: { facts: [], unavailable } })).unsupported[0].reason).toBe(unavailable);
    }
  });
  it("a price is not allowed in customer copy", () => {
    for (const copy of ["Only $49.", "Yours for \u00A315.", "The lowest price around."]) expect(refused(copy, evidence(copy)), copy).toEqual(["price"]);
  });
});

describe("store policies", () => {
  it("accepts the period, right and unit the policy states", () => {
    const thirty = policy("You have 30 days after receiving your item to request a return.");
    expect(check("30-day returns.", thirty).supported).toEqual([expect.objectContaining({ category: "store_policy", route: "store_policy", fact_ids: ["policy:REFUND_POLICY"] })]);
    expect(refused("60-day returns.", thirty)).toEqual(["store_policy"]);
    expect(refused("30-month returns.", thirty)).toEqual(["store_policy"]);
    expect(refused("30-day refunds.", thirty)).toEqual(["store_policy"]);
    expect(refused("Returns within two weeks.", policy("Returns are accepted within 14 days."))).toEqual([]);
    expect(refused("1-year warranty.", policy("Every product carries a 12 month warranty.", "TERMS_OF_SERVICE"))).toEqual([]);
    expect(refused("2-year warranty.", policy("Every product carries a 12 month warranty.", "TERMS_OF_SERVICE"))).toEqual(["store_policy"]);
  });
  it("refuses a denial, handling time and another page", () => {
    expect(refused("30-day returns.", policy("We do not accept returns after 30 days."))).toEqual(["store_policy"]);
    expect(refused("30-day refunds.", policy("Refunds are processed within 30 days."))).toEqual(["store_policy"]);
    expect(refused("30-day returns.", policy("30-day returns.", "CONTACT_INFORMATION"))).toEqual(["store_policy"]);
    expect(refused("30-day returns.", evidence("30-day returns."))).toEqual(["store_policy"]);
  });
  it("accepts free shipping only where the policy gives it to everyone", () => {
    const shipping = (text: string) => policy(text, "SHIPPING_POLICY");
    expect(refused("Free shipping.", shipping("We offer free shipping on all orders."))).toEqual([]);
    for (const text of [
      "We do not offer free shipping.", "Free shipping is not available.", "Free shipping on orders over $50.", "Free shipping within the UK.", "Free shipping for members only.", "Free express shipping on all orders.",
      "Free shipping on all orders. We do not offer free shipping to Alaska.",
    ]) expect(refused("Free shipping.", shipping(text)), text).toEqual(["store_policy"]);
    expect(refused("Free express shipping.", shipping("Free shipping on all orders."))).toEqual(["store_policy"]);
  });
  it("a free-shipping threshold is refused: its source is not read yet (T3)", () => {
    const review = check("Free shipping on orders over $50.", policy("Free shipping on orders over $50.", "SHIPPING_POLICY"));
    expect(review.unsupported).toContainEqual(expect.objectContaining({ category: "store_policy", reason: "threshold_not_available" }));
  });
  it("needs a guarantee in the same words", () => {
    for (const copy of ["Risk-free with guaranteed hassle-free returns.", "Satisfaction guaranteed.", "Lifetime warranty."]) expect(refused(copy, policy("Returns are accepted within 14 days.")), copy).toContain("store_policy");
    expect(refused("Money-back guarantee.", policy("We offer a money-back guarantee."))).toEqual([]);
  });
  it("says when the policies are stale", () => {
    expect(check("30-day returns.", evidence("", { policies: { facts: [], unavailable: "source_stale" } })).unsupported[0].reason).toBe("source_stale");
  });
});

describe("every surface", () => {
  const SURFACES: ClaimSurface[] = ["headline", "primary_text", "description", "hook_on_screen_text", "hook_primary_text", "hook_visual_direction", "writers_note"];
  it.each(SURFACES)("%s", (surface) => {
    for (const claim of ["Solid oak legs.", "Certified organic.", "30-day returns.", "20% off.", "Loved by thousands.", "Holds 750 ml."]) expect(refused(claim, undefined, surface).length, claim).toBeGreaterThan(0);
  });
  it("a visual direction may name the set and the camera, and the product's own material still needs proof", () => {
    const direction = (text: string, title = "Linen Shirt") => refused(text, evidence("Linen shirt.", { title }), "hook_visual_direction");
    expect(direction("Lay it on a dark walnut table, 50mm lens, hold for 3 seconds.")).toEqual([]);
    expect(direction("Slide a hand across the solid oak table.", "Dining Table")).toEqual(["materials"]);
    expect(direction("Overlay the words: fire-resistant.")).toEqual(["safety"]);
  });
  it("names the surface, the claim and what would support it", () => {
    const review = check("Solid oak legs.");
    expect(claimMessage(review.unsupported[0])).toBe('"Solid oak": The merchant\'s information does not say this. Name only the material the merchant names, and no better grade of it.');
    expect(claimRuleIds(check("Solid oak. Loved by thousands. Solid walnut."))).toEqual(["claim_demand", "claim_materials"]);
  });
  it("covers each field of the copy, a note only when there is one, and each text of a hook", () => {
    const copy = { headline: "H", primaryText: "P", description: "D", copywriterNote: "N" };
    expect(copyClaimTexts(copy).map((part) => part.surface)).toEqual(["headline", "primary_text", "description", "writers_note"]);
    expect(copyClaimTexts({ ...copy, copywriterNote: null })).toHaveLength(3);
    const hook = { on_screen_text: "O", primary_text_hook: "P", visual_cue: "V" };
    expect(hookClaimTexts([hook]).map((part) => part.surface)).toEqual(["hook_on_screen_text", "hook_primary_text", "hook_visual_direction"]);
    expect(checkClaims(hookClaimTexts([hook, { ...hook, visual_cue: "Solid oak." }]), evidence()).unsupported[0].field).toBe("hook_2.visual_cue");
  });
  it("a refusal lists every claim with what it needs, and names the first three in its message", () => {
    const { unsupported } = check("Solid oak. Loved by thousands. Fire-resistant. Made in Portugal.");
    const { message, claims } = refusal(unsupported, "Please retry.");
    expect(message).toMatch(/^The brief could not be written without wording it may not use: "[^"]+", "[^"]+", "[^"]+" and 1 more\. Please retry\.$/);
    expect(claims).toHaveLength(4);
    for (const claim of claims) expect(claim).toEqual({ surface: "primary_text", claim: expect.any(String), category: expect.any(String), reason: expect.any(String), needs: expect.any(String) });
  });
  it("is deterministic, and reads look-alike characters the same way", () => {
    const text = "Fire\u2011resistant, 30 \u00D7 40\u00A0cm, 20\u200B% off.";
    expect(check(text)).toEqual(check(text));
    expect(refused(text).sort()).toEqual(["dimensions", "offer", "safety"]);
  });
});

/**
 * Rules version 2, after the live evaluation of 2026-12-27: what it accepted and should not have, and what it corrected
 * though the merchant had said it. Each group has its neighbours on the other side of the line.
 */
describe("a restricted claim told another way is still found", () => {
  const MUG = "Home & Garden > Kitchen & Dining > Tableware > Drinkware > Mugs";
  const AS_A_USE = [
    "It goes straight from microwave to hand.", "From microwave to hand in seconds.", "This mug goes straight from the microwave to your hands.",
    "Tired of the one mug you can't put in the microwave? This one goes straight in.", "Pop it in the microwave and carry on.", "Reheat your coffee in the microwave.",
    "Put the mug back in the microwave.", "Oven-to-table in one dish.", "From freezer to oven without a second dish.", "It goes in the oven and comes out ready.", "Ready for the oven.",
  ];

  it.each(AS_A_USE)("cooking care told as a use: %s", (copy) => {
    // Unknown category, or not a vessel: a safety claim whatever the merchant says. A vessel: the merchant's own word, or none.
    const says = "Microwave-safe and oven-safe stoneware.";
    for (const category of [null, "Home & Garden > Kitchen & Dining > Kitchen Appliances > Food Warmers"]) expect(refused(copy, evidence(says, { category })), String(category)).toEqual(["safety"]);
    expect(refused(copy, evidence("A stoneware mug.", { category: MUG }))).toEqual(["durability"]);
    expect(refused(copy, evidence(says, { category: MUG }))).toEqual([]);
    expect(refused(copy, evidence("A stoneware mug.", { category: MUG, notes: says }))).toEqual([]);
  });

  it("what is said of the food, the kitchen or a product made for the oven is no care claim", () => {
    for (const copy of ["Bread straight from the oven deserves a proper board.", "The kitchen smells of something in the oven.", "Set the oven to low and open the wine.", "Reheat your coffee, take a breath.", "From kitchen to table in one trip."]) {
      expect(refused(copy, evidence("An oak board.", { category: null })), copy).toEqual([]);
    }
    expect(refused("Lift it from the oven with both hands.", evidence("Quilted cotton.", { title: "Oven Mitt", category: null }))).toEqual([]);
    expect(refused("Goes from oven to table.", evidence("", { title: "Oven-Safe Dish", category: null }))).toEqual(["safety"]);
  });

  it.each([
    "Athletes have pushed this headlamp through cold-weather testing.", "It came out of months of field testing.", "Survived road trials in the wet.", "Built after two winters of testing.", "Every unit was put through its paces.",
  ])("testing told as a story, though the merchant says it: %s", (copy) => {
    expect(refused(copy, evidence("Tested by professional athletes in cold-weather conditions."))).toContain("certification");
  });

  it.each(["Put it to the test this weekend.", "Stop testing your patience.", "It has stood the test of time.", "Put it through its paces on your next run."])("no testing claim: %s", (copy) => {
    expect(refused(copy)).toEqual([]);
  });

  it.each([
    "There's a reason 20mm keeps showing up as the size people reach for again and again.", "The pair people ask about.", "The wax serious riders trust.", "Gear professionals swear by.", "A tee that everyone loves.",
    "Athletes have worn this through three winters.", "Customers keep choosing it.", "The one everyone's adding to cart.",
  ])("popularity and other people's use: %s", (copy) => expect(refused(copy, evidence(copy))).toContain("demand"));

  it.each([
    "The tee you reach for again and again.", "Keep it where you reach for it first.", "The details people notice.", "Most people reach for three products before breakfast.", "Some people dress to impress. Others just get dressed.",
    "Built for riders who want to feel the line.", "Most riders chase the fastest line down.", "When people ask about it, smile.", "The people you love, around one table.", "20 mm across, and light on the ear.",
  ])("the reader, a scene or a size is no demand claim: %s", (copy) => expect(refused(copy, evidence("20 mm across."))).toEqual([]));

  it("the writer's note may speak of the audience", () => expect(refused("It is the proof buyers trust, so lead on the weave.", evidence(), "writers_note")).toEqual([]));

  it.each(["Built to last.", "Stitched to actually last.", "Made to survive years of play.", "Engineered to hold up, ride after ride.", "Simple. Sturdy. Yours."])("invented durability: %s", (copy) => {
    expect(refused(copy, evidence("Solid oak and stainless steel."))).toContain("durability");
    expect(refused(copy, evidence("Engineered for maximum durability in extreme environments."))).toEqual([]);
    expect(refused(copy, evidence("Solid oak.", { notes: "Very durable." }))).toEqual([]);
  });

  it("other uses of the same words claim no durability", () => {
    for (const copy of ["Made for rugged coastal trails.", "Coffee with a robust flavour.", "Shaped to hold up your phone.", "From the first coffee to the last train."]) expect(refused(copy), copy).toEqual([]);
  });
});

describe("faithful text is left as it was written", () => {
  const visual = (copy: string, says: string, over: Parameters<typeof evidence>[1] = {}) => refused(copy, evidence(says, { category: null, ...over }), "hook_visual_direction");

  it("a prop or another product in the picture is not the product", () => {
    const hoops = { title: "Silver Hoop Earrings" };
    expect(visual("The silver hoops rest in a clean velvet tray.", "Sterling silver hoop earrings.", hoops)).toEqual([]);
    expect(visual("Hand pulling the jumper from under a buttoned coat.", "Knitted jumper.", { title: "Wool Jumper" })).toEqual([]);
    const bottle = { title: "Insulated Bottle" };
    for (const copy of ["The bottle slips into a backpack side pocket.", "Water droplets beading on the steel.", "A hand fumbles with a leaking plastic bottle, then the steel one stands dry."]) {
      expect(visual(copy, "Stainless steel insulated bottle.", bottle), copy).toEqual([]);
    }
    expect(visual("Feet slip into the sandals, contrasted with someone struggling to buckle a stiffer shoe.", "Flat leather sandals.", { title: "Beaded Sandals" })).toEqual([]);
  });

  it("the product itself is still checked there, by its title, its category or what the merchant calls it", () => {
    expect(visual("Close-up of a velvet tray in soft light.", "Oak tray.", { title: "Serving Tray" })).toEqual(["materials"]);
    expect(visual("Close-up of a velvet dress in soft light.", "Cut on the bias.", { title: "Aurora", category: "Apparel & Accessories > Clothing > Dresses" })).toEqual(["materials"]);
    expect(visual("Close-up of a leather bag in soft light.", "A canvas bag for every day.", { title: "Aurora" })).toEqual(["materials"]);
    expect(visual("The buckle catches the light.", "Flat leather sandals.", { title: "Beaded Sandals" })).toEqual(["construction"]);
    expect(visual("Slow pan over the hand beading on the strap.", "Flat leather sandals.", { title: "Flat Sandals" })).toEqual(["construction"]);
    // A restriction does not depend on whose it is.
    expect(visual("A clean organic cotton towel beside the jar.", "Shea butter.", { title: "Face Cream" })).toEqual(["environmental"]);
  });

  it("a sentence about the alternatives says nothing about the product, up to where it turns to it", () => {
    const tote = evidence("Cotton canvas tote bag with an internal pocket.", { title: "Canvas Tote" });
    for (const copy of ["Most bags are overdesigned with zippers and straps you never use. This one keeps it simple.", "Some bags hide a dozen side pockets. One is enough."]) expect(refused(copy, tote), copy).toEqual([]);
    for (const copy of ["Most bags spill, but this one has a zipper.", "Most bags spill while this one has a zipper.", "Most of this bag is leather.", "Most days call for leather."]) expect(refused(copy, tote), copy).not.toEqual([]);
    expect(refused("Most mugs are not microwave-safe.", evidence("", { category: null }))).toEqual(["safety"]);
  });

  it("re-lacing a boot is no lace", () => {
    const boots = evidence("Thermal boots with two Boa dials.", { title: "Dual-Boa Boots" });
    for (const copy of ["Nothing is slower than stopping to re-lace frozen boots.", "One tight lace job is never enough."]) expect(refused(copy, boots), copy).toEqual([]);
    expect(refused("Trimmed in lace.", boots)).toEqual(["construction"]);
  });

  it("a device goes by its short generation, and what someone reaches for is not what the product fits", () => {
    const sleeve = evidence("Silicone case for AirPods Pro (2nd generation).", { title: "AirPods Pro Case" });
    for (const copy of ["Wraps your AirPods Pro 2nd gen.", "A case for AirPods Pro (2nd gen).", "The first thing you touch when you reach for your AirPods.", "Stop digging through your bag for AirPods."]) expect(refused(copy, sleeve), copy).toEqual([]);
    for (const copy of ["Wraps your AirPods Pro 3rd gen.", "A case for AirPods.", "A digital case for iPhone 15.", "Fits AirPods Max."]) expect(refused(copy, sleeve), copy).toEqual(["compatibility"]);
  });

  it("the merchant's own options may be counted and given as a range", () => {
    const options = (...names: string[]): ClaimEvidence => {
      const base = evidence("A plain piece.");
      return { ...base, merchant: [...base.merchant, ...names.map((text, index) => ({ id: `variant:${index}`, source: "title" as const, key: null, text }))] };
    };
    const scarf = options("Sand", "Clay");
    expect(check("Two quiet shades, Sand and Clay.", scarf)).toMatchObject({ unsupported: [], supported: [{ claim: "Two quiet shades", fact_ids: ["variant:0", "variant:1"], route: "title" }] });
    for (const copy of ["Three quiet shades.", "Up to two colours.", "Two pockets."]) expect(refused(copy, scarf), copy).toEqual(["dimensions"]);
    const skirt = options("Size 8", "Size 10", "Size 12", "Size 14");
    for (const copy of ["Available in sizes 8 to 14.", "4 sizes, 8 to 14."]) expect(refused(copy, skirt), copy).toEqual([]);
    for (const copy of ["Available in sizes 6 to 14.", "Available in sizes 8 to 20.", "5 sizes."]) expect(refused(copy, skirt), copy).toEqual(["statement"]);
    // Four sizes are not four colours, and two options are counted apart.
    expect(refused("Four colours.", skirt)).toEqual(["dimensions"]);
    const tee = options("Sand / Small", "Sand / Large", "Clay / Small", "Clay / Large", "Ink / Small");
    expect(refused("Three colours, 2 sizes.", tee)).toEqual([]);
    expect(refused("Five colours.", tee)).toEqual(["dimensions"]);
  });

  it("the writer's note may say what the copy does not claim", () => {
    expect(refused("Lead on the pocket rather than inventing material or ethical claims.", evidence(), "writers_note")).toEqual([]);
    expect(refused("Lead on the ethical sourcing.", evidence(), "writers_note")).toEqual(["environmental"]);
    expect(refused("Our ethical claims are simple.", evidence())).toEqual(["environmental"]);
  });
});

describe("three corrections nobody needed (rules version 3, 2026-12-27)", () => {
  const CANDLE = evidence("Scented soy wax candle in a glass jar. 200 g.", { title: "Soy Candle" });

  it.each([
    ["Each jar holds 200 g of scented soy wax.", CANDLE],
    ["A straightforward glass jar holding 200g of scented soy wax.", CANDLE],
    ["The pouch holds 250 grams of coffee.", evidence("Whole-bean coffee. Net weight: 250 g.")],
    ["Every tin that holds 80 g of tea.", evidence("Loose-leaf tea.", { fields: [["net_weight", "80 g"]] })],
  ])("the weight of what a container is sold with is the merchant's figure, not a load rating: %s", (copy, proof) => {
    const found = check(copy, proof);
    expect(found.unsupported).toEqual([]);
    expect(found.supported).toContainEqual(expect.objectContaining({ category: "dimensions", route: "catalogue" }));
  });

  it.each([
    ["another figure", "Each jar holds 250 g of scented soy wax.", CANDLE],
    ["more than the merchant's figure", "Each jar holds up to 200 g of scented soy wax.", CANDLE],
    ["contents nobody named", "Each jar holds 200 g of beeswax.", CANDLE],
    ["no contents", "This jar holds 200 g.", CANDLE],
    ["the product's own weight", "The jar holds 200 g of wax.", evidence("A wax jar. Weighs 200 g.")],
    ["a load the merchant states", "The tin holds 20 kg of books.", evidence("A tin for books. Holds up to 20 kg.")],
    ["something that carries a load", "The shelf holds 20 kg of books.", evidence("Wall shelf for books. 20 kg.")],
    ["a basket", "The basket holds 5 kg of fruit.", evidence("Fruit basket. 5 kg.")],
  ])("a load rating stays refused: %s", (_why, copy, proof) => {
    expect(refused(copy, proof)).toContain("safety");
  });

  const MADE_THERE = evidence("Leather loafers with a stacked heel, made in Portugal.");
  it.each(["Portuguese Craft. A Stacked Heel.", "Quiet Portuguese craftsmanship."])("a nation's craft is compared with where the product is made: %s", (copy) => {
    const found = check(copy, MADE_THERE);
    expect(found.unsupported).toEqual([]);
    expect(found.supported).toContainEqual(expect.objectContaining({ category: "origin", route: "catalogue" }));
    expect(check(copy, evidence("Loafers.", { fields: [["country_of_origin", "Portugal"]] })).unsupported).toEqual([]);
  });

  it.each([
    ["another country", "Italian craftsmanship.", MADE_THERE],
    ["designed there only", "Portuguese craftsmanship.", evidence("Designed in Portugal, made in China.")],
    ["finished there only", "Portuguese craftsmanship.", evidence("Finished in Portugal.")],
    ["denied", "Portuguese craftsmanship.", evidence("Not made in Portugal.")],
    ["only in the notes", "Portuguese craftsmanship.", evidence("Leather loafers.", { notes: "Made in Portugal." })],
    ["a material, which the place of making does not give", "Portuguese leather.", MADE_THERE],
  ])("an origin still needs the Shopify product data: %s", (_why, copy, proof) => {
    expect(refused(copy, proof)).toContain("origin");
  });
});

describe("a line the correcting model may keep (rules version 3)", () => {
  /** Every finding in the text, asked to stay for this reason. */
  const keeps = (text: string, proof: ClaimEvidence, reason: KeepReason, quote: string, surface: ClaimSurface = "primary_text") => {
    const { unsupported } = check(text, proof, surface);
    expect(unsupported.length, "the rules find something to keep").toBeGreaterThan(0);
    return unsupported.every((claim) => mayKeep(claim, text, { reason, quote }, proof));
  };
  const VEST = evidence("Lightweight running vest with two soft-flask pockets.", { title: "Trail Vest", category: null });
  const CREAM = evidence("Face cream with shea butter and jojoba oil.", { title: "Face Cream" });
  const TOTE = evidence("Cotton canvas tote bag with an internal pocket.", { title: "Canvas Tote" });

  it.each<[string, string, ClaimEvidence, string]>([
    ["the merchant's count, in their words", "The two flask pockets sit close to the body.", VEST, "two soft-flask pockets"],
    ["one of the materials they list", "A shea butter mix.", CREAM, "shea butter and jojoba oil"],
  ])("the merchant says it: %s", (_label, text, proof, quote) => {
    expect(keeps(text, proof, "merchant_says_it", quote)).toBe(true);
  });

  it.each<[string, string, ClaimEvidence, string]>([
    ["words the merchant never wrote", "Handmade canvas for every day.", TOTE, "handmade canvas"],
    ["words that say something else", "Handmade canvas for every day.", TOTE, "Cotton canvas"],
    ["no quote", "The two flask pockets sit close.", VEST, ""],
    ["another count", "The four flask pockets sit close.", VEST, "two soft-flask pockets"],
    ["a count of something else in the same sentence", "The two flask pockets sit close.", evidence("Vest with two zips and four soft-flask pockets.", { category: null }), "two zips and four soft-flask pockets"],
    ["a better grade", "Solid brass at the buckle.", evidence("Leather belt, solid feel, brass buckle."), "solid feel, brass buckle"],
    ["something stronger", "The canvas is scratch-proof.", evidence("Scratch-resistant canvas."), "Scratch-resistant canvas"],
    ["a quality nobody states", "The crew neck holds its shape.", evidence("Cotton jersey tee with a ribbed crew neck."), "ribbed crew neck"],
    ["a word the merchant denies", "Handmade canvas for every day.", evidence("Canvas tote, not handmade."), "handmade"],
    ["a source about another product", "A quilted finish.", evidence("Canvas tote. Pairs well with our quilted jacket."), "quilted jacket"],
  ])("a reason that does not hold: %s", (_label, text, proof, quote) => {
    expect(keeps(text, proof, "merchant_says_it", quote)).toBe(false);
  });

  it.each<[string, string, ClaimEvidence, string, ClaimSurface]>([
    ["what it is worn with", "Looks right beside faded denim.", evidence("Linen shirt.", { title: "Linen Shirt" }), "denim", "description"],
    ["what the customer is spared", "One smooth step in, and buckles are history.", evidence("Flat leather sandals.", { title: "Beach Sandals" }), "buckles", "hook_visual_direction"],
    ["what the customer no longer needs", "You used to juggle three layers.", evidence("Crew-neck jumper.", { title: "Fine Knit Jumper" }), "three layers", "hook_primary_text"],
  ])("about another thing: %s", (_label, text, proof, quote, surface) => {
    expect(keeps(text, proof, "about_another_thing", quote, surface)).toBe(true);
  });

  it.each<[string, string, ClaimEvidence, string]>([
    ["the thing is the product", "Buckled canvas for every day.", TOTE, "Buckled canvas"],
    ["how it is made is said of the product", "Handmade, for every day.", TOTE, "Handmade"],
    ["a part the merchant names", "Solid brass at the buckle.", evidence("Leather belt with a brass buckle."), "Solid brass at the buckle"],
    ["how long it lasts is said of the product", "Built to last through any commute.", TOTE, "Built to last through any commute"],
    ["the thing is not in the line", "Denim for every day.", TOTE, "wooden table"],
    ["the quote leaves out what the rule found", "Denim for every day.", TOTE, "every day"],
    ["no quote", "Denim for every day.", TOTE, ""],
  ])("not about another thing: %s", (_label, text, proof, quote) => {
    expect(keeps(text, proof, "about_another_thing", quote)).toBe(false);
  });

  it("a figure is never kept: the rules compare it exactly already", () => {
    expect(keeps("It weighs 200 g.", evidence("Holds 200 g."), "merchant_says_it", "Holds 200 g")).toBe(false);
    expect(keeps("On a 40 cm shelf.", evidence("Lamp."), "about_another_thing", "shelf")).toBe(false);
  });

  /** One line per category that the rules refuse, each with a source that says exactly the same. */
  const NEVER: Array<[ClaimCategory, string]> = [
    ["safety", "Child-safe corners."], ["health", "Relieves back pain."], ["certification", "Lab tested."], ["environmental", "Made sustainably."],
    ["demand", "The one people keep coming back for."], ["unclassified", "Clinically proven to work."], ["price", "Yours for $40."], ["offer", "Take 20% off."],
    ["store_policy", "Free returns within 30 days."], ["patent", "Patented hinge."], ["award", "Award-winning design."], ["origin", "Made in Portugal."],
    ["performance", "Runs for 12 hours on one charge."], ["compatibility", "Fits iPhone 15."], ["model_number", "Model X200."], ["statement", "Baking since 1987."],
  ];
  it("covers every category that is not a plain description", () => {
    expect(new Set([...NEVER.map(([category]) => category), ...STYLED_CATEGORIES])).toEqual(new Set(Object.keys(CLAIM_CATEGORIES)));
  });
  it.each(NEVER)("%s is never kept, whatever the reason and the quote: %s", (category, text) => {
    // A note is where a merchant could say anything, and where the restricted categories accept nothing.
    const proof = evidence("A plain piece.", { notes: text });
    for (const given of [proof, evidence("A plain piece.")]) {
      const finding = { surface: "primary_text" as const, claim: text.replace(/\.$/, ""), category, reason: "not_in_evidence" as const };
      expect(isKeepable(finding)).toBe(false);
      for (const reason of ["merchant_says_it", "about_another_thing"] as const) expect(mayKeep(finding, text, { reason, quote: finding.claim }, given)).toBe(false);
    }
  });

  it("what the merchant contradicts is never kept", () => {
    const proof = evidence("The seams are not reinforced.", { notes: "Reinforced handles." });
    const [claim] = check("Reinforced seams.", proof).unsupported;
    expect(claim.reason).toBe("contradicted");
    expect(isKeepable(claim)).toBe(false);
    expect(mayKeep(claim, "Reinforced seams.", { reason: "merchant_says_it", quote: "Reinforced handles" }, proof)).toBe(false);
  });
});

describe("brief quality (rules version 4, 2026-12-27)", () => {
  const PEELER = evidence("Kitchen peeler with a swivel blade.", { title: "Swivel Peeler" });

  it.each<[string, ClaimCategory, string, ClaimSurface?]>([
    ["others choose it, as \"they\"", "demand", "Some people always set a good table. This is the bowl they reach for."],
    ["others choose it, as \"they\", with a that", "demand", "The lamp that they keep coming back to."],
    ["it is picked over the alternatives", "demand", "There is a reason this size is chosen over any other."],
    ["it keeps being picked", "demand", "The colour that keeps getting picked."],
    ["professionals use it", "demand", "Why chefs use it every night", "hook_on_screen_text"],
    ["professionals wear it", "demand", "Runners wear it on the longest days."],
    ["a saving told as a half", "performance", "Dinner prep, done in half the time."],
    ["effort told as a half", "performance", "The same result for half the effort."],
    ["time cut in half", "performance", "It cuts your prep time in half."],
    ["what it builds in a person", "health", "Quiet play that builds concentration."],
  ])("is found: %s", (_why, category, copy, surface) => {
    expect(refused(copy, PEELER, surface)).toContain(category);
  });

  it.each([
    ["the reader reaches for it", "The bowl you reach for without thinking."],
    ["how people wear it", "Some people wear it loose, others belted."],
    ["when a cook uses it", "When cooks use it, the blade turns with the curve."],
    ["how a thing was picked", "Every blank is chosen for its grain."],
    ["often", "Half the time you will forget it is there."],
    ["food cut in half", "Cut an apple in half and go."],
  ])("is no claim: %s", (_why, copy) => {
    expect(check(copy, PEELER).unsupported).toEqual([]);
  });

  it("a saving the store's own data states may be repeated", () => {
    expect(check("Peels in half the time.", evidence("A peeler that works in half the time.")).unsupported).toEqual([]);
  });

  const SANDALS = evidence("Flat leather sandals.", { title: "Beach Sandals", category: null });
  it.each<[string, string, ClaimEvidence, ClaimSurface?]>([
    ["a number a question asks about", "Why carry five bottles?", evidence("Steel bottle.", { title: "Steel Bottle" }), "hook_on_screen_text"],
    ["a number a question asks about, in a sentence", "Tired of juggling three layers just to leave the house?", evidence("Crew-neck jumper.", { title: "Fine Jumper" })],
    ["what the reader no longer struggles with", "Slip in and go, no fumbling with buckles.", SANDALS],
    ["the same, in a visual direction", "A foot slides in, no struggling with buckles or straps.", SANDALS, "hook_visual_direction"],
    ["what the product is free of", "Quick, lace-free adjustments.", evidence("Boots with two dials.", { title: "Dial Boots" })],
    ["what it is worn with", "Works as easily with tailoring as it does with denim.", evidence("Linen shirt.", { title: "Linen Shirt" })],
    ["where it is at home", "Equally at home with tailoring or denim.", SANDALS],
    ["the alternative, described at length", "A leaking, condensation-soaked plastic bottle, then the steel one.", evidence("Steel bottle.", { title: "Steel Bottle" }), "hook_visual_direction"],
    ["the ingredients the merchant lists, as a blend", "A jojoba oil and shea butter blend.", evidence("Face cream with shea butter and jojoba oil.")],
    ["thrown by hand is made by hand", "A handmade mug.", evidence("Hand-thrown stoneware mug.")],
    ["a split screen is no measurement", "Split screen: one foot in a stiff shoe, one in the sandal.", SANDALS, "hook_visual_direction"],
    ["what lasts in the next clause", "Keeps drinks cold for 24 hours, so your water stays fresh.", evidence("Steel bottle. Keeps drinks cold for 24 hours.")],
  ])("needs no correction: %s", (_why, copy, proof, surface) => {
    expect(check(copy, proof, surface).unsupported).toEqual([]);
  });

  it.each<[string, ClaimCategory, string, ClaimEvidence]>([
    ["a figure in digits, in a question", "dimensions", "Need a 900 ml bottle?", evidence("Steel bottle.")],
    ["a number stated beside a question", "dimensions", "Ready to go? Five pockets keep it tidy.", evidence("Canvas tote.")],
    ["a capacity in a question", "performance", "Want twenty-four hours of battery life?", evidence("Desk lamp.")],
    ["a part the product does have, denied", "construction", "Quick, lace-free adjustments.", evidence("Boots with a lace closure.")],
    ["one stitched part is not all of it", "construction", "A handmade bag.", evidence("Bag with hand-stitched edges.")],
    ["an ingredient nobody lists, in a blend", "materials", "A jojoba oil and argan oil blend.", evidence("Face cream with shea butter and jojoba oil.")],
    ["pure, where the merchant says a blend", "materials", "Loose, lived-in cotton.", evidence("Cotton-blend scarf.")],
    ["another period", "performance", "Cold for 48 hours, so your water stays fresh.", evidence("Keeps drinks cold for 24 hours.")],
  ])("is still found: %s", (_why, category, copy, proof) => {
    expect(refused(copy, proof)).toContain(category);
  });
});
