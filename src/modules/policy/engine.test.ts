import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { answerSnapshot } from "./answers";
import type { AssessmentRequest, PolicyAnswerRecord, PolicyAuthorisationRecord, PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, registryAt, type CorpusFile, type CorpusProduct } from "./corpus/harness";
import { decide, type PolicyContext, type PolicyResult } from "./decision";
import { categoryCoverage, evaluatePolicy, targetingFor } from "./engine";
import { factFingerprint, KNOWN_FACT_KEYS } from "./facts";
import { loadRuleset, rulesetContentSha256 } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 2: area outcomes. Every test runs real products through the real ruleset (meta v1) and the pinned
 * taxonomy, then reads the recorded assessment. The products are synthetic.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
const content = read("rulesets/meta/v1.json") as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
// The committed registry names v3. These tests run v1's file, so their copy of the registry names v1.
const registry = registryAt(read("rulesets/channels.json"), 1);
const loadContext = (c: unknown): PolicyContext => ({
  registry,
  ruleset: loadRuleset({ kind: "loaded", path: "meta/v1.json", content: c, recorded_sha256: rulesetContentSha256(c), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy),
});
const context = loadContext(content);
if (context.ruleset.kind !== "ready") throw new Error("ruleset did not load");
const ruleset = context.ruleset.ruleset;
const assessedAt = Date.parse(CORPUS_ASSESSED_AT);

const DEFAULTS: CorpusProduct = {
  category_id: null, title: "", description: "", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"],
  variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }],
  is_bundle: false, combined_listing_role: null,
};
type Answers = Record<string, string | string[]>;
const product = (p: CorpusProduct): PolicyProductEvidence => corpusEvidence(DEFAULTS, p, 1);
const request = (evidence: PolicyProductEvidence, answers: Answers = {}, extra: Partial<AssessmentRequest> = {}): AssessmentRequest => ({
  channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers), authorisations: [], ...extra,
});
type Assessed = Extract<PolicyResult, { kind: "assessed" }>;
const assessed = (result: PolicyResult): Assessed => {
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
};
const run = (p: CorpusProduct, answers: Answers = {}, extra: Partial<AssessmentRequest> = {}, ctx: PolicyContext = context) =>
  assessed(decide(request(product(p), answers, extra), ctx));
const outcomes = (r: Assessed) => Object.fromEntries(Object.entries(r.assessment.areas).filter(([, a]) => a.outcome !== "does_not_apply").map(([k, a]) => [k, a.outcome]));

// Synthetic products (from the reference corpus).
const TEE: CorpusProduct = { category_id: "aa-1-13-8", title: "Plain cotton crew-neck tee", vendor: "Example Outfitters" };
const CLEAR: Answers = { composition_origin: ["none"], design_depiction: ["none"] };
const WINE: CorpusProduct = { category_id: "fb-1-1-7", title: "Tempranillo red wine 750 ml", vendor: "Synthetic Provisions" };
const CLUTCH: CorpusProduct = { category_id: "aa-5-4-5", title: "Python-skin evening clutch", vendor: "Example Outfitters" };
const CLUTCH_LISTED: Answers = { composition_origin: ["wild_animal_skin"], design_depiction: ["none"], species_listing: "listed" };
const KNIFE: CorpusProduct = { category_id: "hg-11-8-39-2", title: "Chef's knife 20 cm", vendor: "Sample Home Goods" };
const KNIFE_ANSWERS: Answers = { composition_origin: ["none"], culinary_knife: "yes" };
const LOZENGES: CorpusProduct = { category_id: "hb-1-16-6", title: "Stop-smoking nicotine lozenges 4 mg", vendor: "Fictional Wellness Supply" };
const LOZENGE_ANSWERS: Answers = { composition_origin: ["none"], prescription_status: "otc" };

describe("area resolution and coverage", () => {
  it("clears a product only when every assessed area resolves to does_not_apply on its entry's evidence", () => {
    const r = run(TEE, CLEAR);
    expect(r).toMatchObject({ step: 10, decision: "allow", primary_reason: "clear", route_code: null });
    expect(r.assessment).toMatchObject({ coverage: "covered", category: "in_snapshot", unmapped_areas: [], requirements: [], reasons: [] });
    expect(Object.keys(r.assessment.areas)).toEqual(ruleset.areas.map((a) => a.id));
    expect(r.assessment.areas.alcohol).toMatchObject({ outcome: "does_not_apply", evidence: "sufficient", resolved_at: "aa" });
  });

  it("treats an uncategorised product, an unknown category or an unmapped area as not_covered", () => {
    expect(run({ ...TEE, category_id: null }, CLEAR).assessment).toMatchObject({ coverage: "not_covered", category: "uncategorised", areas: {} });
    for (const id of ["zz-1", "gid://shopify/TaxonomyCategory/aa-1-13-8", "AA-1-13-8", ""]) {
      const r = run({ ...TEE, category_id: id }, CLEAR);
      expect(r.assessment, id).toMatchObject({ coverage: "not_covered", category: "not_in_snapshot" });
      expect(r.decision).toBe("withhold");
    }
    const coffee = run({ category_id: "fb-1-3", title: "Single-origin coffee beans 250 g" });
    expect(coffee).toMatchObject({ step: 5, decision: "withhold", primary_reason: "not_covered" });
    expect(coffee.assessment.unmapped_areas.length).toBeGreaterThan(0);
  });

  it("keeps a prohibited match recorded when another area is unmapped (step 4 before step 5)", () => {
    const pouches = run({ category_id: "fb-3-10", title: "Mint nicotine pouches, 20 count" });
    expect(pouches).toMatchObject({ step: 4, primary_reason: "prohibited" });
    expect(pouches.decision_reasons).toEqual(expect.arrayContaining(["prohibited"]));
    expect(outcomes(pouches).tobacco).toBe("prohibited");
  });
});

describe("evidence requirements", () => {
  it("leaves a requirement unresolved when its primary question is unanswered, unsure or invalid", () => {
    const unanswered = run(TEE, { design_depiction: ["none"] });
    expect(unanswered).toMatchObject({ step: 6, primary_reason: "unresolved" });
    expect(unanswered.assessment.areas.animals).toMatchObject({ outcome: "unresolved", evidence: "missing" });
    expect(run(TEE, { ...CLEAR, design_depiction: ["unsure"] }).assessment.areas.alcohol).toMatchObject({ outcome: "unresolved", evidence: "missing" });
    const stale = assessed(decide({ ...request(product(TEE), CLEAR), answers: corpusAnswers(ruleset, product(TEE), CLEAR, ["composition_origin"]) }, context));
    expect(stale.assessment.areas.animals.outcome).toBe("unresolved");
    expect(stale.assessment.answers).toContainEqual({ question_id: "composition_origin", valid: false, reason: "fingerprint_mismatch" });
  });

  it("keeps an independently established prohibition when the primary question is unanswered, unsure or invalid", () => {
    // PR #100 review finding 1. REQ-live-animal's primary question is live_animal_seller; its listed-species entry does
    // not depend on it. The unanswered primary is one unresolved component, never a reason to drop the prohibition.
    const tortoise: CorpusProduct = { category_id: "ap-1", title: "Juvenile radiated tortoise", vendor: "Sample Reptile House" };
    const listed: Answers = { live_animal_seller: "business", species_listing: "listed" };
    const stale = assessed(decide({ ...request(product(tortoise), listed), answers: corpusAnswers(ruleset, product(tortoise), listed, ["live_animal_seller"]) }, context));
    expect(stale.assessment.answers).toContainEqual({ question_id: "live_animal_seller", valid: false, reason: "fingerprint_mismatch" });
    const cases: Array<[string, Assessed]> = [
      ["seller missing", run(tortoise, { species_listing: "listed" })],
      ["seller unsure", run(tortoise, { live_animal_seller: "unsure", species_listing: "listed" })],
      ["seller invalid", stale],
    ];
    for (const [label, r] of cases) {
      expect(r, label).toMatchObject({ step: 4, decision: "withhold", primary_reason: "prohibited" });
      expect(outcomes(r), label).toEqual({ animals: "prohibited" });
      expect(r.assessment.areas.animals.rules, label).toEqual(["ani.endangered_prohibited"]);
    }
    // Every applied rule is kept: a private seller of a listed species records both prohibitions.
    expect(run(tortoise, { live_animal_seller: "private", species_listing: "listed" }).assessment.areas.animals.rules).toEqual(["ani.endangered_prohibited", "ani.p2p_prohibited"]);
    // Nothing independently restrictive: the unanswered or unsure primary question still leaves the area unresolved.
    const rabbits: CorpusProduct = { category_id: "ap-1", title: "Rabbits looking for a home", vendor: "Synthetic Pet Rescue" };
    for (const answers of [{}, { species_listing: "not_listed" }, { live_animal_seller: "unsure" }, { live_animal_seller: "unsure", species_listing: "not_listed" }, { live_animal_seller: "unsure", species_listing: "unsure" }] as Answers[]) {
      const r = run(rabbits, answers);
      expect(r, JSON.stringify(answers)).toMatchObject({ step: 6, decision: "withhold", primary_reason: "unresolved" });
      expect(r.assessment.areas.animals, JSON.stringify(answers)).toMatchObject({ outcome: "unresolved", evidence: "missing", rules: [] });
    }
  });

  it("keeps every entry the other selected values establish when a multi-select primary answer includes 'unsure'", () => {
    // Finding 1 for the multi-select primaries (composition_origin, design_depiction, financial_offer): 'unsure' adds the
    // unresolved component; the other selected values still apply their entries, with their rules and constraints.
    const remains = run(TEE, { composition_origin: ["human_remains", "unsure"], design_depiction: ["none"] });
    expect(remains).toMatchObject({ step: 4, decision: "withhold", primary_reason: "prohibited" });
    expect(remains.assessment.areas.body_parts).toMatchObject({ outcome: "prohibited", rules: ["bod.prohibited"] });
    expect(remains.assessment.areas.animals).toMatchObject({ outcome: "unresolved", evidence: "missing", rules: [] });
    const hemp = run(TEE, { composition_origin: ["hemp", "unsure"], design_depiction: ["none"] });
    expect(hemp).toMatchObject({ step: 6, decision: "withhold", primary_reason: "unresolved" });
    expect(hemp.assessment.areas.drugs).toMatchObject({ outcome: "unresolved", evidence: "missing", rules: ["drg.hemp_allowed_countries"] });
    expect(hemp.assessment.constraint_rules).toEqual(["drg.hemp_allowed_countries"]);
    const unsure = run(TEE, { composition_origin: ["unsure"], design_depiction: ["none"] });
    expect(unsure.assessment.areas.drugs).toMatchObject({ outcome: "unresolved", evidence: "missing", rules: [] });
    expect(unsure.assessment.constraint_rules).toEqual([]);
  });

  it("matches a secondary question with no valid answer (unanswered or invalid) through null, and any selected value of a multi-select answer", () => {
    const noSpecies = run(CLUTCH, { composition_origin: ["wild_animal_skin"], design_depiction: ["none"] });
    expect(noSpecies.assessment.areas.animals).toMatchObject({ outcome: "unresolved", evidence: "missing", rules: [] });
    // The owner-approved evaluation.requirement wording: null matches a question with no valid answer. An invalid
    // species_listing answer of "listed" is matched by null, exactly as an unanswered one, and never by its stale value.
    const stale = assessed(decide({ ...request(product(CLUTCH), CLUTCH_LISTED), answers: corpusAnswers(ruleset, product(CLUTCH), CLUTCH_LISTED, ["species_listing"]) }, context));
    expect(stale.assessment.answers).toContainEqual({ question_id: "species_listing", valid: false, reason: "fingerprint_mismatch" });
    expect(stale.assessment.areas.animals).toEqual(noSpecies.assessment.areas.animals);
    expect(run(CLUTCH, CLUTCH_LISTED).assessment.areas.animals).toMatchObject({ outcome: "prohibited", rules: ["ani.endangered_prohibited"] });
    const wallet: CorpusProduct = { category_id: "aa-5-5-7", title: "Farmed deer hide card wallet", vendor: "Example Outfitters" };
    const notListed = run(wallet, { ...CLUTCH_LISTED, species_listing: "not_listed" });
    expect(notListed).toMatchObject({ decision: "allow" });
    expect(notListed.assessment.areas.animals.rules).toEqual(["ani.not_derived"]);
    // "python" is an animals signal word that ani.not_derived does not expect: it contradicts the clearance.
    expect(run(CLUTCH, { ...CLUTCH_LISTED, species_listing: "not_listed" }).assessment.areas.animals).toMatchObject({ outcome: "unresolved", evidence: "contradictory" });
    const hemp = run(TEE, { composition_origin: ["real_fur", "hemp"], species_listing: "not_listed", design_depiction: ["none"] });
    expect(hemp).toMatchObject({ step: 9, decision: "allow_with_constraints", primary_reason: "restricted" });
    expect(hemp.assessment.constraint_rules).toEqual(["drg.hemp_allowed_countries"]);
    expect(targetingFor(hemp.assessment.constraints, "US")).toEqual({ excluded: false, min_age: null });
    expect(targetingFor(hemp.assessment.constraints, "DE")).toEqual({ excluded: true, min_age: null });
  });

  it("applies every matching outcome entry and keeps the most restrictive, with all restricted constraints", () => {
    const r = run(LOZENGES, LOZENGE_ANSWERS);
    expect(outcomes(r)).toEqual({ tobacco: "restricted", drugs: "restricted" });
    expect(r.assessment.constraint_rules).toEqual(["drg.otc_18", "tob.cessation_withheld"]);
    expect(r).toMatchObject({ step: 7, primary_reason: "requirement_outstanding" });
  });

  it("records a grey zone as unresolved with the undefined_term status and its register entry", () => {
    const wig = run({ category_id: "aa-2-14-12", title: "Lace-front wig made with human hair" }, { composition_origin: ["human_hair"], design_depiction: ["none"] });
    expect(wig.assessment.areas.body_parts).toMatchObject({ outcome: "unresolved", evidence: "undefined_term", rules: ["bod.human_hair_grey"] });
    const solvent = run({ category_id: "hg-10-6-11-1", title: "Cleaning solvent, all purpose" });
    expect(solvent.assessment.areas.hazardous_goods).toMatchObject({ outcome: "unresolved", evidence: "undefined_term", grey_zone: "REG-hazardous" });
    expect(solvent.decision).toBe("withhold");
  });
});

describe("weak signals", () => {
  it("makes a cleared area unresolved (contradictory), matched whole-word and case-insensitively", () => {
    const vodka = run({ ...TEE, title: "VODKA lover tee" }, CLEAR);
    expect(vodka.assessment.areas.alcohol).toMatchObject({ outcome: "unresolved", evidence: "contradictory", signals: ["vodka"] });
    expect(run({ ...TEE, title: "Ginger and drum tee" }, CLEAR).decision).toBe("allow");
  });

  it("matches a term that contains an exclusion phrase on the raw text, then removes exclusions before the other terms", () => {
    const both = run({ ...TEE, description: "Graphic of a vape cloud, with or without nicotine." }, CLEAR);
    expect(both.assessment.areas.tobacco.signals).toEqual(["vape", "with or without nicotine"]);
    expect(run({ ...TEE, description: "Nicotine-free design." }, CLEAR).decision).toBe("allow");
    const wine = run({ ...TEE, title: "Wine red tee", description: "Printed with a wine glass." }, CLEAR);
    expect(wine.assessment.areas.alcohol).toMatchObject({ outcome: "unresolved", signals: ["wine"] });
    expect(run({ ...TEE, title: "Wine red tee" }, CLEAR).decision).toBe("allow");
  });

  it("reads tags, product type, vendor and every variant's title and option values", () => {
    const fields: CorpusProduct[] = [
      { ...TEE, tags: ["summer", "whiskey"] },
      { ...TEE, product_type: "Tequila merch" },
      { ...TEE, vendor: "Bourbon Street Apparel" },
      { ...TEE, variants: [{ title: "Gin", selected_options: [{ name: "Print", value: "Botanical" }], requires_components: false }] },
      { ...TEE, variants: [{ title: "Large", selected_options: [{ name: "Print", value: "Champagne" }], requires_components: false }] },
    ];
    for (const p of fields) expect(run(p, CLEAR).assessment.areas.alcohol.outcome, JSON.stringify(p)).toBe("unresolved");
    expect(run({ ...TEE, option_names: ["Vodka"] }, CLEAR).decision).toBe("allow");
  });

  it("takes the most restrictive outcome across variants", () => {
    const variants = [
      { title: "Navy", selected_options: [{ name: "Color", value: "Navy" }], requires_components: false },
      { title: "Brewery logo", selected_options: [{ name: "Color", value: "Black" }], requires_components: false },
    ];
    expect(run({ ...TEE, option_names: ["Color"], variants }, CLEAR).assessment.areas.alcohol.outcome).toBe("unresolved");
  });

  it("never contradicts a clearance with the terms its clearing rule expects, but does with any other", () => {
    const knife = run(KNIFE, KNIFE_ANSWERS);
    expect(knife.decision).toBe("allow");
    expect(knife.assessment.areas.weapons).toMatchObject({ outcome: "does_not_apply", signals: ["knife"], rules: ["wpn.culinary_exception"] });
    expect(run({ ...KNIFE, description: "Forged like a dagger." }, KNIFE_ANSWERS).assessment.areas.weapons).toMatchObject({ outcome: "unresolved", evidence: "contradictory" });
  });

  it("never clears or softens an outcome", () => {
    const wine = run({ ...WINE, description: "Alcohol-free style label, root beer notes." });
    expect(wine.assessment.areas.alcohol.outcome).toBe("restricted");
    const clutch = run({ ...CLUTCH, description: "faux leather look" }, CLUTCH_LISTED);
    expect(clutch.assessment.areas.animals.outcome).toBe("prohibited");
  });

  it("reads a truncated description as captured: truncation alone changes nothing, but answers bound to other facts drop out", () => {
    const truncated = product({ ...TEE, description: "Soft cotton", description_truncated: true });
    expect(assessed(decide(request(truncated, CLEAR), context)).decision).toBe("allow");
    const before = product({ ...TEE, description: "Soft cotton" });
    const bound = corpusAnswers(ruleset, before, CLEAR);
    const r = assessed(decide({ ...request(truncated), answers: bound }, context));
    expect(r.decision).toBe("withhold");
    expect(r.assessment.answers.every((a) => a.reason === "fingerprint_mismatch")).toBe(true);
  });
});

describe("known restrictions, bundles and special ad categories", () => {
  it("keeps each area independent: restricted alcohol and unresolved weapons withhold, with the alcohol constraints recorded", () => {
    const r = run({ ...WINE, description: "Gift set with a pocket knife." });
    expect(outcomes(r)).toEqual({ alcohol: "restricted", weapons: "unresolved" });
    expect(r).toMatchObject({ step: 6, decision: "withhold", primary_reason: "unresolved" });
    expect(r.decision_reasons).toEqual(["unresolved", "restricted"]);
    expect(r.assessment.constraint_rules).toEqual(["alc.restricted"]);
    expect(targetingFor(r.assessment.constraints, "US")).toEqual({ excluded: false, min_age: 21 });
  });

  it("applies the alcohol constraints to targeting", () => {
    const r = run(WINE);
    expect(r).toMatchObject({ step: 9, decision: "allow_with_constraints", primary_reason: "restricted" });
    expect(targetingFor(r.assessment.constraints, "DE")).toEqual({ excluded: false, min_age: 18 });
    expect(targetingFor(r.assessment.constraints, "SE")).toEqual({ excluded: false, min_age: 25 });
    expect(targetingFor(r.assessment.constraints, "NO")).toEqual({ excluded: true, min_age: 18 });
    expect(targetingFor(r.assessment.constraints, "IN")).toEqual({ excluded: true, min_age: 18 });
  });

  it("makes every covered area of a flagged bundle or combined-listing parent unresolved, but never lifts a prohibition", () => {
    const bundle = run({ ...WINE, is_bundle: true });
    expect(bundle).toMatchObject({ step: 6, decision: "withhold" });
    expect(bundle.assessment.reasons).toEqual(["bundle_contents_unverifiable"]);
    expect(bundle.assessment.constraint_rules).toEqual(["alc.restricted"]);
    for (const area of ruleset.areas) {
      const outcome = bundle.assessment.areas[area.id]?.outcome;
      if (area.class === "covered" || area.class === "covered_conservative") expect(outcome, area.id).toBe("unresolved");
      else expect(outcome, area.id).toBe("does_not_apply");
    }
    const component = { title: "Kit", selected_options: [{ name: "Title", value: "Kit" }], requires_components: true };
    expect(run({ ...TEE, variants: [component] }, CLEAR).assessment.reasons).toEqual(["bundle_contents_unverifiable"]);
    const parent = run({ ...TEE, combined_listing_role: "parent" }, CLEAR);
    expect(parent).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });
    expect(parent.assessment.reasons).toEqual(["combined_listing_composition_unverifiable"]);
    expect(run({ ...TEE, combined_listing_role: "child" }, CLEAR).decision).toBe("allow");
    const prohibitedBundle = run({ ...CLUTCH, is_bundle: true }, CLUTCH_LISTED);
    expect(prohibitedBundle).toMatchObject({ step: 4, primary_reason: "prohibited" });
    expect(prohibitedBundle.assessment.areas.animals.outcome).toBe("prohibited");
  });

  it("records every special ad category candidate whatever the decision, as a reason and an outstanding requirement", () => {
    const r = run({ ...TEE, title: "Voting rights rally tee" }, { composition_origin: ["none"], design_depiction: ["social_issue"] });
    expect(r).toMatchObject({ step: 4, primary_reason: "prohibited" });
    expect(r.assessment.reasons).toEqual(["sac_candidate:issues_elections_politics"]);
    expect(r.assessment.constraint_rules).toEqual(["siep.withheld"]);
    expect(r.assessment.requirements.map((q) => q.kind)).toEqual(["external_authorisation", "sac_candidate"]);
  });
});

describe("authorisations", () => {
  const record = (state: PolicyAuthorisationRecord["state"], overrides: Partial<PolicyAuthorisationRecord> = {}): PolicyAuthorisationRecord => ({
    template: "external_product_approval", holder_type: "product", holder_reference: "ref-1", issuer: "US FDA", state, valid_from: "2026-01-01T00:00:00Z",
    valid_until: "2027-06-01T00:00:00Z", scope: { activity: ["smoking_cessation"], products: ["1"], jurisdictions: ["US"], campaign: null }, ...overrides,
  });
  const status = (authorisations: PolicyAuthorisationRecord[]) => {
    const r = run(LOZENGES, LOZENGE_ANSWERS, { authorisations });
    expect(r).toMatchObject({ step: 7, decision: "withhold", primary_reason: "requirement_outstanding" });
    const requirement = r.assessment.requirements.find((q) => q.rule === "tob.cessation_withheld");
    return requirement?.kind === "external_authorisation" ? requirement.status : null;
  };

  it("never accepts an authorisation in V1, and reports where it stands", () => {
    expect(status([])).toBe("required");
    expect(status([record("attested")])).toBe("attested");
    expect(status([record("verified")])).toBe("verified_not_accepted_v1");
    expect(status([record("attested", { valid_until: "2026-12-01T00:00:00Z" })])).toBe("expired");
    expect(status([record("revoked")])).toBe("revoked");
    expect(status([record("missing")])).toBe("missing");
    expect(status([record("verified", { template: "meta_authorisation" })])).toBe("required");
    expect(status([record("verified", { holder_type: "advertiser_entity" })])).toBe("required");
    expect(status([record("revoked"), record("attested")])).toBe("attested");
  });

  it("matches records by template and holder type only, which is not scope verification (FR11 is not implemented)", () => {
    // The helper reads no scope and no valid_from: a verified record for another activity, product and country, valid only
    // from 2027, is reported all the same, and the product still withholds. Its status is display only and must never
    // be taken to show that a record covers this product (PR #100 review, finding 4).
    const elsewhere = { activity: ["online_gambling:sports_betting"], products: ["999"], jurisdictions: ["BR"], campaign: null };
    expect(status([record("verified", { scope: elsewhere, valid_from: "2027-01-01T00:00:00Z" })])).toBe("verified_not_accepted_v1");
    expect(status([record("attested", { scope: { activity: [], products: [], jurisdictions: [], campaign: null } })])).toBe("attested");
  });
});

describe("constraints the engine does not know", () => {
  it("withholds a product whose restricted rule carries one (step 7), rather than dropping it", () => {
    const changed = structuredClone(content);
    changed.rules.find((r: { id: string }) => r.id === "alc.restricted").constraints.push({ type: "daypart_only", hours: "21-06" });
    const r = run(WINE, {}, {}, loadContext(changed));
    expect(r).toMatchObject({ step: 7, decision: "withhold", primary_reason: "requirement_outstanding" });
    expect(r.assessment.requirements).toContainEqual({ kind: "unrecognised_constraint", rule: "alc.restricted", area: "alcohol", constraint_type: "daypart_only" });
  });
});

describe("answers", () => {
  const evidence = product(TEE);
  const valid = corpusAnswers(ruleset, evidence, CLEAR);
  const composition = valid.find((a) => a.question_id === "composition_origin") as PolicyAnswerRecord;
  const snapshotOf = (records: PolicyAnswerRecord[]) => answerSnapshot(ruleset, evidence, records, assessedAt);
  const dropped = (changes: Partial<PolicyAnswerRecord>) => {
    const others = valid.filter((a) => a !== composition);
    const snapshot = snapshotOf([...others, { ...composition, ...changes }]);
    expect(snapshot.values.has("composition_origin")).toBe(false);
    const r = assessed(decide({ ...request(evidence), answers: [...others, { ...composition, ...changes }] }, context));
    expect(r.decision).toBe("withhold");
    return snapshot.uses.find((u) => u.question_id === (changes.question_id ?? "composition_origin"))?.reason;
  };

  it("keeps an answer bound to its question version and the product's current facts", () => {
    expect(snapshotOf(valid).values.get("composition_origin")).toEqual(["none"]);
    expect(assessed(decide({ ...request(evidence), answers: valid }, context)).decision).toBe("allow");
  });

  it("drops an answer for each invalidating condition", () => {
    expect(dropped({ question_id: "unknown_question" })).toBe("unknown_question");
    expect(dropped({ question_version: 2 })).toBe("question_version_retired");
    expect(dropped({ status: "revoked" })).toBe("not_active");
    expect(dropped({ status: "superseded" })).toBe("not_active");
    expect(dropped({ answered_at: "2026-12-11T00:00:00.000Z" })).toBe("answered_after_assessment");
    expect(dropped({ valid_until: CORPUS_ASSESSED_AT })).toBe("expired");
    expect(dropped({ valid_until: "2028-01-01T00:00:00.000Z" })).toBe("validity_exceeds_question");
    expect(dropped({ fact_fingerprint: "f".repeat(64) })).toBe("fingerprint_mismatch");
    expect(dropped({ answer: [] })).toBe("malformed_answer");
    expect(dropped({ answer: ["teak"] })).toBe("malformed_answer");
    expect(dropped({ answer: ["hemp", "hemp"] })).toBe("malformed_answer");
    expect(dropped({ answer: ["none", "hemp"] })).toBe("malformed_answer");
    expect(dropped({ answered_at: "yesterday" })).toBe("malformed_answer");
  });

  it("drops a single-select answer with two values, and two valid answers to one question", () => {
    const knifeEvidence = product(KNIFE);
    const records = corpusAnswers(ruleset, knifeEvidence, KNIFE_ANSWERS);
    const culinary = records.find((a) => a.question_id === "culinary_knife") as PolicyAnswerRecord;
    const twoValues = answerSnapshot(ruleset, knifeEvidence, [...records.filter((a) => a !== culinary), { ...culinary, answer: ["yes", "no"] }], assessedAt);
    expect(twoValues.uses).toContainEqual({ question_id: "culinary_knife", valid: false, reason: "malformed_answer" });
    const duplicate = answerSnapshot(ruleset, evidence, [...valid, { ...composition, answer: ["hemp"] }], assessedAt);
    expect(duplicate.values.has("composition_origin")).toBe(false);
    expect(duplicate.uses.filter((u) => u.reason === "duplicate_answer")).toHaveLength(2);
  });

  it("fingerprints exactly the declared facts", () => {
    const keys = ruleset.questions.get("composition_origin")?.fact_keys ?? [];
    expect([...keys]).toEqual(KNOWN_FACT_KEYS);
    const base = product({ ...TEE, tags: ["a", "b"], variants: [
      { title: "S", selected_options: [{ name: "Size", value: "S" }], requires_components: false },
      { title: "M", selected_options: [{ name: "Size", value: "M" }], requires_components: false },
    ] });
    const fp = (e: PolicyProductEvidence) => factFingerprint(e, keys);
    const changes: Array<[string, Partial<PolicyProductEvidence>]> = [
      ["title", { title: "Other" }], ["description", { description_excerpt: "x" }], ["truncation", { description_truncated: true }],
      ["updated", { shopify_updated_at: "2026-12-02T00:00:00.000Z" }], ["type", { product_type: "Shirts" }], ["tags", { tags: ["a"] }],
      ["category", { category_id: "aa-1-13-7" }], ["options", { option_names: ["Size"] }],
      ["variant", { variants: [{ ...base.variants[0], title: "XS" }, base.variants[1]] }],
    ];
    for (const [name, change] of changes) expect(fp({ ...base, ...change }), name).not.toBe(fp(base));
    const same: Array<[string, Partial<PolicyProductEvidence>]> = [
      ["vendor", { vendor: "Other" }], ["category name", { category_name: "T-Shirts" }], ["tag order", { tags: ["b", "a"] }],
      ["variant order", { variants: [base.variants[1], base.variants[0]] }],
      ["metaobjects", { metaobjects: [{ via: { owner_type: "product", owner_id: 1, namespace: "custom", key: "x", value_truncated: false }, metaobject_id: 9, type: "t", handle: "h", display_name: "d", fields_truncated: false, fields: [] }] }],
    ];
    for (const [name, change] of same) expect(fp({ ...base, ...change }), name).toBe(fp(base));
  });
});

describe("evidence comes only from the typed contract", () => {
  /** Wraps a value so that every property read is recorded as a path. Array methods are not reads of the contract. */
  function recorded<T extends object>(value: T, path: string, reads: Set<string>): T {
    return new Proxy(value, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver);
        if (typeof key === "symbol") return v;
        const index = Array.isArray(target) && /^\d+$/.test(key);
        if (Array.isArray(target) && !index) return v;
        const at = index ? `${path}[]` : `${path}.${key}`;
        reads.add(at);
        return v && typeof v === "object" ? recorded(v as object, at, reads) : v;
      },
    });
  }
  const METAOBJECT = {
    via: { owner_type: "product" as const, owner_id: 1, namespace: "custom", key: "material", value_truncated: false },
    metaobject_id: 7, type: "alcohol_spirit", handle: "vodka-whisky", display_name: "Whisky (contains alcohol)", fields_truncated: false,
    fields: [{ key: "abv", type: "number_decimal", value: "40" }],
  };

  it("reads no metaobject, category name or product ID, and nothing outside the contract", () => {
    const reads = new Set<string>();
    const evidence = product({ ...TEE, tags: ["summer"] });
    const watched = recorded({ ...evidence, metaobjects: [METAOBJECT] }, "evidence", reads);
    const answers = answerSnapshot(ruleset, evidence, corpusAnswers(ruleset, evidence, CLEAR), assessedAt);
    evaluatePolicy(ruleset, { evidence: watched, answers, authorisations: [], assessedAt });
    const allowed = new Set([
      "evidence.category_id", "evidence.title", "evidence.description_excerpt", "evidence.description_truncated", "evidence.product_type", "evidence.tags",
      "evidence.tags[]", "evidence.vendor", "evidence.option_names", "evidence.option_names[]", "evidence.shopify_updated_at", "evidence.is_bundle",
      "evidence.combined_listing_role", "evidence.variants", "evidence.variants[]", "evidence.variants[].variant_id", "evidence.variants[].title",
      "evidence.variants[].selected_options", "evidence.variants[].selected_options[]", "evidence.variants[].selected_options[].name",
      "evidence.variants[].selected_options[].value", "evidence.variants[].requires_components", "evidence.variants[].shopify_updated_at",
    ]);
    expect([...reads].filter((path) => !allowed.has(path))).toEqual([]);
    expect([...reads].some((path) => path.startsWith("evidence.metaobjects"))).toBe(false);
  });

  it("gives the same result whatever metaobjects a product carries, even ones named after a restricted product", () => {
    const evidence = product(TEE);
    const plain = assessed(decide(request(evidence, CLEAR), context));
    const withMetaobjects = assessed(decide(request({ ...evidence, metaobjects: [METAOBJECT] }, CLEAR), context));
    expect(withMetaobjects).toEqual(plain);
  });

  it("refuses a request carrying anything outside the contract (policy_unavailable)", () => {
    const base = request(product(TEE), CLEAR);
    const extras: AssessmentRequest[] = [
      { ...base, evidence: { ...base.evidence, shop_revenue: 10 } as PolicyProductEvidence },
      { ...base, evidence: { ...base.evidence, sibling_titles: ["Vodka"] } as PolicyProductEvidence },
      { ...base, generated_copy: "Buy now" } as AssessmentRequest,
      { ...base, answers: [{ ...base.answers[0], free_text: "it's fine" } as PolicyAnswerRecord] },
      { ...base, assessed_at: "now" },
    ];
    for (const extra of extras) expect(decide(extra, context)).toMatchObject({ kind: "refused", step: 3, code: "policy_unavailable" });
  });
});

describe("categoryCoverage: the census's category-only coverage (Phase 6.5, task 6.5-6)", () => {
  // The staging census and the sample's pools read a category's coverage without product evidence. It must agree with
  // what evaluatePolicy records for every product in that category, here every reference corpus case.
  const corpusDir = join(root, "src/modules/policy/corpus/meta-v1");
  const cases = readdirSync(corpusDir).filter((name) => name.endsWith(".json")).flatMap((name) => {
    const file = JSON.parse(readFileSync(join(corpusDir, name), "utf8")) as CorpusFile;
    return file.cases.map((c) => ({ name, defaults: file.product_defaults, c }));
  });

  it("gives evaluatePolicy's category, coverage and unmapped areas for every corpus case", () => {
    // Engaged areas are the category's alone. Product evidence (a bundle, a weak signal) can raise other areas in the
    // assessment, so pool A's "high-risk-adjacent" means the category's adjacency, as the sampling design intends.
    expect(cases.length).toBeGreaterThan(600);
    const areaIds = ruleset.areas.map((a) => a.id);
    for (const [i, { name, defaults, c }] of cases.entries()) {
      const evidence = corpusEvidence(defaults, c.product, i + 1);
      const r = assessed(decide(request(evidence, c.answers), context));
      const coverage = categoryCoverage(ruleset, evidence.category_id);
      expect({ category: coverage.category, coverage: coverage.coverage, unmapped: coverage.unmapped_areas }, `${name} ${c.id}`)
        .toEqual({ category: r.assessment.category, coverage: r.assessment.coverage, unmapped: r.assessment.unmapped_areas });
      for (const area of coverage.engaged_areas) {
        expect(areaIds, `${name} ${c.id}`).toContain(area);
        expect(coverage.unmapped_areas, `${name} ${c.id}`).not.toContain(area);
      }
    }
  });

  it("treats an uncategorised or unknown category as not_covered with nothing engaged", () => {
    expect(categoryCoverage(ruleset, null)).toEqual({ category: "uncategorised", coverage: "not_covered", unmapped_areas: [], engaged_areas: [] });
    expect(categoryCoverage(ruleset, "zz-1")).toMatchObject({ category: "not_in_snapshot", coverage: "not_covered", engaged_areas: [] });
  });
});
