import { describe, expect, it } from "vitest";
import { claimEvidenceFromSnapshot } from "@/modules/briefs/evidence-package/claim-evidence";
import { FIT_LINE, TSHIRT_COPY, TSHIRT_FACTS, TSHIRT_FIT, TSHIRT_TITLE, WAISTBAND_SENTENCE } from "./__fixtures__/tshirt";
import { FINAL_READ_CONTRACT, FINAL_READ_SYSTEM, finalReadRequest, flaggedBy, isFlagged, PHOTO_READ_CONTRACT, PHOTO_READ_SYSTEM, type Finding } from "./final-read";
import { TEXT_LIMITS } from "./structure";

/** The final read (D21, D25): the model points at lines and writes them again, and code decides what that does. */
const evidence = claimEvidenceFromSnapshot({ title: "Ember Oak Desk", brandName: "Ember", description: "Handmade. Solid oak construction. Two drawers slide on wooden runners.", siblingTitles: [] });
const LINES = [
  { field: "headline", text: "Ember Oak Desk" },
  { field: "primaryText", text: "Handmade from solid oak. I was sure I'd hate it. Then it turned out lovely! Two drawers slide on wooden runners." },
  { field: "description", text: "" },
  { field: "hook_1.on_screen_text", text: "Other desks wobble" },
];
const finding = (change: Partial<Finding>): Finding => ({ line: "primaryText", quote: "solid oak", kind: "not_in_shop_text", certain: "yes", why: "The merchant does not say it.", ...change });
const read = (...changes: Array<Partial<Finding>>) => flaggedBy(changes.map(finding), LINES, evidence);
/** The sentences of a line that a read leaves in. */
const left = (flagged: ReturnType<typeof read>["flagged"], sentences: string[]) => sentences.filter((sentence) => !flagged.some((one) => isFlagged(one, sentence)));
const SENTENCES = ["Handmade from solid oak.", "I was sure I'd hate it.", "Then it turned out lovely!", "Two drawers slide on wooden runners."];

describe("what a finding does", () => {
  it("a certain one takes out the sentence it quotes, whatever its case and punctuation", () => {
    const { flagged, doubts } = read({ quote: "then it turned out lovely", kind: "customer_opinion" });
    expect(doubts).toEqual([]);
    expect(flagged).toMatchObject([{ field: "primaryText", kind: "customer_opinion", category: "demand" }]);
    expect(left(flagged, SENTENCES)).toEqual([SENTENCES[0], SENTENCES[1], SENTENCES[3]]);
  });

  it("a quote that runs over two sentences takes out both, never half of it", () => {
    expect(left(read({ quote: "I was sure I'd hate it. Then it turned out lovely!", kind: "customer_opinion" }).flagged, SENTENCES)).toEqual([SENTENCES[0], SENTENCES[3]]);
  });

  it("a quote that is not in the line takes out the whole line", () => {
    for (const quote of ["turned out great", ""]) {
      const { flagged } = read({ quote, kind: "customer_opinion" });
      expect(flagged).toMatchObject([{ quote: null }]);
      expect(left(flagged, SENTENCES)).toEqual([]);
    }
  });

  it("one that is not certain may not stay as it is either (D25)", () => {
    const { flagged, doubts } = read({ certain: "no", quote: "turned out lovely" });
    expect(flagged).toMatchObject([{ field: "primaryText", finding: { certain: "no" } }]);
    expect(doubts).toEqual([]);
  });

  it("a run of words the merchant uses exactly is no invention, but one shared word shows nothing", () => {
    expect(read({ quote: "drawers slide on wooden runners" })).toMatchObject({ flagged: [], doubts: [{}] });
    expect(read({ quote: "runners" }).flagged).toHaveLength(1);
    // Said by the merchant, and still kept out: the exception is for invention alone.
    expect(read({ quote: "drawers slide on wooden runners", kind: "safety_or_health" }).flagged).toHaveLength(1);
  });

  it("the product's own name is never taken out", () => {
    for (const quote of ["Oak Desk", "Ember Oak Desk", "a slip"]) expect(read({ line: "headline", quote }).flagged).toEqual([]);
  });

  it("a finding on a line that is empty or not in this ad does nothing", () => {
    expect(read({ line: "description" }, { line: "hook_3.visual_cue" })).toEqual({ flagged: [], doubts: [] });
  });
});

describe("the T-shirt whose first sentence was not true (2026-12-28)", () => {
  const shop = (...said: string[]) => claimEvidenceFromSnapshot({ title: TSHIRT_TITLE, brandName: "Omni Dev", description: said.join(" "), siblingTitles: [] });
  const AD = (["headline", "primaryText", "description"] as const).map((field) => ({ field, text: TSHIRT_COPY[field] }));
  const readTee = (said: ReturnType<typeof shop>, ...changes: Array<Partial<Finding>>) => flaggedBy(changes.map(finding), AD, said);
  const REST = ["The Cotton Jersey T Shirt hugs the body in stretchy, lightweight cotton with an incredibly soft feel.", "Picture it with your favorite trousers, then find your size in S, M or L."];

  it.each(["contradicts_photo", "not_in_shop_text"] as const)("the waistband sentence goes, and only that one, when it is reported as %s", (kind) => {
    const { flagged, doubts } = readTee(shop(TSHIRT_FACTS, TSHIRT_FIT), { quote: "Your tee meets your waistband", kind });
    expect(doubts).toEqual([]);
    expect(flagged).toMatchObject([{ field: "primaryText", kind, category: "statement" }]);
    expect([WAISTBAND_SENTENCE, ...REST].filter((sentence) => !isFlagged(flagged[0], sentence))).toEqual(REST);
  });

  it("the photo never touches what the merchant says in those words", () => {
    for (const certain of ["yes", "no"] as const) {
      expect(readTee(shop(TSHIRT_FACTS), { kind: "contradicts_photo", quote: "hits below the natural waist", certain })).toMatchObject({ flagged: [], doubts: [{}] });
    }
  });

  it("\"fits true to size\" goes when only the sizes suggest it, and stays when the merchant says it", () => {
    const fit = { line: "description", quote: "the tee fits true to size", why: "Only the sizes on sale are given." };
    const { flagged } = readTee(shop(TSHIRT_FACTS, "Sizes: S, M, L."), fit);
    expect(flagged).toMatchObject([{ field: "description", kind: "not_in_shop_text" }]);
    expect(isFlagged(flagged[0], FIT_LINE)).toBe(true);
    expect(readTee(shop(TSHIRT_FACTS, TSHIRT_FIT), { ...fit, quote: "fits true to size" })).toMatchObject({ flagged: [], doubts: [{ line: "description" }] });
  });
});

describe("what the reader is asked", () => {
  it("is told about the photo only when it has one: the rest of its instructions are the same, word for word", () => {
    const start = PHOTO_READ_SYSTEM.indexOf("THE PRODUCT'S PHOTO");
    const end = PHOTO_READ_SYSTEM.indexOf("THE RULES THE WRITER WAS GIVEN");
    expect(PHOTO_READ_SYSTEM.slice(0, start) + PHOTO_READ_SYSTEM.slice(end)).toBe(FINAL_READ_SYSTEM);
    expect(FINAL_READ_SYSTEM).not.toMatch(/photo/i);
    // It can show a line to be wrong, and never supports one.
    for (const rule of ["The photo never supports a line", "is still not_in_shop_text", "the merchant's words stand", "never from the photo"]) expect(PHOTO_READ_SYSTEM).toContain(rule);
    // Without a photo there is no such finding to give.
    const contradiction = { findings: [finding({ kind: "contradicts_photo" })], rewrites: [] };
    expect([PHOTO_READ_CONTRACT.check(contradiction).ok, FINAL_READ_CONTRACT.check(contradiction).ok]).toEqual([true, false]);
  });

  it("is told that a fit is a fact like any other, and that sizes on sale do not give one", () => {
    expect(FINAL_READ_SYSTEM).toContain("that a product is sold in several sizes does not say how it fits");
  });

  it("shows what the merchant says and every line of the ad by its ID, and no empty one", () => {
    const request = finalReadRequest("Product: Ember Oak Desk", { ...evidence, merchant: [...evidence.merchant, { source: "notes", text: "Our best desk yet.", id: "n", key: null }] }, LINES);
    expect(request).toContain("Product: Ember Oak Desk");
    expect(request).toContain("Brand: Ember");
    expect(request).toContain("notes for this brief: Our best desk yet.");
    expect(request).toContain('hook_1.on_screen_text: "Other desks wobble"');
    expect(request).not.toContain("description:");
  });

  it("does not send the merchant's notes again when they repeat the product's description", () => {
    const description = "Handmade. Solid oak construction. Two drawers slide on wooden runners.";
    const request = finalReadRequest(`What the merchant says: ${description}`, { ...evidence, merchant: [...evidence.merchant, { source: "notes", text: `${description}\n`, id: "n", key: null }] }, LINES);
    expect(request.split("Two drawers").length - 1).toBe(2); // The facts, and the ad's own line.
    expect(request).toContain("notes for this brief: None beyond the above");
  });

  it("shows what the brand and Meta ask of any text, for its rewrites alone, and nothing when they ask nothing", () => {
    expect(finalReadRequest("Product: Ember Oak Desk", evidence, LINES, ["", 'Words this brand never uses: "cozy".'])).toMatch(/For your rewrites alone\..*\nWords this brand never uses: "cozy"\.$/);
    expect(finalReadRequest("Product: Ember Oak Desk", evidence, LINES, ["", ""])).not.toContain("For your rewrites");
  });

  it("is told to take every fact of a rewrite from the merchant, and the form each line keeps", () => {
    for (const rule of ["Each fact in it must be in what the merchant says", `at most ${TEXT_LIMITS.headlineWords} words`, `at most ${TEXT_LIMITS.hookOnScreenWords} words`]) expect(FINAL_READ_SYSTEM).toContain(rule);
  });

  it("is given the writer's rules, and may answer only about the lines of a brief", () => {
    expect(FINAL_READ_SYSTEM).toContain("THE RULES THE WRITER WAS GIVEN");
    const accepts = (findings: unknown[], rewrites: unknown[] = []) => FINAL_READ_CONTRACT.check({ findings, rewrites }).ok;
    expect([accepts([finding({})], [{ line: "primaryText", text: "Handmade." }]), accepts([finding({})], [{ line: "cta", text: "Buy" }]), FINAL_READ_CONTRACT.check({ findings: [] }).ok]).toEqual([true, false, false]);
    expect([accepts([]), accepts([finding({ line: "hook_3.visual_cue" })])]).toEqual([true, true]);
    expect([accepts([finding({ line: "hook_4.visual_cue" })]), accepts([{ ...finding({}), text: "A better line." }])]).toEqual([false, false]);
  });
});
