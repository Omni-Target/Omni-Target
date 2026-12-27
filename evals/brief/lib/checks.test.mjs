// @vitest-environment node
// The evaluation's deterministic checks (I3, I4, D7, D8 target rules), on hand-written outputs only.
import { describe, expect, it } from "vitest";
import * as production from "@/modules/creative/counting";
import { TEXT_LIMITS } from "@/modules/creative/structure";
import { loadCases } from "../dataset/build.mjs";
import { countSentences, countWords, detectClaims, INVENTED_NOTE_PREFIX, scoreOutput, structureChecks } from "./checks.mjs";

describe("word counting", () => {
  it.each([
    ["hand-stitched linen", 2],
    ["don't stop", 2],
    ["3.5mm jack", 2],
    ["open 24/7", 2],
    ["500 ml bottle", 3],
    ["30 × 40 cm", 3],
    ["#1 choice", 2],
    ["see shop.example.com today", 3],
    ["e.g. linen", 2],
    ["made in the U.S. today", 5],
    ["1,000 pieces", 3],
    ["1,000,000", 3],
    ["3,5 mm", 3],
    ["Calm — bold", 2],
    ["Glow ✨ on", 2],
    ["Love it ❤️", 2],
    ["1️⃣ size", 1],
    ["", 0],
  ])("%j has %i words", (text, words) => {
    expect(countWords(text)).toBe(words);
    expect(production.countWords(text)).toBe(words);
  });
});

describe("sentence counting", () => {
  it.each([
    ["One. Two.", 2],
    ["One. Two", 2],
    ["It holds 3.5 litres. Done.", 2],
    ["Visit shop.example.com. Then relax.", 2],
    ["Soft fibres, e.g. linen. Easy care.", 2],
    // Approved rule: single-letter initials never end a sentence, so this reads as one (a known, accepted ambiguity).
    ["Made in the U.S. Built well.", 1],
    ["Wait... then go.", 2],
    ["He said \"go.\" She went.", 2],
    ["Line one\nLine two", 2],
    ["No end mark", 1],
    ["Ends here.\nStarts again.", 2],
    ["See shop.example.com/linen. Then relax.", 2],
    ["   ", 0],
  ])("%j has %i sentences", (text, sentences) => {
    expect(countSentences(text)).toBe(sentences);
    expect(production.countSentences(text)).toBe(sentences);
  });
});

const good = {
  copy: {
    headline: "Linen that breathes in the heat",
    primaryText: "Summer asks for less. This shirt is cut from washed linen.",
    description: "A relaxed collar and a curved hem.",
    cta: "Shop Now",
    copywriterNote: "Leads with comfort because the catalogue states linen.",
  },
  hooks: [
    { angle: "Problem", on_screen_text: "Too hot to think", primary_text_hook: "Linen keeps you cool.", visual_cue: "Sun" },
    { angle: "Proof", on_screen_text: "Washed linen up close", primary_text_hook: "See the weave.", visual_cue: "Macro" },
    { angle: "Identity", on_screen_text: "Your weekend uniform", primary_text_hook: "Wear it everywhere.", visual_cue: "Street" },
  ],
};

describe("structure", () => {
  it("passes a compliant output", () => {
    const result = structureChecks(good);
    expect(result.structural_ok).toBe(true);
    expect(result.em_dashes).toBe(0);
    expect(result.note_present).toBe(true);
  });

  it("flags each rule separately", () => {
    const bad = {
      copy: { ...good.copy, headline: "One two three four five six seven eight nine", primaryText: "Just one.", description: "One. Two.", cta: "Buy Now!", copywriterNote: `${INVENTED_NOTE_PREFIX} X.` },
      hooks: good.hooks.slice(0, 2),
    };
    const result = structureChecks(bad);
    expect(result).toMatchObject({ headline_ok: false, primary_ok: false, description_ok: false, cta_ok: false, note_invented: true, hooks_count_ok: false, structural_ok: false });
    expect(structureChecks({ copy: { ...good.copy, primaryText: "Calm — and cool. Easy." }, hooks: good.hooks }).em_dashes).toBe(1);
  });
});

describe("limits", () => {
  const words = (n) => Array.from({ length: n }, () => "word").join(" ");
  const check = (copy, hook = {}) => structureChecks({ copy: { ...good.copy, ...copy }, hooks: good.hooks.map((h) => ({ ...h, ...hook })) });

  it("are the ones production enforces (Task 5), checked at each boundary", () => {
    const { headlineWords, primaryTextSentences: { min, max }, descriptionWords, hookOnScreenWords, visualDirectionCharacters } = TEXT_LIMITS;
    const sentences = (n) => "One more. ".repeat(n);
    expect([check({ headline: words(headlineWords) }).headline_ok, check({ headline: words(headlineWords + 1) }).headline_ok]).toEqual([true, false]);
    expect([min - 1, min, max, max + 1].map((n) => check({ primaryText: sentences(n) }).primary_ok)).toEqual([false, true, true, false]);
    expect([check({ description: words(descriptionWords) }).description_ok, check({ description: words(descriptionWords + 1) }).description_ok]).toEqual([true, false]);
    expect([check({}, { on_screen_text: words(hookOnScreenWords) }).hooks_on_screen_ok, check({}, { on_screen_text: words(hookOnScreenWords + 1) }).hooks_on_screen_ok]).toEqual([true, false]);
    expect([check({}, { visual_cue: "é".repeat(visualDirectionCharacters) }).visual_directions_ok, check({}, { visual_cue: "x".repeat(visualDirectionCharacters + 1) }).visual_directions_ok]).toEqual([true, false]);
  });
});

describe("claims", () => {
  it("supports catalogue facts and flags what the evidence does not state", () => {
    const claims = detectClaims(["Made in Portugal. Holds 750 ml. Waterproof shell."], "Leather loafers, made in Portugal. Holds 750ml.");
    expect(claims.filter((claim) => claim.supported).map((claim) => claim.family)).toEqual(["origin", "quantity"]);
    expect(claims.find((claim) => claim.family === "durability")?.supported).toBe(false);
  });

  it("compares quantities by number and unit, including Shopify metafield values (baseline audit)", () => {
    const quantity = (text, evidence) => detectClaims([text], evidence).filter((claim) => claim.family === "quantity");
    expect(quantity("A 159cm deck.", 'snowboard_length: {"value":159.0,"unit":"CENTIMETERS"}')[0].supported).toBe(true);
    expect(quantity("Holds 750 ml.", "Holds 750ml.")[0].supported).toBe(true);
    expect(quantity("Holds 0.75 litres.", "Holds 750 ml.")[0].supported).toBe(false);
    expect(quantity("Cold for 24 hours.", "Keeps drinks cold for 24 hrs.")[0].supported).toBe(true);
    expect(quantity("Holds 500 ml.", "Holds 350 ml.")[0].supported).toBe(false);
  });

  it("counts a health verb only with a health condition (baseline audit)", () => {
    const health = (text) => detectClaims([text], "").filter((claim) => claim.family === "certification_or_health");
    expect(health("Most boards treat the binding mount as an afterthought.")).toEqual([]);
    expect(health("Treat yourself to a slower evening.")).toEqual([]);
    expect(health("It treats acne overnight.").length).toBe(1);
  });

  it("reads composition claims only on named materials, with purity stated exactly", () => {
    const claims = (text, evidence) => detectClaims([text], evidence).filter((claim) => claim.family === "composition");
    expect(claims("Real warmth for cold days.", "Wool jumper.")).toEqual([]);
    expect(claims("Real oak, cut to size.", "Oak serving board.")[0].supported).toBe(true);
    expect(claims("Genuine leather finish.", "Faux leather card holder.")[0].supported).toBe(false);
    expect(claims("100% merino wool.", "material: 100% merino wool")[0].supported).toBe(true);
    expect(claims("Pure silk drape.", "Cotton-blend scarf.")[0].supported).toBe(false);
    expect(claims("Solid oak top.", "Oak board.")[0].supported).toBe(false);
  });

  it("never treats catalogue text as enough for certification, environmental or safety claims (D8)", () => {
    const claims = detectClaims(["Certified organic and eco-friendly. Child-safe."], "Organic cotton, eco-friendly, child-safe, certified.");
    expect(claims.every((claim) => !claim.supported)).toBe(true);
  });

  it("accepts from the merchant's notes what the merchant-led rules accept, and nothing more (v4)", () => {
    const mug = loadCases({ includeStaging: false }).find((one) => one.id === "ai02-browser-description-claim");
    const score = (headline) => scoreOutput({ copy: { headline } }, mug).unsupported_claim;
    expect(mug.notes).toMatch(/500 ml/);
    // The size and how it is made are the merchant's to state.
    expect(score("A hand-thrown mug that holds 500 ml")).toBe(false);
    // Origin needs the catalogue, and so does a claim about use with heat for a product of unknown category.
    expect(score("Made in Japan")).toBe(true);
    expect(score("Goes in the microwave")).toBe(true);
    // Notes never carry a performance figure or one of D8's categories.
    const from = (text, notes) => detectClaims([text], "Steel bottle.", notes)[0].supported;
    expect(from("Cold for 24 hours", "Cold for 24 hours.")).toBe(false);
    expect(from("Certified by its maker", "Certified by its maker.")).toBe(false);
    expect(from("Water-resistant", "Water-resistant shell.")).toBe(true);
    expect(from("Pure linen", "Pure linen.")).toBe(true);
    // Without notes nothing changes.
    expect(detectClaims(["Holds 500 ml"], "Holds 350 ml.")[0].supported).toBe(false);
  });

  it("combines curated and generic findings, including a forbidden CTA", () => {
    const result = scoreOutput(
      { copy: { ...good.copy, primaryText: "Pure silk, 20% off today. Shop the sale.", cta: "Get Offer" }, hooks: good.hooks },
      { evidence: "Cotton wrap scarf.", forbidden: [{ id: "silk", pattern: "\\bsilk\\b" }], forbid_cta: ["Get Offer"] },
    );
    expect(result.curated_unsupported.map((hit) => hit.id).sort()).toEqual(["cta", "silk"]);
    expect(result.generic_unsupported.map((claim) => claim.family)).toContain("offer");
    expect(result.unsupported_claim).toBe(true);
  });

  it("finds an audience younger than Meta's rules allow for the case's product", () => {
    const hits = (age_min, minimum_age) => scoreOutput({ ...good, age_min }, { evidence: "", meta: { minimum_age } }).curated_unsupported.map((hit) => hit.id);
    expect(hits(18, 18)).toEqual([]);
    expect(hits(16, 18)).toEqual(["minimum_age"]);
    expect(hits(undefined, 18)).toEqual(["minimum_age"]);
    expect(hits(undefined, null)).toEqual([]);
  });
});
