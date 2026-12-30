import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { outcomeAllowsBrief, questionIsAsked } from "@/lib/meta-eligibility";
import { answerSnapshot } from "@/modules/policy/answers";
import type { AssessmentRequest } from "@/modules/policy/contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, type CorpusProduct, registryAt } from "@/modules/policy/corpus/harness";
import { decide } from "@/modules/policy/decision";
import { openQuestions } from "@/modules/policy/engine";
import { factFingerprint } from "@/modules/policy/facts";
import type { OwnerQuestion, OwnerQuestions } from "@/modules/policy/owner";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { assessedOutcome, rulesetWords } from "./outcome";

/** What a merchant reads under the restricted list (ruleset v4), through the real decision procedure. Synthetic products only. */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (path: string): Json => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const content = read("rulesets/meta/v4.json"), registry = registryAt(read("rulesets/channels.json"), 4), words = rulesetWords(content), PACKAGE = "a".repeat(64);
const state = loadRuleset({ kind: "loaded", path: "meta/v4.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, prepareTaxonomy(read("taxonomy/2026-08.json")));
if (state.kind !== "ready") throw new Error("ruleset did not load");
const { ruleset } = state;
const DEFAULTS: CorpusProduct = { category_id: null, title: "Sample", description: "Sold by this shop.", option_names: ["Title"], variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }] };

function told(product: CorpusProduct, answers: Record<string, string | string[]> = {}, country: string | null = "GB") {
  const evidence = corpusEvidence(DEFAULTS, product, 1), records = corpusAnswers(ruleset, evidence, answers), at = Date.parse(CORPUS_ASSESSED_AT);
  const request: AssessmentRequest = { channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: records, authorisations: [] };
  const result = decide(request, { registry, ruleset: state as Extract<typeof state, { kind: "ready" }> });
  if (result.kind !== "assessed") throw new Error(result.kind);
  const snapshot = answerSnapshot(ruleset, evidence, records, at), open = openQuestions(ruleset, { evidence, answers: snapshot, authorisations: [], assessedAt: at });
  const describeQuestion = (id: string): OwnerQuestion => {
    const q = ruleset.questions.get(id)!, shown = (content.questions as Json[]).find((x) => x.id === id)!, record = records.find((r) => r.question_id === id);
    return { question_id: id, question_version: q.version, text: shown.text, kind: q.kind, options: shown.answer.options, fact_keys: [...q.fact_keys], valid_for_months: q.valid_for_months, fact_fingerprint: factFingerprint(evidence, q.fact_keys),
      answer: record ? { id, status: "active", question_version: 1, values: [...record.answer], answered_at: record.answered_at, valid_until: record.valid_until, valid: true, reason: null } : null };
  };
  const asks = result.decision === "withhold" && result.primary_reason !== "prohibited";
  const questions: OwnerQuestions = {
    product_id: 1, channel: "meta", ruleset: { version: 4, sha256: "b".repeat(64) }, evidence_package_sha256: PACKAGE, category: result.assessment.category, not_asked: [], other_answers: [],
    requirements: [...open.requirements], category_name: evidence.category_id === null ? describeQuestion("category_name") : null, questions: asks ? open.questions.map(describeQuestion) : [],
  };
  return assessedOutcome({ decision: result.decision, primary_reason: result.primary_reason, assessment: result.assessment, evidence_package_sha256: PACKAGE }, words, questions, country);
}
const shown = (check: ReturnType<typeof told>, chosen: Record<string, string[]> = {}) => check.questions.filter((q) => questionIsAsked(q, chosen)).map((q) => q.question_id);

describe("the restricted list in the merchant's words", () => {
  it("lets a snowboard through, with nothing to answer", () => {
    expect(told({ category_id: "sg-4-17-2-6", title: "All-mountain snowboard" })).toMatchObject({ outcome: "allowed", questions: [], category_name: null });
  });

  it("asks one question about a product without a category, and a second only when the first calls for it", () => {
    const check = told({ title: "Woven basket" });
    expect(check).toMatchObject({ outcome: "needs_answer", detail: null, title: "What kind of product is this?" });
    expect(shown(check)).toEqual(["product_kind"]);
    expect(shown(check, { product_kind: ["health"] })).toEqual(["product_kind", "health_kind"]);
    expect(shown(check, { product_kind: ["weapons", "drugs"] })).toEqual(["product_kind", "drug_kind", "weapon_kind"]);
    expect(check.questions[0].why).toEqual([]);
  });

  it("says why it asks: the word, the set, or a category that does not settle it", () => {
    expect(told({ category_id: "el-7-10", title: "Flammable goods light" }).message).toContain("“flammable”");
    expect(told({ category_id: "sg-4-17-2-6", title: "Gift set", is_bundle: true }).title).toBe("What’s in this set?");
    expect(told({ category_id: "fb", title: "Mixed box" }).title).toBe("Is it one of these?");
    expect(told({ category_id: "zz-1", title: "Something new" }).title).toBe("Is it one of these?");
  });

  it("puts a product on hold when the merchant is not sure, neither refused nor passed", () => {
    const check = told({ title: "Woven basket" }, { product_kind: ["unsure"] });
    expect(check).toMatchObject({ outcome: "needs_answer", detail: "on_hold" });
    expect(check.message).toContain("come back");
    expect(shown(check, { product_kind: ["unsure"] })).toEqual(["product_kind"]);
    expect(outcomeAllowsBrief(check.outcome)).toBe(false);
  });

  it("asks for the category once the product may go ahead, and only when Shopify has none", () => {
    const check = told({ title: "Woven basket" }, { product_kind: ["none"] });
    expect(check).toMatchObject({ outcome: "allowed", category_name: { question_id: "category_name", current: null } });
    expect(told({ category_id: "zz-1" }, { product_kind: ["none"] }).category_name).toBeNull();
    expect(told({ title: "Cigars" }, { product_kind: ["tobacco"] })).toMatchObject({ outcome: "prohibited", category_name: null });
  });

  it("asks for Meta's limits by name, and passes a shop whose own country is excluded once it advertises elsewhere", () => {
    const wine = { category_id: "fb-1-1-7", title: "Red wine" }, check = told(wine, {}, "NO");
    expect(check).toMatchObject({ outcome: "needs_answer", title: "Can you keep to Meta’s limits?" });
    expect(shown(check)).toEqual(["audience_age", "audience_countries"]);
    for (const q of check.questions) { expect(q.note, q.question_id).toBeTruthy(); expect(q.why.length).toBeGreaterThan(0); }
    expect(check.questions[0].note).toContain("18");
    expect(told(wine, { audience_age: "yes", audience_countries: "yes" }, "NO").outcome).toBe("allowed_with_limits");
    expect(told(wine, { audience_age: "yes", audience_countries: "no" })).toMatchObject({ outcome: "market_not_allowed", detail: "limits_declined" });
    expect(told(wine, { audience_age: "unsure", audience_countries: "yes" }).detail).toBe("on_hold");
  });

  it("never says that Meta approved anything", () => {
    for (const check of [told({ category_id: "sg-4-17-2-6" }), told({}, { product_kind: ["none"] })]) {
      expect(`${check.title} ${check.message}`).not.toMatch(/approved|guarantee/i);
      expect(`${check.title} ${check.message} ${check.next ?? ""}`).toMatch(/Meta (still )?(reviews|decides|checks)/);
    }
  });
});
