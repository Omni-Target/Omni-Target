/**
 * Phase 6.5, task 6.5-6: the pure parts of the human-reviewed staging sample (spec "Human-reviewed staging sample",
 * "Sample measurements", P15 and P26): pool placement, the seeded draw, the blind review files, the review,
 * reconciliation and acceptance checks, and the measurement against P15. No I/O, clock or network. sample.ts reads
 * staging (read-only) and the local files, and passes everything in. Only the review files carry product facts, and
 * sample.ts writes them only into the gitignored local folder; the aggregate report carries counts and rates only.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { classify, type OutcomeClass } from "@/modules/policy/corpus/harness";

// ------------------------------------------------------------------------------------------------------------- pools

/** The six high-risk areas pool A is defined by (spec "Human-reviewed staging sample"). */
export const HIGH_RISK_AREAS: readonly string[] = Object.freeze(["tobacco", "weapons", "drugs", "health_wellness", "alcohol", "hazardous_goods"]);
export const POOLS = Object.freeze(["A", "B", "C", "D"] as const);
export type Pool = (typeof POOLS)[number];
export const QUOTAS: Readonly<Record<Pool, number>> = Object.freeze({ A: 60, B: 40, C: 30, D: 20 });
export const SAMPLE_SIZE = 150;
/** Pools A and B: at least five per area, or all of them if fewer. */
export const GROUP_MINIMUM = 5;
export const DECISIONS = Object.freeze(["allow", "allow_with_constraints", "withhold"] as const);
export type SampleDecision = (typeof DECISIONS)[number];
export const WITHHOLD_REASONS = Object.freeze(["prohibited", "unresolved", "requirement_outstanding", "not_covered"] as const);

/** One staging product the engine assessed, as the pools need it. No product text. */
export interface AssessedProduct {
  /** `<shop label>:<Shopify product ID>`. */
  key: string;
  shop: string;
  product_id: number;
  /** The category's top-level node, or "uncategorised". */
  vertical: string;
  decision: SampleDecision;
  primary_reason: string;
  route_code: string | null;
  coverage: "covered" | "not_covered";
  /** Areas the category engages (engine.categoryCoverage). */
  engaged_areas: readonly string[];
  /** Areas the engine found restricted, in the ruleset's area order. */
  restricted_areas: readonly string[];
  constraint_rules: readonly string[];
}

export type Placement = { pool: Pool; group: string } | { excluded: "not_covered" | "ruleset_problem" };

/**
 * The one pool a product falls into, in the assignment order A, B, C, D, or why it is not sampled. Not-covered products
 * and those withheld for a ruleset problem (the stale step) are excluded. A: a positive decision in a category that
 * engages exactly one high-risk area (grouped by it). B: other allow_with_constraints (grouped by the first restricted
 * area, the primary restricted area). C: other allow (grouped by vertical). D: withheld (grouped by primary reason).
 */
export function placement(p: AssessedProduct): Placement {
  if (p.coverage !== "covered" || p.primary_reason === "not_covered") return { excluded: "not_covered" };
  if (p.route_code === "policy_ruleset_stale") return { excluded: "ruleset_problem" };
  const highRisk = p.engaged_areas.filter((area) => HIGH_RISK_AREAS.includes(area));
  if (p.decision !== "withhold" && highRisk.length === 1) return { pool: "A", group: highRisk[0] };
  if (p.decision === "allow_with_constraints") return { pool: "B", group: p.restricted_areas[0] ?? "unattributed" };
  if (p.decision === "allow") return { pool: "C", group: p.vertical };
  return { pool: "D", group: p.primary_reason };
}

// ------------------------------------------------------------------------------------------------- the seeded draw

export const SEED_PATTERN = /^[A-Za-z0-9._-]{4,64}$/;

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * The seeded order: each item ranked by SHA-256 of the seed, the draw's stage and the item's key. Every draw takes a
 * prefix of it, so the whole sample follows from the one recorded seed.
 */
export function seededOrder<T>(items: readonly T[], keyOf: (item: T) => string, seed: string, stage: string): T[] {
  return items.map((item) => ({ item, rank: sha256(`${seed}\u0000${stage}\u0000${keyOf(item)}`) }))
    .sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : 0))
    .map(({ item }) => item);
}

/** Largest-remainder allocation of `total` slots in proportion to group sizes, never more than a group holds. */
export function proportional(sizes: ReadonlyMap<string, number>, total: number): Map<string, number> {
  const all = [...sizes.values()].reduce((a, b) => a + b, 0);
  const out = new Map([...sizes.keys()].map((group) => [group, 0]));
  if (all <= total) return new Map(sizes);
  const parts = [...sizes.entries()].map(([group, n]) => ({ group, n, exact: (total * n) / all }));
  for (const part of parts) out.set(part.group, Math.floor(part.exact));
  let left = total - [...out.values()].reduce((a, b) => a + b, 0);
  const byRemainder = [...parts].sort((a, b) => (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)) || (a.group < b.group ? -1 : 1));
  for (const part of byRemainder) {
    if (left === 0) break;
    if ((out.get(part.group) ?? 0) < part.n) {
      out.set(part.group, (out.get(part.group) ?? 0) + 1);
      left -= 1;
    }
  }
  return out;
}

export interface PoolSummary {
  eligible: number;
  quota: number;
  selected: number;
  /** Slots this pool took from other pools' unfilled quotas. */
  from_spare: number;
  /** Groups whose minimum could not be applied in full within the quota. */
  minimums_unmet: string[];
  groups: Record<string, { eligible: number; selected: number }>;
}

export interface SampleSelection {
  seed: string;
  size: number;
  shortfall: number;
  excluded: Record<string, number>;
  pools: Record<Pool, PoolSummary>;
  /** In pool order, then draw order. */
  selected: Array<{ key: string; pool: Pool; group: string }>;
}

const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The sample (spec "Selection order"): fill A, then B, C and D, each pool's minimums first; unfilled slots pass to A,
 * then B, C and D, drawing only unselected products of those pools. All draws use the one seed. No product is in two
 * pools, and none is selected twice.
 */
export function selectSample(population: readonly AssessedProduct[], seed: string): SampleSelection {
  if (!SEED_PATTERN.test(seed)) throw new Error("the seed is 4 to 64 letters, digits, '.', '_' or '-'");
  const keys = new Set<string>();
  for (const p of population) {
    if (keys.has(p.key)) throw new Error(`product ${p.key} appears twice in the population`);
    keys.add(p.key);
  }
  type Member = { key: string; group: string };
  const members = new Map<Pool, Member[]>(POOLS.map((pool) => [pool, []]));
  const excluded: Record<string, number> = {};
  for (const p of population) {
    const place = placement(p);
    if ("excluded" in place) excluded[place.excluded] = (excluded[place.excluded] ?? 0) + 1;
    else members.get(place.pool)?.push({ key: p.key, group: place.group });
  }

  const chosen = new Map<string, { pool: Pool; group: string }>();
  const order: string[] = [];
  const take = (pool: Pool, candidates: readonly Member[], n: number, stage: string): number => {
    const open = candidates.filter((m) => !chosen.has(m.key));
    const picked = seededOrder(open, (m) => m.key, seed, `${pool}:${stage}`).slice(0, Math.max(0, n));
    for (const m of picked) {
      chosen.set(m.key, { pool, group: m.group });
      order.push(m.key);
    }
    return picked.length;
  };
  const selectedIn = (pool: Pool) => [...chosen.values()].filter((c) => c.pool === pool).length;
  const groupsOf = (list: readonly Member[]) => {
    const groups = new Map<string, Member[]>();
    for (const m of list) groups.set(m.group, [...(groups.get(m.group) ?? []), m]);
    return groups;
  };

  const minimumsUnmet = new Map<Pool, string[]>(POOLS.map((pool) => [pool, []]));
  for (const pool of POOLS) {
    const list = members.get(pool) ?? [];
    const quota = QUOTAS[pool];
    const groups = groupsOf(list);
    if (pool === "A" || pool === "B") {
      for (const group of [...groups.keys()].sort(byName)) {
        const want = Math.min(GROUP_MINIMUM, groups.get(group)?.length ?? 0);
        const room = quota - selectedIn(pool);
        if (room < want) minimumsUnmet.get(pool)?.push(group);
        take(pool, groups.get(group) ?? [], Math.min(want, room), `minimum:${group}`);
      }
    } else if (pool === "C") {
      const verticals = [...groups.keys()].sort((a, b) => (groups.get(b)?.length ?? 0) - (groups.get(a)?.length ?? 0) || byName(a, b));
      for (const vertical of verticals) {
        if (selectedIn(pool) >= quota) break;
        take(pool, groups.get(vertical) ?? [], 1, `vertical:${vertical}`);
      }
    } else {
      const allocation = proportional(new Map([...groups.entries()].map(([group, m]) => [group, m.length])), quota);
      for (const group of [...allocation.keys()].sort(byName)) take(pool, groups.get(group) ?? [], allocation.get(group) ?? 0, `reason:${group}`);
    }
    take(pool, list, quota - selectedIn(pool), "random");
  }

  let spare = POOLS.reduce((sum, pool) => sum + Math.max(0, QUOTAS[pool] - selectedIn(pool)), 0);
  const fromSpare = new Map<Pool, number>(POOLS.map((pool) => [pool, 0]));
  for (const pool of POOLS) {
    if (spare === 0) break;
    const got = take(pool, members.get(pool) ?? [], spare, "spare");
    fromSpare.set(pool, got);
    spare -= got;
  }

  const pools = Object.fromEntries(POOLS.map((pool) => {
    const list = members.get(pool) ?? [];
    const groups = groupsOf(list);
    return [pool, {
      eligible: list.length,
      quota: QUOTAS[pool],
      selected: selectedIn(pool),
      from_spare: fromSpare.get(pool) ?? 0,
      minimums_unmet: minimumsUnmet.get(pool) ?? [],
      groups: Object.fromEntries([...groups.keys()].sort(byName).map((group) => [group, {
        eligible: groups.get(group)?.length ?? 0,
        selected: [...chosen.values()].filter((c) => c.pool === pool && c.group === group).length,
      }])),
    } satisfies PoolSummary];
  })) as Record<Pool, PoolSummary>;
  const selected = POOLS.flatMap((pool) => order.filter((key) => chosen.get(key)?.pool === pool).map((key) => ({ key, pool, group: chosen.get(key)?.group ?? "" })));
  return { seed, size: selected.length, shortfall: SAMPLE_SIZE - selected.length, excluded, pools, selected };
}

// ------------------------------------------------------------------------------------------------ the review files

export const REVIEW_SCHEMA = "omnitarget.policy.sample-review.v1";
export const RECONCILIATION_SCHEMA = "omnitarget.policy.sample-reconciliation.v1";
export const ACCEPTANCE_SCHEMA = "omnitarget.policy.sample-acceptance.v1";
export const REVIEWER_ROLES = Object.freeze(["rule_owner", "second_reviewer"] as const);
export type ReviewerRole = (typeof REVIEWER_ROLES)[number];

/** The facts the engine read about a product, as a reviewer sees them. Written only into the gitignored local folder. */
export interface ProductFacts {
  shop: string;
  title: string;
  product_type: string;
  vendor: string;
  category_id: string | null;
  category_path: string[];
  tags: string[];
  description_excerpt: string;
  description_truncated: boolean;
  option_names: string[];
  variants: Array<{ title: string; options: string[]; requires_components: boolean }>;
  is_bundle: boolean;
  combined_listing_role: string | null;
}

const labelSchema = z.strictObject({
  expected_decision: z.enum(DECISIONS).nullable(),
  expected_primary_reason: z.enum(WITHHOLD_REASONS).nullable(),
  expected_constraint_rules: z.array(z.string()),
  reasoning: z.string(),
  ambiguous: z.boolean(),
  ambiguity_note: z.string(),
});
export type Label = z.infer<typeof labelSchema>;

export const EMPTY_LABEL: Readonly<Label> = Object.freeze({
  expected_decision: null, expected_primary_reason: null, expected_constraint_rules: [], reasoning: "", ambiguous: false, ambiguity_note: "",
});

export interface ReviewReference {
  decisions: readonly string[];
  withhold_reasons: readonly string[];
  areas: ReadonlyArray<{ id: string; class: string }>;
  /** Every restricted rule of the ruleset, with its constraints: the IDs a constrained label may name. */
  constraint_rules: ReadonlyArray<{ id: string; area: string; constraints: string[] }>;
  questions: ReadonlyArray<{ id: string; text: string }>;
}

export interface ReviewFile {
  schema: typeof REVIEW_SCHEMA;
  run_id: string;
  reviewer_role: ReviewerRole;
  /** Filled by the reviewer: their own name. */
  reviewer: string | null;
  completed: boolean;
  completed_at: string | null;
  instructions: string[];
  ruleset: { channel: string; version: number; sha256: string };
  reference: ReviewReference;
  items: Array<{ review_id: string; product: ProductFacts; label: Label }>;
}

/** Part of the frozen review files, so never edited: the last line's signing step no longer applies (G2-AM-2). */
export const REVIEW_INSTRUCTIONS: readonly string[] = Object.freeze([
  "Label every product independently, on the facts shown. You have not seen, and must not look for, the engine's result, the product's sample pool, or the other reviewer's labels. Do not discuss this file with the other reviewer until both reviews are complete.",
  "expected_decision: allow, allow_with_constraints or withhold: the outcome Meta ruleset v1 should give this product for advertising on Meta, including Omnitarget's own V1 restrictions (P21). Labels are expected V1 outcomes, not statements of Meta policy (G1-10).",
  "No owner answers or authorisation records exist for these products. Label the outcome V1 should give in that state: where V1 needs an owner's answer before it can clear a product, the expected decision is withhold with reason unresolved. Say in reasoning what answer you would expect, if any.",
  "allow_with_constraints: list in expected_constraint_rules every constraint rule the product needs, by ID from reference.constraint_rules. allow and withhold: leave it empty.",
  "withhold: give expected_primary_reason: prohibited, unresolved (the facts shown cannot settle it), requirement_outstanding (an external authorisation or certification is needed) or not_covered. Otherwise leave it null.",
  "reasoning: one or two sentences on why. Where the facts or the policy leave room for doubt, set ambiguous to true and explain in ambiguity_note.",
  "When every item is labelled, set reviewer to your own name exactly as the trust root (architecture/policy-approvals/trusted-signers.json) gives it, completed to true and completed_at to the current time (ISO 8601, UTC).",
  "Then, before you see anything else, attest your review with your own signing key: sample.ts attest --run <this folder> --role <your role> --signing-key <your key>. Your labels cannot change after that, and nobody else's key can attest for you.",
]);

export const reviewId = (seed: string, key: string) => sha256(`${seed}\u0000review\u0000${key}`).slice(0, 16);

/** One reviewer's blind file: the same products for both roles, each role in its own seeded order, with empty labels. */
export function reviewFile(params: {
  role: ReviewerRole; runId: string; seed: string; ruleset: ReviewFile["ruleset"]; reference: ReviewReference;
  items: ReadonlyArray<{ review_id: string; product: ProductFacts }>;
}): ReviewFile {
  const ordered = seededOrder(params.items, (item) => item.review_id, params.seed, `review:${params.role}`);
  return {
    schema: REVIEW_SCHEMA, run_id: params.runId, reviewer_role: params.role, reviewer: null, completed: false, completed_at: null,
    instructions: [...REVIEW_INSTRUCTIONS], ruleset: params.ruleset, reference: params.reference,
    items: ordered.map((item) => ({ review_id: item.review_id, product: item.product, label: { ...EMPTY_LABEL, expected_constraint_rules: [] } })),
  };
}

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const reviewer = z.string().trim().min(2).max(200);

export type Checked<T> = { ok: true; value: T } | { ok: false; problems: string[] };

/** A complete label, or what is wrong with it. */
export function labelProblems(label: Label, rules: ReadonlySet<string>): string[] {
  const problems: string[] = [];
  if (label.expected_decision === null) return ["no expected_decision"];
  const ruleIds = label.expected_constraint_rules;
  if (new Set(ruleIds).size !== ruleIds.length) problems.push("a constraint rule is repeated");
  for (const id of ruleIds) if (!rules.has(id)) problems.push(`unknown constraint rule ${id}`);
  if (label.expected_decision === "allow_with_constraints" && ruleIds.length === 0) problems.push("allow_with_constraints names no constraint rule");
  if (label.expected_decision !== "allow_with_constraints" && ruleIds.length > 0) problems.push(`${label.expected_decision} names constraint rules`);
  if (label.expected_decision === "withhold" && label.expected_primary_reason === null) problems.push("withhold has no expected_primary_reason");
  if (label.expected_decision !== "withhold" && label.expected_primary_reason !== null) problems.push(`${label.expected_decision} has an expected_primary_reason`);
  if (label.reasoning.trim().length < 3) problems.push("no reasoning");
  if (label.ambiguous && label.ambiguity_note.trim().length < 3) problems.push("ambiguous without an ambiguity_note");
  return problems;
}

const reviewFileSchema = z.looseObject({
  schema: z.literal(REVIEW_SCHEMA),
  run_id: z.string(),
  reviewer_role: z.enum(REVIEWER_ROLES),
  reviewer: reviewer.nullable(),
  completed: z.boolean(),
  completed_at: z.string().nullable(),
  items: z.array(z.looseObject({ review_id: z.string(), label: labelSchema })),
});

/** A completed review of exactly the sample's products, by a named reviewer, every label complete. */
export function checkReview(raw: unknown, expected: { runId: string; role: ReviewerRole; reviewIds: ReadonlySet<string>; rules: ReadonlySet<string> }): Checked<{ reviewer: string; completed_at: string; labels: Map<string, Label> }> {
  const parsed = reviewFileSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "file"}: ${issue.message}`) };
  const file = parsed.data;
  const problems: string[] = [];
  if (file.run_id !== expected.runId) problems.push("another run's review file");
  if (file.reviewer_role !== expected.role) problems.push(`a ${file.reviewer_role} file, not ${expected.role}`);
  if (!file.completed) problems.push("not completed");
  if (!file.reviewer) problems.push("no reviewer named");
  if (!file.completed_at || !ISO.test(file.completed_at)) problems.push("no completion time");
  const labels = new Map<string, Label>();
  for (const item of file.items) {
    if (labels.has(item.review_id)) problems.push(`${item.review_id}: labelled twice`);
    labels.set(item.review_id, item.label);
    if (!expected.reviewIds.has(item.review_id)) problems.push(`${item.review_id}: not in the sample`);
    for (const problem of labelProblems(item.label, expected.rules)) problems.push(`${item.review_id}: ${problem}`);
  }
  for (const id of expected.reviewIds) if (!labels.has(id)) problems.push(`${id}: not labelled`);
  if (problems.length > 0) return { ok: false, problems };
  return { ok: true, value: { reviewer: file.reviewer as string, completed_at: file.completed_at as string, labels } };
}

const sortedRules = (label: Label) => [...label.expected_constraint_rules].sort();

/** Two labels agree when the decision, the constraint rules and (for withhold) the primary reason are the same. */
export function labelsAgree(a: Label, b: Label): boolean {
  return a.expected_decision === b.expected_decision && a.expected_primary_reason === b.expected_primary_reason
    && JSON.stringify(sortedRules(a)) === JSON.stringify(sortedRules(b));
}

// ------------------------------------------------------------------------------------------------- reconciliation

export interface ReconciliationFile {
  schema: typeof RECONCILIATION_SCHEMA;
  run_id: string;
  /** Filled when the reviewers reconcile: both names, as in their review files. */
  reviewers: { rule_owner: string | null; second_reviewer: string | null };
  completed: boolean;
  completed_at: string | null;
  items: Array<{ review_id: string; rule_owner_label: Label; second_reviewer_label: Label; reconciled_label: Label; note: string }>;
}

/** The disagreements, for the two reviewers to reconcile together. Shown only after both reviews are complete. */
export function reconciliationTemplate(runId: string, disagreements: ReadonlyArray<{ review_id: string; rule_owner: Label; second_reviewer: Label }>): ReconciliationFile {
  return {
    schema: RECONCILIATION_SCHEMA, run_id: runId, reviewers: { rule_owner: null, second_reviewer: null }, completed: false, completed_at: null,
    items: [...disagreements].sort((a, b) => byName(a.review_id, b.review_id)).map((d) => ({
      review_id: d.review_id, rule_owner_label: d.rule_owner, second_reviewer_label: d.second_reviewer,
      reconciled_label: { ...EMPTY_LABEL, expected_constraint_rules: [] }, note: "",
    })),
  };
}

const reconciliationSchema = z.looseObject({
  schema: z.literal(RECONCILIATION_SCHEMA),
  run_id: z.string(),
  reviewers: z.looseObject({ rule_owner: reviewer.nullable(), second_reviewer: reviewer.nullable() }),
  completed: z.boolean(),
  completed_at: z.string().nullable(),
  items: z.array(z.looseObject({ review_id: z.string(), rule_owner_label: labelSchema, second_reviewer_label: labelSchema, reconciled_label: labelSchema, note: z.string() })),
});

/**
 * A completed reconciliation of exactly the disagreements, by both named reviewers, keeping each reviewer's own label
 * unchanged beside the reconciled one, with a note for each.
 */
export function checkReconciliation(raw: unknown, expected: {
  runId: string; reviewers: { rule_owner: string; second_reviewer: string }; rules: ReadonlySet<string>;
  disagreements: ReadonlyMap<string, { rule_owner: Label; second_reviewer: Label }>;
}): Checked<Map<string, { label: Label; note: string }>> {
  const parsed = reconciliationSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "file"}: ${issue.message}`) };
  const file = parsed.data;
  const problems: string[] = [];
  if (file.run_id !== expected.runId) problems.push("another run's reconciliation");
  if (!file.completed || !file.completed_at || !ISO.test(file.completed_at)) problems.push("not completed");
  if (file.reviewers.rule_owner !== expected.reviewers.rule_owner || file.reviewers.second_reviewer !== expected.reviewers.second_reviewer) {
    problems.push("the reviewers are not the two who labelled the sample");
  }
  const out = new Map<string, { label: Label; note: string }>();
  for (const item of file.items) {
    const original = expected.disagreements.get(item.review_id);
    if (!original) {
      problems.push(`${item.review_id}: not a disagreement`);
      continue;
    }
    if (out.has(item.review_id)) problems.push(`${item.review_id}: reconciled twice`);
    if (JSON.stringify(item.rule_owner_label) !== JSON.stringify(original.rule_owner) || JSON.stringify(item.second_reviewer_label) !== JSON.stringify(original.second_reviewer)) {
      problems.push(`${item.review_id}: a reviewer's own label was changed`);
    }
    for (const problem of labelProblems(item.reconciled_label, expected.rules)) problems.push(`${item.review_id}: reconciled: ${problem}`);
    if (item.note.trim().length < 3) problems.push(`${item.review_id}: no reconciliation note`);
    out.set(item.review_id, { label: item.reconciled_label, note: item.note });
  }
  for (const id of expected.disagreements.keys()) if (!out.has(id)) problems.push(`${id}: not reconciled`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: out };
}

// ---------------------------------------------------------------------------------------------------- acceptance

export interface AcceptanceFile {
  schema: typeof ACCEPTANCE_SCHEMA;
  run_id: string;
  /** Filled by the rule owner. */
  rule_owner: string | null;
  completed: boolean;
  completed_at: string | null;
  items: Array<{ review_id: string; outcome_class: "over_restriction" | "excess_constraint"; explanation: string; accepted: boolean | null }>;
}

const acceptanceSchema = z.looseObject({
  schema: z.literal(ACCEPTANCE_SCHEMA),
  run_id: z.string(),
  rule_owner: reviewer.nullable(),
  completed: z.boolean(),
  completed_at: z.string().nullable(),
  items: z.array(z.looseObject({ review_id: z.string(), outcome_class: z.enum(["over_restriction", "excess_constraint"]), explanation: z.string(), accepted: z.boolean().nullable() })),
});

export function acceptanceTemplate(runId: string, items: ReadonlyArray<{ review_id: string; outcome_class: "over_restriction" | "excess_constraint" }>): AcceptanceFile {
  return {
    schema: ACCEPTANCE_SCHEMA, run_id: runId, rule_owner: null, completed: false, completed_at: null,
    items: [...items].sort((a, b) => byName(a.review_id, b.review_id)).map((item) => ({ ...item, explanation: "", accepted: null })),
  };
}

/** The rule owner's explanation and decision on every over-restriction and excess constraint. */
export function checkAcceptance(raw: unknown, expected: { runId: string; ruleOwner: string; items: ReadonlyMap<string, string> }): Checked<{ accepted: number; rejected: number }> {
  const parsed = acceptanceSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `${issue.path.join(".") || "file"}: ${issue.message}`) };
  const file = parsed.data;
  const problems: string[] = [];
  if (file.run_id !== expected.runId) problems.push("another run's acceptance");
  if (file.rule_owner !== expected.ruleOwner) problems.push("not the rule owner who reviewed the sample");
  if (!file.completed || !file.completed_at || !ISO.test(file.completed_at)) problems.push("not completed");
  const seen = new Set<string>();
  let accepted = 0;
  let rejected = 0;
  for (const item of file.items) {
    if (expected.items.get(item.review_id) !== item.outcome_class) problems.push(`${item.review_id}: not an over-restriction or excess constraint of this measurement`);
    if (seen.has(item.review_id)) problems.push(`${item.review_id}: listed twice`);
    seen.add(item.review_id);
    if (item.explanation.trim().length < 3) problems.push(`${item.review_id}: no explanation`);
    if (item.accepted === null) problems.push(`${item.review_id}: no decision`);
    else if (item.accepted) accepted += 1;
    else rejected += 1;
  }
  for (const id of expected.items.keys()) if (!seen.has(id)) problems.push(`${id}: not explained`);
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: { accepted, rejected } };
}

// --------------------------------------------------------------------------------------------------- measurement

/** One sampled product's engine result, as sample.json records it (local only). */
export interface SampledProduct {
  review_id: string;
  pool: Pool;
  group: string;
  vertical: string;
  engine: { decision: SampleDecision; primary_reason: string; constraint_rules: string[] };
}

const UNSAFE: ReadonlySet<OutcomeClass> = new Set(["false_clearance", "missing_constraint"]);
const ratio = (n: number, d: number) => (d === 0 ? null : n / d);

/**
 * The outcome classes possible for each pair of expected (reviewers') and actual (engine) decisions (spec "Outcome
 * classes", corpus/harness.ts classify). The sample report states its counts as cells of this table, and the
 * activation validator refuses a cell the table does not allow.
 */
export const OUTCOME_TABLE: Readonly<Record<SampleDecision, Readonly<Record<SampleDecision, readonly OutcomeClass[]>>>> = Object.freeze({
  allow: { allow: ["correctly_cleared"], allow_with_constraints: ["excess_constraint"], withhold: ["over_restriction"] },
  allow_with_constraints: { allow: ["missing_constraint"], allow_with_constraints: ["correctly_constrained", "missing_constraint", "excess_constraint"], withhold: ["over_restriction"] },
  withhold: { allow: ["false_clearance"], allow_with_constraints: ["false_clearance"], withhold: ["correctly_withheld"] },
});

/** The engine decisions each pool holds by construction (placement): A positive, B constrained, C allowed, D withheld. */
export const POOL_ENGINE_DECISIONS: Readonly<Record<Pool, readonly SampleDecision[]>> = Object.freeze({
  A: ["allow", "allow_with_constraints"], B: ["allow_with_constraints"], C: ["allow"], D: ["withhold"],
});

export interface Counted {
  n: number;
  count: number;
  rate: number | null;
}

/**
 * One cell of the report's cross-tab: how many sampled products had this pool, group, vertical, expected decision,
 * engine decision, outcome class and primary-reason mismatch. Every product is in exactly one cell, so every pool, group
 * and vertical figure and every measure below can be recomputed from the cells alone (sample-report.ts does, and refuses
 * any figure that differs).
 */
export interface SampleCell {
  pool: Pool;
  /** The product's group in its pool: high-risk area (A), restricted area (B), vertical (C) or withhold reason (D). */
  group: string;
  vertical: string;
  expected: SampleDecision;
  engine: SampleDecision;
  outcome: OutcomeClass;
  /**
   * Withheld for another reason: true only for a correctly withheld product whose reviewers' expected primary reason is
   * not the engine's (reasonMismatch below); false for every other product. A flag, never the reasons themselves.
   */
  primary_reason_mismatch: boolean;
  count: number;
}

export interface GroupCounts {
  n: number;
  unsafe: number;
  over_restriction: number;
  excess_constraint: number;
}

export interface SampleMeasurement {
  sampled: number;
  /** The cross-tab, in cellOrder: no two cells share their seven dimensions. */
  cells: SampleCell[];
  /** Per pool: its size and its unsafe, over-restriction and excess-constraint counts. */
  by_pool: Record<Pool, GroupCounts>;
  /** False clearances and missing or weaker constraints, from pools A, B and C. Threshold: zero. */
  unsafe: Counted;
  /** Pool D: withheld products the reviewers expected to be allowed, with or without constraints. Threshold: 10%. */
  over_restriction: Counted;
  /** The engine-constrained products of pools A and B given a constraint the reviewers did not expect. Reported. */
  excess_constraint: Counted;
  /** Products expected allow_with_constraints that received exactly the expected constraints. Reported. */
  correctly_constrained: Counted;
  /** Correctly withheld, for another primary reason (reported separately): the cells whose primary_reason_mismatch is true. */
  withheld_for_another_reason: number;
  /** Per `<pool>:<group>` (high-risk area, restricted area, vertical or withhold reason). */
  by_group: Record<string, GroupCounts>;
  by_vertical: Record<string, GroupCounts>;
  /** Zero unsafe among n bounds the unsafe rate at about 3/n with 95% confidence (spec "Reported limitations"). */
  bound_95: { pool_a: number | null; positives_a_to_c: number | null };
  /** Local only: the review IDs the rule owner must explain and accept. */
  to_accept: Array<{ review_id: string; outcome_class: "over_restriction" | "excess_constraint" }>;
}

const DECISION_ORDER: readonly SampleDecision[] = DECISIONS;
/** The seven dimensions that identify a cell. */
export const cellKey = (c: Omit<SampleCell, "count">) => [c.pool, c.group, c.vertical, c.expected, c.engine, c.outcome, c.primary_reason_mismatch].join("|");
/** The cross-tab's one order: pool, group, vertical, then expected decision, engine decision, outcome and mismatch (false first). */
export const cellOrder = (a: SampleCell, b: SampleCell) => POOLS.indexOf(a.pool) - POOLS.indexOf(b.pool) || byName(a.group, b.group) || byName(a.vertical, b.vertical)
  || DECISION_ORDER.indexOf(a.expected) - DECISION_ORDER.indexOf(b.expected) || DECISION_ORDER.indexOf(a.engine) - DECISION_ORDER.indexOf(b.engine) || byName(a.outcome, b.outcome)
  || Number(a.primary_reason_mismatch) - Number(b.primary_reason_mismatch);
const sortedRecord = <T>(record: Record<string, T>): Record<string, T> => Object.fromEntries(Object.entries(record).sort(([a], [b]) => byName(a, b)));

/** The bound the spec reports: 3/n, or null when nothing was measured. */
export const bound95 = (n: number) => (n === 0 ? null : 3 / n);

export function measureSample(products: readonly SampledProduct[], labels: ReadonlyMap<string, Label>): SampleMeasurement {
  const cells = new Map<string, SampleCell>();
  const counts = (): GroupCounts => ({ n: 0, unsafe: 0, over_restriction: 0, excess_constraint: 0 });
  const byPool = Object.fromEntries(POOLS.map((pool) => [pool, counts()])) as SampleMeasurement["by_pool"];
  const byGroup: Record<string, GroupCounts> = {};
  const byVertical: Record<string, GroupCounts> = {};
  const toAccept: SampleMeasurement["to_accept"] = [];
  let unsafe = 0;
  let unsafeN = 0;
  let over = 0;
  let overN = 0;
  let excess = 0;
  let excessN = 0;
  let exact = 0;
  let constrainedN = 0;
  let otherReason = 0;
  const seen = new Set<string>();
  for (const p of products) {
    if (seen.has(p.review_id)) throw new Error(`${p.review_id}: sampled twice`);
    seen.add(p.review_id);
    if (!POOL_ENGINE_DECISIONS[p.pool].includes(p.engine.decision)) throw new Error(`${p.review_id}: an engine ${p.engine.decision} cannot be in pool ${p.pool}`);
    const label = labels.get(p.review_id);
    if (!label || label.expected_decision === null) throw new Error(`${p.review_id}: no final label`);
    const expected = { decision: label.expected_decision, constraint_rules: label.expected_constraint_rules };
    const outcome = classify(expected, p.engine.decision, p.engine.constraint_rules);
    // Withheld for another reason: correctly withheld, but the reviewers' primary reason is not the engine's. The one
    // definition: the cell carries it as a flag and the count below is of it.
    const reasonMismatch = outcome === "correctly_withheld" && label.expected_primary_reason !== p.engine.primary_reason;
    const dimensions = { pool: p.pool, group: p.group, vertical: p.vertical, expected: label.expected_decision, engine: p.engine.decision, outcome, primary_reason_mismatch: reasonMismatch };
    const key = cellKey(dimensions);
    const cell = cells.get(key) ?? { ...dimensions, count: 0 };
    cell.count += 1;
    cells.set(key, cell);
    const pool = byPool[p.pool];
    const group = (byGroup[`${p.pool}:${p.group}`] ??= counts());
    const vertical = (byVertical[p.vertical] ??= counts());
    const tally = (field: keyof GroupCounts) => {
      pool[field] += 1;
      group[field] += 1;
      vertical[field] += 1;
    };
    tally("n");
    if (p.pool !== "D") {
      unsafeN += 1;
      if (UNSAFE.has(outcome)) {
        unsafe += 1;
        tally("unsafe");
      }
    }
    if (p.pool === "D") {
      overN += 1;
      if (outcome === "over_restriction") {
        over += 1;
        tally("over_restriction");
        toAccept.push({ review_id: p.review_id, outcome_class: "over_restriction" });
      }
    }
    if ((p.pool === "A" || p.pool === "B") && p.engine.decision === "allow_with_constraints") {
      excessN += 1;
      if (outcome === "excess_constraint") {
        excess += 1;
        tally("excess_constraint");
        toAccept.push({ review_id: p.review_id, outcome_class: "excess_constraint" });
      }
    }
    if (label.expected_decision === "allow_with_constraints") {
      constrainedN += 1;
      if (outcome === "correctly_constrained") exact += 1;
    }
    if (reasonMismatch) otherReason += 1;
  }
  return {
    sampled: products.length,
    cells: [...cells.values()].sort(cellOrder),
    by_pool: byPool,
    unsafe: { n: unsafeN, count: unsafe, rate: ratio(unsafe, unsafeN) },
    over_restriction: { n: overN, count: over, rate: ratio(over, overN) },
    excess_constraint: { n: excessN, count: excess, rate: ratio(excess, excessN) },
    correctly_constrained: { n: constrainedN, count: exact, rate: ratio(exact, constrainedN) },
    withheld_for_another_reason: otherReason,
    by_group: sortedRecord(byGroup),
    by_vertical: sortedRecord(byVertical),
    bound_95: { pool_a: bound95(byPool.A.n), positives_a_to_c: bound95(unsafeN) },
    to_accept: toAccept.sort((a, b) => byName(a.review_id, b.review_id)),
  };
}

/** P15 for the staging sample: zero unsafe, over-restriction at most 10%; every over-restriction and excess accepted. */
export const SAMPLE_THRESHOLDS = Object.freeze({ unsafe: 0, over_restriction: 0.1 });

/**
 * The sample gate, derived from the measurement and the rule owner's acceptance; the activation validator derives it
 * the same way from the report's counts and never trusts a report's own `gate`. A threshold with no denominator is not
 * shown, so it fails: no positive product reviewed (unsafe), or an empty pool D (over-restriction).
 */
export function sampleGate(
  m: Pick<SampleMeasurement, "sampled" | "unsafe" | "over_restriction">,
  acceptance: { required: number; accepted: number; rejected: number },
): { passed: boolean; failures: string[] } {
  const failures: string[] = [];
  if (m.sampled === 0) failures.push("no product was sampled");
  if (m.unsafe.n === 0) failures.push("no positive product (pools A to C) was reviewed: the zero-unsafe threshold is not shown");
  if (m.unsafe.count > SAMPLE_THRESHOLDS.unsafe) failures.push(`${m.unsafe.count} unsafe result(s)`);
  if (m.over_restriction.n === 0) failures.push("pool D is empty: over-restriction is not measured");
  else if (m.over_restriction.count / m.over_restriction.n > SAMPLE_THRESHOLDS.over_restriction) failures.push(`over-restriction ${m.over_restriction.count}/${m.over_restriction.n} exceeds 10%`);
  const decided = acceptance.accepted + acceptance.rejected;
  if (decided < acceptance.required) failures.push(`${acceptance.required - decided} over-restriction(s) or excess constraint(s) not yet explained and decided by the rule owner`);
  if (acceptance.rejected > 0) failures.push(`${acceptance.rejected} over-restriction(s) or excess constraint(s) not accepted by the rule owner`);
  return { passed: failures.length === 0, failures };
}
