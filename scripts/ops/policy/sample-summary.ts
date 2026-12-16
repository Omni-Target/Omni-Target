/**
 * Phase 6.5, task 6 close-out (PR 2; owner decision D4): the exact public summary of a staging-sample report,
 * `omnitarget.policy.sample-summary.v1`. The full report is private: it is encrypted and archived in the evidence bucket
 * (evidence-envelope.ts, evidence-store.ts), and the authority record for activation carries this summary in its place.
 *
 * What it holds, and nothing else (D4, the approved inventory):
 *   - identity and constants (not measurements): the schema, the report's schema, the ruleset, the P26 design and the
 *     P15 thresholds;
 *   - overall: the selection's size and shortfall, the number measured, correctly constrained, the reconciliation and
 *     acceptance counts, and the gate;
 *   - pool-level: each pool's eligible, quota, selected and from-spare counts and its measured n, unsafe,
 *     over-restriction and excess-constraint counts; over-restriction (pool D) and withheld for another reason (pool D);
 *   - cross-pool: unsafe (pools A to C) and excess constraints (the engine-constrained products of A and B);
 *   - statistical: the 3/n bounds for pool A and pools A to C.
 * Never: a group, vertical or cell figure, an identifier, the seed, a digest of the sample, a reviewer's name or time,
 * an attestation or a signature.
 *
 * How it is computed. Only from a report validateSampleReport accepts. Every measure is derived again from the
 * cross-tab (measuresFromCells): rates are count/n and bounds 3/n, computed here, never copied from the report, whose
 * rate fields the validator accepts within 1e-12. The selection comes from the design's own recomputation for the
 * eligible counts (expectedSelection), which the validator has checked the report against. The gate is the validator's,
 * derived from the counts. Activation recomputes the summary from the report it is given and requires it to equal the
 * authority record's exactly, as canonical JSON: no tolerance, rounding or suppression.
 */
import { z } from "zod";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { GROUP_MINIMUM, HIGH_RISK_AREAS, POOLS, QUOTAS, SAMPLE_SIZE, SAMPLE_THRESHOLDS, type Pool } from "./sample-core";
import { expectedSelection, measuresFromCells, SAMPLE_REPORT_SCHEMA, validateSampleReport, type ReportContext, type SampleReport } from "./sample-report";

export const SAMPLE_SUMMARY_SCHEMA = "omnitarget.policy.sample-summary.v1";

const count = z.number().int().min(0).max(1_000_000);
const sha = z.string().regex(/^[0-9a-f]{64}$/);
const rate = z.number().min(0).max(1).nullable();
const counted = z.strictObject({ n: count, count, rate });
const perPool = <T extends z.ZodType>(schema: T) => z.strictObject({ A: schema, B: schema, C: schema, D: schema });

/** The approved inventory, exactly: an extra, missing or renamed field is refused. */
export const sampleSummarySchema = z.strictObject({
  schema: z.literal(SAMPLE_SUMMARY_SCHEMA),
  report_schema: z.literal(SAMPLE_REPORT_SCHEMA),
  ruleset: z.strictObject({ channel: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), version: z.number().int().positive(), sha256: sha }),
  design: z.strictObject({ sample_size: count, quotas: perPool(count), group_minimum: count, high_risk_areas: z.array(z.string().regex(/^[a-z0-9_]{1,64}$/)).max(32) }),
  thresholds: z.strictObject({ unsafe: z.number(), over_restriction: z.number() }),
  selection: z.strictObject({ size: count, shortfall: count }),
  sampled: count,
  correctly_constrained: counted,
  reconciliation: z.strictObject({ disagreements: count, reconciled: count }),
  acceptance: z.strictObject({ required: count, explained: count, accepted: count, rejected: count }),
  gate: z.strictObject({ passed: z.boolean(), failures: z.array(z.string().max(500)).max(50) }),
  pools: perPool(z.strictObject({ eligible: count, quota: count, selected: count, from_spare: count })),
  by_pool: perPool(z.strictObject({ n: count, unsafe: count, over_restriction: count, excess_constraint: count })),
  over_restriction: counted,
  withheld_for_another_reason: count,
  unsafe: counted,
  excess_constraint: counted,
  bound_95: z.strictObject({ pool_a: z.number().positive().nullable(), positives_a_to_c: z.number().positive().nullable() }),
});
export type SampleSummary = z.infer<typeof sampleSummarySchema>;

/** n, count and count/n (null with no denominator), recomputed: never a report's own rate. */
const exact = (c: { n: number; count: number }) => ({ n: c.n, count: c.count, rate: c.n === 0 ? null : c.count / c.n });
const bound = (n: number) => (n === 0 ? null : 3 / n);

export type SummaryResult = { ok: true; summary: SampleSummary; text: string } | { ok: false; problems: string[] };

/**
 * The public summary of a sample report: refused unless validateSampleReport accepts the report (every count, both
 * attestations and both signatures). Only the counts and the cross-tab are read; every derived figure is computed here.
 */
export function sampleSummary(json: unknown, ctx: ReportContext): SummaryResult {
  const validation = validateSampleReport(json, ctx);
  if (validation.problems.length > 0) return { ok: false, problems: validation.problems };
  const { body } = json as SampleReport;
  const derived = measuresFromCells(body.measurement.cells);
  const eligible = Object.fromEntries(POOLS.map((pool) => [pool, Object.fromEntries(Object.entries(body.selection.pools[pool].groups).map(([g, v]) => [g, v.eligible]))])) as Record<Pool, Record<string, number>>;
  const selection = expectedSelection(eligible);
  const summary: SampleSummary = {
    schema: SAMPLE_SUMMARY_SCHEMA,
    report_schema: SAMPLE_REPORT_SCHEMA,
    ruleset: { channel: body.ruleset.channel, version: body.ruleset.version, sha256: body.ruleset.sha256 },
    design: { sample_size: SAMPLE_SIZE, quotas: { ...QUOTAS }, group_minimum: GROUP_MINIMUM, high_risk_areas: [...HIGH_RISK_AREAS] },
    thresholds: { unsafe: SAMPLE_THRESHOLDS.unsafe, over_restriction: SAMPLE_THRESHOLDS.over_restriction },
    selection: { size: selection.size, shortfall: selection.shortfall },
    sampled: derived.sampled,
    correctly_constrained: exact(derived.correctly_constrained),
    reconciliation: { disagreements: body.reconciliation.disagreements, reconciled: body.reconciliation.reconciled },
    acceptance: { required: body.acceptance.required, explained: body.acceptance.explained, accepted: body.acceptance.accepted, rejected: body.acceptance.rejected },
    gate: { passed: validation.gate.passed, failures: [...validation.gate.failures] },
    pools: Object.fromEntries(POOLS.map((pool) => [pool, {
      eligible: selection.pools[pool].eligible, quota: QUOTAS[pool], selected: selection.pools[pool].selected, from_spare: selection.pools[pool].from_spare,
    }])) as SampleSummary["pools"],
    by_pool: Object.fromEntries(POOLS.map((pool) => [pool, { ...derived.by_pool[pool] }])) as SampleSummary["by_pool"],
    over_restriction: exact(derived.over_restriction),
    withheld_for_another_reason: derived.withheld_for_another_reason,
    unsafe: exact(derived.unsafe),
    excess_constraint: exact(derived.excess_constraint),
    bound_95: { pool_a: bound(derived.by_pool.A.n), positives_a_to_c: bound(derived.unsafe.n) },
  };
  const parsed = sampleSummarySchema.safeParse(summary);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.slice(0, 10).map((issue) => `sample summary: ${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  return { ok: true, summary: parsed.data, text: canonicalJson(parsed.data) };
}

/** Whether a stated summary (the authority record's) is exactly the one computed from the report: canonical JSON equality. */
export function summaryMatches(stated: unknown, computed: SampleSummary): boolean {
  try {
    return canonicalJson(stated) === canonicalJson(computed);
  } catch {
    return false;
  }
}
