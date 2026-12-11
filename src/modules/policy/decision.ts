import { z } from "zod";
import { answerSnapshot } from "./answers";
import { POLICY_ENGINE_VERSION, type AssessmentRequest, type PolicyAssessment } from "./contract";
import { evaluatePolicy } from "./engine";
import type { RegistryLoad } from "./registry";
import type { RulesetLifecycle, RulesetPurpose, RulesetState } from "./ruleset";

/**
 * The decision procedure (Phase 6.5, task 2; spec "Decision procedure"). The first step that applies decides, and every
 * applicable reason is recorded:
 *   1. channel not in the registry: refused, policy_channel_unknown;
 *   2. channel unsupported_v1: not_assessed, the engine does not run;
 *   3. channel required, ruleset missing, invalid or unavailable: refused with its own code, never not_assessed;
 *   4. any area prohibited: withhold;
 *   5. coverage not_covered: withhold;
 *   6. any area unresolved: withhold;
 *   7. any requirement outstanding (authorisation, special ad category candidate): withhold;
 *   8. ruleset past its hard limit: withhold, route code policy_ruleset_stale;
 *   9. any area restricted: allow_with_constraints;
 *  10. otherwise: allow.
 * Steps 4 to 8 keep the full assessment, so restrictions found under a stale ruleset stay visible.
 *
 * Open integration decision for Task 6.5-4 (PR #100 review, finding 4; unchanged here): when the ruleset is stale and
 * a product-level step (4 to 7) withholds first, route_code is policy_withheld and policy_ruleset_stale is among the
 * decision_reasons, while the ruleset's freshness section says Meta generation "is refused with policy_ruleset_stale".
 * Which code the brief route returns to the caller is a 6.5-4 service decision; this module's precedence stays as is.
 *
 * A not_advertising channel gets no policy decision (registry: "no policy decision applies").
 *
 * Pure: no I/O, no clock (assessed_at is an input), no randomness. A request that does not match the typed contract,
 * or an engine exception, is policy_unavailable: the decision fails closed and is never "no rules".
 */

export type PolicyDecision = "allow" | "allow_with_constraints" | "withhold";
export type PrimaryReason = "prohibited" | "not_covered" | "unresolved" | "requirement_outstanding" | "restricted" | "clear";
export type RefusalCode = "policy_channel_unknown" | "policy_ruleset_missing" | "policy_ruleset_invalid" | "policy_unavailable";
export type Freshness = { status: "fresh" | "review_due" | "stale"; review_warning_at: string; hard_limit_at: string };

export type PolicyResult =
  | { kind: "refused"; step: 1 | 3; channel: string; code: RefusalCode; problems: string[] }
  | { kind: "not_assessed"; step: 2; channel: string; decision: "not_assessed"; registry_sha256: string }
  | { kind: "no_policy_decision"; channel: string; mode: "not_advertising"; registry_sha256: string }
  | {
    kind: "assessed";
    step: 4 | 5 | 6 | 7 | 8 | 9 | 10;
    channel: string;
    decision: PolicyDecision;
    /** The product reason. Staleness is a route code, not a product reason (ruleset evaluation.primary_reason). */
    primary_reason: PrimaryReason;
    route_code: "policy_withheld" | "policy_ruleset_stale" | null;
    /** Every applicable step reason, in step order. */
    decision_reasons: string[];
    freshness: Freshness;
    assessment: PolicyAssessment;
    not_assessed: string[];
    ruleset: { channel: string; version: number; path: string; sha256: string; lifecycle: RulesetLifecycle; purpose: RulesetPurpose };
    taxonomy: { release: string; sha256: string };
    registry_sha256: string;
    engine_version: typeof POLICY_ENGINE_VERSION;
    assessed_at: string;
  };

export interface PolicyContext {
  registry: RegistryLoad;
  /** The ruleset the caller loaded for the request's channel. */
  ruleset: RulesetState;
}

// ------------------------------------------------------------------------------------------------- request contract

const text = z.string();
const nullableText = z.string().nullable();
const id = z.number().int().nonnegative();
const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?(Z|[+-]\d{2}:\d{2})$/).refine((s) => !Number.isNaN(Date.parse(s)), "invalid instant");

const requestSchema = z.strictObject({
  channel: text,
  assessed_at: instant,
  evidence: z.strictObject({
    product_id: id,
    category_id: nullableText,
    category_name: nullableText,
    title: text,
    description_excerpt: nullableText,
    description_truncated: z.boolean(),
    product_type: nullableText,
    tags: z.array(text),
    vendor: nullableText,
    option_names: z.array(text),
    shopify_updated_at: instant.nullable(),
    is_bundle: z.boolean(),
    combined_listing_role: z.enum(["parent", "child"]).nullable(),
    variants: z.array(z.strictObject({
      variant_id: id,
      title: text,
      selected_options: z.array(z.strictObject({ name: text, value: text })),
      requires_components: z.boolean(),
      shopify_updated_at: instant.nullable(),
    })).refine((variants) => new Set(variants.map((v) => v.variant_id)).size === variants.length, "duplicate variant_id"),
    metaobjects: z.array(z.strictObject({
      via: z.strictObject({ owner_type: z.enum(["product", "variant"]), owner_id: id, namespace: text, key: text, value_truncated: z.boolean() }),
      metaobject_id: id,
      type: text,
      handle: nullableText,
      display_name: nullableText,
      fields_truncated: z.boolean(),
      fields: z.array(z.strictObject({ key: text, type: text, value: nullableText })),
    })),
  }),
  answers: z.array(z.strictObject({
    question_id: text,
    question_version: z.number().int(),
    answer: z.array(text),
    fact_fingerprint: text,
    answered_at: text,
    valid_until: text,
    status: z.enum(["active", "revoked", "superseded"]),
  })),
  authorisations: z.array(z.strictObject({
    template: text,
    holder_type: text,
    holder_reference: nullableText,
    issuer: nullableText,
    state: z.enum(["attested", "verified", "missing", "revoked"]),
    valid_from: nullableText,
    valid_until: nullableText,
    scope: z.strictObject({ activity: z.array(text), products: z.array(text), jurisdictions: z.array(text), campaign: z.null() }),
  })),
}) satisfies z.ZodType<AssessmentRequest>;

// ---------------------------------------------------------------------------------------------------------- decide

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function freshnessAt(ruleset: { freshness: { review_warning_at: string; hard_limit_at: string } }, assessedAt: number): Freshness {
  const { review_warning_at, hard_limit_at } = ruleset.freshness;
  const status = assessedAt >= Date.parse(hard_limit_at) ? "stale" : assessedAt >= Date.parse(review_warning_at) ? "review_due" : "fresh";
  return { status, review_warning_at, hard_limit_at };
}

export interface StepConditions {
  prohibited: boolean;
  not_covered: boolean;
  unresolved: boolean;
  requirement_outstanding: boolean;
  stale: boolean;
  restricted: boolean;
}

/** Steps 4 to 10: the first condition that holds decides; every condition that holds is recorded, in step order. */
export function selectStep(conditions: StepConditions): {
  step: 4 | 5 | 6 | 7 | 8 | 9 | 10; decision: PolicyDecision; primary_reason: PrimaryReason; route_code: "policy_withheld" | "policy_ruleset_stale" | null;
  decision_reasons: string[];
} {
  const ordered: Array<[step: 4 | 5 | 6 | 7 | 8 | 9, reason: string, holds: boolean]> = [
    [4, "prohibited", conditions.prohibited],
    [5, "not_covered", conditions.not_covered],
    [6, "unresolved", conditions.unresolved],
    [7, "requirement_outstanding", conditions.requirement_outstanding],
    [8, "policy_ruleset_stale", conditions.stale],
    [9, "restricted", conditions.restricted],
  ];
  const applicable = ordered.filter(([, , holds]) => holds);
  const step = applicable.length > 0 ? applicable[0][0] : 10;
  // Step 8 keeps the product's own reason: staleness is the route code (ruleset evaluation.primary_reason).
  const primary_reason: PrimaryReason = step <= 7 ? (applicable[0][1] as PrimaryReason) : conditions.restricted ? "restricted" : "clear";
  return {
    step,
    decision: step <= 8 ? "withhold" : step === 9 ? "allow_with_constraints" : "allow",
    primary_reason,
    route_code: step <= 7 ? "policy_withheld" : step === 8 ? "policy_ruleset_stale" : null,
    decision_reasons: applicable.map(([, reason]) => reason),
  };
}

export function decide(request: AssessmentRequest, context: PolicyContext): PolicyResult {
  const channel = typeof request?.channel === "string" ? request.channel : "";
  const refused = (step: 1 | 3, code: RefusalCode, problems: string[]): PolicyResult => ({ kind: "refused", step, channel, code, problems });

  // Steps 1 and 2: the channel registry.
  if (!context.registry.ok) return refused(1, "policy_unavailable", context.registry.problems);
  const registry = context.registry.registry;
  const entry = registry.lookup(channel);
  if (!entry) return refused(1, "policy_channel_unknown", []);
  if (entry.mode === "unsupported_v1") return { kind: "not_assessed", step: 2, channel, decision: "not_assessed", registry_sha256: registry.sha256 };
  if (entry.mode === "not_advertising") return { kind: "no_policy_decision", channel, mode: "not_advertising", registry_sha256: registry.sha256 };

  // Step 3: the required ruleset.
  const state = context.ruleset;
  if (state.kind === "missing") return refused(3, "policy_ruleset_missing", []);
  if (state.kind === "unavailable") return refused(3, "policy_unavailable", [state.detail]);
  if (state.kind === "invalid") return refused(3, "policy_ruleset_invalid", state.problems);
  const ruleset = state.ruleset;
  if (ruleset.channel !== channel || ruleset.path !== entry.ruleset) {
    return refused(3, "policy_ruleset_invalid", [`ruleset ${ruleset.path} (${ruleset.channel}) is not the registry's ${entry.ruleset} for ${channel}`]);
  }
  const parsed = requestSchema.safeParse(request);
  if (!parsed.success) return refused(3, "policy_unavailable", parsed.error.issues.map((issue) => `invalid request: ${issue.path.join(".")}: ${issue.message}`));
  const input = parsed.data;
  const assessedAt = Date.parse(input.assessed_at);

  let assessment: PolicyAssessment;
  try {
    const answers = answerSnapshot(ruleset, input.evidence, input.answers, assessedAt);
    assessment = evaluatePolicy(ruleset, { evidence: input.evidence, answers, authorisations: input.authorisations, assessedAt });
  } catch (error) {
    return refused(3, "policy_unavailable", [`engine exception: ${message(error)}`]);
  }

  // Steps 4 to 10.
  const freshness = freshnessAt(ruleset, assessedAt);
  const outcomes = new Set(Object.values(assessment.areas).map((area) => area.outcome));
  const selected = selectStep({
    prohibited: outcomes.has("prohibited"),
    not_covered: assessment.coverage === "not_covered",
    unresolved: outcomes.has("unresolved"),
    requirement_outstanding: assessment.requirements.length > 0,
    stale: freshness.status === "stale",
    restricted: outcomes.has("restricted"),
  });

  return {
    kind: "assessed",
    ...selected,
    channel,
    freshness,
    assessment,
    not_assessed: [...ruleset.not_assessed],
    ruleset: { channel: ruleset.channel, version: ruleset.version, path: ruleset.path, sha256: ruleset.sha256, lifecycle: ruleset.lifecycle, purpose: ruleset.purpose },
    taxonomy: { release: ruleset.taxonomy.release, sha256: ruleset.taxonomy.sha256 },
    registry_sha256: registry.sha256,
    engine_version: POLICY_ENGINE_VERSION,
    assessed_at: input.assessed_at,
  };
}
