import type { OperationKind, OperationRecorder } from "@/platform/spans";

/**
 * Where the time of one brief goes (Phase 6, generation performance). It only measures: nothing reads a timing to decide
 * anything, and there are no amounts, names of products or text in it.
 *
 * Two views of the same clock, never to be added together:
 *  - `stages` follow one another without a gap, so they add up to the whole. A stage is what the brief was waiting for.
 *  - `operations` are the single requests to the database, Meta, the media host and the model. They overlap each other and
 *    the stages. `busy` counts, for each kind, the time at least one of them was running: two at once count once.
 *
 * Version 1 (PR #128) had gaps between its stages, and no operations.
 *
 * What a brief can know about itself before it is saved is saved with it (`context.timings`); the save itself, the whole time
 * and the single operations are only in the log line of the request.
 */
export const TIMINGS_VERSION = 2;

export type GenerationStage =
  /** From the request's arrival: sign-in, limits, the request itself, credits, store data, and the product with its evidence. */
  | "preparation"
  /** Economics and readiness, up to the decision that the product may be advertised. */
  | "eligibility"
  /** Only the time the brief still had to wait for the photo or the video's frames. */
  | "media"
  /** Only the time the copy still had to wait for places, channels and Meta's interests. */
  | "guidance_wait"
  /** Writing the copy's prompt. */
  | "prompt"
  | "copy"
  /** The audience and the hooks. */
  | "targeting"
  /** Checking the draft against the rules, the one correction when it needs one, and the final read. */
  | "correction"
  /** Only the time the finished text still had to wait for the assessment and the usage records. */
  | "record_wait"
  /** The last check, and putting the brief and its evidence together. */
  | "final_check"
  /** The one transaction that saves the brief and charges for it. */
  | "save";

/** From the request's arrival. */
export interface Span { startMs: number; ms: number }
export interface Operation extends Span { kind: OperationKind; name: string; /** Still running when the report was made. */ open?: true }

export interface BusyTime {
  count: number;
  /** The time at least one was running. */
  ms: number;
}

export interface TimingsReport {
  version: number;
  /** From the request's arrival to this report. */
  elapsedMs: number;
  stages: Partial<Record<GenerationStage, Span>>;
  busy: Partial<Record<OperationKind, BusyTime>>;
  /** The time no model call was running. */
  outsideModelMs: number;
  /** The time nothing in `operations` was running: the application's own work, and the little that is not listed (sign-in). */
  ownWorkMs: number;
  operations: Operation[];
  /** The stage that never ended: where a request that saved nothing stopped. */
  unfinished: GenerationStage | null;
}

export interface GenerationTimings extends OperationRecorder {
  /** Ends the stage the brief is in and begins this one. */
  enter(stage: GenerationStage): void;
  /** Ends the last stage. Without it, the brief stopped in the stage it was in. */
  finish(): void;
  report(): TimingsReport;
}

/** How a request for a brief ended, for its log line. With `failed`, `unfinished` names the stage. */
export type GenerationOutcome =
  /** The brief was saved and, unless it was free, charged for. */
  | "saved"
  /** The request had been answered before: its saved answer was sent again, and nothing was written. */
  | "replayed"
  | "unauthenticated"
  | "rate_limited"
  | "invalid_request"
  /** Economics or readiness rule out a paid ad for the product. When they could not be read, it is `failed`. */
  | "not_eligible"
  /** Turned away for another known reason before the eligibility check, such as no store, no credits or an unknown product. */
  | "refused"
  /** The merchant stopped it before it was saved. */
  | "cancelled"
  /** An error, unreadable media, a model or a rule stopped it, or the save did not go through. */
  | "failed";

const REFUSED_WITH: Readonly<Record<number, GenerationOutcome>> = { 400: "invalid_request", 401: "unauthenticated", 429: "rate_limited" };

/** Read from the answer that was sent, so an exit added later is classified too. `status` is missing when the route threw. */
export function generationOutcome(report: Pick<TimingsReport, "unfinished" | "stages">, answer: { status?: number; replayed: boolean; cancelled?: boolean }): GenerationOutcome {
  const { status, replayed } = answer;
  if (replayed) return "replayed";
  if (answer.cancelled) return "cancelled";
  if (report.stages.save && !report.unfinished) return "saved";
  if (status === undefined || status < 400 || status >= 500) return "failed";
  if (report.unfinished === "preparation") return REFUSED_WITH[status] ?? "refused";
  return report.unfinished === "eligibility" ? "not_eligible" : "failed";
}

/** The time covered by at least one of the spans. */
function covered(spans: readonly Span[]): number {
  let total = 0;
  let until = 0;
  for (const { startMs, ms } of [...spans].sort((a, b) => a.startMs - b.startMs)) {
    total += Math.max(0, startMs + ms - Math.max(startMs, until));
    until = Math.max(until, startMs + ms);
  }
  return total;
}

/** Starts in `preparation`, which began when the request arrived. */
export function startTimings(startedAt: number, now: () => number = () => Date.now()): GenerationTimings {
  // The system clock can be set back while a request runs. Time here never does.
  let latest = 0;
  const elapsed = () => (latest = Math.max(latest, now() - startedAt));
  const stages: TimingsReport["stages"] = {};
  const operations: Array<{ kind: OperationKind; name: string; startMs: number; endMs: number | null }> = [];
  let current: { stage: GenerationStage; startMs: number } | null = { stage: "preparation", startMs: 0 };
  const close = (at: number) => {
    if (current) stages[current.stage] = { startMs: current.startMs, ms: at - current.startMs };
    current = null;
  };
  return {
    enter(stage) {
      const at = elapsed();
      close(at);
      current = { stage, startMs: at };
    },
    finish() { close(elapsed()); },
    operation(kind, name) {
      const entry = { kind, name, startMs: elapsed(), endMs: null as number | null };
      operations.push(entry);
      return () => { entry.endMs = elapsed(); };
    },
    report() {
      const at = elapsed();
      const listed = operations.map(({ kind, name, startMs, endMs }): Operation => ({ kind, name, startMs, ms: (endMs ?? at) - startMs, ...(endMs === null ? { open: true } : {}) }));
      const busy: TimingsReport["busy"] = {};
      for (const kind of new Set(listed.map((operation) => operation.kind))) {
        const own = listed.filter((operation) => operation.kind === kind);
        busy[kind] = { count: own.length, ms: covered(own) };
      }
      return {
        version: TIMINGS_VERSION,
        elapsedMs: at,
        stages: { ...stages, ...(current ? { [current.stage]: { startMs: current.startMs, ms: at - current.startMs } } : {}) },
        busy,
        outsideModelMs: at - (busy.model?.ms ?? 0),
        ownWorkMs: at - covered(listed),
        operations: listed,
        unfinished: current?.stage ?? null,
      };
    },
  };
}
