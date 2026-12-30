import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { META_OUTCOMES, outcomeAllowsBrief, questionIsAsked, type MetaEligibility } from "@/lib/meta-eligibility";
import { CHECKED_META_RULES } from "@/modules/creative/meta-wording";
import { answerSnapshot } from "@/modules/policy/answers";
import type { AssessmentRequest } from "@/modules/policy/contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, registryAt, type CorpusFile } from "@/modules/policy/corpus/harness";
import { decide } from "@/modules/policy/decision";
import { unresolvedAreaQuestions } from "@/modules/policy/engine";
import { factFingerprint } from "@/modules/policy/facts";
import type { CurrentAnswer, OwnerQuestions } from "@/modules/policy/owner";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { MERCHANT_CHECKED_RULES } from "./limits";
import { AREA_SUBJECTS, assessedOutcome, channelOutcome, CODE_CHECKED_RULES, conditionLines, PICTURE_RULES, rulesetWords, withheldWords } from "./outcome";

/**
 * Every labelled case of the active ruleset's reference corpus, through the real decision procedure and into the
 * merchant's words. Synthetic products only.
 */
const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const content = read("rulesets/meta/v3.json") as Json;
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
const registry = registryAt(read("rulesets/channels.json"), 3);
const state = loadRuleset({ kind: "loaded", path: "meta/v3.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
if (state.kind !== "ready") throw new Error("ruleset did not load");
const { ruleset } = state;
const words = rulesetWords(content);
const PACKAGE = "a".repeat(64);

type CaseProduct = CorpusFile["product_defaults"];
function told(product: CaseProduct, answers: Record<string, string | string[]> = {}, invalid: string[] = [], country: string | null = "GB") {
  const evidence = corpusEvidence({}, product, 1);
  const records = corpusAnswers(ruleset, evidence, answers, invalid);
  const request: AssessmentRequest = { channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: records, authorisations: [] };
  const result = decide(request, { registry, ruleset: state as Extract<typeof state, { kind: "ready" }> });
  if (result.kind !== "assessed") throw new Error(`not assessed: ${result.kind}`);
  // What policy/owner.ts lists: the questions of the unresolved areas while an answer can change the decision, and the rest apart.
  const askable = result.decision === "withhold" && result.decision_reasons.every((r) => r === "unresolved" || r === "restricted");
  const ids = askable ? unresolvedAreaQuestions(ruleset, evidence, result.assessment).questions : [];
  const uses = new Map(answerSnapshot(ruleset, evidence, records, Date.parse(CORPUS_ASSESSED_AT)).uses.map((use) => [use.question_id, use]));
  const answer = (id: string): CurrentAnswer | null => {
    const record = records.find((r) => r.question_id === id);
    const use = uses.get(id);
    return record ? { id, status: "active", question_version: record.question_version, values: [...record.answer], answered_at: record.answered_at, valid_until: record.valid_until, valid: use?.valid ?? false, reason: use?.reason ?? null } : null;
  };
  const questions: OwnerQuestions = {
    product_id: 1, channel: "meta", ruleset: { version: 3, sha256: "b".repeat(64) }, evidence_package_sha256: PACKAGE, category: "resolved" as OwnerQuestions["category"], not_asked: [], requirements: null, category_name: null,
    questions: ids.map((id) => {
      const question = ruleset.questions.get(id)!;
      const shown = (content.questions as Json[]).find((q) => q.id === id)!;
      return { question_id: id, question_version: question.version, text: shown.text, kind: question.kind, options: shown.answer.options, fact_keys: [...question.fact_keys], valid_for_months: question.valid_for_months, fact_fingerprint: factFingerprint(evidence, question.fact_keys), answer: answer(id) };
    }),
    other_answers: records.filter((r) => !ids.includes(r.question_id)).map((r) => ({ ...answer(r.question_id)!, question_id: r.question_id })),
  };
  const eligibility = assessedOutcome({ decision: result.decision, primary_reason: result.primary_reason, assessment: result.assessment, evidence_package_sha256: PACKAGE }, words, questions, country);
  return { result, eligibility };
}

const cases = readdirSync(join(process.cwd(), "src/modules/policy/corpus/meta-v3")).filter((name) => name.endsWith(".json")).flatMap((name) => {
  const file = read(`corpus/meta-v3/${name}`) as CorpusFile;
  return file.cases.map((c) => ({ id: c.id, expected: c.expected, ...told({ ...file.product_defaults, ...c.product }, c.answers, c.invalid_answers) }));
});
const ended = (outcome: string) => cases.filter((c) => c.eligibility.outcome === outcome);
const text = (e: MetaEligibility) => [e.title, e.message, e.next ?? "", ...e.required, ...e.conditions, ...e.pictures, ...e.unchecked.map((u) => u.text), ...e.questions.map((q) => q.note ?? "")].join("\n");
const find = (id: string) => cases.find((c) => c.id === id)!;

describe("every outcome of the active rules, in the merchant's words (OA-5)", () => {
  it("lets a brief be written only for the products the rules allow", () => {
    expect(cases.length).toBe(862);
    for (const c of cases) {
      const allowed = outcomeAllowsBrief(c.eligibility.outcome);
      if (c.result.decision === "withhold") expect(allowed, c.id).toBe(false);
      if (c.result.decision === "allow") expect(c.eligibility.outcome, c.id).toBe("allowed");
      if (c.result.decision === "allow_with_constraints") expect(["allowed_with_limits", "market_not_allowed"], c.id).toContain(c.eligibility.outcome);
    }
  });

  it("gives every held product an honest next step", () => {
    const held = [...cases.map((c) => c.eligibility), channelOutcome("rules_expired"), channelOutcome("unavailable")].filter((e) => !outcomeAllowsBrief(e.outcome));
    expect(held.length).toBeGreaterThan(400);
    for (const e of held) {
      expect(e.title.length * e.message.length * (e.next?.length ?? 0), e.outcome).toBeGreaterThan(0);
    }
    // Every outcome is reached: the corpus has no product without a category, so one is added.
    const reached = new Set([...held, ...cases.map((c) => c.eligibility), told({ title: "Plain tee", category_id: null }).eligibility].map((e) => e.outcome));
    expect(META_OUTCOMES.filter((outcome) => !reached.has(outcome))).toEqual([]);
  });

  it("never says that Meta approved or verified anything, and shows no internal name", () => {
    for (const { id, eligibility } of cases) {
      const shown = text(eligibility);
      expect(shown, id).not.toMatch(/approved by meta|meta (has )?approved|compliant|guarantee|meta verified/i);
      expect(shown, id).not.toMatch(/\b[a-z]+_[a-z_]+\b|undefined|null|\[object/);
      if (outcomeAllowsBrief(eligibility.outcome)) expect(eligibility.message, id).toContain("not Meta's approval");
    }
  });

  it("asks only when an answer can settle it, and says so when none can", () => {
    for (const { id, eligibility } of ended("needs_answer")) {
      expect(eligibility.questions.length, id).toBeGreaterThan(0);
      for (const question of eligibility.questions) {
        expect(question.options.length, id).toBeGreaterThan(1);
        expect(question.why.length, `${id} ${question.question_id}`).toBeGreaterThan(0);
        // A follow-up names a question that is asked too, and comes after it.
        if (question.ask_when) expect(eligibility.questions.findIndex((q) => q.question_id === question.ask_when!.question_id)).toBeLessThan(eligibility.questions.indexOf(question));
      }
    }
    for (const { id, eligibility } of ended("unclear")) {
      const waiting = eligibility.questions.filter((q) => questionIsAsked(q, Object.fromEntries(eligibility.questions.map((x) => [x.question_id, x.current]))) && q.current.length === 0);
      expect(waiting, id).toEqual([]);
    }
  });

  it("links the Meta page of each rule that held or limited the product", () => {
    for (const outcome of ["prohibited", "needs_permission"]) {
      expect(ended(outcome).length).toBeGreaterThan(0);
      for (const { id, eligibility } of ended(outcome)) {
        expect(eligibility.rules.length, id).toBeGreaterThan(0);
        for (const rule of eligibility.rules) expect(new URL(rule.url).hostname, id).toMatch(/(^|\.)(meta|facebook)\.com$/);
      }
    }
    for (const { id, eligibility } of ended("needs_permission")) expect(eligibility.required.length, id).toBeGreaterThan(0);
  });
  it("names each permission the merchant can hold with what noting it down needs, once", () => {
    const named = ended("needs_permission").flatMap(({ eligibility }) => eligibility.permissions);
    expect(named.length).toBeGreaterThan(0);
    for (const one of named) expect(one).toMatchObject({ requirement_type: expect.stringMatching(/^[a-z_]+$/), holder_type: expect.stringMatching(/^[a-z_]+$/), issuers: expect.arrayContaining([expect.any(String)]), noted: "no" });
    for (const { eligibility } of ended("needs_permission")) expect(new Set(eligibility.permissions.map((one) => `${one.requirement_type}|${one.holder_type}`)).size).toBe(eligibility.permissions.length);
    for (const { eligibility } of cases) if (eligibility.outcome !== "needs_permission") expect(eligibility.permissions).toEqual([]);
  });
});

describe("the words cover the whole active ruleset", () => {
  it("has a subject for each area and a sentence for each wording rule and picture warning", () => {
    expect(content.coverage_inventory.areas.map((a: Json) => a.id).filter((id: string) => !AREA_SUBJECTS[id])).toEqual([]);
    const rules = new Set<string>((content.rules as Json[]).flatMap((r) => r.constraints).filter((c: Json) => c.type === "text_rule").map((c: Json) => c.rule));
    expect([...rules].sort()).toEqual([...Object.keys(CODE_CHECKED_RULES), ...Object.keys(MERCHANT_CHECKED_RULES)].sort());
    expect(Object.keys(CODE_CHECKED_RULES).sort()).toEqual([...CHECKED_META_RULES].sort());
    const warnings = new Set<string>((content.rules as Json[]).flatMap((r) => r.creative_warnings ?? []).map((w: Json | string) => (typeof w === "string" ? w : w.id)));
    expect([...warnings].filter((id) => !PICTURE_RULES[id] && !["cw_no_pinching", "cw_no_inferiority"].includes(id))).toEqual([]);
  });

  it("names every permission Meta can ask for, never a general sentence", () => {
    const templates = (content.rules as Json[]).flatMap((r) => r.constraints).filter((c: Json) => c.type === "external_authorisation" || c.type === "sac_candidate");
    expect(templates.length).toBeGreaterThan(0);
    for (const { eligibility } of ended("needs_permission")) expect(eligibility.required.join(" ")).not.toMatch(/can't check yet|this kind of product|can't apply yet/);
  });
});

describe("the outcomes the owner named", () => {
  const TEE = { title: "Plain cotton crew-neck tee", category_id: "aa-1-13-8", vendor: "Example Outfitters", option_names: ["Title"] };

  it("missing category: sends the merchant to Shopify", () => {
    const { eligibility } = told({ ...TEE, category_id: null });
    expect(eligibility).toMatchObject({ outcome: "missing_category", title: "This product has no category in Shopify", next: "Set this product's category in Shopify, come back here and check again.", questions: [] });
  });

  it("expired rules and a failed check say it is on our side, and nothing about the product", () => {
    expect(channelOutcome("rules_expired")).toMatchObject({ outcome: "rules_expired", next: "There is nothing for you to fix. Please try again later.", rules: [], questions: [] });
    expect(channelOutcome("unavailable")).toMatchObject({ outcome: "unavailable", next: "Please try again in a few minutes." });
  });

  it("a bundle and a combined listing point at the products inside, not at a question", () => {
    expect(told({ ...TEE, is_bundle: true }).eligibility).toMatchObject({ outcome: "unclear", detail: null, title: "We can't check this bundle", questions: [] });
    expect(told({ ...TEE, combined_listing_role: "parent" }).eligibility).toMatchObject({ outcome: "unclear", title: "We can't check this combined listing", questions: [] });
  });

  it("an answer the listing contradicts is told as that, never as an unclear Meta rule", () => {
    const { eligibility } = told({ ...TEE, title: "Craft beer festival volunteer tee" }, { composition_origin: ["none"], design_depiction: ["none"] });
    expect(eligibility).toMatchObject({ outcome: "unclear", detail: "word_in_listing", title: "Your answer and the listing don't match" });
    expect(eligibility.message).toContain("The listing says “beer”, which points to Meta's rules on alcohol, but your answer says otherwise.");
    expect(eligibility.questions.length + eligibility.answers.length).toBeGreaterThan(0);
  });

  it("an answer that stopped counting is asked again, with the reason", () => {
    const answered = cases.find((c) => c.eligibility.questions.some((q) => q.note?.includes("the product has changed")));
    expect(answered?.eligibility.outcome).toBe("needs_answer");
    expect(answered!.eligibility.answers.some((a) => !a.counts)).toBe(true);
  });

  it("conditions name the age and the countries; a store in a country where Meta doesn't allow the product is told so", () => {
    const limited = ended("allowed_with_limits").find((c) => c.result.assessment.constraints.some((x) => x.constraint.type === "excluded_countries"))!;
    const constraint = limited.result.assessment.constraints.find((x) => x.constraint.type === "excluded_countries")!;
    const excluded = (constraint.constraint.countries as string[])[0];
    expect(limited.eligibility.conditions.join(" ")).toMatch(/Don't show the ad in|Show the ad only in/);
    const outside = (country: string | null) => assessedOutcome({ decision: "allow_with_constraints", primary_reason: "restricted", assessment: limited.result.assessment, evidence_package_sha256: PACKAGE }, words, null, country);
    expect(outside(excluded)).toMatchObject({ outcome: "market_not_allowed" });
    expect(outside(null)).toMatchObject({ outcome: "market_not_allowed", detail: "country_unknown", title: "We don't know your store's country" });
  });

  it("the three rules no computer check covers are listed for the merchant to look at", () => {
    const rules = new Set(ended("allowed_with_limits").flatMap((c) => c.eligibility.unchecked.map((u) => u.rule)));
    expect([...rules].sort()).toEqual(Object.keys(MERCHANT_CHECKED_RULES).sort());
    expect(find(ended("allowed")[0].id).eligibility.unchecked).toEqual([]);
  });

  it("the highest age applies once, and a stricter country is named", () => {
    const at = (constraint: Json) => ({ rule: "r", constraint }) as never;
    expect(conditionLines([at({ type: "min_age", scope: "global", age: 18 }), at({ type: "min_age", scope: "global", age: 21 }), at({ type: "min_age", scope: "country", country: "JP", age: 20 }), at({ type: "min_age", scope: "country", country: "IN", age: 25 })]))
      .toEqual(["Show the ad only to people aged 21 or over.", "25 or over in India."]);
    expect(conditionLines([at({ type: "allowed_countries_only", countries: ["US", "CA", "GB"] }), at({ type: "excluded_countries", countries: ["CA"] })]))
      .toEqual(["Show the ad only in the United Kingdom and the United States."]);
  });
});

it("tells a request that skipped the check why the product was held back, and that nothing was charged", () => {
  expect(withheldWords("not_covered", "uncategorised")).toBe("This product has no category in Shopify, so we can't check it against Meta's rules. Set its category and try again. Nothing was written. No credit was charged.");
  const said = [["prohibited", "in_snapshot"], ["not_covered", "not_in_snapshot"], ["requirement_outstanding", "in_snapshot"], ["unresolved", "in_snapshot"]].map(([reason, category]) => withheldWords(reason, category as "in_snapshot"));
  expect(new Set(said).size).toBe(4);
  for (const words of said) expect(words).toMatch(/Nothing was written\. No credit was charged\.$/);
});
