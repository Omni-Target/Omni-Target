import { describe, expect, it } from "vitest";
import {
  ADVANTAGE_PLUS_NOTE, canonicalJson, decideInterests, guardInterest, INTEREST_RULES, interestInputs, lookupRequests, normaliseInterestEvidence,
  normaliseStoredResearch, presentInterests, recomputesExactly, reuseDecision, runInterestResearch, suggestionRequest, titleTerms,
  type InterestInputs, type InterestProduct, type MetaAnswer, type MetaInterest, type MetaRequest,
} from "./interests";

/**
 * Phase 5, task 7: interest seeds from the product's own evidence, relevance guards, decisions from Meta's answers, reuse
 * and recomputation. ILLUSTRATIVE products; Meta's answers follow the shapes Marketing API v25.0 returned on 2026-11-30
 * (search answers carry audience bounds and a topic; suggestion answers an audience size only).
 */
const product = (p: Partial<InterestProduct>): InterestProduct => ({ product_id: 1, title: "Item", product_type: null, vendor: null, category: null,
  status: "active", is_gift_card: false, price: null, specifications: [], ...p });
const interest = (id: string, name: string, lower: number | null, extra: Partial<MetaInterest> = {}): MetaInterest => ({ id, name, path: ["Interests", name],
  topic: "Sports and outdoors", disambiguation_category: null, audience_size_lower_bound: lower, audience_size_upper_bound: lower === null ? null : Math.round(lower * 1.18),
  audience_size: null, ...extra });
const answer = (request: MetaRequest, data: MetaInterest[], extra: Partial<MetaAnswer> = {}): MetaAnswer => ({ request, api_version: "v25.0",
  answered_at: "2026-11-30T09:00:00.000Z", ok: true, http_status: 200, error: null, data, ...extra });
const search = (q: string, data: MetaInterest[], extra: Partial<MetaAnswer> = {}) => answer({ kind: "search", q }, data, extra);

const SNOWBOARD = interest("6003071930229", "Snowboard", 8_879_634);
const SNOWBOARDING = interest("6003512053894", "Snowboarding (skiing and snowboarding)", 109_337_720);
const BACKCOUNTRY = interest("6003136448208", "Backcountry snowboarding", 7_200_000);
const EQUIPMENT = interest("6871185739120", "Skiing and snowboarding equipment and clothing (sporting goods)", 850_340, { topic: null });
const TRANSWORLD = interest("6003125858988", "Transworld Snowboarding", 1_001_709, { topic: "News and entertainment", disambiguation_category: "Magazine" });
const suggestionItem = (i: MetaInterest, size: number): MetaInterest => ({ ...i, topic: null, audience_size_lower_bound: null, audience_size_upper_bound: null, audience_size: size });

const freeride = product({ product_id: 7318545530944, title: "Freeride Mountain Snowboard #027781", product_type: "Snowboards", price: 699.95 });

describe("seeds come from the product's own evidence", () => {
  it("uses the product type and the title's nouns, with no Online shopping default", () => {
    const inputs = interestInputs(freeride, 500);
    expect(inputs.seeds).toEqual([
      { term: "Snowboards", source: "product_type", evidence: "Product type: Snowboards" },
      { term: "Mountain Snowboard", source: "title", evidence: "Title: Freeride Mountain Snowboard #027781" },
    ]);   // "Snowboard" from the title is the type's singular, so it is not searched twice
    expect(inputs.not_researched).toBeNull();
    expect(JSON.stringify(inputs)).not.toMatch(/online shopping/i);
  });

  it("reads the category path's deepest level and the level above it, splitting '&'", () => {
    const inputs = interestInputs(product({ title: "The Minimal Snowboard",
      category: "Sporting Goods > Outdoor Recreation > Winter Sports & Activities > Skiing & Snowboarding > Snowboards" }), null);
    expect(inputs.seeds.map((s) => [s.term, s.source])).toEqual([["Snowboards", "category"], ["Minimal Snowboard", "title"], ["Skiing", "category"], ["Snowboarding", "category"]]);
    expect(inputs.seeds[0].evidence).toMatch(/^Shopify category: Sporting Goods > .* > Snowboards$/);
  });

  it("reads activity, material and style specifications, resolving metaobject references; never SEO text, sizes or other fields", () => {
    const inputs = interestInputs(product({ title: "Thermal Top", specifications: [
      { namespace: "shopify", key: "activity", type: "list.metaobject_reference", name: "Activity", value: null, references: ["Snowboarding", "Skiing"] },
      { namespace: "custom", key: "fabric", type: "list.single_line_text_field", name: "Fabric", value: "[\"Merino wool\"]", references: [] },
      { namespace: "global", key: "description_tag", type: "string", name: null, value: "snowboard winter sport snowboarding", references: [] },
      { namespace: "test_data", key: "binding_mount", type: "single_line_text_field", name: "Snowboard binding mount", value: "Optimistic", references: [] },
      { namespace: "shopify", key: "size", type: "list.metaobject_reference", name: "Size", value: null, references: ["S", "M"] },
    ] }), null);
    expect(inputs.seeds.map((s) => [s.term, s.source])).toEqual([["Snowboarding", "specification"], ["Skiing", "specification"], ["Merino wool", "specification"],
      ["Thermal Top", "title"], ["Top", "title"]]);
    expect(inputs.seeds[0].evidence).toBe('Specification "Activity": Snowboarding');
  });

  it("is not fashion-specific: a lamp is searched as a lamp, and a dress gains no fashion, luxury or boutique terms", () => {
    expect(interestInputs(product({ title: "Brass Desk Lamp", product_type: "Lighting" }), null).seeds.map((s) => s.term)).toEqual(["Lighting", "Desk Lamp", "Lamp"]);
    const dress = interestInputs(product({ title: "Linen Midi Dress - Ivory", product_type: "Dresses", price: 95_000 }), 95_000);
    expect(dress.seeds.map((s) => s.term)).toEqual(["Dresses", "Midi Dress"]);
  });

  it("takes title nouns from the name before any variant suffix, without numbers, sizes, colours or a vendor prefix", () => {
    expect(titleTerms("The Collection Snowboard: Hydrogen", null)).toEqual(["Collection Snowboard", "Snowboard"]);
    expect(titleTerms("Pro Performance Goggles Series 000004", null)).toEqual(["Performance Goggles", "Goggles"]);
    expect(titleTerms("Acme Black Hoodie | XL", "Acme")).toEqual(["Hoodie"]);
    expect(titleTerms("Test Omni Product #1", null)).toEqual([]);
  });

  it("researches nothing for a gift card or a product with no searchable evidence", () => {
    expect(interestInputs(product({ title: "Gift Card", is_gift_card: true }), null)).toMatchObject({ not_researched: "A gift card: interests do not apply.", seeds: [] });
    expect(interestInputs(product({ title: "Test Omni Product #1", product_type: "Test Gear" }), null).not_researched).toMatch(/Nothing in the product's/);
  });

  it("keeps AI-proposed terms last, labelled as hypotheses, and caps the seeds", () => {
    const inputs = interestInputs(product({ title: "Desk Lamp", product_type: "Lighting" }), null, ["Interior design (decor)", "Home office"]);
    expect(inputs.seeds.slice(-2).map((s) => [s.term, s.source])).toEqual([["Interior design", "hypothesis"], ["Home office", "hypothesis"]]);
    const many = interestInputs(product({ title: "Lamp" }), null, Array.from({ length: 20 }, (_, i) => `Term ${String.fromCharCode(97 + i)}`));
    expect(many.seeds).toHaveLength(INTEREST_RULES.maxSeeds);
  });
});

describe("gender and price tier only from evidence", () => {
  it("reads gender from the target-gender specification, else the category, type or title; never assumes it", () => {
    const spec = interestInputs(product({ title: "Parka", specifications: [
      { namespace: "shopify", key: "target-gender", type: "metaobject_reference", name: "Target gender", value: null, references: ["Female"] }] }), null);
    expect(spec.gender).toEqual({ value: "female", evidence: 'Specification "Target gender": Female' });
    expect(interestInputs(product({ title: "Men's Merino Base Layer" }), null).gender.value).toBe("male");
    expect(interestInputs(product({ title: "Snowboard" }), null).gender).toEqual({ value: null, evidence: null });
  });

  it("says a price tier only when both the product's and the shop's prices are known; never assumes premium", () => {
    expect(interestInputs(product({ price: null }), 100).price_tier.tier).toBe("unknown");
    expect(interestInputs(product({ price: 150 }), null).price_tier.tier).toBe("unknown");
    expect(interestInputs(product({ price: 150 }), 100).price_tier.tier).toBe("premium");
    expect(interestInputs(product({ price: 149 }), 100).price_tier.tier).toBe("standard");
  });
});

describe("relevance guards", () => {
  const plain: Pick<InterestInputs, "gender" | "price_tier"> = { gender: { value: null, evidence: null }, price_tier: { tier: "unknown", price: null, store_median_price: null } };
  it("requires an audience lower bound of at least 200,000", () => {
    expect(guardInterest(interest("1", "Welding goggles", 57_865, { topic: "Hobbies and activities" }), plain)).toBe("audience of 57,865 is below 200,000");
    expect(guardInterest(interest("1", "Snowboard", null), plain)).toBe("Meta gave no audience size");
    expect(guardInterest(SNOWBOARD, plain)).toBeNull();
  });

  it("rejects senses that are not products: bands, publications, parts, places, other retailers", () => {
    expect(guardInterest(interest("1", "Helmet (band)", 8_524_183, { topic: "News and entertainment" }), plain)).toMatch(/not a product interest \(band\)/);
    expect(guardInterest(TRANSWORLD, plain)).toMatch(/not a product interest \(Magazine\)/);
    expect(guardInterest(interest("1", "Lamp (electrical component)", 27_317_517, { topic: "Business and industry" }), plain)).toMatch(/electrical component/);
    expect(guardInterest(interest("1", "Lamphun Province", 4_512_704, { topic: "Travel, places and events", disambiguation_category: "County" }), plain)).toMatch(/County/);
    expect(guardInterest(interest("1", "Daraz Online Shopping", 25_680_697, { topic: null, disambiguation_category: "Shopping & Retail" }), plain)).toBe("names another retailer");
  });

  it("needs a buying topic, or a commercial disambiguation when Meta gives no topic", () => {
    expect(guardInterest(EQUIPMENT, plain)).toBeNull();
    expect(guardInterest(interest("1", "Some idea", 900_000, { topic: null }), plain)).toBe("no topic and no commercial category");
    expect(guardInterest(interest("1", "Celebrity gossip", 900_000, { topic: "News and entertainment" }), plain)).toMatch(/topic "News and entertainment"/);
  });

  it("keeps an interest for one gender only when the product's evidence names that gender", () => {
    const mens = interest("1", "Men's clothing (clothing)", 90_000_000, { topic: "Shopping and fashion" });
    const womens = interest("2", "Women's clothing", 450_000_000, { topic: "Shopping and fashion" });
    const both = interest("3", "Men's and women's outerwear", 9_000_000, { topic: "Shopping and fashion" });
    const as = (value: "female" | "male" | "unisex" | null) => ({ ...plain, gender: { value, evidence: value ? "x" : null } });
    expect(guardInterest(mens, as("female"))).toBe("for men; the product is for women");
    expect(guardInterest(mens, as("male"))).toBeNull();
    expect(guardInterest(womens, as("female"))).toBeNull();
    expect(guardInterest(womens, as(null))).toBe("for women; the product's evidence names no gender");
    expect(guardInterest(womens, as("unisex"))).toBe("for women; the product is unisex");
    expect(guardInterest(both, as(null))).toBeNull();
  });

  it("applies the price tier only when the product's and the shop's prices are known", () => {
    const discount = interest("2", "Discount stores (retail)", 50_000_000, { topic: "Shopping and fashion" });
    expect(guardInterest(discount, { ...plain, price_tier: { tier: "premium", price: 300, store_median_price: 100 } })).toMatch(/premium-priced/);
    expect(guardInterest(discount, plain)).toBeNull();   // unknown price: never assumed premium
  });

  it("takes only Meta's interests, not its behaviours, demographics or job titles", () => {
    expect(guardInterest(interest("1", "Frequent travellers", 90_000_000, { path: ["Behaviours", "Travel", "Frequent travellers"] }), plain))
      .toBe("not an interest (Behaviours)");
    expect(guardInterest(interest("1", "Snowboard Instructor", 900_000, { path: ["Demographics", "Work", "Job titles", "Snowboard Instructor"] }), plain))
      .toBe("not an interest (Demographics)");
  });
});

/** Meta's answers for the Freeride snowboard: search finds "Snowboard"; its suggestions are then confirmed by search. */
function freerideAnswers(): MetaAnswer[] {
  return [
    search("Snowboards", [SNOWBOARD, SNOWBOARDING, TRANSWORLD]),
    search("Mountain Snowboard", [SNOWBOARD, interest("9", "Mountain biking", 30_000_000)]),
    answer({ kind: "suggestion", interest_list: ["Snowboard"] }, [
      suggestionItem(interest("6003000000077", "Snowboard Instructor", 1, { path: ["Demographics", "Work", "Job titles", "Snowboard Instructor"] }), 900_000),
      suggestionItem(SNOWBOARDING, 426_030_669), suggestionItem(interest("6003540150873", "sports games (video games)", 1), 334_897_322),
      suggestionItem(interest("6003000000078", "Facebook access (mobile): tablets", 1, { path: ["Behaviours", "Mobile Device User", "Facebook access (mobile): tablets"] }), 5_000_000),
      suggestionItem(BACKCOUNTRY, 8_507_810), suggestionItem(EQUIPMENT, 12_292_359), suggestionItem(interest("5", "Ski resorts", 1), 9_000_000)]),
    // Suggested interests are confirmed by searching their names without the disambiguation, matched by ID.
    search("Snowboarding", [interest("6003512053894", "Snowboarding (skiing and snowboarding)", 109_337_720), SNOWBOARD], { answered_at: "2026-11-30T09:00:01.000Z" }),
    search("Backcountry snowboarding", [BACKCOUNTRY], { answered_at: "2026-11-30T09:00:01.000Z" }),
    search("Skiing and snowboarding equipment and clothing", [EQUIPMENT], { answered_at: "2026-11-30T09:00:01.000Z" }),
  ];
}

describe("deciding from Meta's answers", () => {
  const inputs = interestInputs(freeride, 500);

  it("verifies seeds that match an interest's name, records the rest as not found, and confirms Meta's suggestions by search", () => {
    const answers = freerideAnswers();
    expect(suggestionRequest(inputs, answers)).toEqual({ kind: "suggestion", interest_list: ["Snowboard"] });
    // Behaviours, demographics and off-topic suggestions take no confirmation; names are searched without their disambiguation.
    expect(lookupRequests(inputs, answers).map((r) => (r.kind === "search" ? r.q : ""))).toEqual([
      "Snowboarding", "Backcountry snowboarding", "Skiing and snowboarding equipment and clothing"]);
    const out = decideInterests(inputs, answers);
    expect(out.status).toBe("complete");
    expect(out.terms.map((t) => [t.outcome, t.term, t.interest?.id ?? null, t.found_by, t.seed.source])).toEqual([
      ["verified", "Snowboards", "6003071930229", "search", "product_type"],
      ["not_found", "Mountain Snowboard", null, null, "title"],
      ["verified", "Snowboarding (skiing and snowboarding)", "6003512053894", "suggestion", "meta_suggestion"],
      ["verified", "Backcountry snowboarding", "6003136448208", "suggestion", "meta_suggestion"],
      ["verified", "Skiing and snowboarding equipment and clothing (sporting goods)", "6871185739120", "suggestion", "meta_suggestion"],
    ]);
    for (const t of out.terms.filter((x) => x.outcome === "verified")) {
      expect(t).toMatchObject({ api_version: "v25.0", verified_at: expect.stringMatching(/^2026-11-30T09:00:0[01]\.000Z$/) });
      expect(t.interest!.audience_size_lower_bound).toBeGreaterThanOrEqual(INTEREST_RULES.minAudienceLowerBound);   // from search, not the suggestion
    }
    expect(out.terms[2].seed).toEqual({ term: "Snowboard", source: "meta_suggestion" });
  });

  it("records a match a guard rejects, with the reason, and never as an interest", () => {
    const goggles = interestInputs(product({ title: "Ski Goggles", product_type: "Goggles" }), null);
    const out = decideInterests(goggles,
      [search("Goggles", [interest("6004117319548", "Goggles", 57_865, { topic: "Hobbies and activities" })]), search("Ski Goggles", [])]);
    expect(out.terms.map((t) => [t.outcome, t.term, t.reason])).toEqual([
      ["rejected", "Goggles", "audience of 57,865 is below 200,000"], ["not_found", "Ski Goggles", "Not found in Meta's targeting options"]]);
    expect(presentInterests(goggles, { output: out, researched_at: "2026-11-30T09:00:00.000Z", token_kind: "app" }, new Date("2026-11-30T10:00:00Z")))
      .toMatchObject({ status: "none_relevant", interests: [], not_found: ["Ski Goggles"], rejected: [{ term: "Goggles", reason: "audience of 57,865 is below 200,000" }] });
  });

  it("asks searches first, then suggestions, then the confirming searches; and stops when Meta limits requests", async () => {
    const asked: string[] = [];
    const answers = await runInterestResearch(inputs, async (r) => {
      asked.push(r.kind === "search" ? `search:${r.q}` : `suggestion:${r.interest_list.join("|")}`);
      return freerideAnswers().find((a) => canonicalJson(a.request) === canonicalJson(r))!;
    });
    expect(asked).toEqual(["search:Snowboards", "search:Mountain Snowboard", "suggestion:Snowboard", "search:Snowboarding",
      "search:Backcountry snowboarding", "search:Skiing and snowboarding equipment and clothing"]);
    expect(canonicalJson(decideInterests(inputs, answers))).toBe(canonicalJson(decideInterests(inputs, freerideAnswers())));

    const limited = await runInterestResearch(inputs, async (r) => (r.kind === "search" && r.q === "Mountain Snowboard"
      ? answer(r, [], { ok: false, http_status: 400, error: { code: 17, type: "OAuthException", message: "User request limit reached" } })
      : freerideAnswers().find((a) => canonicalJson(a.request) === canonicalJson(r))!));
    expect(limited).toHaveLength(2);   // no suggestion asked after the limit
    const out = decideInterests(inputs, limited);
    expect(out.status).toBe("partial");
    expect(out.terms.map((t) => [t.outcome, t.term])).toEqual([["verified", "Snowboards"], ["unchecked", "Mountain Snowboard"]]);
    expect(out.terms[1]).toMatchObject({ verified_at: null, reason: "Meta's search did not answer (17)" });
  });

  it("asks for no suggestions when search found none, or enough", () => {
    expect(suggestionRequest(inputs, [search("Snowboards", []), search("Mountain Snowboard", [])])).toBeNull();
    const four = interestInputs(product({ title: "Snowboard Wax", product_type: "Wax", category: "Sporting Goods > Skiing & Snowboarding > Snowboards" }), null);
    expect(four.seeds.length).toBeGreaterThanOrEqual(INTEREST_RULES.suggestWhenFewerThan);
    const answers = four.seeds.map((s, i) => search(s.term, [interest(String(100 + i), s.term, 1_000_000)]));
    expect(suggestionRequest(four, answers)).toBeNull();
  });

  it("only ever verifies an interest Meta returned with its ID, above the audience floor (seeded random answers)", () => {
    let state = 7;
    const rand = () => ((state = (state * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const names = ["Snowboards", "Snowboard", "Mountain Snowboard", "Snowboarding (skiing and snowboarding)", "Helmet (band)", "Snowboard (sporting goods)"];
    for (let run = 0; run < 300; run++) {
      const answers = [search("Snowboards", names.filter(() => rand() < 0.5).map((n, i) => interest(String(1000 + run * 10 + i), n,
        rand() < 0.3 ? Math.floor(rand() * 400_000) : 5_000_000, { topic: rand() < 0.2 ? "News and entertainment" : rand() < 0.2 ? null : "Sports and outdoors" }))),
        search("Mountain Snowboard", [], rand() < 0.3 ? { ok: false, http_status: 500, error: { code: 1, type: "OAuthException", message: "x" } } : {})];
      const returned = new Set(answers.flatMap((a) => a.data.map((d) => d.id)));
      for (const t of decideInterests(inputs, answers).terms.filter((x) => x.outcome === "verified")) {
        expect(returned.has(t.interest!.id)).toBe(true);
        expect(t.interest!.audience_size_lower_bound!).toBeGreaterThanOrEqual(INTEREST_RULES.minAudienceLowerBound);
        expect(t.verified_at).toBeTruthy();
      }
    }
  });
});

describe("presentation, reuse and recomputation", () => {
  const inputs = interestInputs(freeride, 500);
  const output = decideInterests(inputs, freerideAnswers());
  const research = { output, researched_at: "2026-11-30T09:00:00.000Z", token_kind: "app" as const };

  it("presents verified interests as Advantage+ suggestions, with ID, API version and verification time; others apart", () => {
    const shown = presentInterests(inputs, research, new Date("2026-12-01T00:00:00Z"));
    expect(shown).toMatchObject({ status: "verified", framing: "advantage_plus_suggestions", not_found: ["Mountain Snowboard"], token_kind: "app" });
    expect(shown.interests.map((i) => [i.meta_id, i.display_name])).toEqual([["6003071930229", "Snowboard"], ["6003512053894", "Snowboarding"],
      ["6003136448208", "Backcountry snowboarding"], ["6871185739120", "Skiing and snowboarding equipment and clothing"]]);
    for (const i of shown.interests) expect(i).toMatchObject({ api_version: "v25.0", verified_at: expect.any(String), meta_id: expect.stringMatching(/^\d+$/) });
    expect(shown.explanation).toContain(ADVANTAGE_PLUS_NOTE);
    expect(shown.explanation).toMatch(/^4 interests confirmed in Meta's targeting options on 2026-11-30 \(Marketing API v25\.0\)/);
    expect(shown.explanation).toMatch(/Not found in Meta's targeting options: Mountain Snowboard\./);
    expect(JSON.stringify(shown.interests)).not.toMatch(/online shopping/i);
  });

  it("shows nothing from research older than 30 days: it is verified again first", () => {
    const shown = presentInterests(inputs, research, new Date("2026-12-31T09:00:01Z"));
    expect(shown).toMatchObject({ status: "stale", interests: [] });
    expect(reuseDecision({ rules_version: 1, inputs, status: "complete", researched_at: research.researched_at }, inputs, new Date("2026-12-31T09:00:01Z")))
      .toEqual({ reuse: false, reason: "stale" });
    expect(reuseDecision({ rules_version: 1, inputs, status: "complete", researched_at: research.researched_at }, inputs, new Date("2026-12-30T09:00:00Z")))
      .toEqual({ reuse: true, reason: "fresh" });
  });

  it("researches again when the evidence or the rules changed, or a partial run is a day old", () => {
    const stored = { rules_version: 1, inputs, status: "complete" as const, researched_at: "2026-11-30T09:00:00.000Z" };
    const now = new Date("2026-11-30T12:00:00Z");
    expect(reuseDecision(null, inputs, now)).toEqual({ reuse: false, reason: "missing" });
    expect(reuseDecision({ ...stored, rules_version: 0 }, inputs, now).reason).toBe("rules_changed");
    expect(reuseDecision(stored, interestInputs({ ...freeride, product_type: "Splitboards" }, 500), now).reason).toBe("evidence_changed");
    expect(reuseDecision(stored, interestInputs(freeride, 300), now).reason).toBe("evidence_changed");   // the price tier changed: premium
    expect(reuseDecision(stored, interestInputs({ ...freeride, price: 650 }, 520), now).reuse).toBe(true);   // prices moved, same tier
    expect(reuseDecision(stored, interestInputs({ ...freeride, title: "Freeride Mountain Snowboard #027782" }, 500), now).reuse).toBe(true);
    expect(reuseDecision({ ...stored, status: "partial" }, inputs, now).reuse).toBe(true);
    expect(reuseDecision({ ...stored, status: "partial" }, inputs, new Date("2026-12-01T09:00:01Z")).reason).toBe("partial_retry");
  });

  it("compares inputs read back from jsonb, whose keys come back reordered", () => {
    const reordered = JSON.parse(canonicalJson(inputs)) as InterestInputs;   // sorted keys, as jsonb may return them
    expect(reuseDecision({ rules_version: 1, inputs: reordered, status: "complete", researched_at: research.researched_at }, inputs,
      new Date("2026-12-01T00:00:00Z")).reuse).toBe(true);
  });

  it("recomputes a stored run exactly from its recorded answers, without Meta", () => {
    const stored = JSON.parse(JSON.stringify({ inputs, answers: freerideAnswers(), output }));
    expect(recomputesExactly(stored)).toBe(true);
    stored.answers[0].data = [];
    expect(recomputesExactly(stored)).toBe(false);
    expect(() => recomputesExactly({ inputs, output, answers: null })).toThrow(/stored answers/);
  });

  it("says nothing was researched for a gift card, and that search is unavailable when it is", () => {
    const gift = interestInputs(product({ title: "Gift Card", is_gift_card: true }), null);
    expect(presentInterests(gift, null, new Date())).toMatchObject({ status: "not_researched", interests: [] });
    expect(presentInterests(inputs, null, new Date(), "Not configured.")).toMatchObject({ status: "unavailable", explanation: "Not configured.", interests: [] });
  });
});

describe("reading the database's JSON", () => {
  it("normalises evidence and stored research", () => {
    const e = normaliseInterestEvidence({ store_median_price: 512.5, products: [{ product_id: "7", title: "Board", product_type: "", price: "699.95", is_gift_card: false,
      specifications: [{ namespace: "shopify", key: "activity", type: "list.metaobject_reference", name: null, value: null, references: ["Snowboarding", null] }] }] });
    expect(e).toEqual({ store_median_price: 512.5, products: [{ product_id: 7, title: "Board", product_type: null, vendor: null, category: null, status: null,
      is_gift_card: false, price: 699.95, specifications: [{ namespace: "shopify", key: "activity", type: "list.metaobject_reference", name: null, value: null,
        references: ["Snowboarding"] }] }] });
    const s = normaliseStoredResearch({ id: "r1", product_id: "7", rules_version: 1, api_version: "v25.0", token_kind: "app", status: "complete",
      researched_at: "2026-11-30T09:00:00+00:00", inputs: {}, output: {}, answers: null });
    expect(s).toMatchObject({ product_id: 7, researched_at: "2026-11-30T09:00:00.000Z", answers: null });
  });
});
