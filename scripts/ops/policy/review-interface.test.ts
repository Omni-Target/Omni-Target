// @vitest-environment node
import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { DECISIONS, emptyLabel, labelIssues, openReviewFile, PRODUCT_COUNT, REVIEW_SCHEMA, REVIEWER_ROLES, sha256Hex, WITHHOLD_REASONS, writeReviewFile, type Label } from "@/modules/g2-review/contract";
import { reviewAssignment } from "@/modules/g2-review/reviewers";
import { NAMESPACES, parseTrustRoot, personFor, sshKeygenVerifier } from "./authority";
import * as tool from "./sample-core";
import { draftGovernance, reference } from "./sample-governance";
import { labelAttestationProblems, labelStatement, sha256Hex as toolSha256 } from "./sample-report";
import { signerEntry, testKeys, trustRootJson } from "./test-kit";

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
    const mine = { userId: "Synthetic", role, reviewer: "Synthetic Reviewer", runId: RUN, fileSha256: await sha256Hex(blank) };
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

/**
 * What each public identifier exports, taken through the tool's later steps with a synthetic file and throwaway keys. The
 * real trust root is empty; this shows which `person` each entry must have for `attest` to accept the export.
 */
describe("a file finished as Michael or Dante is valid for attestation and reconciliation", () => {
  const kit = testKeys(["owner", "second"]);
  afterAll(() => kit.cleanup());
  const trustWith = (second: string) => {
    const parsed = parseTrustRoot(trustRootJson([
      signerEntry("product owner", "rule-owner", ["rule_owner"], kit.keys.owner.publicKey), signerEntry(second, "p22-reviewer", ["p22_second_reviewer"], kit.keys.second.publicKey),
    ]));
    if (!parsed.ok) throw new Error(parsed.problems.join("; "));
    return parsed.root;
  };
  const trust = trustWith("Dante");
  const allow: Label = { ...emptyLabel(), expected_decision: "allow", reasoning: "clear" };
  const withhold: Label = { ...emptyLabel(), expected_decision: "withhold", expected_primary_reason: "unresolved", reasoning: "needs an answer" };
  const exported = async (id: "Michael" | "Dante", first: Label) => {
    const real = reviewAssignment(id);
    if (!real) throw new Error("no such reviewer");
    const blank = made(real.role);
    const opened = await openReviewFile(blank, { ...real, runId: RUN, fileSha256: await sha256Hex(blank) });
    if (!opened.ok) throw new Error(opened.message);
    const labels = new Map(items.map((item, i) => [item.review_id, i === 0 ? first : allow]));
    const text = writeReviewFile(opened.value.blankText, labels, { reviewer: real.reviewer, completed_at: "2027-01-05T10:00:00.000Z" });
    const checked = tool.checkReview(JSON.parse(text), { runId: RUN, role: real.role, reviewIds, rules });
    if (!checked.ok) throw new Error(checked.problems.join("; "));
    return { role: real.role, text, ...checked.value };
  };

  it("names the ruleset's approver for Michael, and the trust root's P22 person for Dante, as attest requires", async () => {
    expect((await exported("Michael", allow)).reviewer).toBe((g.content.approval as { approver: string }).approver);
    expect((await exported("Dante", allow)).reviewer).toBe(personFor(trust, "p22_second_reviewer"));
  });

  it("passes the attestation check for each, and fails it when the trust root spells the person another way", async () => {
    for (const [id, key] of [["Michael", "owner"], ["Dante", "second"]] as const) {
      const file = await exported(id, allow);
      const expected = {
        role: file.role, person: file.reviewer, run_id: RUN, seed: "synthetic-seed", ruleset_sha256: g.ruleset.sha256, sample_digest: "a".repeat(64), sample_record_sha256: "b".repeat(64),
        review_file_sha256: toolSha256(file.text), labels: file.labels.size,
      };
      const statement = labelStatement({ ...expected, completed_at: file.completed_at });
      const attestation = { statement, signature: kit.sign(key, NAMESPACES.sample_labels, canonicalJson(statement)) };
      expect(labelAttestationProblems(attestation, expected, trust, sshKeygenVerifier)).toEqual([]);
      if (id === "Dante") expect(labelAttestationProblems(attestation, expected, trustWith("Dante Synthetic"), sshKeygenVerifier)).not.toEqual([]);
    }
  });

  it("reconciles under the two exported names", async () => {
    const [a, b] = [await exported("Michael", allow), await exported("Dante", withhold)];
    const disagreements = new Map([...reviewIds].flatMap((id) => {
      const pair = { rule_owner: a.labels.get(id)!, second_reviewer: b.labels.get(id)! };
      return tool.labelsAgree(pair.rule_owner, pair.second_reviewer) ? [] : [[id, pair] as const];
    }));
    expect(disagreements.size).toBe(1);
    const file = tool.reconciliationTemplate(RUN, [...disagreements].map(([review_id, pair]) => ({ review_id, ...pair })));
    const reviewers = { rule_owner: a.reviewer, second_reviewer: b.reviewer };
    Object.assign(file, { reviewers, completed: true, completed_at: "2027-01-06T10:00:00.000Z" });
    Object.assign(file.items[0], { reconciled_label: withhold, note: "agreed on the outstanding answer" });
    expect(tool.checkReconciliation(file, { runId: RUN, reviewers, rules, disagreements }).ok).toBe(true);
  });
});
