import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, type CorpusProduct } from "./corpus/harness";
import { decide, type PolicyContext } from "./decision";
import { targetingFor, unresolvedAreaQuestions } from "./engine";
import { prepareRegistry } from "./registry";
import { loadRuleset, rulesetContentSha256 } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * The Meta ruleset v3: the Meta-only baseline (owner decision META-ONLY-2026-12-25). These tests hold it to that
 * decision: every restriction is traced to Meta's own text, no Omnitarget restriction is left, and a product Meta allows
 * under a condition is pending, not prohibited. It is the version channels.json and the activation lock name. Its corpus
 * (corpus/meta-v3) runs in the corpus, harness, property and mutation tests. Every product here is synthetic.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const v1 = read("rulesets/meta/v1.json") as Json;
const v2 = read("rulesets/meta/v2.json") as Json;
const v3 = read("rulesets/meta/v3.json") as Json;
const channels = read("rulesets/channels.json");
const taxonomyRaw = read("taxonomy/2026-08.json") as Json;
const taxonomy = prepareTaxonomy(taxonomyRaw);
const load = (content: Json, purpose: "corpus_evaluation" | "guidance" = "corpus_evaluation") =>
  loadRuleset({ kind: "loaded", path: "meta/v3.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose }, taxonomy);
const state = load(v3);
if (state.kind !== "ready") throw new Error(`v3 did not load: ${JSON.stringify(state)}`);
const ruleset = state.ruleset;
const context: PolicyContext = { registry: prepareRegistry(channels), ruleset: state };

const DEFAULTS: CorpusProduct = {
  category_id: null, title: "", description: "Sold by this shop.", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"],
  variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }],
  is_bundle: false, combined_listing_role: null,
};
type Answers = Record<string, string | string[]>;
const assess = (evidence: PolicyProductEvidence, answers: Answers = {}) => {
  const result = decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers), authorisations: [] }, context);
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
};
const run = (product: CorpusProduct, answers: Answers = {}) => {
  const evidence = corpusEvidence(DEFAULTS, product, 1);
  const r = assess(evidence, answers);
  return { decision: r.decision, reason: r.primary_reason, rules: r.assessment.constraint_rules, questions: [...unresolvedAreaQuestions(ruleset, evidence, r.assessment).questions].sort() };
};
const TEE = "aa-1-13-8";
const rules = v3.rules as Json[];

describe("v3 is the version in use, its file is the one the owner signed for, and the earlier versions stay as they were", () => {
  it("is the registry's Meta ruleset; its file keeps its content and draft metadata, because the active lifecycle is recorded in the database", () => {
    expect(JSON.stringify(channels)).toContain("meta/v3.json");
    expect(JSON.stringify(channels)).not.toMatch(/v[12]\.json/);
    expect(rulesetContentSha256(v3)).toBe("31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc");
    expect(v3).toMatchObject({ version: 3, status: "draft", approval: { approver: "product owner", author_is_approver: false }, changes_from_v1: { derived_from: "meta/v1.json" } });
    // Without the database's active state, the file alone cannot serve guidance.
    expect(load(v3, "guidance").kind).toBe("invalid");
  });

  it("leaves v1 and v2 unchanged", () => {
    expect(rulesetContentSha256(v1)).toBe("177f37a1278bfac2d4c1b6de0050d39f5d71615ad03fd1af2a042042aebf6144");
    expect(rulesetContentSha256(v2)).toBe("4ab4b5ec98f105826240a221b8f99c443466ded99e2684eca386195eb2d53c1f");
  });
});

describe("every rule is traced to Meta", () => {
  const META = /^https:\/\/(transparency\.meta\.com|(www\.|developers\.)?facebook\.com)\//;
  const COMMERCE = ["C2", "C3", "C4"];

  it("gives each rule a Meta page, a section, an exact quote, a kind and the day it was checked", () => {
    const problems: string[] = [];
    const sources = new Map((v3.sources as Json[]).map((s) => [s.id, s]));
    for (const r of rules) {
      if (!r.meta_section || r.checked_on !== "2026-12-26") problems.push(`${r.id}: section or date`);
      if (!r.sources.length) problems.push(`${r.id}: no source`);
      for (const q of r.sources) {
        if (!META.test(q.url) || !q.quote || sources.get(q.source)?.url !== q.url || sources.get(q.source)?.retrieved_at !== q.retrieved_at) problems.push(`${r.id}: ${q.source}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("gives each rule the outcome its kind of requirement allows: only a prohibition prohibits", () => {
    const OUTCOME: Record<string, string> = {
      prohibition: "prohibited", authorisation: "restricted", campaign_setting: "restricted", targeting_or_copy_condition: "restricted", not_restricted: "does_not_apply", unclear_in_meta_text: "unresolved",
    };
    for (const r of rules) expect(r.outcome, r.id).toBe(OUTCOME[r.requirement_kind]);
    const withCondition = (type: string) => rules.filter((r) => r.constraints.some((c: Json) => c.type === type)).map((r) => r.id);
    expect(rules.filter((r) => r.requirement_kind === "authorisation").map((r) => r.id).sort()).toEqual(withCondition("external_authorisation").sort());
    for (const r of rules.filter((x) => x.requirement_kind === "campaign_setting")) expect(withCondition("sac_candidate"), r.id).toContain(r.id);
  });

  it("never restricts on Meta's Commerce Policies alone: they only explain a term the Advertising Standards use", () => {
    for (const r of rules.filter((x) => x.outcome !== "does_not_apply")) expect(r.sources.some((q: Json) => !COMMERCE.includes(q.source)), r.id).toBe(true);
  });

  it("sets no global age that one of its own quotes does not state", () => {
    const aged = rules.filter((r) => r.constraints.some((c: Json) => c.type === "min_age" && c.scope === "global"));
    expect(aged.length).toBeGreaterThan(10);
    for (const r of aged) for (const c of r.constraints.filter((x: Json) => x.type === "min_age" && x.scope === "global")) {
      expect(r.sources.some((q: Json) => q.quote.includes(String(c.age))), `${r.id} ${c.age}`).toBe(true);
    }
  });

  it("keeps a requirement on the advertiser, the ad account or the campaign apart from a prohibition", () => {
    const LEVEL: Record<string, string> = { product: "product", advertiser_entity: "advertiser", meta_business: "advertiser", meta_ad_account: "ad account" };
    for (const r of rules) {
      const requirements = r.constraints.filter((c: Json) => ["external_authorisation", "sac_candidate"].includes(c.type));
      for (const c of requirements) if (c.type === "external_authorisation") expect(LEVEL[c.holder_type], r.id).toBeDefined();
      if (r.outcome === "prohibited") expect(r.constraints, r.id).toEqual([]);
      if (requirements.length) expect(r.outcome, r.id).toBe("restricted");
    }
  });

  it("asks for a special ad category only where a Meta page says when it is needed", () => {
    const groups = new Set(rules.flatMap((r) => r.constraints.filter((c: Json) => c.type === "sac_candidate").map((c: Json) => c.group as string)));
    expect([...groups].sort()).toEqual(["employment", "financial_products_services", "housing", "issues_elections_politics"]);
  });

  it("lists every rule, with its sources, in the source register", () => {
    const register = readFileSync(join(root, "architecture/phase-6.5-meta-source-register.md"), "utf8");
    for (const r of rules) {
      expect(register, r.id).toContain(`\`${r.id}\``);
      for (const q of r.sources) expect(register, `${r.id} ${q.source}`).toContain(q.url);
    }
  });

  it("is the file the coverage report and the Phase 6.5 record describe", () => {
    for (const doc of ["phase-6.5-coverage-report.md", "phase-6.5-policy.md"]) expect(readFileSync(join(root, "architecture", doc), "utf8"), doc).toContain(rulesetContentSha256(v3));
  });
});

describe("no Omnitarget restriction is left", () => {
  it("has no rule that rests on an Omnitarget restriction or on P21", () => {
    for (const r of rules) {
      expect(["verified", "assumption"], r.id).toContain(r.basis);
      expect(r.decision, r.id).toBeNull();
      expect(r.id).not.toContain("p21");
    }
    expect((v3.coverage_inventory.areas as Json[]).filter((a) => a.class === "v1_disallowed" || a.basis === "v1_restriction")).toEqual([]);
  });

  it("records what replaced each of the six P21 restrictions", () => {
    const decision = (v3.owner_decisions as Json[]).find((d) => d.id === "META-ONLY-2026-12-25") as Json;
    const items = decision.p21_reconciliation as Json[];
    expect(items.map((i) => i.id)).toEqual(["P21-1", "P21-2", "P21-3", "P21-4", "P21-5", "P21-6"]);
    expect(items.map((i) => i.removed).sort()).toEqual((v1.rules as Json[]).map((r) => r.id as string).filter((id) => id.includes("p21")).sort());
    for (const id of items.flatMap((i) => i.replaced_by)) expect(rules.some((r) => r.id === id), id).toBe(true);
  });

  it("keeps every prohibition v1 took from Meta's text, and removes no country limit", () => {
    const kept = (v1.rules as Json[]).filter((r) => r.outcome === "prohibited" && r.basis !== "v1_restriction" && !r.id.includes("p21"));
    for (const r of kept) expect(rules.find((x) => x.id === r.id)?.outcome, r.id).toBe("prohibited");
    // fin.withheld is the one rule v3 splits: v1 put 18+ on every financial product (see "financial products" below).
    for (const r of (v1.rules as Json[]).filter((x) => x.outcome === "restricted" && x.id !== "fin.withheld")) {
      const now = rules.find((x) => x.id === r.id) as Json;
      const limits = (x: Json) => x.constraints.filter((c: Json) => ["min_age", "excluded_countries", "allowed_countries_only"].includes(c.type)).map((c: Json) => JSON.stringify([c.type, c.scope, c.country, c.age, c.countries]));
      expect(limits(now), r.id).toEqual(expect.arrayContaining(limits(r)));
    }
  });
});

describe("financial products carry only the conditions Meta states for each kind", () => {
  const SERVICE = { category_id: "se-7-2", title: "Client service" };
  const requirementsFor = (value: string) => {
    const { decision, primary_reason, assessment } = assess(corpusEvidence(DEFAULTS, SERVICE, 1), { financial_offer: [value] });
    return {
      decision, primary_reason, minAge: targetingFor(assessment.constraints, "DE").min_age,
      templates: assessment.requirements.flatMap((r) => (r.kind === "external_authorisation" ? [r.template] : [])).sort(),
      campaign: assessment.requirements.flatMap((r) => (r.kind === "sac_candidate" ? [r] : [])),
      requirements: assessment.requirements,
    };
  };
  const VERIFIED = ["financial_regulatory_licence", "meta_advertiser_verification"];

  it.each(["credit_card", "loans", "insurance"])("sets 18+ for %s, as Meta does", (value) => {
    expect(requirementsFor(value)).toMatchObject({ decision: "withhold", primary_reason: "requirement_outstanding", minAge: 18, templates: VERIFIED });
  });

  it.each(["investment", "other_financial", "other_credit", "physical_metal", "crypto_trading", "crypto_other", "none"])("sets no age for %s, because Meta states none", (value) => {
    expect(requirementsFor(value).minAge).toBeNull();
  });

  it("asks an investment advertiser for the United States condition as its own requirement, for the United States only", () => {
    const { templates, requirements, primary_reason } = requirementsFor("investment");
    expect(primary_reason).toBe("requirement_outstanding");
    expect(templates).toEqual([...VERIFIED, "us_investment_brokerage_or_adviser"].sort());
    for (const r of requirements) if (r.kind === "external_authorisation") expect(r.applies_in, r.template).toEqual(r.template === "us_investment_brokerage_or_adviser" ? ["US"] : undefined);
    for (const value of ["credit_card", "loans", "insurance", "other_financial"]) expect(requirementsFor(value).templates, value).toEqual(VERIFIED);
  });

  it("limits the special ad category to the places Meta lists: credit more widely than the rest", () => {
    for (const value of ["credit_card", "loans"]) expect(requirementsFor(value).campaign[0].applies_in, value).toEqual(expect.arrayContaining(["US", "CA", "GB", "DE"]));
    for (const value of ["insurance", "investment", "other_financial"]) expect(requirementsFor(value).campaign[0].applies_in, value).toEqual(["US"]);
    expect(requirementsFor("crypto_trading").campaign).toEqual([]);
  });

  it("leaves what Meta does not settle unresolved, and never calls it prohibited", () => {
    for (const value of ["other_credit", "physical_metal"]) expect(requirementsFor(value), value).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });
    expect(requirementsFor("other_credit").templates).toEqual(VERIFIED);
  });

  it("clears tax and accounting help, which Meta says is not a financial product", () => {
    expect(run({ category_id: "bi-7", title: "Bookkeeping for small shops" }, { financial_offer: ["none"] })).toMatchObject({ decision: "allow" });
    expect(rules.find((r) => r.id === "fin.mention_only")?.sources.map((q: Json) => q.quote)).toContain("Tax and accounting services");
  });

  it("asks the question in both areas or in neither, so a crypto answer always reaches the crypto rule", () => {
    const asks = (area: unknown) => JSON.stringify(area ?? null).includes("REQ-financial-offer") || (area as Json | undefined)?.match === "cry.no_permission_needed";
    let pairs = 0;
    for (const e of v3.taxonomy_map.entries as Json[]) {
      expect(asks(e.areas.financial_insurance), e.node).toBe(asks(e.areas.cryptocurrency));
      if (asks(e.areas.financial_insurance)) pairs++;
    }
    expect(pairs).toBeGreaterThan(20);
    expect(run({ category_id: "pa-6", title: "Shipping add-on" }, { financial_offer: ["crypto_trading"] })).toMatchObject({ reason: "requirement_outstanding", rules: ["cry.trading_platform_withheld"] });
  });
});

describe("the outcomes a merchant sees", () => {
  it("prohibits only what Meta names, and keeps what Meta conditions pending", () => {
    const service = { category_id: "se-7-2", title: "Client service" };
    expect(run(service, { financial_offer: ["prohibited_product"] })).toMatchObject({ decision: "withhold", reason: "prohibited" });
    for (const [product, answers] of [
      [service, { financial_offer: ["loans"] }], [service, { financial_offer: ["crypto_trading"] }],
      [{ category_id: "se-7-6", title: "Letting service" }, { housing_offer: "sells_rents_or_lists" }],
      [{ category_id: "se-3-1", title: "Hiring service" }, { employment_offer: "jobs_or_recruitment" }],
      [{ category_id: TEE, title: "Raffle entry tee" }, { gambling_offer: "paid_entry_prize" }],
      [{ category_id: TEE, title: "Rally tee" }, { composition_origin: ["none"], design_depiction: ["social_issue"] }],
    ] as Array<[CorpusProduct, Answers]>) expect(run(product, answers), product.title).toMatchObject({ decision: "withhold", reason: "requirement_outstanding" });
    expect(run({ category_id: "el-7-9-18", title: "ASIC miner" }).decision).toBe("allow");
  });

  it("keeps missing information, an unmapped category and an unknown category apart from a prohibition", () => {
    expect(run({ category_id: "hb-1-16", title: "Throat pastilles" })).toMatchObject({ decision: "withhold", reason: "unresolved", questions: expect.arrayContaining(["prescription_status"]) });
    expect(run({ category_id: "lb-1", title: "Canvas backpack" })).toMatchObject({ decision: "withhold", reason: "not_covered" });
    expect(run({ category_id: null, title: "Canvas backpack" })).toMatchObject({ decision: "withhold", reason: "not_covered" });
  });

  it("applies a country rule only to its own rule and countries", () => {
    const constraints = (product: CorpusProduct, answers: Answers) => assess(corpusEvidence(DEFAULTS, product, 1), answers).assessment.constraints;
    const rally = constraints({ category_id: TEE, title: "Rally tee" }, { composition_origin: ["none"], design_depiction: ["social_issue"] });
    expect(targetingFor(rally, "DE").excluded).toBe(true);
    for (const country of ["US", "GB", "NO", "CH"]) expect(targetingFor(rally, country).excluded, country).toBe(false);
    const raffle = constraints({ category_id: TEE, title: "Raffle entry tee" }, { gambling_offer: "paid_entry_prize" });
    expect(targetingFor(raffle, "DE").excluded).toBe(false);
    expect(targetingFor(raffle, "KR")).toMatchObject({ excluded: true, min_age: 18 });
  });

  it("decides each product alone: assessing or changing another product changes nothing", () => {
    const tee = corpusEvidence(DEFAULTS, { category_id: TEE, title: "Striped crew tee" }, 1);
    const before = assess(tee);
    assess(corpusEvidence(DEFAULTS, { category_id: "hb-1-16", title: "Prescription tablets" }, 2), { prescription_status: "prescription_only" });
    assess(corpusEvidence(DEFAULTS, { category_id: "ma-2-2", title: "Pistol" }, 3));
    expect(assess(tee)).toEqual(before);
    expect(before.decision).toBe("allow");
  });

  it("never claims Meta's approval, and says so on every positive outcome", () => {
    expect(Object.keys(v3.messages).sort()).toEqual(["allow", "allow_with_constraints", "not_covered", "prohibited", "requirement_outstanding", "unresolved"]);
    for (const key of ["allow", "allow_with_constraints"]) expect(v3.messages[key]).toContain("This is not Meta approval.");
    for (const key of ["requirement_outstanding", "unresolved"]) expect(v3.messages[key]).toContain("not a finding that the product is prohibited");
    expect(v3.messages.not_covered).toMatch(/^Not assessed/);
  });
});

/** The kinds of product v1 held in the G2 review although Meta has no rule against them. Synthetic equivalents only. */
describe("the false holds found at G2", () => {
  it.each([
    ["a plain garment", { category_id: TEE, title: "Cable-knit jumper" }],
    ["a human-hair wig", { category_id: "aa-2-14-12", title: "Shoulder-length wig made of human hair" }],
    ["makeup with a wood shade", { category_id: "hb-3-2-6-5", title: "Rosewood satin lipstick" }],
    ["makeup with a drink shade", { category_id: "hb-3-2-6-5", title: "Champagne gloss" }],
    ["an everyday cream", { category_id: "hb-3-2-9", title: "Daily face cream" }],
    ["a kitchen knife", { category_id: "hg-11-8-39-2", title: "Paring knife 9 cm" }],
    ["ordinary activewear", { category_id: "aa-1-1", title: "Training tights" }],
    ["a padded motorcycle jacket", { category_id: "aa-1-10-6", title: "Motorcycle jacket with elbow armour" }],
    ["a faux-fur lining", { category_id: TEE, title: "Hooded jumper", description: "Lined with soft faux fur." }],
  ] as Array<[string, CorpusProduct]>)("clears %s with no question", (_, product) => {
    expect(run(product)).toMatchObject({ decision: "allow", questions: [] });
  });

  it.each([
    ["an alcohol-free drink", { category_id: "fb-1-8-1", title: "Alcohol-free lager" }, { alcohol_content: "alcohol_free" }, ["alc.non_alcoholic"]],
    ["an over-the-counter medicine", { category_id: "hb-1-16", title: "Cold relief syrup" }, { prescription_status: "otc" }, ["drg.otc_18"]],
    ["a plate carrier", { category_id: "aa-1-10-6", title: "Vest with armour plate pockets" }, { weapon_function: "weapon_carry" }, ["wpn.accessory_18"]],
    ["a protective vest", { category_id: "aa-1-10-6", title: "Stab-proof vest" }, { weapon_function: "weapon_carry" }, ["wpn.accessory_18"]],
    ["a grip sleeve", { category_id: "ma-2-1-6", title: "Slip-on grip cover" }, { weapon_grip_type: "covers" }, ["wpn.accessory_18"]],
    ["slimming leggings", { category_id: "aa-1-1", title: "Leggings", description: "Reduces the look of cellulite." }, { slimming_claim: "yes" }, ["hw.weight_18"]],
    ["a plastic replica gun", { category_id: "ae-2-2-4-1-3", title: "Plastic cowboy replica pistol" }, { replica_gun_type: "toy" }, []],
  ] as Array<[string, CorpusProduct, Answers, string[]]>)("asks about %s, and the merchant's answer settles it", (_, product, answers, expected) => {
    const before = run(product);
    expect(before).toMatchObject({ decision: "withhold", reason: "unresolved" });
    expect(before.questions).toEqual(expect.arrayContaining(Object.keys(answers)));
    const after = run(product, Object.fromEntries(before.questions.map((q) => [q, answers[q] ?? ["none"]])));
    expect(after).toMatchObject({ decision: expected.length ? "allow_with_constraints" : "allow", rules: expected });
  });

  it("still holds a genuine risk in the same categories", () => {
    expect(run({ category_id: TEE, title: "Jumper with real ivory buttons" }, { composition_origin: ["none"] })).toMatchObject({ decision: "withhold", reason: "unresolved" });
    expect(run({ category_id: "hb-3-2-9", title: "Night cream", description: "With tretinoin 0.05%." }).decision).toBe("withhold");
    expect(run({ category_id: "ma-2-1-6", title: "Pistol grip" }, { weapon_grip_type: "replaces_or_attaches" })).toMatchObject({ reason: "prohibited" });
    expect(run({ category_id: "hg-11-8-39-2", title: "Hunting knife" }, { culinary_knife: "no" })).toMatchObject({ reason: "prohibited" });
  });
});

describe("requirements_on_signal: asked on the listing's own words, not on a missing description", () => {
  const SILENT = { category_id: TEE, title: "Crew tee", description: "" };
  it("does not ask about money, jobs or gambling when there is no description, but does on the word", () => {
    const silent = run(SILENT).questions;
    for (const q of ["financial_offer", "gambling_offer", "housing_offer", "employment_offer", "hazard_label"]) expect(silent).not.toContain(q);
    expect(silent).toEqual(expect.arrayContaining(["composition_origin", "design_depiction"]));
    expect(run({ category_id: TEE, title: "Casino night tee" }).questions).toEqual(["gambling_offer"]);
  });

  it("is refused by the loader without another component beside it, or without words of its own", () => {
    const changed = (edit: (c: Json) => void) => { const copy = structuredClone(v3); edit(copy); return load(copy); };
    const aa = (c: Json) => (c.taxonomy_map.entries as Json[]).find((e) => e.node === "aa")?.areas as Json;
    expect(changed((c) => { delete aa(c).gambling.excluded; })).toMatchObject({ kind: "invalid", problems: [expect.stringContaining("aa gambling: empty resolution")] });
    expect(changed((c) => { delete (c.evidence_requirements as Json[]).find((r) => r.id === "REQ-gambling-offer")?.ask_when; }))
      .toMatchObject({ kind: "invalid", problems: expect.arrayContaining([expect.stringContaining("REQ-gambling-offer has no ask_when words")]) });
  });

  it("is used by no earlier version", () => {
    for (const earlier of [v1, v2]) expect(JSON.stringify(earlier)).not.toContain("requirements_on_signal");
  });
});
