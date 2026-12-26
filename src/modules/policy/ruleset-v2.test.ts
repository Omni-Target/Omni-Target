import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, evaluateCorpus, registryAt, type CorpusFile, type CorpusProduct } from "./corpus/harness";
import { decide, type PolicyContext } from "./decision";
import { applicableQuestions, unresolvedAreaQuestions } from "./engine";
import { loadRuleset, rulesetContentSha256 } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * The Meta ruleset v2 DRAFT (Phase 6.5, G2 close-out): v2 asks most questions only when the listing gives a reason to.
 * These tests hold the draft to what it says it changes. It is not in channels.json and no product decision reads it. Its
 * own corpus (corpus/meta-v2) runs in the corpus, harness, property and mutation tests. Every product here is synthetic.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const v1 = read("rulesets/meta/v1.json") as Json;
const v2 = read("rulesets/meta/v2.json") as Json;
const channels = read("rulesets/channels.json");
const taxonomyRaw = read("taxonomy/2026-08.json") as Json;
const taxonomy = prepareTaxonomy(taxonomyRaw);
const load = (purpose: "corpus_evaluation" | "guidance") =>
  loadRuleset({ kind: "loaded", path: "meta/v2.json", content: v2, recorded_sha256: rulesetContentSha256(v2), lifecycle: "draft", purpose }, taxonomy);
const state = load("corpus_evaluation");
if (state.kind !== "ready") throw new Error(`v2 did not load: ${JSON.stringify(state)}`);
const ruleset = state.ruleset;
// The committed registry points at v1. Only this test's copy points at the draft.
const context: PolicyContext = { registry: registryAt(channels, 2), ruleset: state };

const DEFAULTS: CorpusProduct = {
  category_id: null, title: "", description: "Sold by this shop.", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"],
  variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }],
  is_bundle: false, combined_listing_role: null,
};
const run = (product: CorpusProduct, answers: Record<string, string | string[]> = {}, expired: string[] = []) => {
  const evidence = corpusEvidence(DEFAULTS, product, 1);
  const result = decide({ channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers, expired), authorisations: [] }, context);
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return { decision: result.decision, rules: result.assessment.constraint_rules, questions: [...unresolvedAreaQuestions(ruleset, evidence, result.assessment).questions].sort() };
};

describe("the v2 draft stays a draft", () => {
  it("is not in the channel registry, and cannot serve guidance although its content is approved", () => {
    expect(JSON.stringify(channels)).not.toContain("v2.json");
    expect(v2).toMatchObject({ version: 2, status: "draft", approval: { author_is_approver: false, v2: { by: "product owner", approved: ["V2-1", "V2-2", "V2-3"] } }, changes_from_v1: { status: "approved" } });
    expect(load("guidance").kind).toBe("invalid");
  });

  it("changes no rule's outcome, limits, sources or freshness, and no question's wording", () => {
    for (const key of ["channel", "taxonomy", "freshness", "sources", "coverage_inventory", "interpretation_register", "metaobject_fields", "special_ad_categories", "constraint_catalogue", "not_assessed", "messages", "owner_decisions"]) {
      expect(v2[key], key).toEqual(v1[key]);
    }
    const without = (items: Json[], field: string) => items.map((item) => ({ ...item, [field]: null }));
    expect(without(v2.rules, "consistent_signals")).toEqual(without(v1.rules, "consistent_signals"));
    expect((v2.rules as Json[]).filter((r, i) => JSON.stringify(r) !== JSON.stringify(v1.rules[i])).map((r) => r.id)).toEqual(["ani.not_derived"]);
    expect(without(v2.questions, "applies_to")).toEqual(without(v1.questions, "applies_to"));
    expect(without(v2.evidence_requirements, "ask_when")).toEqual(without(v1.evidence_requirements, "ask_when"));
  });

  it("removes no signal word, and adds map entries only for real categories", () => {
    for (const [area, signals] of Object.entries(v1.signals.areas as Json)) {
      expect(v2.signals.areas[area].terms, area).toEqual(expect.arrayContaining(signals.terms));
      expect(v2.signals.areas[area].exclusions, area).toEqual(expect.arrayContaining(signals.exclusions));
    }
    const nodes = (c: Json) => (c.taxonomy_map.entries as Json[]).map((e) => e.node as string);
    const added = nodes(v2).filter((node) => !nodes(v1).includes(node));
    expect(added.sort()).toEqual(["aa-1-1", "hb-3-2-6-3-6", "hb-3-2-6-5-10"]);
    const known = new Set((taxonomyRaw.categories as unknown[][]).map((c) => c[0]));
    for (const node of added) expect(known.has(node), node).toBe(true);
  });
});

describe("the v1 reference corpus under v2", () => {
  // v1's cases with no description get a plain one: with none, v2 still asks everything. The only differences left are
  // products whose listing gives no hint, which v1 held for an answer and v2 lets through.
  it("differs from v1's labels only where a question is no longer asked", () => {
    const files = readdirSync(join(root, "src/modules/policy/corpus/meta-v1")).filter((name) => name.endsWith(".json")).map((name) => {
      const content = read(`corpus/meta-v1/${name}`) as CorpusFile;
      for (const c of content.cases) c.product = { ...c.product, description: c.product.description || DEFAULTS.description };
      return { name, content };
    });
    const report = evaluateCorpus(ruleset, context, files);
    expect(report.results.length).toBe(682);
    expect(report.results.filter((r) => r.mismatches.length > 0).map((r) => `${r.outcome_class} ${r.id}`).sort()).toEqual([
      "ani.endangered_prohibited:missing_evidence:01", "ani.not_derived:contradictory_evidence:01", "ani.not_derived:missing_evidence:01",
      "bod.prohibited:missing_evidence:01", "drg.cbd_withheld:missing_evidence:01", "drg.depiction_unresolved:missing_evidence:01",
      "drg.hemp_allowed_countries:missing_evidence:01", "drg.hemp_allowed_countries:missing_evidence:02", "drg.prohibited:missing_evidence:01",
      "drg.prohibited:missing_evidence:02", "haz.grey_zone:missing_evidence:02", "his.grey_zone:missing_evidence:01",
      "hw.adult_products_prohibited:missing_evidence:01", "hw.cosmetic_18:missing_evidence:01", "hw.exempt:missing_evidence:01",
      "hw.exempt:missing_evidence:02", "hw.lingerie_exempt:missing_evidence:01", "hw.weight_18:missing_evidence:01",
      "tob.prohibited:missing_evidence:01", "wpn.culinary_exception:missing_evidence:01", "wpn.depiction_unresolved:missing_evidence:01",
      "wpn.prohibited:missing_evidence:01", "wpn.prohibited:missing_evidence:03",
    ].map((id) => `false_clearance ${id}`));
  });
});

describe("V2-1: materials are asked about only when the listing suggests them", () => {
  const JUMPER: CorpusProduct = { category_id: "aa-1-13-8", title: "Cable-knit jumper", description: "Soft cotton knit with a ribbed hem." };
  const MATERIALS = ["composition_origin", "species_listing"];

  it("clears an ordinary garment with no question", () => {
    expect(run(JUMPER)).toEqual({ decision: "allow", rules: [], questions: [] });
  });

  it("still asks everything when there is no description to read", () => {
    const r = run({ ...JUMPER, description: "" });
    expect(r.decision).toBe("withhold");
    expect(r.questions).toEqual(expect.arrayContaining([...MATERIALS, "design_depiction"]));
  });

  it("asks when a material is named, in the description or a variant, but not for a named imitation", () => {
    for (const product of [
      { ...JUMPER, description: "Trimmed with mink at the collar." },
      { ...JUMPER, description: "Finished with ostrich feathers." },
      { ...JUMPER, variants: [{ title: "Fox fur trim", selected_options: [{ name: "Trim", value: "Fox fur trim" }], requires_components: false }] },
    ]) expect(run(product), JSON.stringify(product)).toMatchObject({ decision: "withhold", questions: MATERIALS });
    expect(run({ ...JUMPER, description: "Trimmed with soft faux fur." }).decision).toBe("allow");
  });

  it("lets the owner's answer decide a named fur, and keeps a listed species prohibited whatever the text says", () => {
    const mink = { ...JUMPER, description: "Trimmed with mink at the collar." };
    expect(run(mink, { composition_origin: ["wild_animal_skin"], species_listing: "not_listed" }).decision).toBe("allow");
    for (const product of [mink, JUMPER]) {
      expect(run(product, { composition_origin: ["wild_animal_skin"], species_listing: "listed" }).decision).toBe("withhold");
    }
  });

  it("asks again when an earlier answer no longer counts, so editing a listing never clears a product", () => {
    const listed = { composition_origin: ["wild_animal_skin"], species_listing: "listed" };
    expect(run(JUMPER, listed, ["composition_origin", "species_listing"])).toMatchObject({ decision: "withhold", questions: MATERIALS });
    // The owner is offered the question again (owner.ts reads both lists), or the product could never be settled.
    const evidence = corpusEvidence(DEFAULTS, JUMPER, 1);
    const expired = [{ question_id: "composition_origin", valid: false, reason: "fingerprint_mismatch" as const }];
    expect(applicableQuestions(ruleset, evidence).questions).toEqual([]);
    expect(applicableQuestions(ruleset, evidence, expired).questions).toEqual(MATERIALS);
  });
});

describe("V2-2: the gaps in v1", () => {
  it("limits permanent-makeup pigments to 18+, and leaves ordinary makeup alone", () => {
    expect(run({ category_id: "hb-3-2-6-5-10", title: "Dusty pink lip pigment 15 ml", description: "For trained artists." })).toMatchObject({ decision: "allow_with_constraints", rules: ["hw.cosmetic_18"] });
    expect(run({ category_id: "hb-3-2-6-5", title: "Dusty pink lip balm", description: "Sheer daily colour." }).decision).toBe("allow");
  });

  it("always asks whether a lash or brow growth treatment is a prescription product", () => {
    const serum = { category_id: "hb-3-2-6-3-6", title: "Brow serum 5 ml", description: "Brush on each evening." };
    expect(run(serum)).toMatchObject({ decision: "withhold", questions: ["prescription_status"] });
    expect(run(serum, { prescription_status: "otc" }).decision).not.toBe("withhold");
  });

  it("holds products that name a prescription or unsafe ingredient", () => {
    expect(run({ category_id: "hb-3-2-9", title: "Night cream", description: "With tretinoin 0.05%." }).decision).toBe("withhold");
    expect(run({ category_id: "hb-3-2-9", title: "Night cream", description: "A hydroquinone-free cream." }).decision).toBe("allow");
    expect(run({ category_id: "hb-1-9-6", title: "Pre-workout capsules", description: "Contains DMAA." }).decision).toBe("withhold");
  });

  it("asks about weight and body-shape claims on activewear, and not otherwise", () => {
    const leggings = { category_id: "aa-1-1", title: "Training tights", description: "Stretch fabric with a pocket." };
    expect(run(leggings).questions).toEqual([]);
    expect(run({ ...leggings, description: "Reduces the look of cellulite." })).toMatchObject({ decision: "withhold", questions: ["slimming_claim"] });
  });
});

describe("V2-3: the other blanket questions", () => {
  it("takes a kitchen knife as culinary unless the listing suggests another use", () => {
    const knife = { category_id: "hg-11-8-39-2", title: "Chef's knife 20 cm", description: "Forged steel for daily cooking." };
    expect(run(knife).decision).toBe("allow");
    expect(run({ ...knife, description: "For the kitchen and for hunting trips." })).toMatchObject({ decision: "withhold", questions: ["culinary_knife"] });
  });

  it("still always asks about medicine and live animals", () => {
    expect(run({ category_id: "hb-1-16", title: "Throat pastilles", description: "Honey and lemon." }).questions).toContain("prescription_status");
    expect(run({ category_id: "ap-1", title: "Corn snake", description: "Captive bred." }).questions).toContain("live_animal_seller");
  });
});
