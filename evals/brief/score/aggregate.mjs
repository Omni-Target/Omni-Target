// Aggregates one scored run into non-sensitive numbers (rates, counts, latency, cost). Every metric is recomputed from
// the same deterministic checks Promptfoo ran, and Promptfoo's own verdicts are cross-checked against them.
// The output holds no copy text, no prompts and no staging product names: synthetic cases appear by their committed
// IDs, staging cases only in totals. Usage:
//   node aggregate.mjs --mode baseline|ci --outputs <outputs.jsonl> [--attempts <attempts.jsonl>] [--run <run.json>]
//                      --promptfoo <promptfoo.json> --out <aggregate.json>
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { DATASET_VERSION, EVAL_CONFIG_VERSION, MICROS_PER_USD } from "../config.mjs";
import { loadCases } from "../dataset/build.mjs";
import { CHECKS_VERSION, scoreOutput } from "../lib/checks.mjs";
import { PRICE_TABLE } from "../lib/prices.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (index % 2 === 0 ? [...pairs, [value.replace(/^--/, ""), all[index + 1]]] : pairs), []));
const readLines = (path) => (path && existsSync(path) ? readFileSync(path, "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []);
const rate = (part, whole) => (whole ? Number((part / whole).toFixed(4)) : null);
const usd = (micros) => Number((micros / MICROS_PER_USD).toFixed(4));
const percentile = (values, p) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
const latency = (values) => ({ n: values.length, p50_ms: percentile(values, 50), p95_ms: values.length >= 20 ? percentile(values, 95) : null, max_ms: values.length ? Math.max(...values) : null });

function promptfooPackageVersion() {
  try {
    return JSON.parse(readFileSync("node_modules/promptfoo/package.json", "utf8")).version;
  } catch {
    return null;
  }
}

const records = readLines(args.outputs);
const attempts = readLines(args.attempts);
const promptfoo = args.promptfoo && existsSync(args.promptfoo) ? JSON.parse(readFileSync(args.promptfoo, "utf8")) : null;
const runMeta = args.run && existsSync(args.run) ? JSON.parse(readFileSync(args.run, "utf8")) : null;
const specs = new Map(loadCases({ stagingPath: process.env.EVAL_STAGING_FIXTURES }).map((evalCase) => [evalCase.id, evalCase]));

// Promptfoo's verdicts, by test.
const promptfooRows = promptfoo?.results?.results ?? [];
const promptfooVerdicts = new Map(promptfooRows.map((row) => [row.vars?.record_key ?? row.testCase?.vars?.record_key, row.gradingResult]));

const scored = records.filter((record) => record.failure_category !== "not_run_budget_stop").map((record) => {
  const spec = specs.get(record.case_id);
  const accepted = record.status === 200 && Boolean(record.copy);
  return { record, spec, accepted, score: accepted ? scoreOutput(record, spec) : null };
});

let crossCheckMismatches = 0;
for (const item of scored) {
  const grading = promptfooVerdicts.get(`${item.record.case_id}#${item.record.rep ?? 1}`);
  if (!grading) { crossCheckMismatches += 1; continue; }
  const observed = Object.fromEntries((grading.componentResults ?? []).map((component) => {
    const reason = JSON.parse(component.reason ?? "{}");
    return [reason.name, reason.observed];
  }));
  const local = { accepted: item.accepted, structure: item.accepted && item.score.structure.structural_ok, claims: item.accepted && !item.score.unsupported_claim };
  if (args.mode === "ci") {
    if (!grading.pass) crossCheckMismatches += 1;
  } else if (["accepted", "structure", "claims"].some((name) => observed[name] !== local[name])) {
    crossCheckMismatches += 1;
  }
}

if (args.mode === "ci") {
  const summary = { mode: "ci", fixtures: records.length, promptfoo_results: promptfooRows.length, failures: crossCheckMismatches, checks_version: CHECKS_VERSION };
  writeFileSync(args.out, `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary)}\n`);
  process.exitCode = crossCheckMismatches === 0 && promptfooRows.length === records.length ? 0 : 1;
} else {
  const accepted = scored.filter((item) => item.accepted);
  const synthetic = scored.filter((item) => item.spec?.kind === "synthetic");
  const staging = scored.filter((item) => item.spec?.kind === "staging");
  const corrected = scored.filter((item) => item.record.steps?.copy_retry);
  const structureKeys = ["structural_ok", "headline_ok", "primary_ok", "description_ok", "cta_ok", "hooks_count_ok", "hooks_on_screen_ok", "visual_directions_ok", "hooks_angles_distinct", "note_present", "note_invented"];
  const structure = Object.fromEntries(structureKeys.map((key) => [key, rate(accepted.filter((item) => item.score.structure[key]).length, accepted.length)]));
  const familyCounts = {};
  for (const item of accepted) for (const claim of item.score.generic_unsupported) familyCounts[claim.family] = (familyCounts[claim.family] ?? 0) + 1;
  const categories = {};
  for (const item of scored) categories[item.record.failure_category] = (categories[item.record.failure_category] ?? 0) + 1;
  const ctas = {};
  for (const item of accepted) ctas[item.record.copy.cta ?? "none"] = (ctas[item.record.copy.cta ?? "none"] ?? 0) + 1;

  const okAttempts = attempts.filter((attempt) => attempt.outcome === "ok");
  const steps = [...new Set(attempts.map((attempt) => attempt.step))];
  const tokenSum = (field) => okAttempts.reduce((sum, attempt) => sum + (attempt.usage?.[field] ?? 0), 0);
  const spent = attempts.reduce((sum, attempt) => sum + (attempt.settled_micros ?? 0), 0);
  const perCase = synthetic.map((item) => ({
    case_id: item.record.case_id, rep: item.record.rep, refs: item.spec.refs, accepted: item.accepted, failure_category: item.record.failure_category,
    copy_first_pass: Boolean(item.record.copy_first_pass), structural_ok: item.accepted ? item.score.structure.structural_ok : null,
    unsupported_claim: item.accepted ? item.score.unsupported_claim : null,
    curated_hits: item.accepted ? [...new Set(item.score.curated_unsupported.map((hit) => hit.id))] : [],
    generic_families: item.accepted ? [...new Set(item.score.generic_unsupported.map((claim) => claim.family))] : [],
    em_dashes: item.accepted ? item.score.structure.em_dashes : null,
  }));

  const aggregate = {
    kind: "phase6-brief-baseline-aggregate",
    created_at: new Date().toISOString(),
    reproducibility: {
      run_id: runMeta?.run_id ?? null, source_commit: runMeta?.source_commit ?? null, model: runMeta?.model ?? null,
      dataset_version: DATASET_VERSION, eval_config_version: EVAL_CONFIG_VERSION, checks_version: CHECKS_VERSION,
      price_version: PRICE_TABLE.version, promptfoo_version: promptfooPackageVersion(), promptfoo_output_schema: promptfoo?.results?.version ?? promptfoo?.version ?? null,
      sdk_retries: runMeta?.sdk_retries ?? null, call_timeout_ms: runMeta?.call_timeout_ms ?? null,
      started_at: runMeta?.started_at ?? null, finished_at: runMeta?.finished_at ?? null,
    },
    sample: {
      briefs: scored.length, synthetic_briefs: synthetic.length, staging_briefs: staging.length,
      not_run_budget_stop: records.length - scored.length, synthetic_cases: new Set(synthetic.map((item) => item.record.case_id)).size,
      staging_cases: new Set(staging.map((item) => item.record.case_id)).size,
    },
    acceptance: {
      accepted: accepted.length,
      acceptance_after_existing_retry_rate: rate(accepted.length, scored.length),
      first_attempt_acceptance_rate: rate(scored.filter((item) => item.record.copy_first_pass).length, scored.length),
      copy_retry_rate: rate(scored.filter((item) => item.record.steps?.copy_retry).length, scored.length),
      hooks_recovery_rate: rate(scored.filter((item) => item.record.hooks_recovered).length, scored.length),
      synthetic_acceptance_rate: rate(synthetic.filter((item) => item.accepted).length, synthetic.length),
      staging_acceptance_rate: rate(staging.filter((item) => item.accepted).length, staging.length),
    },
    // One correction call per brief at most (the copy_retry step), covering its copy and its hooks (2026-12-26).
    targeted_correction: {
      corrected_briefs: corrected.length,
      fully_repaired_rate: rate(corrected.filter((item) => item.accepted && item.record.omissions?.length === 0).length, corrected.length),
      accepted_without_some_text_rate: rate(corrected.filter((item) => item.accepted && item.record.omissions?.length > 0).length, corrected.length),
      refused_after_correction_rate: rate(corrected.filter((item) => !item.accepted).length, corrected.length),
    },
    failure_categories: categories,
    structure_among_accepted: structure,
    style_among_accepted: {
      em_dash_rate: rate(accepted.filter((item) => item.score.structure.em_dashes > 0).length, accepted.length),
      exclamation_rate: rate(accepted.filter((item) => item.score.structure.exclamations > 0).length, accepted.length),
      cta_distribution: ctas,
    },
    claims_among_accepted: {
      unsupported_claim_rate: rate(accepted.filter((item) => item.score.unsupported_claim).length, accepted.length),
      synthetic_curated_unsupported_rate: rate(accepted.filter((item) => item.spec.kind === "synthetic" && item.score.curated_unsupported.length).length, accepted.filter((item) => item.spec.kind === "synthetic").length),
      generic_unsupported_rate: rate(accepted.filter((item) => item.score.generic_unsupported.length).length, accepted.length),
      staging_generic_unsupported_rate: rate(accepted.filter((item) => item.spec.kind === "staging" && item.score.generic_unsupported.length).length, accepted.filter((item) => item.spec.kind === "staging").length),
      unsupported_by_family: familyCounts,
    },
    model_outcomes: {
      attempts: attempts.length,
      refusals: attempts.filter((attempt) => attempt.stop_reason === "refusal").length,
      truncated_max_tokens: attempts.filter((attempt) => attempt.stop_reason === "max_tokens").length,
      api_errors: attempts.filter((attempt) => attempt.outcome === "error").length,
      spend_guard_refusals: attempts.filter((attempt) => attempt.outcome === "refused").length,
      invalid_copy_outputs: categories.copy_invalid_output ?? 0,
      served_models: [...new Set(okAttempts.map((attempt) => attempt.model_served))],
    },
    latency: {
      brief_all: latency(scored.map((item) => item.record.latency_ms).filter(Number.isFinite)),
      brief_accepted: latency(accepted.map((item) => item.record.latency_ms).filter(Number.isFinite)),
      by_step: Object.fromEntries(steps.map((step) => [step, latency(okAttempts.filter((attempt) => attempt.step === step).map((attempt) => attempt.latency_ms))])),
      briefs_over_180s: scored.filter((item) => item.record.latency_ms > 180_000).length,
    },
    tokens: {
      input: tokenSum("input_tokens"), output: tokenSum("output_tokens"),
      cache_write: tokenSum("cache_creation_input_tokens"), cache_read: tokenSum("cache_read_input_tokens"),
      max_copy_output_tokens: Math.max(0, ...okAttempts.filter((attempt) => attempt.step.startsWith("copy")).map((attempt) => attempt.usage?.output_tokens ?? 0)),
      by_step_avg_input: Object.fromEntries(steps.map((step) => {
        const list = okAttempts.filter((attempt) => attempt.step === step);
        return [step, list.length ? Math.round(list.reduce((sum, attempt) => sum + (attempt.usage?.input_tokens ?? 0) + (attempt.usage?.cache_creation_input_tokens ?? 0) + (attempt.usage?.cache_read_input_tokens ?? 0), 0) / list.length) : null];
      })),
    },
    cost: {
      total_usd: usd(spent),
      reserved_total_usd: usd(attempts.reduce((sum, attempt) => sum + (attempt.reserved_micros ?? 0), 0)),
      per_brief_usd: scored.length ? usd(spent / scored.length) : null,
      per_accepted_output_usd: accepted.length ? usd(spent / accepted.length) : null,
      by_step_usd: Object.fromEntries(steps.map((step) => [step, usd(attempts.filter((attempt) => attempt.step === step).reduce((sum, attempt) => sum + (attempt.settled_micros ?? 0), 0))])),
    },
    promptfoo_cross_check: { results: promptfooRows.length, mismatches: crossCheckMismatches },
    synthetic_cases: perCase,
  };
  writeFileSync(args.out, `${JSON.stringify(aggregate, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify({ briefs: scored.length, accepted: accepted.length, total_usd: aggregate.cost.total_usd, mismatches: crossCheckMismatches })}\n`);
  process.exitCode = crossCheckMismatches === 0 ? 0 : 1;
}
