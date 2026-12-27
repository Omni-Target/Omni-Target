import { describe, expect, it } from "vitest";
import { startTimings } from "./generation-timings";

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
