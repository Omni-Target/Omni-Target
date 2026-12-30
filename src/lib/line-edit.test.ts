import { describe, expect, it } from "vitest";
import { applyLineEdit, isLineRecorded, lineEditsIn, type LineEditRequest, recordLineEdit } from "./line-edit";
import type { SavedAd } from "./photo-review";

const ad: SavedAd = { headline: "Ride on", primaryText: "Fresh snow.\n\nGlides on ice.\n\nMade for beginners.", description: "", copywriterNote: "Why.", hooks: [{ angle: "A", on_screen_text: "Go.", primary_text_hook: "Look.", visual_cue: "Snow." }] as unknown as SavedAd["hooks"] };
const who = { by: "u1", at: "2026-12-30T12:00:00.000Z" };
const apply = (request: Partial<LineEditRequest>, data: unknown = {}) => applyLineEdit({ ad, data }, { field: "primaryText", before: "Glides on ice.", text: "Holds its edge on ice.", ...request }, who);

describe("a merchant's own change of one line", () => {
  it("changes that line of the main text and leaves the others where they are", () => {
    expect(apply({})).toMatchObject({ ok: true, result: { ad: { ...ad, primaryText: "Fresh snow.\n\nHolds its edge on ice.\n\nMade for beginners." }, edit: { field: "primaryText", before: "Glides on ice.", after: "Holds its edge on ice.", ...who } } });
    expect(apply({ before: ad.primaryText, text: "All  new\n\n\n\nwords" })).toMatchObject({ ok: true, result: { ad: { primaryText: "All new\n\nwords" } } });
  });
  it("takes a line out when it is emptied, but never the last thing an ad needs", () => {
    expect(apply({ text: " " })).toMatchObject({ ok: true, result: { ad: { primaryText: "Fresh snow.\n\nMade for beginners." } } });
    expect(apply({ field: "headline", before: "Ride on", text: "" })).toEqual({ ok: false, reason: "text_missing" });
    expect(apply({ before: ad.primaryText, text: "" })).toEqual({ ok: false, reason: "text_missing" });
  });
  it("lets a merchant write the optional line that was left out", () => {
    expect(apply({ field: "description", before: "", text: "For any slope" })).toMatchObject({ ok: true, result: { ad: { description: "For any slope" } } });
    expect(apply({ field: "description", before: "Old", text: "For any slope" })).toEqual({ ok: false, reason: "text_changed" });
  });
  it("refuses what it cannot place, what is the same, and what is too long", () => {
    for (const [request, reason] of [[{ before: "Not there." }, "text_changed"], [{ text: "Glides on ice. " }, "text_unchanged"], [{ field: "cta", before: "Shop Now" }, "unknown_line"], [{ field: "hook_2.visual_cue", before: "x" }, "unknown_line"], [{ text: "a".repeat(1_001) }, "text_too_long"]] as const) expect(apply(request)).toEqual({ ok: false, reason });
  });
  it("sends a line the photo asks about to its own question", () => {
    const data = { corrections: { read: { doubts: [{ line: "primaryText", quote: "Glides on ice", kind: "contradicts_photo", certain: "no", why: "A skateboard." }] } } };
    expect(apply({}, data)).toEqual({ ok: false, reason: "has_question" });
    expect(apply({ before: "Fresh snow.", text: "New snow." }, data).ok).toBe(true);
  });
  it("keeps every change on record, wherever the brief holds the words, and knows its own again", () => {
    const request = { field: "hook_1.primary_text_hook", before: "Look.", text: "Look at this." }, applied = applyLineEdit({ ad, data: {} }, request, who);
    if (!applied.ok) throw new Error(applied.reason);
    const data = recordLineEdit({ aiInsights: { creative_hooks: ad.hooks }, generatedCopy: { headline: "Ride on" }, line_edits: { edits: [{ field: "headline" }], offerValidUntil: "2027-02-01T00:00:00Z" } }, applied.result, "2027-01-01T00:00:00Z");
    expect(data).toMatchObject({ aiInsights: { creative_hooks: [{ primary_text_hook: "Look at this." }] }, line_edits: { offerValidUntil: "2027-01-01T00:00:00Z" } });
    expect(lineEditsIn(data)).toHaveLength(2);
    expect(isLineRecorded({ ad: applied.result.ad, data }, request)).toBe(true);
    expect(isLineRecorded({ ad: applied.result.ad, data }, { ...request, text: "Other" })).toBe(false);
  });
});
