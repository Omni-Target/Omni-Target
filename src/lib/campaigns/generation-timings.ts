/**
 * How long each stage of writing a brief takes (Phase 6, generation performance, step 1). It only measures: nothing reads a
 * timing to decide anything, and there are no amounts, names or product text in it.
 *
 * Stages are separate spans, not one running clock, because stages may overlap. What a brief can know about itself before it is
 * saved is saved with it (`context.timings`); the save itself and the whole time are only in the log line of the request.
 */
export const TIMINGS_VERSION = 1;

export type GenerationStage =
  /** From the request's arrival: sign-in, limits, store data, credits, receipt, and the product with its evidence. */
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
