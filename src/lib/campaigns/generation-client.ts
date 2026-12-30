import type { GenerationEvent, GenerationPhase, SectionId } from "./generation-events";
import { isDefinitiveGenerationResponse } from "./pending-generation";

/**
 * The browser's half of the live brief (architecture/generation-stream.md): reads the events, keeps the words as they stand, and says how
 * the request ended. Nothing here invents a step or a word. Client-safe: only types come from the server's module.
 */

/** Takes the stream piece by piece and gives back every whole event. A line that starts with ":" only keeps the connection open. */
export function eventReader(): (chunk: string) => GenerationEvent[] {
  let rest = "";
  return (chunk) => {
    const blocks = (rest + chunk).replace(/\r\n/g, "\n").split("\n\n");
    rest = blocks.pop() ?? "";
    return blocks.flatMap((block) => {
      const data = block.split("\n").filter((line) => line.startsWith("data:")).map((line) => line.slice(5).trimStart()).join("\n");
      if (!data) return [];
      try {
        const event: unknown = JSON.parse(data);
        return event && typeof event === "object" && typeof (event as { type?: unknown }).type === "string" ? [event as GenerationEvent] : [];
      } catch {
        return [];
      }
    });
  };
}

/** `writing` and `written` are drafts. Only `checked` has been through the last check, and only a saved brief is an ad. */
export type LineState = "writing" | "written" | "checking" | "checked";
export interface LiveLine { text: string; state: LineState; outcome?: "accepted" | "replaced" | "added" }

export interface Writing {
  phase: GenerationPhase | null;
  lines: Partial<Record<SectionId, LiveLine>>;
  /** An answer broke off, and the writer began those lines again. */
  restarted: boolean;
  /** After the last check: how many lines it changed, added and left out. */
  checked: { replaced: number; added: number; removed: number } | null;
}
export const NOTHING_WRITTEN: Writing = { phase: null, lines: {}, restarted: false, checked: null };

/** The words after one more event. The reviewed lines take the drafts' place all at once, when the review is complete. */
export function writingReader(): (now: Writing, event: GenerationEvent) => Writing {
  let reviewed: Writing["lines"] = {};
  return (now, event) => {
    switch (event.type) {
      case "generation.phase": return { ...now, phase: event.phase };
      case "section.started": case "section.draft": case "section.drafted":
        return { ...now, lines: { ...now.lines, [event.section]: { text: event.text, state: event.type === "section.drafted" ? "written" : "writing" } } };
      case "draft.discarded":
        return { ...now, restarted: true, lines: Object.fromEntries(Object.entries(now.lines).filter(([section]) => !event.sections.includes(section as SectionId))) };
      case "review.started":
        reviewed = {};
        return { ...now, lines: Object.fromEntries(event.sections.map(({ section, text }) => [section, { text, state: "checking" }])) };
      case "section.reviewed":
        if (event.section && event.text !== null && event.outcome !== "removed") reviewed[event.section] = { text: event.text, state: "checked", outcome: event.outcome };
        return now;
      case "review.completed":
        return { ...now, lines: reviewed, checked: { replaced: event.replaced, added: event.added, removed: event.removed } };
      default: return now;
    }
  };
}

// ── How it ended ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** What a saved brief answers with, and what its receipt keeps. */
export interface SavedAnswer { campaignId: string; versionId: string | null; credits_balance?: number; is_unlimited?: boolean; [field: string]: unknown }

export type Ending =
  | { kind: "saved"; answer: SavedAnswer }
  /** The product is likely to lose money: nothing is written until the merchant says to go on. */
  | { kind: "loss"; message: string }
  | { kind: "no_credits" }
  | { kind: "cancelled" }
  /** Nothing was saved or charged. `code` is the server's own name for the reason. */
  | { kind: "refused"; code: string | null; message: string; claims: string[] }
  /** It may have been saved. Only the receipt says. */
  | { kind: "unknown" };

const FALLBACK = "Something went wrong on our side, so nothing was written. Please try again.";
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {});

/** The answer of the request: plain, or in the last event of the stream. Whoever reads it must not guess, so anything unclear is unknown. */
export function endingOf(status: number, body: unknown): Ending {
  const answer = record(body);
  if (status < 400) return typeof answer.campaignId === "string" ? { kind: "saved", answer: answer as SavedAnswer } : { kind: "unknown" };
  if (!isDefinitiveGenerationResponse(status, body)) return { kind: "unknown" };
  const error = answer.error, message = [answer.message, error, record(error).message].find((one): one is string => typeof one === "string" && one !== "");
  if (status === 402 || error === "no_credits") return { kind: "no_credits" };
  if (answer.code === "generation_cancelled") return { kind: "cancelled" };
  if (answer.code === "expected_loss") return { kind: "loss", message: message ?? "" };
  const claims = Array.isArray(answer.claims) ? answer.claims.map((claim) => record(claim).claim).filter((claim): claim is string => typeof claim === "string") : [];
  return { kind: "refused", code: typeof answer.code === "string" ? answer.code : null, message: message && !/^[a-z]+(_[a-z]+)+$/.test(message) ? message : FALLBACK, claims };
}

/** The ending an event brings, or null while it goes on. */
export function endingIn(event: GenerationEvent): Ending | null {
  switch (event.type) {
    case "generation.saved": return endingOf(200, event.result);
    case "generation.refused": case "generation.failed": return endingOf(event.httpStatus, { ...record(event.answer), charged: false });
    case "generation.cancelled": return { kind: "cancelled" };
    case "generation.unknown": return { kind: "unknown" };
    default: return null;
  }
}

/** What a receipt says. Null: nothing has been saved so far. Throws when it cannot be read. */
export async function readReceipt(requestId: string, signal?: AbortSignal): Promise<Ending | null> {
  const response = await fetch(`/api/campaigns/generate/receipt?requestId=${encodeURIComponent(requestId)}`, { cache: "no-store", signal });
  if (response.status === 202) return null;
  if (!response.ok) throw new Error(`Receipt not readable (${response.status})`);
  const body = record(await response.json());
  if (body.status === "cancelled") return { kind: "cancelled" };
  const ending = endingOf(200, body.receipt);
  if (ending.kind !== "saved") throw new Error("Receipt without a brief");
  return ending;
}
