/**
 * The typed assessment contract (Phase 6.5, task 2): everything the policy engine reads about one product on one
 * channel. It follows the specification's evidence contract. Every field traces to:
 *  - the Task 4 evidence package (identity, title, description, product type, tags, variant facts);
 *  - the policy evidence extension built from this product's own mirror rows (category ID, vendor, the description's
 *    truncation flag, option names, every variant with its options and bundle flag, the combined-listing role and the
 *    named metaobject field values). Task 6.5-4 builds it; this file fixes the shape the engine accepts;
 *  - the recorded answer and authorisation snapshots.
 *
 * The engine never reads another product (no sibling titles, combined-listing members or bundle components), any shop
 * aggregate, generated copy, a clock, the network, a database or the filesystem. `assessed_at` is supplied by the caller.
 */

/** Raise when engine logic changes: stored assessments recompute against their own engine version. */
export const POLICY_ENGINE_VERSION = 1 as const;

export interface PolicyVariantEvidence {
  variant_id: number;
  title: string;
  selected_options: Array<{ name: string; value: string }>;
  /** Shopify's requiresComponents: a variant that needs components flags the product as a bundle. */
  requires_components: boolean;
  shopify_updated_at: string | null;
}

/** One field value of a metaobject referenced by a metafield the ruleset names (metaobject field-value contract). */
export interface MetaobjectFieldValue {
  key: string;
  type: string;
  value: string | null;
}

/**
 * A metaobject referenced by a named metafield. Only `fields` can carry evidence, and only the field keys a rule names.
 * `type`, `handle` and `display_name` are kept for traceability and never prove a fact.
 */
export interface MetaobjectEvidence {
  via: { owner_type: "product" | "variant"; owner_id: number; namespace: string; key: string; value_truncated: boolean };
  metaobject_id: number;
  type: string;
  handle: string | null;
  display_name: string | null;
  fields_truncated: boolean;
  fields: MetaobjectFieldValue[];
}

export interface PolicyProductEvidence {
  product_id: number;
  /** The bare Shopify taxonomy category ID (`aa-1-13-8`), as the mirror stores it; null when uncategorised. */
  category_id: string | null;
  /** The category's display name, for messages only. It is never evidence. */
  category_name: string | null;
  title: string;
  /** The mirror's description excerpt and its truncation flag. */
  description_excerpt: string | null;
  description_truncated: boolean;
  product_type: string | null;
  tags: string[];
  vendor: string | null;
  option_names: string[];
  shopify_updated_at: string | null;
  /** Shopify's bundle flag (products.is_bundle). */
  is_bundle: boolean;
  combined_listing_role: "parent" | "child" | null;
  variants: PolicyVariantEvidence[];
  metaobjects: MetaobjectEvidence[];
}

/** An owner's answer to a versioned question, as recorded (append-only) with its binding. */
export interface PolicyAnswerRecord {
  question_id: string;
  question_version: number;
  /** Structured option values. A single-select answer holds exactly one. No free text decides anything. */
  answer: string[];
  /** SHA-256 of the question's fact keys' canonical values when the answer was given (see answers.ts). */
  fact_fingerprint: string;
  answered_at: string;
  valid_until: string;
  status: "active" | "revoked" | "superseded";
}

/** A recorded authorisation. `expired` is derived from `valid_until` at the assessment time; no record means `required`. */
export interface PolicyAuthorisationRecord {
  template: string;
  holder_type: string;
  holder_reference: string | null;
  issuer: string | null;
  state: "attested" | "verified" | "missing" | "revoked";
  valid_from: string | null;
  valid_until: string | null;
  scope: { activity: string[]; products: string[]; jurisdictions: string[]; campaign: null };
}

export interface AssessmentRequest {
  channel: string;
  /** ISO-8601 instant of the assessment. Supplied by the caller; the engine has no clock. */
  assessed_at: string;
  evidence: PolicyProductEvidence;
  answers: PolicyAnswerRecord[];
  authorisations: PolicyAuthorisationRecord[];
}

// ------------------------------------------------------------------------------------------------ engine output

export type AreaOutcome = "does_not_apply" | "restricted" | "prohibited" | "unresolved";
export type EvidenceStatus = "sufficient" | "missing" | "contradictory" | "undefined_term";

export interface AreaAssessment {
  outcome: AreaOutcome;
  evidence: EvidenceStatus;
  /** The map node whose entry resolved the area. */
  resolved_at: string;
  /** Every rule applied in this area, whatever its outcome (restricted rules' constraints are recorded). */
  rules: string[];
  /** The interpretation-register entry when the area is a grey zone on the map. */
  grey_zone: string | null;
  /** Signal terms that hit in this area (recorded whether or not they changed the outcome). */
  signals: string[];
}

/**
 * Shown to the merchant; never satisfies a requirement in V1. Records are matched by template and holder type only:
 * this is not typed-scope verification (FR11), which must exist before any version accepts a verified authorisation.
 */
export type AuthorisationStatus = "required" | "attested" | "verified_not_accepted_v1" | "missing" | "expired" | "revoked";

/**
 * What an outstanding requirement attaches to is its kind and holder type: a product, the advertiser, an ad account
 * (external_authorisation) or the campaign (sac_candidate). None of them is a product prohibition. `applies_in` lists the
 * countries Meta limits it to; the product stays pending either way, because the requirement cannot be confirmed yet.
 */
export type OutstandingRequirement =
  | { kind: "external_authorisation"; rule: string; area: string; template: string; holder_type: string; issuer: string[]; status: AuthorisationStatus; applies_in?: string[] }
  | { kind: "sac_candidate"; rule: string; area: string; group: string; reason: string; applies_in?: string[] }
  | { kind: "unrecognised_constraint"; rule: string; area: string; constraint_type: string };

export interface RecordedConstraint {
  rule: string;
  area: string;
  constraint: Record<string, unknown> & { type: string };
}

export interface AnswerUse {
  question_id: string;
  valid: boolean;
  /** Why an answer was dropped from the snapshot. */
  reason: null | "unknown_question" | "question_version_retired" | "not_active" | "answered_after_assessment" | "expired"
    | "validity_exceeds_question" | "fingerprint_mismatch" | "malformed_answer" | "duplicate_answer";
}

export interface PolicyAssessment {
  coverage: "covered" | "not_covered";
  /** Why coverage failed, when it did. */
  category: "in_snapshot" | "uncategorised" | "not_in_snapshot" | "archived";
  /** Assessed areas with no resolution on the category's path (empty when the category is not in the snapshot). */
  unmapped_areas: string[];
  /** Every mapped area, in inventory order. Computed only for a category in the snapshot. */
  areas: Record<string, AreaAssessment>;
  /** Every restricted rule applied anywhere, kept even when the decision is withhold (known restrictions). */
  constraint_rules: string[];
  constraints: RecordedConstraint[];
  /**
   * Outstanding requirements of every applied restricted rule (decision step 7), kept when another step withholds first.
   * In V1 every external authorisation and special ad category candidate is outstanding.
   */
  requirements: OutstandingRequirement[];
  /** Reason codes beyond the area outcomes: bundle and combined-listing reasons, and every special ad category candidate. */
  reasons: string[];
  text_rules: string[];
  creative_warnings: string[];
  answers: AnswerUse[];
  fact_fingerprint: string;
}
