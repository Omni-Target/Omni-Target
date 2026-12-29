import { describe, expect, it } from "vitest";
import { generationOutcome, startTimings, type GenerationStage } from "./generation-timings";

/** Time moves only when a test moves it. */
function clock(at = 1_000) {
  return { now: () => at, pass: (ms: number) => { at += ms; } };
}

describe("the timings of a brief", () => {
  it("measures the stages from the request's arrival, one after another without a gap: they add up to the whole", () => {
    const { now, pass } = clock();
    const timings = startTimings(700, now); // 300 ms had passed when the clock was started
    pass(100);
    timings.enter("eligibility");
    pass(5);
    timings.enter("copy");
    pass(4_000);
    timings.finish();
    pass(9);
    const report = timings.report();
    expect(report).toEqual({
      version: 2, elapsedMs: 4_414, unfinished: null, busy: {}, outsideModelMs: 4_414, ownWorkMs: 4_414, operations: [],
      stages: { preparation: { startMs: 0, ms: 400 }, eligibility: { startMs: 400, ms: 5 }, copy: { startMs: 405, ms: 4_000 } },
    });
    expect(Object.values(report.stages).reduce((sum, { ms }) => sum + ms, 0)).toBe(4_405);
  });

  it("lists operations that overlap, and never counts the same moment twice", () => {
    const { now, pass } = clock();
    const timings = startTimings(now(), now);
    const snapshot = timings.operation("db", "shop_insights");
    pass(100);
    const credits = timings.operation("db", "workspace_credit_status");
    pass(50);
    credits();
    const photo = timings.operation("media", "photo");
    pass(150);
    snapshot();
    pass(100);
    photo();
    pass(40); // Nothing but the application itself.
    timings.enter("copy");
    const copy = timings.operation("model", "copy");
    pass(2_000);
    copy();
    pass(10);
    timings.operation("db", "api_usage_log"); // Still being written.
    pass(20);
    expect(timings.report()).toEqual({
      version: 2, elapsedMs: 2_470, unfinished: "copy",
      stages: { preparation: { startMs: 0, ms: 440 }, copy: { startMs: 440, ms: 2_030 } },
      // 300 ms and 20 ms: the 50 ms of the credits lie inside the snapshot's.
      busy: { db: { count: 3, ms: 320 }, media: { count: 1, ms: 250 }, model: { count: 1, ms: 2_000 } },
      outsideModelMs: 470,
      ownWorkMs: 50,
      operations: [
        { kind: "db", name: "shop_insights", startMs: 0, ms: 300 },
        { kind: "db", name: "workspace_credit_status", startMs: 100, ms: 50 },
        { kind: "media", name: "photo", startMs: 150, ms: 250 },
        { kind: "model", name: "copy", startMs: 440, ms: 2_000 },
        { kind: "db", name: "api_usage_log", startMs: 2_450, ms: 20, open: true },
      ],
    });
  });

  it("never reports a negative time when the system clock is set back", () => {
    const { now, pass } = clock();
    const timings = startTimings(now(), now);
    const read = timings.operation("db", "shops");
    pass(-50);
    read();
    timings.enter("eligibility");
    expect(timings.report()).toMatchObject({ elapsedMs: 0, ownWorkMs: 0, stages: { preparation: { startMs: 0, ms: 0 }, eligibility: { startMs: 0, ms: 0 } }, operations: [{ ms: 0 }] });
  });
});

describe("how a request ended", () => {
  const stoppedIn = (stage: GenerationStage | null) => {
    const timings = startTimings(0, () => 1);
    if (stage !== "preparation") timings.enter(stage ?? "save");
    if (!stage) timings.finish();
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

  it("is cancelled when the merchant stopped it, not failed", () => {
    expect(generationOutcome(stoppedIn("targeting"), { status: 409, replayed: false, cancelled: true })).toBe("cancelled");
  });

  it("is a replay when the saved answer was sent again, never a saved brief", () => {
    expect(generationOutcome(stoppedIn("preparation"), { status: 200, replayed: true })).toBe("replayed");
  });
});
