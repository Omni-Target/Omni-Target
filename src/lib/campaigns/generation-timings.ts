/**
 * How long each stage of writing a brief takes (Phase 6, generation performance, step 1). It only measures: nothing reads a
 * timing to decide anything, and there are no amounts, names or product text in it.
 *
 * Stages are separate spans, not one running clock, because stages may overlap. What a brief can know about itself before it is
 * saved is saved with it (`context.timings`); the save itself and the whole time are only in the log line of the request.
 */
export const TIMINGS_VERSION = 1;

export type GenerationStage =
  /** From the request's arrival: sign-in, limits, store data, credits, the request itself, receipt, and the product with its evidence. */
  | "preparation"
  /** Economics and readiness, up to the decision that the product may be advertised. */
  | "eligibility"
  /** Fetching and preparing the product image or the video's frames. */
  | "media"
  /** Only the time the copy still had to wait for places, channels and Meta's interests. */
  | "guidance_wait"
  | "copy"
  /** The audience and the hooks. */
  | "targeting"
  /** Checking the draft against the rules, and the one correction when it needs one. */
  | "correction"
  /** Only the time the finished text still had to wait for the assessment and its record. */
  | "record_wait"
  /** The last check, and putting the brief and its evidence together. */
  | "final_check"
  /** The one transaction that saves the brief and charges for it. */
  | "save";

export interface StageTiming { /** From the request's arrival. */ startMs: number; ms: number }

export interface TimingsReport {
  version: number;
  /** From the request's arrival to this report. */
  elapsedMs: number;
  stages: Partial<Record<GenerationStage, StageTiming>>;
  /** Stages begun and not ended: where a request that saved nothing stopped. */
  unfinished: GenerationStage[];
}

export interface GenerationTimings {
  begin(stage: GenerationStage): void;
  end(stage: GenerationStage): void;
  /** Times the work. When it throws, the stage stays unfinished, and the error is passed on as it is. */
  time<T>(stage: GenerationStage, work: () => Promise<T>): Promise<T>;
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
  /** An error, a model or a rule stopped it, or the save did not go through. */
  | "failed";

const REFUSED_WITH: Readonly<Record<number, GenerationOutcome>> = { 400: "invalid_request", 401: "unauthenticated", 429: "rate_limited" };

/** Read from the answer that was sent, so an exit added later is classified too. `status` is missing when the route threw. */
export function generationOutcome(report: TimingsReport, answer: { status?: number; replayed: boolean }): GenerationOutcome {
  const { status, replayed } = answer;
  if (replayed) return "replayed";
  if (report.stages.save && !report.unfinished.length) return "saved";
  if (status === undefined || status < 400 || status >= 500) return "failed";
  if (report.unfinished.includes("preparation")) return REFUSED_WITH[status] ?? "refused";
  return report.unfinished.includes("eligibility") ? "not_eligible" : "failed";
}

/** Starts with `preparation` running since the request arrived. */
export function startTimings(startedAt: number, now: () => number = () => Date.now()): GenerationTimings {
  const stages: TimingsReport["stages"] = {};
  const running = new Map<GenerationStage, number>([["preparation", startedAt]]);
  const span = (from: number, to: number): StageTiming => ({ startMs: Math.max(0, from - startedAt), ms: Math.max(0, to - from) });
  const begin = (stage: GenerationStage) => { running.set(stage, now()); };
  const end = (stage: GenerationStage) => {
    const from = running.get(stage);
    if (from === undefined) return;
    running.delete(stage);
    stages[stage] = span(from, now());
  };
  return {
    begin,
    end,
    async time(stage, work) {
      begin(stage);
      const result = await work();
      end(stage);
      return result;
    },
    report() {
      const at = now();
      const unfinished = [...running].map(([stage, from]) => [stage, span(from, at)] as const);
      return {
        version: TIMINGS_VERSION,
        elapsedMs: Math.max(0, at - startedAt),
        stages: { ...stages, ...Object.fromEntries(unfinished) },
        unfinished: unfinished.map(([stage]) => stage),
      };
    },
  };
}
