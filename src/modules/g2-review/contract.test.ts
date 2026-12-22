// @vitest-environment node
import { describe, expect, it } from "vitest";
import { describeConstraint, emptyLabel, labelIssues, labelStatus, openReviewFile, withAmbiguity, withDecision, writeReviewFile, type Label } from "./contract";
import { assignment, blankFile, complete, ids, RULES } from "./test-kit";

const rules = new Set(RULES);
const all = (label: Label = complete) => new Map(ids.map((id) => [id, label]));
const refused = async (text: string, role: "rule_owner" | "second_reviewer" = "rule_owner") => {
  const result = await openReviewFile(text, await assignment(role));
  if (result.ok) throw new Error("it was opened");
  return result.message;
};

describe("opening a review file", () => {
  it("opens the assigned file blank, a saved copy with its answers, and a finished one as finished", async () => {
    const mine = await assignment();
    const blank = await openReviewFile(blankFile(), mine);
    expect(blank).toMatchObject({ ok: true, value: { blankText: blankFile(), completion: null } });
    const copy = await openReviewFile(writeReviewFile(blankFile(), new Map([[ids[3], complete]]), null), mine);
    expect(copy.ok && copy.value.labels.get(ids[3])).toEqual(complete);
    const text = writeReviewFile(blankFile(), all(), { reviewer: mine.reviewer, completed_at: "2027-01-05T10:00:00.000Z" });
    expect(await openReviewFile(text, mine)).toMatchObject({ ok: true, value: { blankText: blankFile(), completion: { completed_at: "2027-01-05T10:00:00.000Z", text } } });
  });

  it("refuses the other reviewer's file, both ways", async () => {
    expect(await refused(blankFile("second_reviewer"), "rule_owner")).toContain("another reviewer");
    expect(await refused(blankFile("rule_owner"), "second_reviewer")).toContain("another reviewer");
    // The role relabelled by hand: the order and the bytes are still the other file's.
    expect(await refused(blankFile("second_reviewer", (f) => (f.reviewer_role = "rule_owner")))).toContain("not the one assigned to you");
  });

  it.each<[string, (file: Record<string, never>) => void]>([
    ["a changed product", (f) => ((f as never as { items: Array<{ product: { title: string } }> }).items[0].product.title = "Another item")],
    ["a changed instruction", (f) => ((f as never as { instructions: string[] }).instructions[0] = "Another")],
    ["a reordered list", (f) => (f as never as { items: unknown[] }).items.reverse()],
    ["a dropped product", (f) => (f as never as { items: unknown[] }).items.pop()],
    ["another run", (f) => ((f as Record<string, unknown>).run_id = "p656-20270104T100000Z")],
    ["an added field", (f) => ((f as Record<string, unknown>).pool = "x")],
    ["an engine result on a product", (f) => ((f as never as { items: Array<Record<string, unknown>> }).items[0].engine = {})],
    ["an unknown decision", (f) => ((f as never as { items: Array<{ label: Record<string, unknown> }> }).items[0].label.expected_decision = "maybe")],
    ["a half-marked completion", (f) => ((f as Record<string, unknown>).reviewer = "Synthetic Owner")],
  ])("refuses %s", async (_name, change) => {
    await refused(blankFile("rule_owner", change as never));
  });

  it("refuses a finished file that is incomplete or names someone else, and never quotes a file it refuses", async () => {
    const at = "2027-01-05T10:00:00.000Z";
    await refused(writeReviewFile(blankFile(), new Map(), { reviewer: "Synthetic Owner", completed_at: at }));
    await refused(writeReviewFile(blankFile(), all(), { reviewer: "Synthetic Second", completed_at: at }));
    await refused(writeReviewFile(blankFile(), all(), { reviewer: "Synthetic Owner", completed_at: "yesterday" }));
    for (const text of ["", "{", "[]", '{"schema":"omnitarget.policy.sample.v1","seed":"very-secret"}']) expect(await refused(text)).not.toContain("secret");
    expect(await refused(blankFile("rule_owner", (f) => (f.pool = "x")))).not.toMatch(/pool|Synthetic item/);
  });
});

describe("one answer", () => {
  it("is not started, not complete, or reviewed", () => {
    expect(labelStatus(undefined, rules)).toBe("todo");
    expect(labelStatus(emptyLabel(), rules)).toBe("todo");
    expect(labelStatus({ ...emptyLabel(), reasoning: "because" }, rules)).toBe("started");
    expect(labelStatus(complete, rules)).toBe("reviewed");
  });

  it("names what is missing, field by field", () => {
    const fields = (l: Partial<Label>) => labelIssues({ ...emptyLabel(), ...l }, rules).map((i) => i.field);
    expect(fields({})).toEqual(["decision"]);
    expect(fields({ expected_decision: "withhold" })).toEqual(["reason", "reasoning"]);
    expect(fields({ expected_decision: "allow_with_constraints", reasoning: "because" })).toEqual(["rules"]);
    expect(fields({ expected_decision: "allow_with_constraints", expected_constraint_rules: ["unknown"], reasoning: "because" })).toEqual(["rules"]);
    expect(fields({ expected_decision: "allow", reasoning: "because", ambiguous: true })).toEqual(["note"]);
  });

  it("keeps no field its decision cannot have", () => {
    const held = withDecision({ ...complete, expected_decision: "withhold", expected_primary_reason: "prohibited" }, "allow");
    expect(held).toMatchObject({ expected_primary_reason: null, reasoning: complete.reasoning });
    expect(withDecision({ ...complete, expected_constraint_rules: [RULES[0]] }, "withhold").expected_constraint_rules).toEqual([]);
    expect(withAmbiguity({ ...complete, ambiguous: true, ambiguity_note: "doubt" }, false).ambiguity_note).toBe("");
  });

  it("describes a constraint in words, and shows one it does not know as it is", () => {
    expect(describeConstraint('{"type":"min_age","scope":"country","country":"CA","age":19}')).toBe("Minimum age 19 in CA");
    expect(describeConstraint('{"type":"allowed_countries_only","countries":["CA","US"]}')).toBe("Only in CA, US");
    expect(describeConstraint('{"type":"new_kind","x":1}')).toBe('{"type":"new_kind","x":1}');
    expect(describeConstraint("not json")).toBe("not json");
  });
});
