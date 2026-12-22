/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the staging-sample report and its independent validation (spec
 * "Human-reviewed staging sample", "Sample measurements", "Reported limitations", P15, P22 and P26). Since the close-out's
 * PR 2 (D2 to D4) the report is private, never committed: it is encrypted and archived (evidence-store.ts), and the
 * activation record carries its plaintext SHA-256 and size and its exact public summary (sample-summary.ts).
 *
 * What it holds. Aggregate counts only: the run's identity and digests, the pool design, each pool's eligible and
 * selected counts by group (high-risk area, restricted area, vertical or withhold reason), the measurement as a
 * cross-tab (cells of pool x group x vertical x expected decision x engine decision x outcome class x primary-reason
 * mismatch, each with a count) and the pool, group, vertical and overall figures derived from it, the reconciliation and
 * acceptance counts, and the signatures. No product, merchant, customer, review ID, individual label or reason value: a
 * cell names categories, decisions and whether a correct withhold was for another reason, never a product. A small cell
 * still describes few products: see "Small counts" in architecture/policy-approvals/README.md before sharing a report.
 * The raw sample, the review files with their labels, the reconciliation and the acceptance stay in the gitignored local
 * folder and are removed at closure (sample.ts close); the report commits to them only by SHA-256.
 *
 * Who vouches for it, by signature against the trust root (authority.ts), never by a name in the file:
 *   - each reviewer's label attestation: made before the reconciliation exists (sample.ts refuses otherwise), binding the
 *     run, the seed, the ruleset, the sample population's digest, the sample record's digest and the digest of their own
 *     completed review file, so it cannot be replayed onto another run, ruleset or population, and their labels cannot
 *     change after it; the rule owner's under rule_owner, the second reviewer's under p22_second_reviewer (P22);
 *   - the report body: signed by both, after the reconciliation and the rule owner's acceptance, so no count can change
 *     without breaking both signatures.
 *
 * What the validator recomputes rather than trusts: the selection (every pool's selected count, spare slots, unmet
 * minimums and the group floors follow from the eligible counts); from the cross-tab, each pool's, each group's and each
 * vertical's count and unsafe, over-restriction and excess-constraint counts, every measure, rate and denominator, the
 * count withheld for another reason, and the 95% bounds (measuresFromCells, written apart from measureSample's
 * per-product count); the thresholds; the reconciliation and acceptance accounting; and the gate. Each published figure
 * must equal the derived one exactly, key by key, and each group's cells must add up to its selected count. A report's
 * own `gate` is an outcome to compare, not evidence: a report whose gate disagrees with its counts is refused. The
 * validator checks that the report is consistent, not that its cells are true: the cells are bound by the two
 * reviewers' signatures over the body they read in full (sample.ts sign-report) before signing.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import type { OutcomeClass } from "@/modules/policy/corpus/harness";
import { ARMORED, NAMESPACES, samePerson, verifySigned, type Role, type TrustRoot, type Verifier } from "./authority";
import {
  DECISIONS, GROUP_MINIMUM, HIGH_RISK_AREAS, OUTCOME_TABLE, POOL_ENGINE_DECISIONS, POOLS, proportional, QUOTAS, SAMPLE_SIZE, SAMPLE_THRESHOLDS, SEED_PATTERN,
  bound95, cellKey, cellOrder, sampleGate, type Counted, type GroupCounts, type Pool, type ReviewerRole, type SampleCell, type SampleMeasurement, type SampleSelection,
} from "./sample-core";

export const SAMPLE_REPORT_SCHEMA = "omnitarget.policy.sample-report.v2";
export const LABEL_ATTESTATION_SCHEMA = "omnitarget.policy.sample-label-attestation.v1";
/** Withhold reasons pool D may hold: never not_covered, and never a ruleset problem (stale withholds are excluded). */
export const POOL_D_REASONS: readonly string[] = Object.freeze(["prohibited", "unresolved", "requirement_outstanding"]);
/** The trust-root role whose key signs for each reviewer role. */
export const REVIEWER_TRUST_ROLE: Readonly<Record<ReviewerRole, Role>> = Object.freeze({ rule_owner: "rule_owner", second_reviewer: "p22_second_reviewer" });

const SHA = /^[0-9a-f]{64}$/;
const RUN_ID = /^p656-\d{8}T\d{6}Z$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const GROUP = /^[a-z0-9_]{1,64}$/;
const OUTCOMES = ["correctly_cleared", "correctly_constrained", "correctly_withheld", "false_clearance", "missing_constraint", "over_restriction", "excess_constraint"] as const;
const EPSILON = 1e-12;

export const sha256Hex = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");

/** The sample population's digest: the sorted review IDs. Both attestations and the report must name the same one. */
export function sampleDigest(reviewIds: Iterable<string>): string {
  const ids = [...reviewIds];
  if (new Set(ids).size !== ids.length) throw new Error("a review ID is repeated");
  return sha256Hex(canonicalJson([...ids].sort()));
}

// -------------------------------------------------------------------------------------------------------- the schema

const count = z.number().int().min(0).max(1_000_000);
const sha = z.string().regex(SHA);
const instant = z.string().regex(INSTANT).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant");
const person = z.string().trim().min(1).max(200);
const counted = z.strictObject({ n: count, count, rate: z.number().min(0).max(1).nullable() });
const groupCounts = z.strictObject({ n: count, unsafe: count, over_restriction: count, excess_constraint: count });
const armored = z.string().max(8000).regex(ARMORED);

export const labelStatementSchema = z.strictObject({
  schema: z.literal(LABEL_ATTESTATION_SCHEMA),
  role: z.enum(["rule_owner", "second_reviewer"]),
  person,
  run_id: z.string().regex(RUN_ID),
  seed: z.string().regex(SEED_PATTERN),
  ruleset_sha256: sha,
  sample_digest: sha,
  sample_record_sha256: sha,
  review_file_sha256: sha,
  labels: count,
  completed_at: instant,
});
export type LabelStatement = z.infer<typeof labelStatementSchema>;
const labelAttestationSchema = z.strictObject({ statement: labelStatementSchema, signature: armored });
export type LabelAttestation = z.infer<typeof labelAttestationSchema>;

const cellSchema = z.strictObject({
  pool: z.enum(POOLS), group: z.string().regex(GROUP), vertical: z.string().regex(GROUP),
  expected: z.enum(DECISIONS), engine: z.enum(DECISIONS), outcome: z.enum(OUTCOMES), primary_reason_mismatch: z.boolean(), count: count.min(1),
});
const poolSelectionSchema = z.strictObject({
  eligible: count, quota: count, selected: count, from_spare: count,
  minimums_unmet: z.array(z.string().regex(GROUP)).max(64),
  groups: z.record(z.string().regex(GROUP), z.strictObject({ eligible: count, selected: count })),
});
const perPool = <T extends z.ZodType>(schema: T) => z.strictObject({ A: schema, B: schema, C: schema, D: schema });

export const reportBodySchema = z.strictObject({
  run: z.strictObject({ run_id: z.string().regex(RUN_ID), seed: z.string().regex(SEED_PATTERN), assessed_at: instant, sample_record_sha256: sha, sample_digest: sha }),
  ruleset: z.strictObject({ channel: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), version: z.number().int().positive(), sha256: sha }),
  design: z.strictObject({ sample_size: count, quotas: perPool(count), group_minimum: count, high_risk_areas: z.array(z.string().regex(GROUP)).max(32) }),
  population: z.strictObject({ assessed: count, eligible: count, excluded: z.strictObject({ not_covered: count, ruleset_problem: count }) }),
  selection: z.strictObject({ size: count, shortfall: count, pools: perPool(poolSelectionSchema) }),
  reviews: z.strictObject({ rule_owner: labelAttestationSchema, second_reviewer: labelAttestationSchema }),
  reconciliation: z.strictObject({ disagreements: count, reconciled: count, file_sha256: sha.nullable() }),
  measurement: z.strictObject({
    sampled: count,
    cells: z.array(cellSchema).max(SAMPLE_SIZE),
    by_pool: perPool(groupCounts),
    unsafe: counted, over_restriction: counted, excess_constraint: counted, correctly_constrained: counted,
    withheld_for_another_reason: count,
    by_group: z.record(z.string().regex(/^[ABCD]:[a-z0-9_]{1,64}$/), groupCounts),
    by_vertical: z.record(z.string().regex(GROUP), groupCounts),
    bound_95: z.strictObject({ pool_a: z.number().positive().nullable(), positives_a_to_c: z.number().positive().nullable() }),
  }),
  acceptance: z.strictObject({ required: count, explained: count, accepted: count, rejected: count, file_sha256: sha.nullable() }),
  thresholds: z.strictObject({ unsafe: z.number(), over_restriction: z.number() }),
  gate: z.strictObject({ passed: z.boolean(), failures: z.array(z.string().max(500)).max(50) }),
});
export type ReportBody = z.infer<typeof reportBodySchema>;

export const sampleReportSchema = z.strictObject({
  schema: z.literal(SAMPLE_REPORT_SCHEMA),
  body: reportBodySchema,
  signatures: z.strictObject({ rule_owner: armored, second_reviewer: armored }),
});
export type SampleReport = z.infer<typeof sampleReportSchema>;

// ------------------------------------------------------------------------------------------------ building the report

/** What a reviewer signs: their completed review, bound to this run, ruleset and population. */
export function labelStatement(params: Omit<LabelStatement, "schema">): LabelStatement {
  return labelStatementSchema.parse({ schema: LABEL_ATTESTATION_SCHEMA, ...params });
}

export interface AttestationExpectation {
  role: ReviewerRole;
  person: string;
  run_id: string;
  seed: string;
  ruleset_sha256: string;
  sample_digest: string;
  sample_record_sha256: string;
  /** Locally: the SHA-256 of the review file now, so labels changed after the attestation are refused. Unknown at activation. */
  review_file_sha256?: string;
  labels: number;
}

/**
 * A reviewer's label attestation: it parses, it is this role's and this person's, for this run, seed, ruleset and
 * population, over the stated number of labels (and, locally, the review file as it is now), and its signature verifies
 * under the trust root's key for that person in that role (rule_owner, or p22_second_reviewer for the second reviewer).
 */
export function labelAttestationProblems(raw: unknown, expected: AttestationExpectation, trust: TrustRoot, verify: Verifier): string[] {
  const parsed = labelAttestationSchema.safeParse(raw);
  if (!parsed.success) return parsed.error.issues.slice(0, 10).map((issue) => `the ${expected.role} attestation: ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  const { statement, signature } = parsed.data;
  const problems: string[] = [];
  const p = (message: string) => problems.push(`the ${expected.role} attestation ${message}`);
  if (statement.role !== expected.role) p(`is for ${statement.role}`);
  if (statement.person !== expected.person) p(`is ${statement.person}'s, not ${expected.person}'s`);
  if (statement.run_id !== expected.run_id || statement.seed !== expected.seed) p("is for another run");
  if (statement.ruleset_sha256 !== expected.ruleset_sha256) p("is for another ruleset");
  if (statement.sample_digest !== expected.sample_digest || statement.sample_record_sha256 !== expected.sample_record_sha256) p("covers another sample");
  if (statement.labels !== expected.labels) p(`covers ${statement.labels} labels, not the ${expected.labels} sampled products`);
  if (expected.review_file_sha256 !== undefined && statement.review_file_sha256 !== expected.review_file_sha256) p("does not match the review file: its labels changed after it was attested");
  const verified = verifySigned({
    root: trust, role: REVIEWER_TRUST_ROLE[expected.role], person: expected.person, namespace: NAMESPACES.sample_labels, message: canonicalJson(statement),
    signature, verify, what: `the ${expected.role} label attestation`,
  });
  if (!verified.ok) problems.push(verified.problem);
  return problems;
}

/** The selection as the report states it: everything but the selected review IDs. */
export const selectionSummary = (s: Pick<SampleSelection, "size" | "shortfall" | "pools">) => ({ size: s.size, shortfall: s.shortfall, pools: s.pools });

/** The report body, from the local measurement and the reviewers' attestations. Deterministic: no clock. */
export function reportBody(params: {
  run: ReportBody["run"]; ruleset: ReportBody["ruleset"];
  population: ReportBody["population"]; selection: Pick<SampleSelection, "size" | "shortfall" | "pools">;
  reviews: ReportBody["reviews"]; reconciliation: ReportBody["reconciliation"];
  measurement: SampleMeasurement; acceptance: ReportBody["acceptance"];
}): ReportBody {
  const { to_accept: toAccept, ...measurement } = params.measurement;
  if (toAccept.length !== params.acceptance.required) throw new Error("the acceptance does not cover every over-restriction and excess constraint");
  const gate = sampleGate(measurement, params.acceptance);
  return reportBodySchema.parse({
    run: params.run, ruleset: params.ruleset,
    design: { sample_size: SAMPLE_SIZE, quotas: { ...QUOTAS }, group_minimum: GROUP_MINIMUM, high_risk_areas: [...HIGH_RISK_AREAS] },
    population: params.population, selection: selectionSummary(params.selection), reviews: params.reviews,
    reconciliation: params.reconciliation, measurement, acceptance: params.acceptance,
    thresholds: { ...SAMPLE_THRESHOLDS }, gate,
  });
}

/** The text both reviewers sign over the body. */
export const reportBodyText = (body: ReportBody) => canonicalJson(body);

// ------------------------------------------------------------------------------------------------ the sample design

export interface ExpectedPool {
  eligible: number;
  selected: number;
  from_spare: number;
  minimums_unmet: string[];
  /** The least each group must hold: its minimum (A, B), its one slot (C) or its proportional allocation (D). */
  floors: Record<string, number>;
}

/**
 * The selection the design gives for these eligible counts (spec "Selection order", as selectSample draws it): every
 * pool's selected count, the spare slots passed to A, then B, C and D, the unmet minimums and each group's floor. Only
 * which product fills a random slot depends on the seed; none of these counts do.
 */
export function expectedSelection(eligible: Readonly<Record<Pool, Readonly<Record<string, number>>>>): { pools: Record<Pool, ExpectedPool>; size: number; shortfall: number } {
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const pools = {} as Record<Pool, ExpectedPool>;
  for (const pool of POOLS) {
    const groups = eligible[pool];
    const total = Object.values(groups).reduce((a, b) => a + b, 0);
    const quota = QUOTAS[pool];
    const floors: Record<string, number> = {};
    const unmet: string[] = [];
    if (pool === "A" || pool === "B") {
      let taken = 0;
      for (const group of Object.keys(groups).sort(byName)) {
        const want = Math.min(GROUP_MINIMUM, groups[group]);
        const room = quota - taken;
        if (room < want) unmet.push(group);
        floors[group] = Math.min(want, room);
        taken += floors[group];
      }
    } else if (pool === "C") {
      const verticals = Object.keys(groups).sort((a, b) => groups[b] - groups[a] || byName(a, b));
      for (const [i, vertical] of verticals.entries()) floors[vertical] = i < quota && groups[vertical] > 0 ? 1 : 0;
    } else {
      const allocation = proportional(new Map(Object.entries(groups)), quota);
      for (const [group, n] of allocation) floors[group] = n;
    }
    pools[pool] = { eligible: total, selected: Math.min(quota, total), from_spare: 0, minimums_unmet: unmet, floors };
  }
  let spare = POOLS.reduce((total, pool) => total + (QUOTAS[pool] - pools[pool].selected), 0);
  for (const pool of POOLS) {
    const got = Math.min(spare, pools[pool].eligible - pools[pool].selected);
    pools[pool].from_spare = got;
    pools[pool].selected += got;
    spare -= got;
  }
  const size = POOLS.reduce((total, pool) => total + pools[pool].selected, 0);
  return { pools, size, shortfall: SAMPLE_SIZE - size };
}

// ---------------------------------------------------------------------------------------------------- the validator

export interface ReportContext {
  /** The ruleset being activated: the report must have measured exactly this content. */
  channel: string;
  version: number;
  contentSha256: string;
  /** The rule owner and the P22 second reviewer the authority record names; the trust root must hold keys for both. */
  ruleOwner: string;
  secondReviewer: string;
  trust: TrustRoot;
  verify: Verifier;
}

export interface ReportValidation {
  /** Integrity and authentication failures: any one refuses the report outright. */
  problems: string[];
  /** The gate derived from the validated counts, never the report's own. */
  gate: { passed: boolean; failures: string[] };
}

const near = (a: number | null, b: number | null) => (a === null || b === null ? a === b : Math.abs(a - b) <= EPSILON);
const sum = (values: Iterable<number>) => [...values].reduce((a, b) => a + b, 0);
const sameJson = (a: unknown, b: unknown) => canonicalJson(a) === canonicalJson(b);
const UNSAFE_OUTCOMES: readonly string[] = ["false_clearance", "missing_constraint"];

/** Everything the report publishes about its measurement, derived from the cross-tab alone. */
export interface CellMeasures {
  sampled: number;
  by_pool: Record<Pool, GroupCounts>;
  by_group: Record<string, GroupCounts>;
  by_vertical: Record<string, GroupCounts>;
  unsafe: Counted;
  over_restriction: Counted;
  excess_constraint: Counted;
  correctly_constrained: Counted;
  withheld_for_another_reason: number;
  bound_95: { pool_a: number | null; positives_a_to_c: number | null };
}

/**
 * The measurement from the cross-tab, by outcome class (written apart from measureSample, which counts product by
 * product): a pool's, a group's and a vertical's count and unsafe, over-restriction and excess-constraint counts; unsafe
 * over pools A to C, over-restriction over pool D, excess constraints over the engine-constrained products of A and B,
 * correctly constrained over the products expected to be constrained; the correctly withheld cells flagged for another
 * primary reason; and the 3/n bounds.
 */
export function measuresFromCells(cells: readonly SampleCell[]): CellMeasures {
  const zero = (): GroupCounts => ({ n: 0, unsafe: 0, over_restriction: 0, excess_constraint: 0 });
  const byPool = Object.fromEntries(POOLS.map((pool) => [pool, zero()])) as Record<Pool, GroupCounts>;
  const byGroup: Record<string, GroupCounts> = {};
  const byVertical: Record<string, GroupCounts> = {};
  const add = (g: GroupCounts, c: SampleCell) => {
    g.n += c.count;
    if (UNSAFE_OUTCOMES.includes(c.outcome)) g.unsafe += c.count;
    if (c.outcome === "over_restriction") g.over_restriction += c.count;
    if (c.outcome === "excess_constraint") g.excess_constraint += c.count;
  };
  for (const c of cells) {
    add(byPool[c.pool], c);
    add((byGroup[`${c.pool}:${c.group}`] ??= zero()), c);
    add((byVertical[c.vertical] ??= zero()), c);
  }
  const total = (keep: (c: SampleCell) => boolean) => sum(cells.filter(keep).map((c) => c.count));
  const measure = (inDenominator: (c: SampleCell) => boolean, counted: (c: SampleCell) => boolean): Counted => {
    const n = total(inDenominator);
    const k = total((c) => inDenominator(c) && counted(c));
    return { n, count: k, rate: n === 0 ? null : k / n };
  };
  const unsafe = measure((c) => c.pool !== "D", (c) => UNSAFE_OUTCOMES.includes(c.outcome));
  return {
    sampled: total(() => true),
    by_pool: byPool, by_group: byGroup, by_vertical: byVertical,
    unsafe,
    over_restriction: measure((c) => c.pool === "D", (c) => c.outcome === "over_restriction"),
    excess_constraint: measure((c) => (c.pool === "A" || c.pool === "B") && c.engine === "allow_with_constraints", (c) => c.outcome === "excess_constraint"),
    correctly_constrained: measure((c) => c.expected === "allow_with_constraints", (c) => c.outcome === "correctly_constrained"),
    withheld_for_another_reason: total((c) => c.outcome === "correctly_withheld" && c.primary_reason_mismatch),
    bound_95: { pool_a: bound95(byPool.A.n), positives_a_to_c: bound95(unsafe.n) },
  };
}

const showCounts = (g: GroupCounts | undefined) => (g ? `n ${g.n}, unsafe ${g.unsafe}, over-restriction ${g.over_restriction}, excess ${g.excess_constraint}` : "absent");

/** Every problem with a report body, other than the two signatures over it; and the gate derived from its counts. */
function bodyProblems(b: ReportBody, ctx: ReportContext): ReportValidation {
  const problems: string[] = [];
  const p = (message: string) => problems.push(`sample report: ${message}`);

  // Identity: this ruleset, the P26 design, the P15 thresholds.
  if (b.ruleset.sha256 !== ctx.contentSha256 || b.ruleset.channel !== ctx.channel || b.ruleset.version !== ctx.version) p("it measured another ruleset");
  if (b.design.sample_size !== SAMPLE_SIZE || !sameJson(b.design.quotas, QUOTAS) || b.design.group_minimum !== GROUP_MINIMUM || !sameJson(b.design.high_risk_areas, HIGH_RISK_AREAS)) {
    p("its sample design is not P26's (150 products; A 60, B 40, C 30, D 20; at least 5 per group; the six high-risk areas)");
  }
  if (b.thresholds.unsafe !== SAMPLE_THRESHOLDS.unsafe || b.thresholds.over_restriction !== SAMPLE_THRESHOLDS.over_restriction) p("its thresholds are not P15's (0 unsafe; over-restriction at most 10%)");

  // The population and the selection, recomputed from the eligible counts.
  const sel = b.selection;
  if (sel.size === 0) p("the sample is empty");
  if (sel.size > SAMPLE_SIZE) p(`the sample exceeds ${SAMPLE_SIZE} products`);
  const eligible = Object.fromEntries(POOLS.map((pool) => [pool, Object.fromEntries(Object.entries(sel.pools[pool].groups).map(([g, v]) => [g, v.eligible]))])) as Record<Pool, Record<string, number>>;
  const expected = expectedSelection(eligible);
  if (sel.size !== expected.size || sel.shortfall !== expected.shortfall) p(`its size ${sel.size} and shortfall ${sel.shortfall} are not the design's ${expected.size} and ${expected.shortfall} for its eligible counts`);
  for (const pool of POOLS) {
    const got = sel.pools[pool];
    const want = expected.pools[pool];
    if (got.quota !== QUOTAS[pool]) p(`pool ${pool}'s quota is not ${QUOTAS[pool]}`);
    if (got.eligible !== want.eligible) p(`pool ${pool}'s eligible count is not the sum of its groups`);
    if (got.selected !== want.selected || got.from_spare !== want.from_spare) p(`pool ${pool} selected ${got.selected} (${got.from_spare} from spare); the design gives ${want.selected} (${want.from_spare})`);
    if (!sameJson([...got.minimums_unmet].sort(), want.minimums_unmet)) p(`pool ${pool}'s unmet minimums are not the design's`);
    if (sum(Object.values(got.groups).map((g) => g.selected)) !== got.selected) p(`pool ${pool}'s groups do not add up to its selected count`);
    for (const [group, g] of Object.entries(got.groups)) {
      if (g.eligible === 0) p(`pool ${pool} lists group ${group} with no eligible product`);
      if (g.selected > g.eligible) p(`pool ${pool} selected more of ${group} than were eligible`);
      if (g.selected < (want.floors[group] ?? 0)) p(`pool ${pool} selected ${g.selected} of ${group}, below the design's ${want.floors[group]}`);
    }
    if (pool === "A") for (const group of Object.keys(got.groups)) if (!HIGH_RISK_AREAS.includes(group)) p(`pool A holds ${group}, which is not a high-risk area`);
    if (pool === "D") for (const group of Object.keys(got.groups)) if (!POOL_D_REASONS.includes(group)) p(`pool D holds ${group}: not-covered products and ruleset problems are never sampled`);
  }
  if (b.population.eligible !== sum(POOLS.map((pool) => sel.pools[pool].eligible))) p("the eligible population is not the sum of the pools");
  if (b.population.assessed !== b.population.eligible + b.population.excluded.not_covered + b.population.excluded.ruleset_problem) p("the assessed population is not the eligible plus the excluded");

  // The cross-tab: each cell possible, in a selected group, once, in order; each group's cells adding up to its selection.
  const m = b.measurement;
  const selectedGroups = new Map<string, number>();
  for (const pool of POOLS) for (const [group, g] of Object.entries(sel.pools[pool].groups)) if (g.selected > 0) selectedGroups.set(`${pool}:${group}`, g.selected);
  const keys = new Set<string>();
  let ordered = true;
  m.cells.forEach((c, i) => {
    const key = cellKey(c);
    if (keys.has(key)) p(`the cross-tab repeats the cell ${key}`);
    keys.add(key);
    if (i > 0 && cellOrder(m.cells[i - 1], c) >= 0) ordered = false;
    if (!selectedGroups.has(`${c.pool}:${c.group}`)) p(`a cell names ${c.pool}:${c.group}, which is not a selected group`);
    if (c.pool === "C" && c.group !== c.vertical) p(`a pool C cell's group ${c.group} is not its vertical ${c.vertical}`);
    if (!OUTCOME_TABLE[c.expected][c.engine].includes(c.outcome as OutcomeClass)) p(`pool ${c.pool}: ${c.outcome} is impossible for expected ${c.expected} and engine ${c.engine}`);
    if (!POOL_ENGINE_DECISIONS[c.pool].includes(c.engine)) p(`pool ${c.pool} cannot hold an engine ${c.engine}`);
    if (c.primary_reason_mismatch && c.outcome !== "correctly_withheld") p(`pool ${c.pool}: a cell of outcome ${c.outcome} claims a primary-reason mismatch; only a correctly withheld product can be withheld for another reason`);
  });
  if (!ordered) p("the cross-tab's cells are not in their one order (pool, group, vertical, expected, engine, outcome, mismatch), each once");
  const derived = measuresFromCells(m.cells);
  for (const [key, selected] of selectedGroups) {
    const measured = derived.by_group[key]?.n ?? 0;
    if (measured !== selected) p(`${key}: its cells count ${measured} product(s), but ${selected} were selected`);
  }
  if (derived.sampled !== sel.size) p(`the cross-tab counts ${derived.sampled} products, but ${sel.size} were selected`);

  // Every published figure equals the one derived from the cells, key by key.
  if (m.sampled !== derived.sampled) p(`it publishes ${m.sampled} measured products; its cells count ${derived.sampled}`);
  for (const pool of POOLS) if (!sameJson(m.by_pool[pool], derived.by_pool[pool])) p(`pool ${pool} publishes ${showCounts(m.by_pool[pool])}; its cells give ${showCounts(derived.by_pool[pool])}`);
  const exactly = (what: string, published: Record<string, GroupCounts>, fromCells: Record<string, GroupCounts>) => {
    for (const key of [...new Set([...Object.keys(published), ...Object.keys(fromCells)])].sort()) {
      if (!sameJson(published[key] ?? null, fromCells[key] ?? null)) p(`${what} ${key} publishes ${showCounts(published[key])}; its cells give ${showCounts(fromCells[key])}`);
    }
  };
  exactly("group", m.by_group, derived.by_group);
  exactly("vertical", m.by_vertical, derived.by_vertical);
  for (const name of ["unsafe", "over_restriction", "excess_constraint", "correctly_constrained"] as const) {
    const got = m[name];
    const want = derived[name];
    if (got.n !== want.n || got.count !== want.count) p(`${name} is ${got.count}/${got.n}; its cells give ${want.count}/${want.n}`);
    if (!near(got.rate, got.n === 0 ? null : got.count / got.n) || !near(got.rate, want.rate)) p(`${name}'s rate is not its count over its denominator`);
  }
  if (m.withheld_for_another_reason !== derived.withheld_for_another_reason) p(`withheld for another reason is ${m.withheld_for_another_reason}; its cells give ${derived.withheld_for_another_reason}`);
  if (!near(m.bound_95.pool_a, derived.bound_95.pool_a) || !near(m.bound_95.positives_a_to_c, derived.bound_95.positives_a_to_c)) p("the 95% bounds are not 3/n for the measured pool A and pools A to C");

  // Reconciliation and acceptance accounting.
  const r = b.reconciliation;
  if (r.disagreements > sel.size) p("more disagreements than products");
  if (r.reconciled !== r.disagreements) p(`${r.disagreements - r.reconciled} disagreement(s) not reconciled`);
  if ((r.disagreements > 0) !== (r.file_sha256 !== null)) p("the reconciliation digest is missing, or present with no disagreement");
  const a = b.acceptance;
  if (a.required !== derived.over_restriction.count + derived.excess_constraint.count) p("the acceptance does not cover exactly the over-restrictions and excess constraints");
  if (a.explained !== a.required) p(`${a.required - a.explained} over-restriction(s) or excess constraint(s) not explained`);
  if (a.accepted + a.rejected !== a.required) p("not every over-restriction and excess constraint has the rule owner's decision");
  if ((a.required > 0) !== (a.file_sha256 !== null)) p("the acceptance digest is missing, or present with nothing to accept");

  // The reviewers: each attestation verified under the trust root, bound to this run, ruleset and population.
  const names: Record<ReviewerRole, string> = { rule_owner: ctx.ruleOwner, second_reviewer: ctx.secondReviewer };
  if (samePerson(ctx.ruleOwner, ctx.secondReviewer)) p("the rule owner and the second reviewer are the same person");
  for (const role of ["rule_owner", "second_reviewer"] as const) {
    const found = labelAttestationProblems(b.reviews[role], {
      role, person: names[role], run_id: b.run.run_id, seed: b.run.seed, ruleset_sha256: b.ruleset.sha256, sample_digest: b.run.sample_digest,
      sample_record_sha256: b.run.sample_record_sha256, labels: sel.size,
    }, ctx.trust, ctx.verify);
    for (const problem of found) p(problem);
  }
  // The two attestations verify under two different people's keys: the trust root lists no key twice, and the rule
  // owner holds no other role (authority.ts parseTrustRoot), so one key can never attest both reviews.
  if (b.reviews.rule_owner.statement.review_file_sha256 === b.reviews.second_reviewer.statement.review_file_sha256) p("both attestations name the same review file");

  // The gate, derived from the cells; the report's own must agree with it.
  const gate = sampleGate({ sampled: derived.sampled, unsafe: derived.unsafe, over_restriction: derived.over_restriction }, { required: a.required, accepted: a.accepted, rejected: a.rejected });
  if (!sameJson(b.gate, gate)) p("its gate contradicts its measurements");
  return { problems, gate };
}

const invalid = (problems: string[], gate: ReportValidation["gate"]): ReportValidation =>
  ({ problems, gate: problems.length > 0 ? { passed: false, failures: [...gate.failures, "the sample report is not valid"] } : gate });

/**
 * A report body, before either reviewer signs it: every check validateSampleReport makes except the two signatures over
 * the body. sample.ts sign-report refuses to ask for a signature over a body that fails it.
 */
export function validateReportBody(json: unknown, ctx: ReportContext): ReportValidation {
  const parsed = reportBodySchema.safeParse(json);
  if (!parsed.success) {
    return invalid(parsed.error.issues.slice(0, 25).map((issue) => `sample report body: ${issue.path.join(".") || "(root)"}: ${issue.message}`), { passed: false, failures: [] });
  }
  const checked = bodyProblems(parsed.data, ctx);
  return invalid(checked.problems, checked.gate);
}

/**
 * Validates a sample report for activation (the private report's verified local copy). Returns every problem found, and the gate derived from the
 * counts. Activation needs no problem and a passed derived gate. Nothing in the report is trusted for being there: a
 * zero-sized sample, a missing denominator, an impossible or misplaced cell, a pool, group or vertical figure other than
 * its cells give, a rate that is not its count over its denominator, a threshold or design other than P15 and P26, a
 * missing or unverifiable attestation or signature, an attestation of another run, ruleset or population, an
 * unreconciled disagreement or an unexplained over-restriction is refused.
 */
export function validateSampleReport(json: unknown, ctx: ReportContext): ReportValidation {
  const parsed = sampleReportSchema.safeParse(json);
  if (!parsed.success) {
    return invalid(parsed.error.issues.slice(0, 25).map((issue) => `sample report: ${issue.path.join(".") || "(root)"}: ${issue.message}`), { passed: false, failures: [] });
  }
  const report = parsed.data;
  const { problems, gate } = bodyProblems(report.body, ctx);
  const names: Record<ReviewerRole, string> = { rule_owner: ctx.ruleOwner, second_reviewer: ctx.secondReviewer };
  for (const role of ["rule_owner", "second_reviewer"] as const) {
    const verified = verifySigned({
      root: ctx.trust, role: REVIEWER_TRUST_ROLE[role], person: names[role], namespace: NAMESPACES.sample_report, message: reportBodyText(report.body),
      signature: report.signatures[role], verify: ctx.verify, what: `the ${role} signature over the report`,
    });
    if (!verified.ok) problems.push(`sample report: ${verified.problem}`);
  }
  return invalid(problems, gate);
}

// ------------------------------------------------------------------------------------------------------- the display

const share = (c: Counted) => `${c.count}/${c.n}${c.rate === null ? " (not measurable: no member)" : ` = ${(c.rate * 100).toFixed(1)}%`}`;
const bound = (b: number | null) => (b === null ? "not measurable (no member)" : `${(b * 100).toFixed(1)}%`);
const byKey = <T>(entries: Iterable<[string, T]>) => [...entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
/** A count below this is small: it describes few enough products that the reviewers and the owner should see it. */
const SMALL_COUNT = 5;

/** The correctly withheld products, and those withheld for another reason, per `<pool>:<group>` of the cells. */
function otherReasonByGroup(cells: readonly SampleCell[]): Array<[string, { other: number; of: number }]> {
  const groups = new Map<string, { other: number; of: number }>();
  for (const c of cells.filter((cell) => cell.outcome === "correctly_withheld")) {
    const g = groups.get(`${c.pool}:${c.group}`) ?? { other: 0, of: 0 };
    g.of += c.count;
    if (c.primary_reason_mismatch) g.other += c.count;
    groups.set(`${c.pool}:${c.group}`, g);
  }
  return byKey(groups);
}

/** How many cells, groups and verticals hold one product, and how many two to SMALL_COUNT - 1. */
function smallCounts(m: ReportBody["measurement"]) {
  const tally = (counts: number[]) => ({ of: counts.length, one: counts.filter((n) => n === 1).length, few: counts.filter((n) => n > 1 && n < SMALL_COUNT).length });
  return {
    cells: tally(m.cells.map((c) => c.count)),
    groups: tally(Object.values(m.by_group).map((g) => g.n)),
    verticals: tally(Object.values(m.by_vertical).map((g) => g.n)),
  };
}

/**
 * The report body as a reviewer reads it before signing (sample.ts sign-report): its digest, the run and ruleset, the
 * population and selection, every pool, group and vertical figure, the cross-tab, the measures with their denominators
 * and rates (withheld for another reason with its correctly withheld denominator, by group), the bounds, the small
 * counts, the reconciliation and acceptance, both attestations, and `gate`, the gate derived by the validator. Aggregates
 * only: the body holds no product, label, reason value or review ID, so neither does this.
 */
export function renderReportBody(body: ReportBody, gate: ReportValidation["gate"]): string {
  const m = body.measurement;
  const other = otherReasonByGroup(m.cells);
  const withheld = sum(other.map(([, g]) => g.of));
  const small = smallCounts(m);
  const lines: string[] = [
    `Sample report body: SHA-256 ${sha256Hex(reportBodyText(body))}`,
    `Ruleset: ${body.ruleset.channel} v${body.ruleset.version}, content SHA-256 ${body.ruleset.sha256}`,
    `Run: ${body.run.run_id}, seed ${body.run.seed}, assessed ${body.run.assessed_at}; sample record ${body.run.sample_record_sha256}; population digest ${body.run.sample_digest}`,
    `Population: ${body.population.assessed} assessed, ${body.population.eligible} eligible; excluded ${body.population.excluded.not_covered} not covered, ${body.population.excluded.ruleset_problem} ruleset problem`,
    `Selection: ${body.selection.size} of ${body.design.sample_size}, shortfall ${body.selection.shortfall}`,
    "",
    "Measures (thresholds: P15):",
    `  unsafe, pools A to C: ${share(m.unsafe)} (threshold ${body.thresholds.unsafe})`,
    `  over-restriction, pool D: ${share(m.over_restriction)} (threshold at most ${(body.thresholds.over_restriction * 100).toFixed(0)}%)`,
    `  excess constraints, engine-constrained in A and B: ${share(m.excess_constraint)} (reported)`,
    `  correctly constrained: ${share(m.correctly_constrained)} (reported)`,
    `  withheld correctly, for another primary reason: ${m.withheld_for_another_reason} of the ${withheld} correctly withheld (reported${other.length > 0 ? `; ${other.map(([group, g]) => `${group} ${g.other} of ${g.of}`).join(", ")}` : ""})`,
    `  95% bound on the unsafe rate (3/n): pool A ${bound(m.bound_95.pool_a)}; pools A to C ${bound(m.bound_95.positives_a_to_c)}`,
    "",
    "Pools and groups (selected of eligible; measured results):",
  ];
  for (const pool of POOLS) {
    const s = body.selection.pools[pool];
    lines.push(`  pool ${pool}: ${s.selected} of ${s.eligible} (quota ${s.quota}, ${s.from_spare} from spare${s.minimums_unmet.length > 0 ? `; minimums unmet: ${s.minimums_unmet.join(", ")}` : ""}); ${m.by_pool[pool].n === 0 ? "not measurable: no member" : showCounts(m.by_pool[pool])}`);
    for (const [group, g] of Object.entries(s.groups).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
      lines.push(`    ${group}: ${g.selected} of ${g.eligible}; ${showCounts(m.by_group[`${pool}:${group}`])}`);
    }
  }
  lines.push("", "Verticals:");
  for (const [vertical, g] of Object.entries(m.by_vertical).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) lines.push(`  ${vertical}: ${showCounts(g)}`);
  lines.push("", "Cross-tab (pool / group / vertical: expected -> engine = outcome x count):");
  for (const c of m.cells) lines.push(`  ${c.pool} / ${c.group} / ${c.vertical}: ${c.expected} -> ${c.engine} = ${c.outcome}${c.primary_reason_mismatch ? " (for another primary reason)" : ""} x ${c.count}`);
  lines.push(
    "",
    `Small counts: the report is private (encrypted, archived, never committed) and holds no identifier, but a count this small describes one or a few products' reviewed outcome to anyone who can tell which products were sampled. Keep it out of anything public; only the public summary is published (see "Small counts" in architecture/policy-approvals/README.md):`,
    `  cells: ${small.cells.one} of ${small.cells.of} hold one product, ${small.cells.few} hold 2 to ${SMALL_COUNT - 1}`,
    `  groups: ${small.groups.one} of ${small.groups.of} hold one product, ${small.groups.few} hold 2 to ${SMALL_COUNT - 1}`,
    `  verticals: ${small.verticals.one} of ${small.verticals.of} hold one product, ${small.verticals.few} hold 2 to ${SMALL_COUNT - 1}`,
  );
  const r = body.reconciliation;
  const a = body.acceptance;
  lines.push(
    "",
    `Reconciliation: ${r.reconciled} of ${r.disagreements} disagreement(s) reconciled${r.file_sha256 ? `; file ${r.file_sha256}` : ""}`,
    `Acceptance: ${a.required} required, ${a.explained} explained, ${a.accepted} accepted, ${a.rejected} rejected${a.file_sha256 ? `; file ${a.file_sha256}` : ""}`,
  );
  for (const role of ["rule_owner", "second_reviewer"] as const) {
    const st = body.reviews[role].statement;
    lines.push(`Review attested: ${role}, ${st.person}: ${st.labels} labels, completed ${st.completed_at}, review file ${st.review_file_sha256}`);
  }
  lines.push("", `Gate, derived by the validator from the counts: ${gate.passed ? "PASSED" : `FAILED: ${gate.failures.join("; ")}`}`);
  return lines.join("\n");
}
