// @vitest-environment node
import { describe, expect, it } from "vitest";
import { FORMATS, formatVerdict, problemOf } from "./format-check.mjs";

const limits = { copy: 60_000, targeting: 60_000, copy_retry: 60_000, hooks_recovery: 30_000, final_read: 45_000 };
const answer = (step, more = {}) => ({
  attempt_id: `${step}:a1`, step, outcome: "ok", stop_reason: "end_turn", app_outcome: "ok", latency_ms: 5_000, model_served: "claude-sonnet-5", max_tokens: 4096,
  settled_micros: 1_000, error: null, usage: { input_tokens: 10, output_tokens: 20 }, ...more,
});
const twice = FORMATS.flatMap((step) => [answer(step), answer(step)]);
const three = [{ status: 200 }, { status: 200 }, { status: 200 }];
const check = (probeAttempts, briefs = three, briefAttempts = [answer("copy"), answer("targeting")]) => formatVerdict({ probeAttempts, briefAttempts, briefs, limits });

describe("Check A's verdict", () => {
  it("passes when every format has two good answers and every full brief was written", () => {
    expect(check(twice)).toMatchObject({ verdict: "pass", problems: [], missing: [], calls: { total: 12, probes: 10, briefs: 2 }, cost_usd: 0.012 });
    expect(check(twice).by_format.copy).toMatchObject({ calls: 3, good: 3, slowest_ms: 5_000, output_tokens: 60 });
  });

  it("does not count a broken claim or writing rule against the format", () => {
    for (const app_outcome of ["claims_unsupported", "style_rules_failed", "hooks_unusable", "targeting_unusable"]) expect(problemOf(answer("copy", { app_outcome }), limits)).toBeNull();
  });

  it.each([
    ["a rejected format", { outcome: "error", error: 'BadRequestError: 400 {"type":"error","error":{"message":"output_config.format.schema: unsupported"}}' }],
    ["an answer cut off", { stop_reason: "max_tokens", app_outcome: "output_truncated" }],
    ["a refusal", { stop_reason: "refusal", app_outcome: "model_refused" }],
    ["an unreadable answer", { app_outcome: "output_invalid" }],
    ["an answer later than the app allows", { latency_ms: 60_001 }],
  ])("fails on %s, even with enough good answers", (_name, more) => {
    expect(check([...twice, answer("copy", more)]).verdict).toBe("fail");
    expect(check(twice, three, [answer("copy", more)]).verdict).toBe("fail");
  });

  it("holds the hooks to their own, shorter limit", () => {
    expect(check([...twice, answer("hooks_recovery", { latency_ms: 30_001 })]).verdict).toBe("fail");
  });

  it.each([
    ["an overload", { outcome: "error", error: "InternalServerError: 529 overloaded" }],
    ["a rate limit", { outcome: "error", error: "RateLimitError: 429 slow down" }],
    ["a lost connection", { outcome: "error", error: "APIConnectionError: Connection error." }],
    ["a rejected key", { outcome: "error", error: "AuthenticationError: 401 invalid x-api-key" }],
    ["an empty balance", { outcome: "error", error: "BadRequestError: 400 Your credit balance is too low" }],
    ["a refused reservation", { outcome: "refused", error: "spend guard refused: task_allocation" }],
  ])("is inconclusive, never a pass, when %s leaves a format short", (_name, more) => {
    expect(check([...twice.slice(1), answer("copy", more)])).toMatchObject({ verdict: "inconclusive", missing: ["copy: 1 good answers of 2"] });
  });

  it("still passes when the app's one retry got the answer", () => {
    expect(check([...twice, answer("copy", { outcome: "error", error: "InternalServerError: 529 overloaded" })]).verdict).toBe("pass");
  });

  it("is inconclusive without the probes or without three finished briefs", () => {
    expect(check([]).verdict).toBe("inconclusive");
    expect(check(twice, three.slice(1)).verdict).toBe("inconclusive");
    expect(check(twice, [{ status: 200 }, { status: 200 }, { status: 422 }]).verdict).toBe("inconclusive");
  });
});
