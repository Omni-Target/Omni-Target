import { describe, expect, it } from "vitest";
import { TSHIRT_COPY, TSHIRT_HOOKS, WAISTBAND_SENTENCE } from "@/modules/creative/__fixtures__/tshirt";
import { canRemove, decide, hasPhotoFindings, isRecorded, photoReview, recordDecision, savedBrief, textAt, type PhotoDecisionRequest, type SavedRow } from "./photo-review";

/** What the merchant decides about a line the photo may contradict (owner decision D24, 2026-12-29). The finding is given: no model is judged here. */
const WAISTBAND = { line: "primaryText", quote: "Your tee meets your waistband", kind: "contradicts_photo", certain: "no", why: "The photo shows bare skin between the hem and the waistband." };
const WHO = { by: "user-1", at: "2026-12-29T12:00:00.000Z" };
const PLACE = { field: "primaryText", text: WAISTBAND_SENTENCE };
const row = (doubts: unknown[], copy: Partial<typeof TSHIRT_COPY> = {}, data: Record<string, unknown> = {}): SavedRow => {
  const ad = { ...TSHIRT_COPY, ...copy };
  return { headline: ad.headline, primary_text: ad.primaryText, description: ad.description, copywriter_note: ad.copywriterNote,
    brief_data: { aiInsights: { creative_hooks: TSHIRT_HOOKS }, corrections: { read: { version: 2, photo: true, removed: [], doubts } }, ...data } };
};
const brief = (version: SavedRow) => savedBrief({}, version);
const request = (change: Partial<PhotoDecisionRequest> = {}): PhotoDecisionRequest => ({ finding: WAISTBAND, decision: "keep", place: PLACE, text: null, ...change });
/** The brief as it is read back after a decision. */
function after(version: SavedRow, change: Partial<PhotoDecisionRequest>): SavedRow {
  const applied = decide(brief(version), request(change), WHO);
  if (!applied.ok) throw new Error(applied.reason);
  const { ad } = applied.result;
  return JSON.parse(JSON.stringify({ headline: ad.headline, primary_text: ad.primaryText, description: ad.description, copywriter_note: ad.copywriterNote, brief_data: recordDecision(version.brief_data, applied.result) }));
}
const refusal = (version: SavedRow, change: Partial<PhotoDecisionRequest>) => { const applied = decide(brief(version), request(change), WHO); return applied.ok ? null : applied.reason; };

describe("what asks the merchant", () => {
  it("is an uncertain contradiction with the photo, at the whole sentence it is about", () => {
    const { open, decisions } = photoReview(brief(row([WAISTBAND])));
    expect(open).toEqual([{ findings: [WAISTBAND], place: PLACE, choices: [] }]);
    expect(decisions).toEqual([]);
  });

  it("is no other doubt, no certain finding, and nothing in a brief without a photo read", () => {
    for (const other of [{ ...WAISTBAND, kind: "customer_opinion" }, { ...WAISTBAND, kind: "not_in_shop_text" }, { ...WAISTBAND, kind: "contradicts_shop_text" }, { ...WAISTBAND, certain: "yes" }]) {
      expect(photoReview(brief(row([other]))).open).toEqual([]);
      expect(hasPhotoFindings(row([other]).brief_data)).toBe(false);
    }
    for (const data of [null, {}, { corrections: null }, { corrections: { read: null } }, { corrections: { read: { version: 1, removed: [], doubts: "none" } } }]) {
      expect(photoReview(savedBrief({ headline: "H", primary_text: "P", brief_data: data }, null))).toEqual({ open: [], decisions: [] });
    }
  });

  it("asks once about one sentence, whatever the reader wrote around the words, and once for each other place", () => {
    const { open } = photoReview(brief(row([WAISTBAND, { ...WAISTBAND, quote: "“meets your WAISTBAND,”", why: "Seen again." }, { ...WAISTBAND, line: "hook_3.on_screen_text", quote: "Soft tee" }])));
    expect(open.map(({ place, findings }) => [place, findings.length])).toEqual([[PLACE, 2], [{ field: "hook_3.on_screen_text", text: "Soft tee." }, 1]]);
  });

  it("reads the hooks written later, and what was found in them", () => {
    const later = TSHIRT_HOOKS.map((hook) => ({ ...hook, on_screen_text: "Tucked in all day." })).slice(0, 1);
    const version = row([], {}, { recovered_creative_hooks: later, recovered_hooks_evidence: { read: { version: 2, photo: true, removed: [], doubts: [{ ...WAISTBAND, line: "hook_1.on_screen_text", quote: "Tucked in all day" }] } } });
    expect(photoReview(brief(version)).open[0].place).toEqual({ field: "hook_1.on_screen_text", text: "Tucked in all day." });
  });

  it("covers words that run over the end of a sentence", () => {
    const quote = "below the natural waist. The Cotton Jersey T Shirt hugs the body";
    const place = photoReview(brief(row([{ ...WAISTBAND, quote }]))).open[0].place!;
    expect(place.text.startsWith(WAISTBAND_SENTENCE)).toBe(true);
    expect(place.text.endsWith("incredibly soft feel.")).toBe(true);
  });
});

describe("Keep", () => {
  it("leaves every word, and records the merchant's word on the warning beside the reader's finding", () => {
    const version = row([WAISTBAND]);
    const kept = after(version, {});
    expect(brief(kept).ad).toEqual(brief(version).ad);
    expect(photoReview(brief(kept))).toEqual({ open: [], decisions: [{ finding: WAISTBAND, decision: "keep", field: "primaryText", original: WAISTBAND_SENTENCE, text: null, placed_by: "reader", ...WHO }] });
    expect((kept.brief_data as { corrections: unknown }).corrections).toEqual((version.brief_data as { corrections: unknown }).corrections);
  });
});

describe("Edit", () => {
  const text = "Your tee has a hem that hits below the natural waist.";
  it("changes that sentence alone, and records both wordings", () => {
    const version = row([WAISTBAND]);
    const edited = after(version, { decision: "edit", text: `  ${text}\n` });
    expect(brief(edited).ad).toEqual({ ...brief(version).ad, primaryText: TSHIRT_COPY.primaryText.replace(WAISTBAND_SENTENCE, text) });
    expect(photoReview(brief(edited))).toMatchObject({ open: [], decisions: [{ decision: "edit", original: WAISTBAND_SENTENCE, text }] });
    expect(isRecorded(edited.brief_data, request({ decision: "edit", text }))).toBe(true);
    for (const other of [request({ decision: "edit", text: "Another." }), request(), request({ decision: "remove" })]) expect(isRecorded(edited.brief_data, other)).toBe(false);
  });

  it("is refused when it changes nothing that was asked about", () => {
    const version = row([WAISTBAND]);
    for (const [typed, reason] of [[null, "text_missing"], [" … ", "text_missing"], [`${WAISTBAND_SENTENCE.slice(0, -1)}!`, "text_unchanged"], ["Your tee meets your waistband.", "words_still_there"], ["a ".repeat(600), "text_too_long"]] as const) {
      expect(refusal(version, { decision: "edit", text: typed })).toBe(reason);
    }
  });

  it("is an answer also when a single word of the reader's stays in the merchant's own wording", () => {
    const finding = { ...WAISTBAND, quote: "waistband" };
    expect(photoReview(brief(after(row([finding]), { finding, decision: "edit", text: "The hem sits above your waistband." }))).open).toEqual([]);
  });

  it("of a hook changes it wherever the record holds the hooks, and no other hook", () => {
    const finding = { ...WAISTBAND, line: "hook_2.on_screen_text", quote: "Come on, toast" };
    const place = { field: "hook_2.on_screen_text", text: "Come on, toast." };
    const version = row([finding], {}, { creative_hooks: TSHIRT_HOOKS });
    const edited = after(version, { finding, place, decision: "edit", text: "Hurry up, bread." });
    const expected = TSHIRT_HOOKS.map((hook, index) => (index === 1 ? { ...hook, on_screen_text: "Hurry up, bread. Any day now." } : hook));
    expect(edited.brief_data).toMatchObject({ creative_hooks: expected, aiInsights: { creative_hooks: expected } });
    expect(brief(edited).ad.hooks).toEqual(expected);
  });
});

describe("Remove", () => {
  it("takes out that sentence and keeps every other one, with the line breaks", () => {
    const version = row([WAISTBAND]);
    const removed = after(version, { decision: "remove" });
    expect(brief(removed).ad).toEqual({ ...brief(version).ad, primaryText: TSHIRT_COPY.primaryText.replace(`${WAISTBAND_SENTENCE} `, "") });
    expect(photoReview(brief(removed))).toMatchObject({ open: [], decisions: [{ decision: "remove", original: WAISTBAND_SENTENCE, text: null }] });
    const spaced = row([WAISTBAND], { primaryText: `Soft cotton.\n\n${WAISTBAND_SENTENCE} In S, M and L.` });
    expect(brief(after(spaced, { decision: "remove" })).ad.primaryText).toBe("Soft cotton.\n\nIn S, M and L.");
  });

  it("empties a description or a note, but never a text that the ad needs", () => {
    const [description, headline, hook] = [["description", TSHIRT_COPY.description], ["headline", TSHIRT_COPY.headline], ["hook_3.visual_cue", TSHIRT_HOOKS[2].visual_cue]]
      .map(([field, text]) => ({ finding: { ...WAISTBAND, line: field, quote: text }, place: { field, text }, decision: "remove" as const }));
    expect(brief(after(row([description.finding]), description)).ad.description).toBe("");
    for (const one of [headline, hook]) {
      const version = row([one.finding]);
      expect(canRemove(brief(version).ad, one.place)).toBe(false);
      expect(refusal(version, one)).toBe("needs_text");
    }
  });
});

describe("words that are not in one place", () => {
  const twice = row([WAISTBAND], { primaryText: "Your tee meets your waistband. Soft cotton. So your tee meets your waistband." });
  const gone = row([{ ...WAISTBAND, quote: "a belt you can see" }]);

  it("stay a question that names no place, with the sentences it can be", () => {
    expect(photoReview(brief(twice)).open).toMatchObject([{ place: null, choices: [{ text: "Your tee meets your waistband." }, { text: "So your tee meets your waistband." }] }]);
    const [question] = photoReview(brief(gone)).open;
    expect(question.place).toBeNull();
    expect(question.choices).toHaveLength(3);
  });

  it("are settled only by what the merchant points at, and the other sentence stays a question", () => {
    expect(refusal(twice, { decision: "remove", place: null })).toBe("text_changed");
    expect(refusal(twice, { decision: "edit", place: null, text: "Soft." })).toBe("text_changed");
    expect(refusal(twice, { decision: "remove", place: { field: "primaryText", text: "Soft cotton." } })).toBe("text_changed");
    const one = after(twice, { decision: "remove", place: { field: "primaryText", text: "Your tee meets your waistband." } });
    expect(photoReview(brief(one))).toMatchObject({ open: [{ place: { text: "So your tee meets your waistband." } }], decisions: [{ placed_by: "merchant" }] });
    expect(photoReview(brief(after(one, { decision: "remove", place: { field: "primaryText", text: "So your tee meets your waistband." } }))).open).toEqual([]);
  });

  it("can be kept as a whole ad, which is recorded without a text", () => {
    const finding = { ...WAISTBAND, quote: "a belt you can see" };
    expect(photoReview(brief(after(gone, { finding, place: null })))).toMatchObject({ open: [], decisions: [{ decision: "keep", original: null, placed_by: "merchant" }] });
    expect(refusal(row([WAISTBAND]), { place: null })).toBe("text_changed");
  });

  it("are looked for in the earlier hooks too when one was left out after the read", () => {
    const finding = { ...WAISTBAND, line: "hook_3.on_screen_text", quote: "Soft tee" };
    const moved = row([finding], {}, { aiInsights: { creative_hooks: [TSHIRT_HOOKS[0], TSHIRT_HOOKS[2]] } });
    expect(photoReview(brief(moved)).open[0].place).toEqual({ field: "hook_2.on_screen_text", text: "Soft tee." });
    const full = row([{ ...finding, line: "hook_1.on_screen_text" }]);
    expect(photoReview(brief(full)).open[0].place).toBeNull();
  });
});

describe("a decision", () => {
  it("is about an open question and the text as it is saved now", () => {
    const version = row([WAISTBAND]);
    expect(refusal(version, { finding: { ...WAISTBAND, why: "Another." } })).toBe("not_open");
    expect(refusal(after(version, {}), {})).toBe("not_open");
    expect(refusal(version, { place: { ...PLACE, text: "The text of yesterday." } })).toBe("text_changed");
  });

  it("does not answer another question", () => {
    const other = { ...WAISTBAND, line: "headline", quote: "below your natural waist" };
    const { open } = photoReview(brief(after(row([WAISTBAND, other]), {})));
    expect(open).toMatchObject([{ place: { field: "headline", text: TSHIRT_COPY.headline } }]);
  });

  it("keeps the earliest end of the offers that edits state", () => {
    const applied = decide(brief(row([WAISTBAND])), request(), WHO);
    if (!applied.ok) throw new Error(applied.reason);
    const first = recordDecision(row([WAISTBAND]).brief_data, applied.result, "2027-02-01T00:00:00.000Z");
    expect(recordDecision(first, applied.result, "2027-01-01T00:00:00.000Z").photo_review).toMatchObject({ offerValidUntil: "2027-01-01T00:00:00.000Z" });
    expect(recordDecision(first, applied.result).photo_review).toMatchObject({ offerValidUntil: "2027-02-01T00:00:00.000Z" });
  });
});

it("a brief from before versions shows its own saved text", () => {
  const { ad } = savedBrief({ headline: "Old", brief_data: { generatedCopy: { headline: "Saved", primaryText: "P", description: "D", copywriterNote: null }, creative_hooks: TSHIRT_HOOKS } }, null);
  expect([textAt(ad, "headline"), textAt(ad, "hook_1.on_screen_text"), textAt(ad, "hook_9.on_screen_text"), textAt(ad, "cta")]).toEqual(["Saved", TSHIRT_HOOKS[0].on_screen_text, "", ""]);
});
