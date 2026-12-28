import { describe, expect, it } from "vitest";
import { claimEvidenceFromSnapshot } from "@/modules/briefs/evidence-package/claim-evidence";
import { FINAL_READ_CONTRACT, FINAL_READ_SYSTEM, finalReadRequest, flaggedBy, isFlagged, type Finding } from "./final-read";

/** The final read (D21): the model points at lines, and this code decides what that does. */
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

  it("one that is not certain is only recorded", () => {
    const { flagged, doubts } = read({ certain: "no", quote: "turned out lovely" });
    expect(flagged).toEqual([]);
    expect(doubts).toHaveLength(1);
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

describe("what the reader is asked", () => {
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

  it("is given the writer's rules, and may answer only with findings on the lines of a brief", () => {
    expect(FINAL_READ_SYSTEM).toContain("THE RULES THE WRITER WAS GIVEN");
    const accepts = (findings: unknown[]) => FINAL_READ_CONTRACT.check({ findings }).ok;
    expect([accepts([]), accepts([finding({ line: "hook_3.visual_cue" })])]).toEqual([true, true]);
    expect([accepts([finding({ line: "hook_4.visual_cue" })]), accepts([{ ...finding({}), text: "A better line." }])]).toEqual([false, false]);
  });
});
