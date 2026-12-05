// Code assertions for Promptfoo (I6: deterministic, never a model as judge). In "baseline" mode they measure each brief
// against the approved Phase 6 target rules (failures are findings, not errors). In "ci" mode the records are
// hand-written fixtures that state the verdict the scorer must reach, so CI checks the scoring itself.
import { scoreOutput } from "../lib/checks.mjs";

const MODE = process.env.EVAL_SCORE_MODE ?? "baseline";

function evaluate(output, context) {
  const record = JSON.parse(output);
  const spec = JSON.parse(context.vars.case_spec);
  const accepted = record.status === 200 && Boolean(record.copy);
  const scored = accepted ? scoreOutput(record, spec) : null;
  return {
    record,
    verdicts: {
      accepted,
      structure: accepted && scored.structure.structural_ok,
      claims: accepted && !scored.unsupported_claim,
    },
    scored,
  };
}

function result(name) {
  return (output, context) => {
    const { record, verdicts, scored } = evaluate(output, context);
    const observed = verdicts[name];
    const reason = JSON.stringify({ name, observed, failure_category: record.failure_category ?? null, scored: name === "accepted" ? undefined : scored });
    if (MODE === "ci") {
      const expected = record.expect?.[name];
      return { pass: observed === expected, score: observed === expected ? 1 : 0, reason };
    }
    return { pass: observed, score: observed ? 1 : 0, reason };
  };
}

export const accepted = result("accepted");
export const structure = result("structure");
export const claims = result("claims");
