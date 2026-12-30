/**
 * What the merchant is told about Meta's rules for one product (Phase 6.5, OA-5): the shape the eligibility endpoint
 * returns and the brief page shows. Every word of it is chosen on the server (modules/meta-gate/outcome.ts). Nothing here
 * is Meta's approval, and no text may say so.
 */

/** Every way a check can end. Each has its own message, and each held one says what to do next. */
export const META_OUTCOMES = [
  "allowed", "allowed_with_limits", "needs_answer", "unclear", "prohibited", "needs_permission", "missing_category", "category_not_covered", "market_not_allowed",
  "rules_expired", "unavailable",
] as const;
export type MetaOutcome = (typeof META_OUTCOMES)[number];

/** Only these two let a brief be written. */
export const outcomeAllowsBrief = (outcome: MetaOutcome): boolean => outcome === "allowed" || outcome === "allowed_with_limits";

/** Whether the merchant has something to read before the brief is written: anything but a product with no rule and no warning. */
export const needsReading = (check: MetaEligibility): boolean => check.outcome !== "allowed" || check.pictures.length > 0;

export interface MetaRuleLink {
  /** The rule's subject, in ordinary words: "alcohol", "weapons". */
  subject: string;
  /** What the rule covers; null when only the subject is known. */
  text: string | null;
  /** Meta's own page. */
  url: string;
}

export interface MetaAnswer {
  question_id: string;
  text: string;
  /** The labels of the options chosen. */
  labels: string[];
  answered_at: string;
  /** False when it no longer counts. */
  counts: boolean;
}

export interface MetaQuestion {
  question_id: string;
  question_version: number;
  text: string;
  kind: "single_select" | "multi_select";
  options: Array<{ value: string; label: string }>;
  /** Why it is asked: the Meta rules it settles. */
  why: MetaRuleLink[];
  /** Ask it only once another question has one of these answers; null: always. */
  ask_when: { question_id: string; values: string[] } | null;
  /** What an earlier answer means now, when it does not settle the question; null when there is none. */
  note: string | null;
  /** The earlier answer's values, when it still counts. */
  current: string[];
  /** What was chosen before the product changed: shown as chosen, and saved only when the merchant says it still holds. */
  earlier: string[];
  /** The facts the owner was shown: an answer repeats it. */
  fact_fingerprint: string;
}

/** What the merchant calls a product that Shopify has no category for. It is kept, and decides nothing. */
export interface MetaCategoryName {
  question_id: string;
  question_version: number;
  text: string;
  fact_fingerprint: string;
  current: string | null;
}

/**
 * What tells apart outcomes that share a name: a word in the listing points to a rule (unclear); the shop's country could not be read, or
 * Meta's conditions are ones we cannot apply, or the merchant cannot keep to (market_not_allowed); the merchant was not sure and can come back
 * (needs_answer). Null: the outcome says it all.
 */
export type MetaDetail = "word_in_listing" | "country_unknown" | "conditions_unsupported" | "limits_declined" | "on_hold";

/** A permission or certificate Meta asks for, as the merchant can note it down (POST /api/policy/authorisations). A note never unlocks a brief. */
export interface MetaPermission {
  requirement_type: string;
  holder_type: string;
  /** Who gives it. */
  issuers: string[];
  text: string;
  /** What is on record: nothing usable, a note that stands, or one whose date has passed. */
  noted: "no" | "yes" | "expired";
}

export interface MetaEligibility {
  outcome: MetaOutcome;
  detail: MetaDetail | null;
  title: string;
  message: string;
  /** What the merchant can do now. Null only when the brief can be written. */
  next: string | null;
  /** The Meta rules that decided it. */
  rules: MetaRuleLink[];
  /** What Meta asks for first (needs_permission). */
  required: string[];
  /** Those of them that the merchant can hold, and note down. */
  permissions: MetaPermission[];
  /** The conditions the ad must keep (allowed_with_limits). */
  conditions: string[];
  /** Meta's rules that no computer check covers here: the merchant has to look at these before using the brief. */
  unchecked: Array<{ rule: string; text: string }>;
  /** What the photo or video must keep to. Omnitarget does not check either. */
  pictures: string[];
  questions: MetaQuestion[];
  /** Asked for once a product without a category may go ahead; null otherwise. */
  category_name: MetaCategoryName | null;
  /** The answers on record, so that each can be seen and withdrawn. */
  answers: MetaAnswer[];
  /** The stored evidence the answers are given against; null when nothing was assessed. */
  evidence_package_sha256: string | null;
}

/** Whether a question is asked, given the answers chosen so far. */
export function questionIsAsked(question: Pick<MetaQuestion, "ask_when">, chosen: Readonly<Record<string, readonly string[]>>): boolean {
  if (!question.ask_when) return true;
  const { question_id, values } = question.ask_when;
  return (chosen[question_id] ?? []).some((value) => values.includes(value));
}

/** A multiple choice after one option is clicked. "None of these" and "I'm not sure" stand alone. */
export function toggleOption(kind: MetaQuestion["kind"], chosen: readonly string[], value: string): string[] {
  if (kind === "single_select") return [value];
  if (chosen.includes(value)) return chosen.filter((v) => v !== value);
  const alone = (v: string) => v === "none" || v === "unsure";
  return alone(value) ? [value] : [...chosen.filter((v) => !alone(v)), value];
}
