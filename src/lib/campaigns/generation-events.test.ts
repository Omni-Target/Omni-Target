import { describe, expect, it } from "vitest";
import type { HookOutput } from "@/modules/creative/output-schema";
import { finalEvent, generationProgress, reviewOutcomes, type BriefText, type GenerationEvent } from "./generation-events";

const hook = (angle: HookOutput["angle"], name: string): HookOutput => ({ angle, visual_cue: `${name} shot.`, on_screen_text: `${name} words.`, primary_text_hook: `${name} line.` });
const A = hook("Problem / Friction", "First");
const B = hook("Material / Craftsmanship", "Second");
const C = hook("Identity / Status", "Third");
const COPY: BriefText["copy"] = { headline: "Slow evenings", primaryText: "Two sentences. Here.", description: "Soy wax", cta: "Shop Now", copywriterNote: "Leads on time." };
const outcomes = (final: Partial<BriefText["copy"]>, hooks: HookOutput[], drafted = [A, B, C]) =>
  reviewOutcomes({ copy: COPY, hooks: drafted }, { copy: { ...COPY, ...final }, hooks }).map(({ outcome, section, draftSection, text }) => ({ outcome, section, draftSection, text }));

describe("what the review made of a draft", () => {
  it("accepts lines whose words stayed, whatever happened to their punctuation, and gives the text that will be saved", () => {
    const all = outcomes({ headline: "Slow evenings." }, [A, B, C]);
    expect(all).toHaveLength(14);
    expect(all.every(({ outcome, section, draftSection }) => outcome === "accepted" && section === draftSection)).toBe(true);
    expect(all[0].text).toBe("Slow evenings.");
  });

  it("names replaced, removed and added lines", () => {
    const found = outcomes({ headline: "Quiet evenings", copywriterNote: null }, [A, B, C]).filter(({ outcome }) => outcome !== "accepted");
    expect(found).toEqual([
      { outcome: "replaced", section: "headline", draftSection: "headline", text: "Quiet evenings" },
      { outcome: "removed", section: null, draftSection: "copywriterNote", text: null },
    ]);
    const added = outcomes({}, [A, B, C], [A, B]).filter(({ outcome }) => outcome === "added");
    expect(added.map(({ section, draftSection }) => [section, draftSection])).toEqual([
      ["hook_3.on_screen_text", null], ["hook_3.primary_text_hook", null], ["hook_3.visual_cue", null],
    ]);
  });

  it("follows an opening that moved up because another was left out", () => {
    const found = outcomes({}, [A, C]).filter(({ section, draftSection }) => (section ?? draftSection)?.startsWith("hook_"));
    expect(found.slice(3, 6).map(({ outcome, section, draftSection }) => [outcome, section, draftSection])).toEqual([
      ["accepted", "hook_2.on_screen_text", "hook_3.on_screen_text"], ["accepted", "hook_2.primary_text_hook", "hook_3.primary_text_hook"], ["accepted", "hook_2.visual_cue", "hook_3.visual_cue"],
    ]);
    expect(found.slice(6).map(({ outcome, section, draftSection }) => [outcome, section, draftSection])).toEqual([
      ["removed", null, "hook_2.on_screen_text"], ["removed", null, "hook_2.primary_text_hook"], ["removed", null, "hook_2.visual_cue"],
    ]);
  });

  it("calls an opening written anew for another angle replaced, once, and not removed as well", () => {
    const found = outcomes({}, [A, hook("Contrarian / Curiosity", "New"), C]).filter(({ outcome }) => outcome !== "accepted");
    expect(found.map(({ outcome, section, draftSection }) => [outcome, section, draftSection])).toEqual([
      ["replaced", "hook_2.on_screen_text", "hook_2.on_screen_text"], ["replaced", "hook_2.primary_text_hook", "hook_2.primary_text_hook"], ["replaced", "hook_2.visual_cue", "hook_2.visual_cue"],
    ]);
  });
});

describe("telling what happens", () => {
  const watched = () => {
    const events: GenerationEvent[] = [];
    return { events, progress: generationProgress((event) => events.push(event)) };
  };

  it("accepts once, and names a phase only when it changes", () => {
    const { events, progress } = watched();
    for (const stage of ["eligibility", "media", "guidance_wait", "prompt", "copy", "targeting", "correction", "record_wait", "final_check", "save"] as const) progress.entered(stage);
    expect(events.map((event) => (event.type === "generation.phase" ? event.phase : event.type))).toEqual(["generation.accepted", "checking", "drafting", "reviewing", "saving"]);
  });

  it("turns the provider's text into sections, all of them drafts, and leaves out what is not part of the ad", () => {
    const { events, progress } = watched();
    progress.draft.text("copy", '{"headline":"Slow');
    progress.draft.text("copy", ' evenings","copywriterNote":null,"angleUsed":"Time"}');
    progress.draft.text("targeting", '{"demographics":{"gender":"All","age_reasoning":"Core buyers."},"creative_hooks":[{"angle":"Identity / Status","visual_cue":"A hand."}]}');
    expect(events).toEqual([
      { type: "section.started", section: "headline", status: "draft", text: "" },
      { type: "section.draft", section: "headline", status: "draft", text: "Slow" },
      { type: "section.drafted", section: "headline", status: "draft", text: "Slow evenings" },
      { type: "section.started", section: "hook_1.visual_cue", status: "draft", text: "" },
      { type: "section.drafted", section: "hook_1.visual_cue", status: "draft", text: "A hand." },
    ]);
  });

  it("voids what a failed attempt showed, and starts the next one from nothing", () => {
    const { events, progress } = watched();
    progress.draft.text("copy", '{"headline":"Slow');
    progress.draft.discarded("copy");
    progress.draft.discarded("copy");
    progress.draft.text("copy", '{"headline":"Quiet"');
    expect(events.slice(2)).toEqual([
      { type: "draft.discarded", sections: ["headline"] },
      { type: "section.started", section: "headline", status: "draft", text: "" },
      { type: "section.drafted", section: "headline", status: "draft", text: "Quiet" },
    ]);
  });
});

describe("the last event", () => {
  it.each([
    ["generation.saved", 200, { campaignId: "c-1" }],
    ["generation.refused", 402, { error: "no_credits" }],
    ["generation.refused", 409, { code: "expected_loss", charged: false }],
    ["generation.failed", 503, { code: "model_timeout", charged: false }],
    ["generation.cancelled", 409, { code: "generation_cancelled", charged: false }],
    // Only these two can follow a save whose answer was lost: nothing may be said about the credit.
    ["generation.unknown", 503, { error: "Could not confirm the brief was saved. Please retry." }],
    ["generation.unknown", 500, null],
  ])("is %s for %s", (type, status, body) => {
    const event = finalEvent(status, body, "/receipt");
    expect(event.type).toBe(type);
    if (type === "generation.unknown") {
      expect(event).toMatchObject({ receipt: "/receipt" });
      expect(event).not.toHaveProperty("charged");
    }
  });
});
