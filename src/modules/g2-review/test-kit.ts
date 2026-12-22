/** Test-only: a synthetic review file in the sample tool's format, and two synthetic reviewers. Nothing here is real. */
import { PRODUCT_COUNT, REVIEW_SCHEMA, sha256Hex, emptyLabel, type Assignment, type Label, type ReviewerRole } from "./contract";

export const RUN = "p656-20270103T100000Z";
export const RULES = ["synthetic.rule_one", "synthetic.rule_two"];
const id = (i: number) => (i + 1).toString(16).padStart(16, "0");
export const ids = Array.from({ length: PRODUCT_COUNT }, (_, i) => id(i));
export const complete: Label = { ...emptyLabel(), expected_decision: "allow", reasoning: "synthetic reasoning" };

/** The blank file for a role, in the tool's bytes. The second reviewer's order is another one. */
export function blankFile(role: ReviewerRole = "rule_owner", change: (file: Record<string, unknown>) => void = () => {}): string {
  const order = role === "rule_owner" ? ids : [...ids].reverse();
  const file = {
    schema: REVIEW_SCHEMA, run_id: RUN, reviewer_role: role, reviewer: null, completed: false, completed_at: null, instructions: ["Synthetic instruction."],
    ruleset: { channel: "meta", version: 1, sha256: "a".repeat(64) },
    reference: {
      decisions: ["allow", "allow_with_constraints", "withhold"], withhold_reasons: ["prohibited", "unresolved", "requirement_outstanding", "not_covered"],
      areas: [{ id: "synthetic_area", class: "covered" }], constraint_rules: RULES.map((rule) => ({ id: rule, area: "synthetic_area", constraints: ['{"type":"min_age","scope":"global","age":18}'] })),
      questions: [{ id: "synthetic_question", text: "A synthetic question?" }],
    },
    items: order.map((review_id) => ({
      review_id,
      product: {
        shop: "synthetic", title: `Synthetic item ${Number.parseInt(review_id, 16)}`, product_type: "Synthetic type", vendor: "Synthetic vendor", category_id: "aa-1", category_path: ["aa", "aa-1", "(Synthetic category)"],
        tags: ["alpha"], description_excerpt: "An invented item.", description_truncated: false, option_names: ["Title"], variants: [{ title: "Default Title", options: ["Title: Default Title"], requires_components: false }],
        is_bundle: false, combined_listing_role: null,
      },
      label: emptyLabel(),
    })),
  };
  change(file);
  return `${JSON.stringify(file, null, 1)}\n`;
}

export async function assignment(role: ReviewerRole = "rule_owner"): Promise<Assignment> {
  return {
    userId: role === "rule_owner" ? "user_SyntheticOwner" : "user_SyntheticSecond", role, reviewer: role === "rule_owner" ? "Synthetic Owner" : "Synthetic Second", runId: RUN,
    fileSha256: await sha256Hex(blankFile(role)),
  };
}
