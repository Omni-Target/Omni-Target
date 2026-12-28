// Check A's verdict (Phase 6, task 5): does Anthropic accept the app's answer formats, and does each answer come back
// complete, readable and in time? Pure: it reads what the structure stage and a normal run recorded.
//
//   fail          a format was rejected, or an answer was cut off, unreadable, refused or too late
//   pass          nothing failed, every format has at least two good answers, and every full brief was written
//   inconclusive  anything else: an outage, a refused reservation, a probe that never ran. It is not a pass.
export const FORMATS = Object.freeze(["copy", "targeting", "copy_retry", "hooks_recovery", "final_read"]);
export const ANSWERS_NEEDED = 2;
export const FULL_BRIEFS = 3;

/** The app read these answers and could not use their form. A broken claim or writing rule is not one: that is Check B's subject. */
const UNUSABLE = new Set(["output_invalid", "output_truncated", "model_refused"]);
/** Not about the request: sign-in, billing, time and load. */
const NOT_THE_FORMAT = new Set([401, 402, 403, 408, 409, 429]);

/** What one attempt shows. Null: a good answer. */
export function problemOf(attempt, limits) {
  if (attempt.outcome === "refused") return { kind: "inconclusive", why: `the spend guard made no call: ${attempt.error}` };
  if (attempt.outcome === "error") {
    const status = Number(/^\w+: (\d{3})\b/.exec(attempt.error ?? "")?.[1]) || null;
    const rejected = status !== null && status >= 400 && status < 500 && !NOT_THE_FORMAT.has(status) && !/credit balance|billing/i.test(attempt.error);
    return { kind: rejected ? "fail" : "inconclusive", why: `${rejected ? "rejected" : "no answer"}: ${attempt.error}` };
  }
  if (attempt.stop_reason !== "end_turn") return { kind: "fail", why: `the answer ended with ${attempt.stop_reason}` };
  if (UNUSABLE.has(attempt.app_outcome)) return { kind: "fail", why: `the app could not read the answer: ${attempt.app_outcome}` };
  if (!attempt.app_outcome) return { kind: "inconclusive", why: "the app recorded nothing for this answer" };
  if (!(attempt.latency_ms <= limits[attempt.step])) return { kind: "fail", why: `it took ${attempt.latency_ms} ms; the app allows ${limits[attempt.step]} ms` };
  return null;
}

const sum = (list, read) => list.reduce((total, item) => total + (read(item) ?? 0), 0);

export function formatVerdict({ probeAttempts, briefAttempts, briefs, limits }) {
  const all = [...probeAttempts, ...briefAttempts];
  const problems = all.flatMap((attempt) => {
    const problem = problemOf(attempt, limits);
    return problem ? [{ attempt_id: attempt.attempt_id, step: attempt.step, ...problem }] : [];
  });
  const good = (attempts, step) => attempts.filter((attempt) => attempt.step === step && !problemOf(attempt, limits)).length;
  const missing = [
    ...FORMATS.filter((step) => good(probeAttempts, step) < ANSWERS_NEEDED).map((step) => `${step}: ${good(probeAttempts, step)} good answers of ${ANSWERS_NEEDED}`),
    ...(briefs.length === FULL_BRIEFS && briefs.every((brief) => brief.status === 200) ? [] : [`full briefs: ${briefs.filter((brief) => brief.status === 200).length} of ${FULL_BRIEFS}`]),
  ];
  const called = all.filter((attempt) => attempt.outcome !== "refused");
  return {
    verdict: problems.some((problem) => problem.kind === "fail") ? "fail" : missing.length ? "inconclusive" : "pass",
    problems, missing,
    calls: { total: called.length, probes: probeAttempts.filter((a) => a.outcome !== "refused").length, briefs: briefAttempts.filter((a) => a.outcome !== "refused").length },
    briefs: { written: briefs.filter((brief) => brief.status === 200).length, asked: briefs.length },
    models: [...new Set(called.map((attempt) => attempt.model_served).filter(Boolean))],
    by_format: Object.fromEntries(FORMATS.map((step) => {
      const attempts = called.filter((attempt) => attempt.step === step);
      const times = attempts.filter((attempt) => attempt.outcome === "ok").map((attempt) => attempt.latency_ms);
      return [step, {
        calls: attempts.length, good: good(all, step), slowest_ms: times.length ? Math.max(...times) : null, limit_ms: limits[step],
        input_tokens: sum(attempts, (a) => a.usage?.input_tokens), cache_write_tokens: sum(attempts, (a) => a.usage?.cache_creation_input_tokens),
        cache_read_tokens: sum(attempts, (a) => a.usage?.cache_read_input_tokens), output_tokens: sum(attempts, (a) => a.usage?.output_tokens),
        most_output_tokens: attempts.length ? Math.max(...attempts.map((a) => a.usage?.output_tokens ?? 0)) : null, output_cap: attempts[0]?.max_tokens ?? null,
        cost_usd: Number((sum(attempts, (a) => a.settled_micros) / 1e6).toFixed(6)),
      }];
    })),
    cost_usd: Number((sum(all, (a) => a.settled_micros) / 1e6).toFixed(6)),
  };
}
