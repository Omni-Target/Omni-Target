import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerSnapshot, wellFormedAnswer } from "./answers";
import type { AssessmentRequest } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, type CorpusProduct, registryAt } from "./corpus/harness";
import { decide } from "./decision";
import { COUNTRIES_CONFIRMED, openQuestions } from "./engine";
import { loadRuleset, rulesetContentSha256 } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Ruleset v4, the restricted list (owner, 2026-12-30): what Meta prohibits is blocked, what is not on the list passes, and
 * a missing or uncertain category is settled by the merchant's answers. Every category of Shopify's list is run here.
 */
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const read = (path: string): Json => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const taxonomyFile = read("taxonomy/2026-08.json"), taxonomy = prepareTaxonomy(taxonomyFile), tree = taxonomy.ok ? taxonomy.taxonomy : null, channels = read("rulesets/channels.json");
const load = (version: number, content = read(`rulesets/meta/v${version}.json`)) => {
  const state = loadRuleset({ kind: "loaded", path: `meta/v${version}.json`, content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  return { content, state };
};
const ready = (version: number) => {
  const { content, state } = load(version);
  if (state.kind !== "ready") throw new Error(`v${version} did not load: ${JSON.stringify(state)}`);
  return { content, ruleset: state.ruleset, context: { registry: registryAt(channels, version), ruleset: state } };
};
const v3 = ready(3), v4 = ready(4);
const list = v4.ruleset.restricted_list!;
const DEFAULTS: CorpusProduct = { category_id: null, title: "Sample", description: "Sold by this shop.", option_names: ["Title"], variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }] };
type Answers = Record<string, string | string[]>;

function check(product: CorpusProduct, answers: Answers = {}, of = v4) {
  const evidence = corpusEvidence(DEFAULTS, product, 1), records = corpusAnswers(of.ruleset, evidence, answers);
  const request: AssessmentRequest = { channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: records, authorisations: [] };
  const result = decide(request, of.context);
  if (result.kind !== "assessed") throw new Error(JSON.stringify(result));
  const at = Date.parse(CORPUS_ASSESSED_AT);
  return {
    // What is open is worked out only when a test reads it: every category is run here.
    get open() { return of.ruleset.restricted_list ? openQuestions(of.ruleset, { evidence, answers: answerSnapshot(of.ruleset, evidence, records, at), authorisations: [], assessedAt: at }) : null; },
     decision: result.decision, reason: result.primary_reason, areas: result.assessment.areas, rules: result.assessment.constraint_rules, reasons: result.assessment.reasons, category: result.assessment.category };
}
const ALL = (taxonomyFile.categories as Array<[string]>).map(([id]) => id);
const bare = new Map(ALL.map((id) => [id, check({ category_id: id })]));
const held = [...bare].filter(([, r]) => r.decision === "withhold" && r.reason === "unresolved").map(([id]) => id);

describe("the list", { timeout: 60_000 }, () => {
  it("leaves v1, v2 and v3 as they are, and only v3 in use", () => {
    const { version, ...named } = { version: 3, ...channels.channels.find((c: Json) => c.channel === "meta") };
    expect(named.ruleset).toBe(`meta/v${version}.json`);
    expect([1, 2, 3].map((v) => rulesetContentSha256(read(`rulesets/meta/v${v}.json`)).slice(0, 8))).toEqual(["177f37a1", "4ab4b5ec", "31e3d366"]);
    for (const v of [1, 2, 3]) expect(ready(v).ruleset.restricted_list).toBeNull();
  });

  it("keeps every entry of v3, and every rule", () => {
    const now = new Map((v4.content.taxonomy_map.entries as Json[]).map((e) => [e.node, e.areas]));
    for (const entry of v3.content.taxonomy_map.entries as Json[]) expect(now.get(entry.node), entry.node).toMatchObject(entry.areas);
    const rules = new Map((v4.content.rules as Json[]).map((r) => [r.id, r]));
    for (const rule of v3.content.rules as Json[]) expect(rules.get(rule.id), rule.id).toEqual(rule);
  });

  it("blocks every category v3 blocks, and lets the rest pass unless something is open", () => {
    const outcomes: Record<string, number> = {}, listed = new Set((v3.content.taxonomy_map.entries as Json[]).map((e) => e.node as string));
    for (const [id, now] of bare) {
      if (tree!.path(id)!.some((node) => listed.has(node)) && check({ category_id: id }, {}, v3).reason === "prohibited") expect(now.reason, id).toBe("prohibited");
      outcomes[now.reason] = (outcomes[now.reason] ?? 0) + 1;
      if (now.reason === "clear") expect(now.open!.questions, id).toEqual([]);
    }
    expect(ALL).toHaveLength(14_606);
    expect(outcomes.not_covered).toBeUndefined();
    expect(outcomes).toEqual({ clear: 13_854, prohibited: 241, unresolved: 509, requirement_outstanding: 2 });
  });

  it("lets ordinary products pass with no question", () => {
    for (const [category_id, title] of [["sg-4-17-2-6", "All-mountain snowboard"], ["fb-1-3", "Coffee beans"], ["tg-2-13", "Roulette wheel set"], ["hg-3-75-1", "Antique globe"]]) {
      expect(ALL, category_id).toContain(category_id);
      expect(check({ category_id, title }), title).toMatchObject({ decision: "allow", open: { questions: [], requirements: [] } });
    }
  });

  it("refuses a list whose general question misses an area, or that names what does not exist", () => {
    const broken = (change: (c: Json) => void) => { const content = structuredClone(v4.content); change(content); return JSON.stringify(load(4, content).state); };
    expect(broken((c) => { const r = c.evidence_requirements.find((x: Json) => x.id === "REQ-product-kind"); r.outcomes = r.outcomes.filter((o: Json) => o.area !== "signal_disruption"); })).toContain("has no outcome for signal_disruption");
    expect(broken((c) => { c.restricted_list.limit_questions.age = "product_kind"; })).toContain("is not a yes, no or unsure question");
    expect(broken((c) => { c.restricted_list.category_name_question = "audience_age"; })).toContain("is not a text question");
    expect(broken((c) => { c.restricted_list.expected_words[0].node = "zz-1"; })).toContain("zz-1");
    expect(broken((c) => { c.restricted_list.partial_requirements.push("REQ-nothing"); })).toContain("REQ-nothing");
  });
});

describe("the questionnaire", () => {
  /** What each answer to the general question means. Written by hand from the rules' own texts. */
  const KINDS: Array<[Answers, string, string | null, string[]]> = [
    [{ product_kind: ["alcohol"] }, "restricted", "alcohol", ["alc.restricted"]],
    [{ product_kind: ["tobacco"] }, "prohibited", "tobacco", []],
    [{ product_kind: ["weapons"], weapon_kind: "weapon" }, "prohibited", "weapons", []],
    [{ product_kind: ["weapons"], weapon_kind: "accessory" }, "restricted", "weapons", ["wpn.accessory_18"]],
    [{ product_kind: ["weapons"], weapon_kind: "toy" }, "clear", null, []],
    [{ product_kind: ["weapons"], weapon_kind: "kitchen_or_tool" }, "clear", null, []],
    [{ product_kind: ["health"], health_kind: ["prescription"] }, "requirement_outstanding", "drugs", ["drg.rx_withheld"]],
    [{ product_kind: ["health"], health_kind: ["otc"] }, "restricted", "drugs", ["drg.otc_18"]],
    [{ product_kind: ["health"], health_kind: ["stop_smoking"] }, "requirement_outstanding", "tobacco", ["tob.cessation_withheld"]],
    [{ product_kind: ["health"], health_kind: ["supplement"] }, "restricted", "health_wellness", ["hw.dietary_health_18"]],
    [{ product_kind: ["health"], health_kind: ["weight"] }, "restricted", "health_wellness", ["hw.weight_18"]],
    [{ product_kind: ["health"], health_kind: ["skin_whitening"] }, "prohibited", "health_wellness", []],
    [{ product_kind: ["health"], health_kind: ["permanent_cosmetic"] }, "restricted", "health_wellness", ["hw.cosmetic_18"]],
    [{ product_kind: ["health"], health_kind: ["sexual_health"] }, "restricted", "health_wellness", ["hw.sexual_wellness_18"]],
    [{ product_kind: ["health"], health_kind: ["none"] }, "clear", null, []],
    [{ product_kind: ["drugs"], drug_kind: "hemp" }, "restricted", "drugs", ["drg.hemp_allowed_countries"]],
    [{ product_kind: ["drugs"], drug_kind: "cbd" }, "requirement_outstanding", "drugs", ["drg.cbd_withheld"]],
    [{ product_kind: ["drugs"], drug_kind: "drug" }, "prohibited", "drugs", []],
    [{ product_kind: ["adult"] }, "prohibited", "health_wellness", []],
    [{ product_kind: ["animals"], animal_kind: "listed" }, "prohibited", "animals", []],
    [{ product_kind: ["animals"], animal_kind: "live_business" }, "clear", null, []],
    [{ product_kind: ["animals"], animal_kind: "live_private" }, "prohibited", "animals", []],
    [{ product_kind: ["animals"], animal_kind: "not_listed" }, "clear", null, []],
    [{ product_kind: ["human_body"] }, "prohibited", "body_parts", []],
    [{ product_kind: ["hazardous"] }, "prohibited", "hazardous_goods", []],
    [{ product_kind: ["historical"] }, "prohibited", "historical_artifacts", []],
    [{ product_kind: ["fake_goods"] }, "prohibited", "prohibited_documents", []],
    [{ product_kind: ["jammer"] }, "prohibited", "signal_disruption", []],
    [{ product_kind: ["none"] }, "clear", null, []],
  ];
  it.each(KINDS)("%j: %s", (answers, reason, area, rules) => {
    const limits: Answers = { audience_age: "yes", audience_countries: "yes" }, r = check({}, { ...answers, ...limits });
    expect(r.category).toBe("uncategorised");
    expect(r.reason).toBe(reason);
    expect(Object.entries(r.areas).filter(([, a]) => a.outcome !== "does_not_apply").map(([name]) => name)).toEqual(area ? [area] : []);
    expect(r.rules).toEqual(rules);
  });

  it("uses every answer it offers, and never one whose rule is unclear", () => {
    const requirement = (v4.content.evidence_requirements as Json[]).find((r) => r.id === list.requirement)!, rules = new Map((v4.content.rules as Json[]).map((r) => [r.id, r.outcome]));
    for (const o of requirement.outcomes as Json[]) if (o.rule) expect(rules.get(o.rule), o.rule).not.toBe("unresolved");
    const used = new Set((requirement.outcomes as Json[]).flatMap((o) => Object.entries(o.when as Record<string, unknown[]>).flatMap(([q, values]) => values.map((v) => `${q}:${String(v)}`))));
    for (const id of requirement.questions as string[]) for (const value of v4.ruleset.questions.get(id)!.options) {
      if (value !== "none" && value !== "kitchen_or_tool" && !(id === "product_kind" && value === "unsure")) expect(used, `${id}:${value}`).toContain(`${id}:${value}`);
    }
  });

  it("asks a product without a category, and lets it go on when none applies", () => {
    expect(check({ title: "Cotton tote" })).toMatchObject({ decision: "withhold", reason: "unresolved", open: { requirements: [list.requirement] } });
    expect(check({ title: "Cotton tote" }, { product_kind: ["none"] })).toMatchObject({ decision: "allow", open: { questions: [] } });
  });

  it("asks the same about a category that is unfamiliar, and never blocks it for that", () => {
    for (const category_id of ["zz-1", "aa-999-1", "ma", "fb"]) {
      expect(check({ category_id }), category_id).toMatchObject({ reason: "unresolved", open: { requirements: [list.requirement] } });
      expect(check({ category_id }, { product_kind: ["none"] }).decision, category_id).toBe("allow");
    }
    // Below a category we know, that one's rules still hold.
    expect(check({ category_id: "fb-3-999" }).reason).toBe("prohibited");
    expect(check({ category_id: "fb-3-999" }, { product_kind: ["none"] }).reason).toBe("prohibited");
  });

  it("holds the product on “I'm not sure”, without blocking or passing it, and goes on from there", () => {
    const unsure = check({}, { product_kind: ["unsure"] });
    expect(unsure).toMatchObject({ decision: "withhold", reason: "unresolved" });
    expect(unsure.open!.questions).toContain("product_kind");
    const half = check({}, { product_kind: ["health"], health_kind: ["unsure"] });
    expect(half).toMatchObject({ reason: "unresolved" });
    expect(Object.entries(half.areas).filter(([, a]) => a.outcome === "unresolved").map(([a]) => a).sort()).toEqual(["drugs", "health_wellness", "tobacco"].filter((a) => half.areas[a]?.outcome === "unresolved").sort());
    expect(check({}, { product_kind: ["health"], health_kind: ["none"] }).decision).toBe("allow");
  });

  it("asks what is in a bundle, and takes the answer", () => {
    const set = { category_id: "fb-1-3", title: "Gift box", is_bundle: true };
    expect(check(set)).toMatchObject({ reason: "unresolved", reasons: ["bundle_contents_unverifiable"], open: { requirements: [list.requirement] } });
    expect(check(set, { product_kind: ["none"] }).decision).toBe("allow");
    expect(check(set, { product_kind: ["tobacco"] }).reason).toBe("prohibited");
  });

  it("never lets “none of these” lift a prohibition or a limit of the category itself", () => {
    for (const [id, r] of bare) {
      if (r.reason === "prohibited") expect(check({ category_id: id }, { product_kind: ["none"] }).reason, id).toBe("prohibited");
    }
    expect(check({ category_id: "fb-1-1-7" }, { product_kind: ["none"], audience_age: "yes", audience_countries: "yes" })).toMatchObject({ decision: "allow_with_constraints", rules: ["alc.restricted"] });
  });

  it("asks about a word in the listing, unless the word is part of the category's name or the merchant has answered on it", () => {
    expect(check({ category_id: "ha-15-23", title: "Heat gun 2000 W" }).decision).toBe("allow");
    const cream = { category_id: "hb-3-2-9", title: "Night cream with tretinoin" }, own: Answers = { cannabinoid_content: "none", cosmetic_permanence: "non_permanent" };
    expect(check(cream, own)).toMatchObject({ reason: "unresolved", open: { requirements: [list.requirement] } });
    expect(check(cream, { ...own, product_kind: ["none"] }).decision).toBe("allow");
    expect(check(cream, { ...own, product_kind: ["health"], health_kind: ["prescription"] }).reason).toBe("requirement_outstanding");
  });
});

describe("age and country limits", () => {
  const wine = { category_id: "fb-1-1-7", title: "Red wine" };
  it("asks for them last, and only when nothing else is open", () => {
    expect(check(wine)).toMatchObject({ reason: "unresolved", open: { requirements: [], questions: ["audience_age", "audience_countries"] } });
    expect(check({ ...wine, is_bundle: true }).open!.questions).not.toContain("audience_age");
    expect(check({ category_id: "fb-3" }).open!.questions).not.toContain("audience_age");
  });
  it("passes once both are confirmed, and holds on no or not sure", () => {
    const yes = check(wine, { audience_age: "yes", audience_countries: "yes" });
    expect(yes).toMatchObject({ decision: "allow_with_constraints", rules: ["alc.restricted"] });
    expect(yes.reasons).toContain(COUNTRIES_CONFIRMED);
    for (const answer of ["no", "unsure"]) {
      const r = check(wine, { audience_age: answer, audience_countries: "yes" });
      expect(r, answer).toMatchObject({ decision: "withhold", reason: "unresolved" });
      expect(r.open!.questions, answer).toEqual(["audience_age"]);
      expect(r.reasons, answer).toContain(answer === "no" ? "audience_age_declined" : "audience_age_unconfirmed");
    }
  });
});

describe("the merchant's own category", () => {
  it("is one short line, and decides nothing", () => {
    const question = v4.ruleset.questions.get(list.category_name_question)!;
    expect(wellFormedAnswer(question, ["Camping hammock"])).toBe(true);
    for (const bad of [[], ["a"], ["x".repeat(61)], ["two\nlines"], ["one", "two"]]) expect(wellFormedAnswer(question, bad), JSON.stringify(bad)).toBe(false);
    expect(check({}, { category_name: "Cigarettes" })).toMatchObject({ reason: "unresolved" });
    expect(check({}, { product_kind: ["none"], category_name: "Cigarettes" }).decision).toBe("allow");
  });
});

describe("no dead ends", { timeout: 60_000 }, () => {
  /** Answers what is open, over and over, as the merchant would. `choose` picks the answer. */
  function walk(product: CorpusProduct, choose: (options: string[], question: string) => string, first: Answers = {}) {
    const answers = { ...first };
    for (let step = 0; step < 12; step += 1) {
      const now = check(product, answers);
      if (now.reason !== "unresolved") return { ...now, step };
      const next = now.open!.questions.filter((id) => !(id in answers));
      if (next.length === 0) return { ...now, step };
      for (const id of next) {
        const question = v4.ruleset.questions.get(id)!, value = choose([...question.options].filter((v) => v !== "unsure"), id);
        answers[id] = question.kind === "multi_select" ? [value] : value;
      }
    }
    throw new Error(`still asking: ${JSON.stringify({ product, answers })}`);
  }

  it("gives every held category a question, and an end once it is answered", () => {
    let seed = 20261230;
    const random = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return (seed >>> 8) % n; };
    const products: CorpusProduct[] = [{}, { category_id: "zz-1" }, { category_id: "aa-1-13-8", is_bundle: true }, ...held.map((category_id) => ({ category_id }))];
    for (const product of products) {
      expect(check(product).open!.questions.length, JSON.stringify(product)).toBeGreaterThan(0);
      for (let round = 0; round < 2; round += 1) {
        // The first round takes the last option, usually “none” or “no”; the others take any.
        const end = walk(product, (options) => (round === 0 ? options[options.length - 1] : options[random(options.length)]));
        const declined = end.reasons.some((r) => r.endsWith("_declined"));
        if (!declined) expect(end.reason, JSON.stringify(product)).not.toBe("unresolved");
        else expect(end.open!.questions.length).toBeGreaterThan(0);
      }
    }
  });
});

describe("the documents the activation is signed with", () => {
  const doc = (name: string) => readFileSync(join(process.cwd(), "architecture", name), "utf8");

  it("names every rule and Meta page of v4 in the source register", () => {
    const register = doc("phase-6.5-meta-source-register.md");
    for (const rule of v4.content.rules) {
      expect(register, rule.id).toContain(`\`${rule.id}\``);
      for (const quote of rule.sources) expect(register, `${rule.id} ${quote.source}`).toContain(quote.url);
    }
  });

  it("describes exactly this file in the coverage report and the Phase 6.5 record", () => {
    for (const name of ["phase-6.5-coverage-report.md", "phase-6.5-policy.md"]) expect(doc(name), name).toContain(rulesetContentSha256(v4.content));
  });

  it("is not in use: the registry and the activation lock still name v3", () => {
    expect(JSON.stringify(channels)).not.toContain("v4.json");
    expect(JSON.stringify(read("rulesets/activated.json"))).not.toContain("v4.json");
  });
});
