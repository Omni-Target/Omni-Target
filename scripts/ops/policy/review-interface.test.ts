// @vitest-environment node
import { describe, expect, it } from "vitest";
import { DECISIONS, emptyLabel, labelIssues, openReviewFile, PRODUCT_COUNT, REVIEW_SCHEMA, REVIEWER_ROLES, sha256Hex, WITHHOLD_REASONS, writeReviewFile, type Label } from "@/modules/g2-review/contract";
import * as tool from "./sample-core";
import { draftGovernance, reference } from "./sample-governance";

/**
 * The review page may not import this folder, so it states the review file's format again. This holds the two together: a
 * file the sample tool makes opens in the page, and a file the page finishes passes the tool's own check (checkReview),
 * which `attest` and `measure` run. Synthetic products; the real ruleset's reference lists.
 */
const g = draftGovernance();
const RUN = "p656-20270103T100000Z";
const ruleset = { channel: "meta", version: g.ruleset.version, sha256: g.ruleset.sha256 };
const items = Array.from({ length: tool.SAMPLE_SIZE }, (_, i) => ({
  review_id: tool.reviewId("synthetic-seed", `synthetic:${i}`),
  product: {
    shop: "synthetic", title: `Synthetic item ${i} “quoted” é`, product_type: "", vendor: "", category_id: null, category_path: [], tags: [], description_excerpt: "Line one\nline two", description_truncated: false,
    option_names: [], variants: [{ title: "One", options: [], requires_components: false }], is_bundle: false, combined_listing_role: null,
  },
}));
const made = (role: tool.ReviewerRole) => `${JSON.stringify(tool.reviewFile({ role, runId: RUN, seed: "synthetic-seed", ruleset, reference: reference(g), items }), null, 1)}\n`;
const rules = new Set(reference(g).constraint_rules.map((r) => r.id));
const reviewIds = new Set(items.map((i) => i.review_id));

describe("the review page and the sample tool agree", () => {
  it("on the schema, the roles, the vocabulary and the size", () => {
    expect([REVIEW_SCHEMA, REVIEWER_ROLES, DECISIONS, WITHHOLD_REASONS, PRODUCT_COUNT, emptyLabel()]).toEqual([tool.REVIEW_SCHEMA, tool.REVIEWER_ROLES, tool.DECISIONS, tool.WITHHOLD_REASONS, tool.SAMPLE_SIZE, tool.EMPTY_LABEL]);
  });

  it("on which answers are complete, for every combination of fields", () => {
    const [one, two] = [...rules];
    for (const expected_decision of [null, ...DECISIONS]) for (const expected_primary_reason of [null, ...WITHHOLD_REASONS]) for (const expected_constraint_rules of [[], [one], [one, two], [one, one], ["unknown"]])
      for (const reasoning of ["", " a ", "why"]) for (const ambiguous of [false, true]) for (const ambiguity_note of ["", "doubt"]) {
        const label: Label = { expected_decision, expected_primary_reason, expected_constraint_rules, reasoning, ambiguous, ambiguity_note };
        expect(labelIssues(label, rules).length === 0, JSON.stringify(label)).toBe(tool.labelProblems(label, rules).length === 0);
      }
  });

  it.each(REVIEWER_ROLES)("on the file: the tool's %s file opens, and the finished export passes the tool's check", async (role) => {
    const blank = made(role);
    const mine = { userId: "user_Synthetic1", role, reviewer: "Synthetic Reviewer", runId: RUN, fileSha256: await sha256Hex(blank) };
    const opened = await openReviewFile(blank, mine);
    if (!opened.ok) throw new Error(opened.message);
    expect(opened.value.blankText).toBe(blank);
    const answers: Label[] = [
      { ...emptyLabel(), expected_decision: "allow", reasoning: "clear" },
      { ...emptyLabel(), expected_decision: "withhold", expected_primary_reason: "unresolved", reasoning: "needs an answer", ambiguous: true, ambiguity_note: "the label is unclear" },
      { ...emptyLabel(), expected_decision: "allow_with_constraints", expected_constraint_rules: [[...rules][0]], reasoning: "adults only" },
    ];
    const labels = new Map(items.map((item, i) => [item.review_id, answers[i % 3]]));
    const text = writeReviewFile(opened.value.blankText, labels, { reviewer: mine.reviewer, completed_at: "2027-01-05T10:00:00.000Z" });
    const checked = tool.checkReview(JSON.parse(text), { runId: RUN, role, reviewIds, rules });
    expect(checked).toMatchObject({ ok: true, value: { reviewer: mine.reviewer, completed_at: "2027-01-05T10:00:00.000Z" } });
    if (checked.ok) expect(checked.value.labels).toEqual(labels);
    // Nothing but the answers and the completion differs from what the tool wrote, key order included.
    const back = JSON.parse(text) as tool.ReviewFile;
    Object.assign(back, { reviewer: null, completed: false, completed_at: null });
    for (const item of back.items) item.label = { ...tool.EMPTY_LABEL, expected_constraint_rules: [] };
    expect(`${JSON.stringify(back, null, 1)}\n`).toBe(blank);
    // An unfinished copy is refused by the tool.
    expect(tool.checkReview(JSON.parse(writeReviewFile(blank, labels, null)), { runId: RUN, role, reviewIds, rules }).ok).toBe(false);
  });
});
