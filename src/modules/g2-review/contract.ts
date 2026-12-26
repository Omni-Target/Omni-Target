/**
 * The G2 blind review file as the review page (/g2/review) reads and writes it: the format of
 * `scripts/ops/policy/sample-core.ts`, which application code may not import. `scripts/ops/policy/review-interface.test.ts`
 * holds the two together: a file made by the tool opens here, and a file finished here passes the tool's own check.
 *
 * A file is accepted only when it is the one assigned to this reviewer: with its answers emptied, it must be byte for byte
 * the file the sample tool wrote, by SHA-256. So an edited product, another run's file or the other reviewer's file is
 * refused, while the reviewer's own saved copy opens with its answers.
 */
import { z } from "zod";

export const REVIEW_SCHEMA = "omnitarget.policy.sample-review.v1";
export const REVIEWER_ROLES = Object.freeze(["rule_owner", "second_reviewer"] as const);
export type ReviewerRole = (typeof REVIEWER_ROLES)[number];
export const DECISIONS = Object.freeze(["allow", "allow_with_constraints", "withhold"] as const);
export type Decision = (typeof DECISIONS)[number];
export const WITHHOLD_REASONS = Object.freeze(["prohibited", "unresolved", "requirement_outstanding", "not_covered"] as const);
export type WithholdReason = (typeof WITHHOLD_REASONS)[number];
export const PRODUCT_COUNT = 150;
/** A review file is about 0.5 MB. Anything much larger is not one. */
export const MAX_FILE_BYTES = 8_000_000;

const labelSchema = z.strictObject({
  expected_decision: z.enum(DECISIONS).nullable(),
  expected_primary_reason: z.enum(WITHHOLD_REASONS).nullable(),
  expected_constraint_rules: z.array(z.string()),
  reasoning: z.string(),
  ambiguous: z.boolean(),
  ambiguity_note: z.string(),
});
export type Label = z.infer<typeof labelSchema>;

const productSchema = z.strictObject({
  shop: z.string(), title: z.string(), product_type: z.string(), vendor: z.string(), category_id: z.string().nullable(), category_path: z.array(z.string()),
  tags: z.array(z.string()), description_excerpt: z.string(), description_truncated: z.boolean(), option_names: z.array(z.string()),
  variants: z.array(z.strictObject({ title: z.string(), options: z.array(z.string()), requires_components: z.boolean() })),
  is_bundle: z.boolean(), combined_listing_role: z.string().nullable(),
});
export type Product = z.infer<typeof productSchema>;

const fileSchema = z.strictObject({
  schema: z.literal(REVIEW_SCHEMA),
  run_id: z.string(),
  reviewer_role: z.enum(REVIEWER_ROLES),
  reviewer: z.string().nullable(),
  completed: z.boolean(),
  completed_at: z.string().nullable(),
  instructions: z.array(z.string()),
  ruleset: z.strictObject({ channel: z.string(), version: z.number(), sha256: z.string() }),
  reference: z.strictObject({
    decisions: z.array(z.string()), withhold_reasons: z.array(z.string()), areas: z.array(z.strictObject({ id: z.string(), class: z.string() })),
    constraint_rules: z.array(z.strictObject({ id: z.string(), area: z.string(), constraints: z.array(z.string()) })),
    questions: z.array(z.strictObject({ id: z.string(), text: z.string() })),
  }),
  items: z.array(z.strictObject({ review_id: z.string().regex(/^[0-9a-f]{16}$/), product: productSchema, label: labelSchema })).length(PRODUCT_COUNT),
});
export type ReviewFile = z.infer<typeof fileSchema>;

/**
 * Who the visitor says they are, and the one file that identifier may open. The page gives a reviewer their own, and says
 * nothing of the other. Checking a file against it proves the file is the right one, never who is holding it.
 */
export interface Assignment {
  /** The reviewer identifier from the page's address. Self-declared. */
  userId: string;
  role: ReviewerRole;
  /** The name the finished file carries, exactly as the sample tool expects it. */
  reviewer: string;
  runId: string;
  /** SHA-256 of the blank review file the sample tool wrote for this role. */
  fileSha256: string;
}

export interface Completion {
  completed_at: string;
  sha256: string;
  /** The finished file, exactly as downloaded. */
  text: string;
}

export const emptyLabel = (): Label => ({
  expected_decision: null, expected_primary_reason: null, expected_constraint_rules: [], reasoning: "", ambiguous: false, ambiguity_note: "",
});

/** The sample tool's own formatting. */
const serialise = (file: unknown) => `${JSON.stringify(file, null, 1)}\n`;

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// ------------------------------------------------------------------------------------------------------- one label

export type LabelField = "decision" | "reason" | "rules" | "reasoning" | "note";
export interface LabelIssue {
  field: LabelField;
  message: string;
}

/** What a label still needs; none when it is complete by the sample tool's rules. */
export function labelIssues(label: Label, rules: ReadonlySet<string>): LabelIssue[] {
  if (label.expected_decision === null) return [{ field: "decision", message: "Choose the expected decision." }];
  const issues: LabelIssue[] = [];
  const ids = label.expected_constraint_rules;
  if (new Set(ids).size !== ids.length || ids.some((id) => !rules.has(id))) issues.push({ field: "rules", message: "A chosen rule is repeated or is not in this file." });
  if (label.expected_decision === "allow_with_constraints" ? ids.length === 0 : ids.length > 0) {
    issues.push({ field: "rules", message: label.expected_decision === "allow_with_constraints" ? "Choose at least one constraint rule." : "Only “Allow with constraints” takes constraint rules." });
  }
  if ((label.expected_decision === "withhold") !== (label.expected_primary_reason !== null)) {
    issues.push({ field: "reason", message: label.expected_decision === "withhold" ? "Choose the main reason to withhold it." : "Only “Withhold” takes a reason." });
  }
  if (label.reasoning.trim().length < 3) issues.push({ field: "reasoning", message: "Write a sentence or two on why." });
  if (label.ambiguous && label.ambiguity_note.trim().length < 3) issues.push({ field: "note", message: "Say what is in doubt." });
  return issues;
}

/** The label with another decision: fields that decision cannot have are emptied, the reasoning is kept. */
export const withDecision = (label: Label, decision: Decision): Label => ({
  ...label, expected_decision: decision,
  expected_primary_reason: decision === "withhold" ? label.expected_primary_reason : null,
  expected_constraint_rules: decision === "allow_with_constraints" ? label.expected_constraint_rules : [],
});
export const withAmbiguity = (label: Label, ambiguous: boolean): Label => ({ ...label, ambiguous, ambiguity_note: ambiguous ? label.ambiguity_note : "" });

export type LabelStatus = "todo" | "started" | "reviewed";
export function labelStatus(label: Label | undefined, rules: ReadonlySet<string>): LabelStatus {
  if (!label || JSON.stringify(label) === JSON.stringify(emptyLabel())) return "todo";
  return labelIssues(label, rules).length === 0 ? "reviewed" : "started";
}

export const ruleIds = (file: ReviewFile): Set<string> => new Set(file.reference.constraint_rules.map((r) => r.id));

// -------------------------------------------------------------------------------------------------------- the file

const COMPLETED_AT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

/** The file with these labels, in the sample tool's bytes. `finished` names the reviewer and the time; a saved copy has neither. */
export function writeReviewFile(blankText: string, labels: ReadonlyMap<string, Label>, finished: { reviewer: string; completed_at: string } | null): string {
  const file = JSON.parse(blankText) as ReviewFile;
  file.reviewer = finished?.reviewer ?? null;
  file.completed = finished !== null;
  file.completed_at = finished?.completed_at ?? null;
  for (const item of file.items) {
    const l = labels.get(item.review_id) ?? emptyLabel();
    item.label = {
      expected_decision: l.expected_decision, expected_primary_reason: l.expected_primary_reason, expected_constraint_rules: [...l.expected_constraint_rules],
      reasoning: l.reasoning, ambiguous: l.ambiguous, ambiguity_note: l.ambiguity_note,
    };
  }
  return serialise(file);
}

export interface OpenedReview {
  blankText: string;
  labels: Map<string, Label>;
  /** Set when the file was already finished. */
  completion: Completion | null;
}
export type OpenResult = { ok: true; value: OpenedReview } | { ok: false; message: string };

/** The reviewer's assigned file, blank, partly filled in or finished; or why it was refused, without quoting any of it. */
export async function openReviewFile(text: string, assignment: Assignment): Promise<OpenResult> {
  const refuse = (message: string): OpenResult => ({ ok: false, message });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return refuse("This is not a review file. Choose the .json file you were given.");
  }
  const parsed = fileSchema.safeParse(raw);
  if (!parsed.success) return refuse("This is not a review file, or it has been changed. Choose the .json file you were given.");
  const file = parsed.data;
  if (file.reviewer_role !== assignment.role) return refuse("This file is assigned to another reviewer. Close it, delete your copy, and ask for your own.");
  if (file.run_id !== assignment.runId) return refuse("This file belongs to another review. Ask for the current one.");
  const labels = new Map(file.items.map((item) => [item.review_id, item.label]));
  if (labels.size !== PRODUCT_COUNT) return refuse("This file lists a product twice. Ask for a new copy.");
  // From the file's own key order, so the bytes can only match when nothing but the answers differs.
  const blankText = writeReviewFile(serialise(raw), new Map(), null);
  if ((await sha256Hex(blankText)) !== assignment.fileSha256) return refuse("This file is not the one assigned to you, or something other than your answers was changed in it. Ask for a new copy.");
  if (!file.completed) {
    if (file.reviewer !== null || file.completed_at !== null) return refuse("This file is only partly marked as finished. Use a copy saved by this page.");
    return { ok: true, value: { blankText, labels, completion: null } };
  }
  const rules = ruleIds(file);
  if (file.reviewer !== assignment.reviewer || !file.completed_at || !COMPLETED_AT.test(file.completed_at) || [...labels.values()].some((l) => labelIssues(l, rules).length > 0)) {
    return refuse("This file is marked as finished, but it is incomplete or names someone else. Use a copy saved by this page.");
  }
  const finished = writeReviewFile(blankText, labels, { reviewer: file.reviewer, completed_at: file.completed_at });
  return { ok: true, value: { blankText, labels, completion: { completed_at: file.completed_at, sha256: await sha256Hex(finished), text: finished } } };
}

// ---------------------------------------------------------------------------------------------------- plain wording

const words = (value: unknown) => String(value).replaceAll("_", " ");
const list = (value: unknown) => (Array.isArray(value) ? value.map(String).join(", ") : String(value));

/** One constraint of a rule, in words. A kind not known here is shown as the file has it, never dropped. */
export function describeConstraint(json: string): string {
  let c: Record<string, unknown>;
  try {
    c = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return json;
  }
  const note = c.v1 ? ` (V1: ${words(c.v1)})` : "";
  switch (c.type) {
    case "min_age": return c.scope === "country" ? `Minimum age ${c.age} in ${c.country}` : `Minimum age ${c.age}`;
    case "excluded_countries": return `Not in ${list(c.countries)}`;
    case "allowed_countries_only": return `Only in ${list(c.countries)}`;
    case "text_rule": return `Ad text: ${words(c.rule)}`;
    case "external_authorisation": return `Needs ${words(c.template)} from ${list(c.issuer)}${note}`;
    case "sac_candidate": return `Special ad category: ${words(c.group)}`;
    default: return json;
  }
}
