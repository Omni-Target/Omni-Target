import type { HookOutput } from "@/modules/creative/output-schema";
import type { DraftWatcher } from "@/platform/ai/attempts";
import { partialJsonReader, type TextValue } from "@/platform/ai/partial-json";
import type { GenerationStage } from "./generation-timings";
import { isDefinitiveGenerationResponse } from "./pending-generation";

/**
 * What a brief says about itself while it is being made (Phase 7, incremental generation; architecture/generation-stream.md).
 * Every event is something that happened: text the provider sent, a step the pipeline entered, or the answer of the request.
 * Nothing is timed, estimated or replayed from a finished answer.
 *
 * Text is a draft until its section is reviewed, and the brief exists only once it is saved. The audience is not among the
 * sections: Meta's limits for the product can still change it, so it comes with the saved brief.
 */
export const GENERATION_EVENTS_VERSION = 1;

/** The brief's own line IDs (`textsOf`), and the button. */
export type SectionId = "headline" | "primaryText" | "description" | "copywriterNote" | "cta" | `hook_${number}.${HookField}`;
type HookField = "on_screen_text" | "primary_text_hook" | "visual_cue";

/** What the brief is doing, in four words a person can follow. */
export type GenerationPhase = "checking" | "drafting" | "reviewing" | "saving";

export type GenerationEvent =
  | { type: "generation.accepted" }
  | { type: "generation.phase"; phase: GenerationPhase }
  /** Draft text: the whole section so far, never an addition to it. */
  | { type: "section.started" | "section.draft" | "section.drafted"; section: SectionId; status: "draft"; text: string }
  /** The model's answer broke off or could not be used. These drafts are void; a new attempt starts them again. */
  | { type: "draft.discarded"; sections: SectionId[] }
  /** Exactly what goes to the review. "reused": saved with an earlier version of this brief, not written now. */
  | { type: "review.started"; sections: Array<{ section: SectionId; text: string; origin: "written" | "reused" }> }
  /**
   * After the last check: "accepted" keeps the draft's words, "replaced" has others, "added" had no draft, "removed" is left out.
   * `section` is its place in the finished brief and `draftSection` its place in the draft: openings are renumbered when one
   * is left out.
   */
  | { type: "section.reviewed"; status: "reviewed"; outcome: "accepted" | "replaced" | "added" | "removed"; section: SectionId | null; draftSection: SectionId | null; text: string | null }
  | { type: "review.completed"; accepted: number; replaced: number; added: number; removed: number }
  /** The last event is one of these. `result` and `answer` are what the request answers without a stream. */
  | { type: "generation.saved"; result: unknown }
  | { type: "generation.refused" | "generation.failed"; httpStatus: number; charged: false; answer: unknown }
  | { type: "generation.cancelled"; charged: false; answer: unknown }
  /** Whether it was saved is not known. The receipt says so. */
  | { type: "generation.unknown"; httpStatus: number; receipt: string; answer: unknown };

const PHASES: Readonly<Record<GenerationStage, GenerationPhase>> = {
  preparation: "checking", eligibility: "checking", media: "checking", guidance_wait: "checking", prompt: "checking",
  copy: "drafting", targeting: "drafting", correction: "reviewing", record_wait: "reviewing", final_check: "reviewing", save: "saving",
};
const COPY_SECTIONS = ["headline", "primaryText", "description", "cta", "copywriterNote"] as const;
const HOOK_FIELDS: readonly HookField[] = ["on_screen_text", "primary_text_hook", "visual_cue"];

/** Copy and openings, as they were drafted or as they will be saved. */
export interface BriefText {
  copy: { [K in (typeof COPY_SECTIONS)[number]]: string | null };
  hooks: readonly HookOutput[];
}

function sectionOf(path: TextValue["path"]): SectionId | null {
  const [first, index, field] = path;
  if (path.length === 1) return COPY_SECTIONS.find((name) => name === first) ?? null;
  const name = first === "creative_hooks" && typeof index === "number" ? HOOK_FIELDS.find((known) => known === field) : undefined;
  return name ? `hook_${Number(index) + 1}.${name}` : null;
}

const linesOf = ({ copy, hooks }: BriefText): Array<{ section: SectionId; text: string; hook?: number }> => [
  ...COPY_SECTIONS.map((section) => ({ section, text: copy[section] ?? "" })),
  ...hooks.flatMap((hook, index) => HOOK_FIELDS.map((field) => ({ section: `hook_${index + 1}.${field}` as const, text: hook[field], hook: index }))),
].filter(({ text }) => text.trim());

/** The words alone: a changed dash or quotation mark is not a changed line. */
const words = (text: string) => text.match(/[\p{L}\p{N}]+/gu)?.join(" ") ?? "";

/** Which opening of the draft each saved opening was: the one that shares a line with it, or its angle, or else the next one left. */
function openingsBefore(drafted: readonly HookOutput[], final: readonly HookOutput[]): Array<number | null> {
  const free = new Set(drafted.keys());
  const found: Array<number | null> = final.map(() => null);
  const sharesALine = (draft: HookOutput, hook: HookOutput) => HOOK_FIELDS.some((field) => words(hook[field]) && words(draft[field]) === words(hook[field]));
  for (const matches of [sharesALine, (draft: HookOutput, hook: HookOutput) => draft.angle === hook.angle, () => true]) {
    final.forEach((hook, place) => {
      if (found[place] !== null) return;
      const index = [...free].find((candidate) => matches(drafted[candidate], hook));
      if (index === undefined) return;
      found[place] = index;
      free.delete(index);
    });
  }
  return found;
}

type Reviewed = Extract<GenerationEvent, { type: "section.reviewed" }>;

/** What the review made of every line that was drafted, and every line it added. */
export function reviewOutcomes(drafted: BriefText, final: BriefText): Reviewed[] {
  const before = linesOf(drafted);
  const origin = openingsBefore(drafted.hooks, final.hooks);
  const used = new Set<SectionId>();
  const kept = linesOf(final).map(({ section, text, hook }): Reviewed => {
    const place = hook === undefined ? null : origin[hook];
    const wasAt = hook === undefined ? section : place === null ? null : `hook_${place + 1}.${section.split(".")[1]}`;
    const draft = before.find((line) => line.section === wasAt);
    if (draft) used.add(draft.section);
    const outcome = !draft ? "added" : words(draft.text) === words(text) ? "accepted" : "replaced";
    return { type: "section.reviewed", status: "reviewed", outcome, section, draftSection: draft?.section ?? null, text };
  });
  const removed = before.filter(({ section }) => !used.has(section));
  return [...kept, ...removed.map(({ section }): Reviewed => ({ type: "section.reviewed", status: "reviewed", outcome: "removed", section: null, draftSection: section, text: null }))];
}

/** What the generation tells whoever is watching. It decides nothing, and the generation is the same without it. */
export interface GenerationProgress {
  /** For the run: it names the steps whose text is wanted, and turns their output into sections. */
  readonly draft: DraftWatcher;
  entered(stage: GenerationStage): void;
  reviewing(drafted: BriefText, reused: boolean): void;
  reviewed(final: BriefText): void;
}

export function generationProgress(emit: (event: GenerationEvent) => void): GenerationProgress {
  let phase: GenerationPhase | null = null;
  let drafted: BriefText | null = null;
  let reader: { step: string; read: (chunk: string) => void; sections: Set<SectionId> } | null = null;

  const newReader = (step: string) => {
    const sections = new Set<SectionId>();
    const read = partialJsonReader(({ path, text, done }) => {
      const section = sectionOf(path);
      if (!section) return;
      const type = done ? "section.drafted" : sections.has(section) ? "section.draft" : "section.started";
      sections.add(section);
      emit({ type, section, status: "draft", text });
    });
    return { step, read, sections };
  };

  return {
    draft: {
      steps: new Set(["copy", "targeting"] as const),
      text(step, delta) {
        if (reader?.step !== step) reader = newReader(step);
        reader.read(delta);
      },
      discarded() {
        const sections = [...(reader?.sections ?? [])];
        reader = null;
        if (sections.length) emit({ type: "draft.discarded", sections });
      },
    },
    entered(stage) {
      // Until here the request was only being read, and could still be answered at once.
      if (phase === null) emit({ type: "generation.accepted" });
      if (phase !== PHASES[stage]) emit({ type: "generation.phase", phase: (phase = PHASES[stage]) });
    },
    reviewing(text, reused) {
      drafted = text;
      emit({ type: "review.started", sections: linesOf(text).map(({ section, text: line, hook }) => ({ section, text: line, origin: reused && hook !== undefined ? "reused" : "written" })) });
    },
    reviewed(final) {
      if (!drafted) return;
      const outcomes = reviewOutcomes(drafted, final);
      outcomes.forEach(emit);
      const count = (outcome: Reviewed["outcome"]) => outcomes.filter((event) => event.outcome === outcome).length;
      emit({ type: "review.completed", accepted: count("accepted"), replaced: count("replaced"), added: count("added"), removed: count("removed") });
    },
  };
}

/** The last event, read from the answer the request would have given without a stream. */
export function finalEvent(httpStatus: number, answer: unknown, receipt: string): GenerationEvent {
  if (httpStatus < 400) return { type: "generation.saved", result: answer };
  if (!isDefinitiveGenerationResponse(httpStatus, answer)) return { type: "generation.unknown", httpStatus, receipt, answer };
  if ((answer as { code?: unknown } | null)?.code === "generation_cancelled") return { type: "generation.cancelled", charged: false, answer };
  return { type: httpStatus < 500 ? "generation.refused" : "generation.failed", httpStatus, charged: false, answer };
}
