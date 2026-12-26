import { describe, expect, it } from "vitest";
import { CLAIM_CATEGORIES, CREATIVE_RULES_VERSION, SAFETY_GROUPS, type ClaimCategory } from "./claim-rules";
import { checkClaims, claimMessage, claimRuleIds, copyClaimTexts, hookClaimTexts, refusal, type ClaimEvidence, type ClaimSurface } from "./claims";

/** One product's evidence: a description, metafields as [key, value], and current offers and policies. */
function evidence(description = "", over: Partial<Omit<ClaimEvidence, "catalogue">> & { fields?: [string, string][] } = {}): ClaimEvidence {
  const { fields = [], ...rest } = over;
  return {
    title: "Harbour Piece",
    category: "Home & Garden > Kitchen & Dining",
    catalogue: [{ id: "description", key: null, text: description }, ...fields.map(([key, text]) => ({ id: `metafield:${key}`, key, text }))],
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

/** Every category that evidence can support: [copy, evidence that states it, evidence that does not, evidence that denies it]. */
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
  ["patent", "Patented hinge.", "Hinge covered by US patent 9,876,543.", "A patented hinge.", "Not covered by patent 9,876,543."],
  ["award", "Award-winning design.", "Winner of the Red Dot Award 2023.", "Award-winning design.", "Not a Red Dot Award 2023 winner."],
];

describe("each category accepts only the evidence it is allowed (Task 6)", () => {
  it.each(SUPPORTABLE)("%s: %s", (category, copy, states, silent, denies) => {
    const good = check(copy, evidence(states));
    expect(good.unsupported).toEqual([]);
    expect(good.supported).toContainEqual(expect.objectContaining({ category, route: "catalogue", fact_ids: ["description"], source_label: "From your Shopify product data" }));
    expect(refused(copy, evidence(silent))).toContain(category);
    expect(refused(copy, evidence(denies))).toContain(category);
  });

  it.each(SUPPORTABLE)("%s: the title proves nothing (T1): %s", (category, copy) => {
    const title = copy.replace(/\.$/, "");
    expect(refused(copy, evidence("A plain piece.", { title }))).toContain(category);
  });

  it("evidence, comparison and version come from one table with a rule for every category", () => {
    expect(CREATIVE_RULES_VERSION).toBe(1);
    const routes = Object.fromEntries(Object.entries(CLAIM_CATEGORIES).map(([name, rule]) => [name, rule.routes.join()]));
    expect(routes).toEqual({
      safety: "", health: "", certification: "", environmental: "", demand: "", unclassified: "", price: "",
      offer: "discount", store_policy: "store_policy",
      patent: "catalogue", award: "catalogue", origin: "catalogue", performance: "catalogue", compatibility: "catalogue", model_number: "catalogue",
      dimensions: "catalogue", materials: "catalogue", construction: "catalogue", durability: "catalogue",
    });
    expect(new Set(Object.values(CLAIM_CATEGORIES).map((rule) => rule.strictness)).size).toBe(Object.keys(routes).length);
  });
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
    expect(refused("Dishwasher safe.", evidence("Dishwasher safe."))).toEqual([]);
  });
});

/** No route in this phase: refused though the catalogue states it. */
const NO_ROUTE: Array<[ClaimCategory, string[]]> = [
  ["health", ["relieves back pain", "clinically tested", "medical-grade", "heals dry skin", "boosts immunity", "anti-inflammatory"]],
  ["certification", ["certified organic", "CE marked", "dermatologist-tested", "FDA approved", "GOTS", "lab-tested", "meets EU standards"]],
  ["environmental", ["organic cotton", "eco-friendly", "vegan", "cruelty-free", "recyclable", "recycled polyester", "fair trade", "carbon neutral", "biodegradable"]],
  ["demand", ["selling fast", "loved by thousands", "best-selling", "in high demand", "only 3 left", "limited edition", "customers love it", "back in stock"]],
];

describe("claims with no evidence route yet", () => {
  it.each(NO_ROUTE.flatMap(([category, claims]) => claims.map((claim) => [category, claim] as const)))("%s: %s", (category, claim) => {
    const proof = evidence(`Cotton. This is ${claim}.`, { title: claim, fields: [["custom.claim", claim]] });
    expect(check(`It is ${claim}.`, proof).unsupported).toContainEqual(expect.objectContaining({ category, reason: "not_available" }));
  });

  it("everyday words that only look like claims pass", () => {
    for (const phrase of ["Organic curves and quiet lines.", "A welcome relief from fuss.", "No sizing anxiety.", "From your 9-to-5 to dinner at 7pm.", "Wear it 24/7."]) {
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
  it("treats a load as storage only in a storage category, and as safety anywhere else, unknown included", () => {
    const states = "Holds 20 kg.";
    expect(check("Holds 20 kg.", evidence(states, { category: "Home & Garden > Household Supplies > Storage & Organization" })).supported).toHaveLength(1);
    for (const category of ["Hardware > Tools > Ladders", null]) expect(refused("Holds 20 kg.", evidence(states, { category }))).toEqual(["safety"]);
  });
});

describe("words whose meaning depends on the product", () => {
  it.each([
    ["Apparel & Accessories > Clothing > Outerwear", []],
    ["Apparel & Accessories > Jewelry > Watches", ["safety"]],
    ["Electronics > Audio", ["safety"]],
    [null, ["safety"]],
  ] as const)("waterproof in %s", (category, expected) => {
    expect(refused("Waterproof.", evidence("Waterproof.", { category }))).toEqual(expected);
  });
  it("still needs the fact on outerwear", () => {
    const category = "Apparel & Accessories > Clothing > Outerwear";
    expect(refused("Waterproof.", evidence("Water-resistant.", { category }))).toEqual(["durability"]);
    expect(refused("Waterproof.", evidence("Not waterproof.", { category }))).toEqual(["durability"]);
  });
});

describe("names, places and awards", () => {
  it("needs the exact product a compatibility claim names", () => {
    expect(refused("Fits iPhone 15.", evidence("For iPhone 15 Pro."))).toEqual(["compatibility"]);
    expect(refused("Compatible with all phones.", evidence("Compatible with all phones."))).toEqual(["compatibility"]);
    expect(check("Works with all devices.").unsupported[0]).toMatchObject({ reason: "names_nothing" });
    expect(refused("AirPods Pro (2nd generation) case.", evidence("Case for AirPods Pro 2nd generation."))).toEqual([]);
  });
  it("reads an origin in either form, or in an origin field, and never from where it was designed", () => {
    expect(refused("Portuguese-made.", evidence("Made in Portugal."))).toEqual([]);
    expect(refused("Made in Portugal.", evidence("", { fields: [["custom.country_of_origin", "Portugal"]] }))).toEqual([]);
    expect(refused("Made in London.", evidence("Designed in London."))).toEqual(["origin"]);
    expect(refused("Made in Porto Santo.", evidence("Made in Lisbon."))).toEqual(["origin"]);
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
  it("lets the full title name the product, but not state a model number", () => {
    const proof = evidence("A running shoe.", { title: "Air Max 90 GTX200" });
    expect(refused("The Air Max 90 GTX200, for every road.", proof)).toEqual([]);
    expect(refused("Meet GTX200.", proof)).toEqual(["model_number"]);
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
    expect(claimMessage(review.unsupported[0])).toBe('Unsupported claim in the primary text: "Solid oak". The Shopify description or a metafield must state this material. The title alone does not count. Remove it or rephrase.');
    expect(claimRuleIds(check("Solid oak. Loved by thousands. Solid walnut."))).toEqual(["claim_demand", "claim_materials"]);
  });
  it("covers each field of the copy, a note only when there is one, and each text of a hook", () => {
    const copy = { headline: "H", primaryText: "P", description: "D", copywriterNote: "N" };
    expect(copyClaimTexts(copy).map((part) => part.surface)).toEqual(["headline", "primary_text", "description", "writers_note"]);
    expect(copyClaimTexts({ ...copy, copywriterNote: null })).toHaveLength(3);
    expect(hookClaimTexts([{ on_screen_text: "O", primary_text_hook: "P", visual_cue: "V" }]).map((part) => part.surface))
      .toEqual(["hook_on_screen_text", "hook_primary_text", "hook_visual_direction"]);
  });
  it("a refusal lists every claim with what it needs, and names the first three in its message", () => {
    const { unsupported } = check("Solid oak. Loved by thousands. Fire-resistant. Made in Portugal.");
    const { message, claims } = refusal(unsupported, "Please retry.");
    expect(message).toMatch(/^Your Shopify data does not support: "[^"]+", "[^"]+", "[^"]+" and 1 more\. Please retry\.$/);
    expect(claims).toHaveLength(4);
    for (const claim of claims) expect(claim).toEqual({ surface: "primary_text", claim: expect.any(String), category: expect.any(String), reason: expect.any(String), needs: expect.any(String) });
  });
  it("is deterministic, and reads look-alike characters the same way", () => {
    const text = "Fire\u2011resistant, 30 \u00D7 40\u00A0cm, 20\u200B% off.";
    expect(check(text)).toEqual(check(text));
    expect(refused(text).sort()).toEqual(["dimensions", "offer", "safety"]);
  });
});
