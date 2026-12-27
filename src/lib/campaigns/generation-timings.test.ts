import { describe, expect, it } from "vitest";
import { generationOutcome, startTimings, type GenerationStage } from "./generation-timings";

/** Time moves only when a test moves it. */
function clock(at = 1_000) {
  return { now: () => at, pass: (ms: number) => { at += ms; } };
}

describe("the timings of a brief", () => {
  it("measures each stage from the request's arrival, and counts what came before the first one ends", () => {
    const { now, pass } = clock();
    const timings = startTimings(700, now); // 300 ms had passed when the clock was started
    pass(100);
    timings.end("preparation");
    pass(5);
    timings.begin("copy");
    pass(4_000);
    timings.end("copy");
    expect(timings.report()).toEqual({
      version: 1, elapsedMs: 4_405, unfinished: [],
      stages: { preparation: { startMs: 0, ms: 400 }, copy: { startMs: 405, ms: 4_000 } },
    });
  });

  it("measures stages that overlap", () => {
    const { now, pass } = clock();
    const timings = startTimings(now(), now);
    timings.end("preparation");
    timings.begin("copy");
    pass(1_000);
    timings.begin("targeting");
    pass(2_000);
    timings.end("copy");
    pass(500);
    timings.end("targeting");
    expect(timings.report()).toMatchObject({ elapsedMs: 3_500, stages: { copy: { startMs: 0, ms: 3_000 }, targeting: { startMs: 1_000, ms: 2_500 } } });
  });

  it("returns the work's own result, and passes its own error on with the stage left unfinished", async () => {
    const { now, pass } = clock();
    const timings = startTimings(now(), now);
    timings.end("preparation");
    expect(await timings.time("copy", async () => { pass(10); return "text"; })).toBe("text");
    const failure = new Error("the save failed");
    await expect(timings.time("save", async () => { pass(20); throw failure; })).rejects.toBe(failure);
    pass(1);
    expect(timings.report()).toMatchObject({ elapsedMs: 31, unfinished: ["save"], stages: { copy: { ms: 10 }, save: { startMs: 10, ms: 21 } } });
  });

  it("ignores the end of a stage that never began, and never reports a negative time when the system clock goes back", () => {
    const { now, pass } = clock();
    const timings = startTimings(now(), now);
    timings.end("media");
    pass(-50);
    timings.end("preparation");
    expect(timings.report()).toEqual({ version: 1, elapsedMs: 0, unfinished: [], stages: { preparation: { startMs: 0, ms: 0 } } });
  });
});

describe("how a request ended", () => {
  const stoppedIn = (stage: GenerationStage | null) => {
    const timings = startTimings(0, () => 1);
    if (stage !== "preparation") timings.end("preparation");
    if (stage && stage !== "preparation") timings.begin(stage);
    if (!stage) { timings.begin("save"); timings.end("save"); }
    return timings.report();
  };

  it.each([
    ["saved", null, 200],
    ["saved", null, 500], // The brief is saved, whatever happened to the answer after it.
    ["unauthenticated", "preparation", 401], ["rate_limited", "preparation", 429], ["invalid_request", "preparation", 400],
    ["refused", "preparation", 402], ["refused", "preparation", 404], ["refused", "preparation", 409],
    ["failed", "preparation", 500], ["failed", "preparation", 503], ["failed", "preparation", undefined],
    ["not_eligible", "eligibility", 422], ["failed", "eligibility", 503],
    ["failed", "copy", 422], ["failed", "targeting", 502], ["failed", "save", 402], ["failed", "save", 503],
    ["failed", "preparation", 200], // An answer nobody marked as a replay is never counted as a brief.
  ] as const)("is %s when it stopped in %s with %s", (outcome, stage, status) => {
    expect(generationOutcome(stoppedIn(stage), { status, replayed: false })).toBe(outcome);
  });

  it("is a replay when the saved answer was sent again, never a saved brief", () => {
    expect(generationOutcome(stoppedIn("preparation"), { status: 200, replayed: true })).toBe("replayed");
  });
});
