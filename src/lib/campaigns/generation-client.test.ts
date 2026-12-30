import { afterEach, describe, expect, it, vi } from "vitest";
import { endingIn, endingOf, eventReader, NOTHING_WRITTEN, readReceipt, type Writing, writingReader } from "./generation-client";
import type { GenerationEvent } from "./generation-events";

const wire = (event: GenerationEvent, id = 1) => `id: ${id}\nevent: ${event.type}\ndata: ${JSON.stringify({ v: 1, seq: id, ...event })}\n\n`;
const after = (...events: GenerationEvent[]): Writing => { const read = writingReader(); return events.reduce(read, NOTHING_WRITTEN); };
const draft = (section: "headline" | "primaryText", text: string, type: "section.started" | "section.draft" | "section.drafted" = "section.draft"): GenerationEvent => ({ type, section, status: "draft", text });

describe("eventReader", () => {
  it("puts an event together from pieces, and leaves out what only keeps the line open", () => {
    const read = eventReader(), text = `: still here\n\n${wire(draft("headline", "An evening\nin a tin"))}${wire({ type: "generation.phase", phase: "reviewing" }, 2)}`;
    const found = [...text].flatMap((letter) => read(letter));
    expect(found.map(({ type }) => type)).toEqual(["section.draft", "generation.phase"]);
    expect(found[0]).toMatchObject({ text: "An evening\nin a tin" });
  });
  it("does not stop at a line it cannot read", () => {
    const read = eventReader();
    expect(read(`data: {"broken\n\n${wire({ type: "generation.accepted" })}`).map(({ type }) => type)).toEqual(["generation.accepted"]);
  });
});

describe("writingReader", () => {
  it("replaces a section with its whole text so far, and calls it a draft until it is checked", () => {
    const now = after({ type: "generation.phase", phase: "drafting" }, draft("primaryText", "Six", "section.started"), draft("primaryText", "Six o’clock."), draft("headline", "An evening", "section.drafted"));
    expect(now).toMatchObject({ phase: "drafting", checked: null, lines: { primaryText: { text: "Six o’clock.", state: "writing" }, headline: { text: "An evening", state: "written" } } });
  });
  it("takes back the lines of an answer that broke off, and no others", () => {
    const now = after(draft("headline", "Old", "section.drafted"), draft("primaryText", "Broken"), { type: "draft.discarded", sections: ["primaryText"] });
    expect(now.lines).toEqual({ headline: { text: "Old", state: "written" } });
    expect(now.restarted).toBe(true);
  });
  it("shows the reviewed words in the drafts' place, with openings under their new number and removed lines gone", () => {
    const start: GenerationEvent[] = [draft("headline", "Best candle ever", "section.drafted"), { type: "review.started", sections: [
      { section: "headline", text: "Best candle ever", origin: "written" }, { section: "hook_1.primary_text_hook", text: "Wrong", origin: "written" }, { section: "hook_2.primary_text_hook", text: "Right", origin: "written" }] }];
    expect(after(...start).lines.headline).toEqual({ text: "Best candle ever", state: "checking" });
    const reviewed: GenerationEvent[] = [
      { type: "section.reviewed", status: "reviewed", outcome: "replaced", section: "headline", draftSection: "headline", text: "A candle for the evening" },
      { type: "section.reviewed", status: "reviewed", outcome: "accepted", section: "hook_1.primary_text_hook", draftSection: "hook_2.primary_text_hook", text: "Right" },
      { type: "section.reviewed", status: "reviewed", outcome: "removed", section: null, draftSection: "hook_1.primary_text_hook", text: null }];
    // Until the review is complete no line may pass for checked.
    expect(Object.values(after(...start, ...reviewed).lines).every((line) => line?.state === "checking")).toBe(true);
    const now = after(...start, ...reviewed, { type: "review.completed", accepted: 1, replaced: 1, added: 0, removed: 1 });
    expect(now.lines).toEqual({ headline: { text: "A candle for the evening", state: "checked", outcome: "replaced" }, "hook_1.primary_text_hook": { text: "Right", state: "checked", outcome: "accepted" } });
    expect(now.checked).toEqual({ replaced: 1, added: 0, removed: 1 });
  });
});

describe("endingOf", () => {
  const saved = { campaignId: "c", versionId: "v" };
  it.each([
    [200, saved, { kind: "saved", answer: saved }],
    [200, {}, { kind: "unknown" }],
    [402, { error: "no_credits" }, { kind: "no_credits" }],
    [409, { code: "expected_loss", message: "It loses money." }, { kind: "loss", message: "It loses money." }],
    [409, { code: "generation_cancelled", charged: false }, { kind: "cancelled" }],
    [422, { code: "claims_unsupported", message: "Not allowed.", claims: [{ claim: "Organic" }] }, { kind: "refused", code: "claims_unsupported", message: "Not allowed.", claims: ["Organic"] }],
    [502, { code: "output_invalid", error: "Not usable.", charged: false }, { kind: "refused", code: "output_invalid", message: "Not usable.", claims: [] }],
    // A server error that does not say that nothing was charged may hide a saved brief.
    [500, { error: "Something broke" }, { kind: "unknown" }],
    [504, null, { kind: "unknown" }],
  ])("reads %s %j", (status, body, ending) => expect(endingOf(status, body)).toEqual(ending));
  it("never shows a merchant the server's own code", () => expect(endingOf(409, { error: "no_workspace" })).toMatchObject({ message: expect.stringContaining("nothing was written") }));
  it("reads the last event as the answer it carries", () => {
    expect(endingIn({ type: "generation.saved", result: saved })).toEqual({ kind: "saved", answer: saved });
    expect(endingIn({ type: "generation.failed", httpStatus: 503, charged: false, answer: { code: "model_timeout", message: "Too slow." } })).toMatchObject({ kind: "refused", message: "Too slow." });
    expect(endingIn({ type: "generation.unknown", httpStatus: 500, receipt: "r", answer: null })).toEqual({ kind: "unknown" });
    expect(endingIn({ type: "generation.phase", phase: "saving" })).toBeNull();
  });
});

describe("readReceipt", () => {
  afterEach(() => vi.unstubAllGlobals());
  const answers = (status: number, body: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
  it("tells a brief that is saved from one that is not there yet, was stopped, or cannot be looked up", async () => {
    answers(202, { status: "pending" });
    expect(await readReceipt("r")).toBeNull();
    answers(200, { status: "complete", receipt: { campaignId: "c", versionId: "v" } });
    expect(await readReceipt("r")).toEqual({ kind: "saved", answer: { campaignId: "c", versionId: "v" } });
    answers(200, { status: "cancelled", charged: false });
    expect(await readReceipt("r")).toEqual({ kind: "cancelled" });
    answers(503, {});
    await expect(readReceipt("r")).rejects.toThrow();
  });
});
