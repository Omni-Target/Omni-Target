import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { registryAt } from "./corpus/harness";
import { decide } from "./decision";
import { loadRuleset, RULE_BASES, rulesetContentSha256, type RulesetSource } from "./ruleset";
import { prepareTaxonomy, taxonomySnapshotSha256 } from "./taxonomy";

/**
 * Phase 6.5, task 2: loading a ruleset (decision step 3). A ruleset the engine cannot apply faithfully is
 * policy_ruleset_invalid, never "no rules": a hash mismatch, an unknown schema, a ruleset that is not active and
 * approved (for guidance), a taxonomy that does not match, or a broken cross-reference.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const content = read("rulesets/meta/v1.json") as Json;
const taxonomyRaw = read("taxonomy/2026-08.json") as Json;
const taxonomy = prepareTaxonomy(taxonomyRaw);

const source = (c: unknown = content, overrides: Partial<Extract<RulesetSource, { kind: "loaded" }>> = {}): RulesetSource => ({
  kind: "loaded", path: "meta/v1.json", content: c, recorded_sha256: rulesetContentSha256(c), lifecycle: "draft", purpose: "corpus_evaluation", ...overrides,
});
/** A changed copy, re-hashed: as if a changed ruleset had been recorded. */
const changed = (mutate: (c: Json) => void) => {
  const copy = structuredClone(content);
  mutate(copy);
  return loadRuleset(source(copy), taxonomy);
};
const problems = (state: ReturnType<typeof loadRuleset>) => (state.kind === "invalid" ? state.problems.join("\n") : `not invalid: ${state.kind}`);

describe("loading the Meta ruleset", () => {
  it("loads meta v1 for corpus evaluation, with its hash, taxonomy and earliest freshness limits", () => {
    const state = loadRuleset(source(), taxonomy);
    expect(state.kind).toBe("ready");
    if (state.kind !== "ready") return;
    const ruleset = state.ruleset;
    expect(ruleset).toMatchObject({ channel: "meta", version: 1, schema_version: 1, path: "meta/v1.json", lifecycle: "draft", purpose: "corpus_evaluation" });
    expect(ruleset.sha256).toBe(rulesetContentSha256(content));
    expect(ruleset.taxonomy.sha256).toBe(content.taxonomy.snapshot_sha256);
    expect(ruleset.areas).toHaveLength(19);
    expect(ruleset.rules.size).toBe(51);
    expect(ruleset.questions.size).toBe(20);
    expect(ruleset.requirements.size).toBe(21);
    expect(ruleset.map.size).toBe(120);
    expect(ruleset.freshness).toEqual({ review_warning_at: content.freshness.source_review_warning_at, hard_limit_at: content.freshness.source_hard_limit_at });
    expect(ruleset.not_assessed).toEqual(content.not_assessed);
  });

  it("passes a missing or unavailable ruleset through as itself", () => {
    expect(loadRuleset({ kind: "missing" }, taxonomy)).toEqual({ kind: "missing" });
    expect(loadRuleset({ kind: "unavailable", detail: "timeout" }, taxonomy)).toEqual({ kind: "unavailable", detail: "timeout" });
  });

  it("serves guidance only from an active ruleset that its author did not approve", () => {
    for (const lifecycle of ["draft", "approved", "retired"] as const) {
      expect(problems(loadRuleset(source(content, { lifecycle, purpose: "guidance" }), taxonomy))).toMatch(/guidance needs an active ruleset/);
    }
    expect(loadRuleset(source(content, { lifecycle: "active", purpose: "guidance" }), taxonomy).kind).toBe("ready");
    const selfApproved = structuredClone(content);
    selfApproved.approval.author_is_approver = true;
    expect(problems(loadRuleset(source(selfApproved, { lifecycle: "active", purpose: "guidance" }), taxonomy))).toMatch(/not approved/);
  });

  it("refuses content that is not the recorded content", () => {
    const edited = structuredClone(content);
    edited.rules[0].constraints[0].age = 16;
    expect(problems(loadRuleset(source(edited, { recorded_sha256: rulesetContentSha256(content) }), taxonomy))).toMatch(/does not match the recorded hash/);
    expect(problems(loadRuleset(source(content, { recorded_sha256: "0".repeat(64) }), taxonomy))).toMatch(/does not match the recorded hash/);
  });

  it("refuses an unknown schema version and unloadable content", () => {
    expect(problems(changed((c) => { c.schema_version = 2; }))).toMatch(/schema_version/);
    expect(problems(loadRuleset(source(null), taxonomy))).toMatch(/schema/);
    const unloadable: RulesetSource = { kind: "loaded", path: "meta/v1.json", content: new Map(), recorded_sha256: "x", lifecycle: "draft", purpose: "corpus_evaluation" };
    expect(problems(loadRuleset(unloadable, taxonomy))).toMatch(/unloadable/);
  });

  it("refuses a taxonomy that does not load, is another release, or does not hash to the recorded value", () => {
    expect(problems(loadRuleset(source(), prepareTaxonomy({ ...taxonomyRaw, category_count: 1 })))).toMatch(/taxonomy/);
    const altered = structuredClone(taxonomyRaw);
    altered.categories[0][3] = true;
    expect(problems(loadRuleset(source(), prepareTaxonomy(altered)))).toMatch(/snapshot SHA-256 does not match/);
    const otherRelease = { ...structuredClone(taxonomyRaw), release: "2026-11" };
    expect(problems(loadRuleset(source(), prepareTaxonomy(otherRelease)))).toMatch(/release 2026-11, ruleset pins 2026-08/);
    expect(taxonomySnapshotSha256(otherRelease)).not.toBe(content.taxonomy.snapshot_sha256);
  });

  it("refuses every broken cross-reference", () => {
    const entry = (c: Json, node: string) => c.taxonomy_map.entries.find((e: Json) => e.node === node);
    const requirement = (c: Json, id: string) => c.evidence_requirements.find((r: Json) => r.id === id);
    const cases: Array<[string, (c: Json) => void, RegExp]> = [
      ["map node outside the taxonomy", (c) => { c.taxonomy_map.entries[0].node = "zz-1"; }, /not in taxonomy 2026-08/],
      ["unknown map area", (c) => { entry(c, "aa").areas.gaming = { excluded: "x" }; }, /unknown area gaming/],
      ["unknown match rule", (c) => { entry(c, "aa").areas.alcohol = { match: "alc.unknown" }; }, /unknown rule alc.unknown/],
      ["match rule of another area", (c) => { entry(c, "aa").areas.alcohol = { match: "tob.prohibited" }; }, /belongs to tobacco/],
      ["unknown requirement", (c) => { entry(c, "aa").areas.alcohol = { requirements: ["REQ-unknown"] }; }, /unknown requirement REQ-unknown/],
      ["requirement without an outcome for the area", (c) => { entry(c, "aa").areas.alcohol = { requirements: ["REQ-composition"] }; }, /has no outcome for the area/],
      ["unknown grey-zone entry", (c) => { entry(c, "aa").areas.hazardous_goods = { grey_zone: "REG-unknown" }; }, /unknown register entry REG-unknown/],
      ["grey zone of another area", (c) => { entry(c, "aa").areas.hazardous_goods = { grey_zone: "REG-historical" }; }, /belongs to historical_artifacts/],
      ["unknown resolution component", (c) => { entry(c, "aa").areas.dating = { allowed: "x" }; }, /dating/],
      ["empty resolution", (c) => { entry(c, "aa").areas.dating = {}; }, /empty resolution/],
      ["rule in an unknown area", (c) => { c.rules[0].area = "gaming"; }, /unknown area gaming/],
      ["rule with an unknown register entry", (c) => { c.rules[0].register = "REG-unknown"; }, /unknown register entry REG-unknown/],
      ["malformed known constraint", (c) => { c.rules[0].constraints[0] = { type: "min_age", scope: "global" }; }, /malformed min_age/],
      ["malformed special ad category", (c) => { c.rules.find((r: Json) => r.id === "sac.housing").constraints[0].reason = "housing"; }, /malformed sac_candidate/],
      ["unknown question", (c) => { requirement(c, "REQ-design").questions.push("q.unknown"); }, /unknown question q.unknown/],
      ["unknown option", (c) => { requirement(c, "REQ-design").outcomes[0].when.design_depiction.push("maybe"); }, /has no option maybe/],
      ["condition on a question not asked", (c) => { requirement(c, "REQ-design").outcomes[0].when.alcohol_content = ["alcoholic"]; }, /does not ask/],
      ["outcome entry with rule and outcome", (c) => { requirement(c, "REQ-design").outcomes[0].outcome = "unresolved"; }, /exactly one of rule and outcome/],
      ["outcome entry rule of another area", (c) => { requirement(c, "REQ-design").outcomes[0].rule = "tob.prohibited"; }, /belongs to tobacco/],
      ["unsupported missing semantics", (c) => { requirement(c, "REQ-design").missing = "does_not_apply"; }, /missing/],
      ["fact key outside the typed contract", (c) => { c.questions[0].fact_keys.push("package:shop.total_sales"); }, /outside the typed contract/],
      ["duplicate option", (c) => { c.questions[0].answer.options.push({ value: "none", label: "again" }); }, /duplicate option values/],
      ["duplicate rule", (c) => { c.rules.push(structuredClone(c.rules[0])); }, /duplicate rule/],
      ["signals for an unknown area", (c) => { c.signals.areas.gaming = { terms: ["slot"], exclusions: [] }; }, /signals: unknown area gaming/],
      ["missing freshness", (c) => { delete c.freshness.source_hard_limit_at; }, /source_hard_limit_at/],
    ];
    for (const [name, mutate, pattern] of cases) expect(problems(changed(mutate)), name).toMatch(pattern);
  });

  it("keeps a constraint of a type it does not know (the engine withholds its product)", () => {
    expect(changed((c) => { c.rules.find((r: Json) => r.id === "alc.restricted").constraints.push({ type: "daypart_only", hours: "21-06" }); }).kind).toBe("ready");
  });
});

// Task 6.5-4: the assessment service measures the sources' freshness from the recorded oldest source review (0067's
// policy_ruleset_oldest_source_review), so a no-change review restores freshness without changing content (P6).
describe("freshness measured from the oldest source review", () => {
  const DAY = 86_400_000;
  const at = (oldest: string, c: unknown = content) => {
    const state = loadRuleset(source(c, { oldest_source_review_at: oldest }), taxonomy);
    if (state.kind !== "ready") throw new Error(problems(state));
    return state.ruleset.freshness;
  };

  it("keeps the content's source dates when no review time is given", () => {
    expect(loadRuleset(source(), taxonomy)).toMatchObject({ ruleset: { freshness: { review_warning_at: content.freshness.source_review_warning_at, hard_limit_at: content.freshness.source_hard_limit_at } } });
  });

  it("measures 60 days to the warning and 90 to the hard limit from the oldest review", () => {
    expect(at(content.freshness.oldest_source_retrieved_at)).toEqual({
      review_warning_at: content.freshness.source_review_warning_at, hard_limit_at: content.freshness.source_hard_limit_at,
    });
    const earlier = "2026-11-01T00:00:00.000Z";
    expect(at(earlier)).toEqual({ review_warning_at: new Date(Date.parse(earlier) + 60 * DAY).toISOString(), hard_limit_at: new Date(Date.parse(earlier) + 90 * DAY).toISOString() });
  });

  it("restores the sources' freshness after a later review, while the register's own dates still apply", () => {
    const later = "2027-01-20T00:00:00.000Z";
    expect(at(later)).toEqual({
      review_warning_at: new Date(`${content.freshness.register_next_review}T00:00:00.000Z`).toISOString(),
      hard_limit_at: new Date(`${content.freshness.register_hard_limit}T00:00:00.000Z`).toISOString(),
    });
  });

  it("refuses a review time that is not a time, or content without the day counts", () => {
    expect(problems(loadRuleset(source(content, { oldest_source_review_at: "yesterday" }), taxonomy))).toMatch(/oldest source review is not a time/);
    const noDays = structuredClone(content);
    delete noDays.freshness.hard_limit_days;
    expect(problems(loadRuleset(source(noDays, { oldest_source_review_at: "2026-12-07T00:00:00.000Z" }), taxonomy))).toMatch(/review_warning_days and hard_limit_days/);
    expect(loadRuleset(source(noDays), taxonomy).kind).toBe("ready");
  });
});

describe("requirements_when_signalled (ruleset v2)", () => {
  const withRequirement = (id: string, askWhen?: Json) => changed((c) => {
    const entry = (c.taxonomy_map.entries as Json[]).find((e) => e.node === "aa");
    entry!.areas.animals = { requirements_when_signalled: [id] };
    if (askWhen) (c.evidence_requirements as Json[]).find((r) => r.id === id)!.ask_when = askWhen;
  });

  it("accepts a requirement that has its own ask_when words, and is empty throughout v1", () => {
    expect(withRequirement("REQ-composition", { words: ["fur"], except: ["faux fur"] }).kind).toBe("ready");
    const state = loadRuleset(source(), taxonomy);
    if (state.kind !== "ready") throw new Error("v1 did not load");
    expect(state.ruleset.ask_words).toEqual([]);
    for (const areas of state.ruleset.map.values()) for (const resolution of areas.values()) expect(resolution.requirements_when_signalled).toEqual([]);
  });

  it("refuses a requirement with no ask_when words, an unknown one, or one with no outcome for the area", () => {
    expect(problems(withRequirement("REQ-composition"))).toMatch(/REQ-composition has no ask_when words/);
    expect(problems(withRequirement("REQ-composition", { words: [], except: [] }))).toMatch(/schema: .*ask_when/);
    expect(problems(withRequirement("REQ-unknown"))).toMatch(/unknown requirement REQ-unknown/);
    expect(problems(withRequirement("REQ-protein", { words: ["bulking"], except: [] }))).toMatch(/REQ-protein/);
  });
});

// The re-hash test clones, hashes and loads 204 rulesets: about 2 s alone, several times that on a busy CI runner, so the
// default 5 s per test is too tight (it timed out on CI run 48813028086).
describe("FR24: every rule is sourced", { timeout: 60_000 }, () => {
  // A registry that names v1, so that a refusal below is the ruleset's own fault and not a mismatch with the committed v3.
  const registry = registryAt(read("rulesets/channels.json"), 1);
  const product = {
    product_id: 1, category_id: "aa-1-13-8", category_name: null, title: "Plain cotton crew-neck tee", description_excerpt: "", description_truncated: false,
    product_type: "", tags: [], vendor: "", option_names: ["Title"], shopify_updated_at: "2026-12-01T00:00:00.000Z", is_bundle: false,
    combined_listing_role: null, variants: [], metaobjects: [],
  };
  /** A changed copy recorded under its own hash (a re-approved version), run through the decision procedure. */
  const decideWith = (mutate: (c: Json) => void) => {
    const copy = structuredClone(content);
    mutate(copy);
    const state = loadRuleset(source(copy), taxonomy);
    return { state, result: decide({ channel: "meta", assessed_at: "2026-12-10T00:00:00.000Z", evidence: product, answers: [], authorisations: [] }, { registry, ruleset: state }) };
  };

  it("records a requirement ID, https source URL, retrieval time and basis for every rule of meta v1", () => {
    expect(content.rules).toHaveLength(51);
    for (const rule of content.rules as Json[]) expect(RULE_BASES, rule.id).toContain(rule.basis);
    expect(loadRuleset(source(), taxonomy).kind).toBe("ready");
  });

  it("refuses the ruleset (policy_ruleset_invalid) when any rule lacks any of the four, re-hashed", () => {
    let refused = 0;
    for (const [index, rule] of (content.rules as Json[]).entries()) {
      for (const field of ["requirement_id", "url", "retrieved_at", "basis"]) {
        const { state, result } = decideWith((c) => { delete c.rules[index][field]; });
        expect(problems(state), `${rule.id} without ${field}`).toContain(`schema: rules.${index}.${field}`);
        expect(result, `${rule.id} without ${field}`).toMatchObject({ kind: "refused", step: 3, code: "policy_ruleset_invalid" });
        refused++;
      }
    }
    expect(refused).toBe(51 * 4);
  });

  it("refuses an empty, malformed or unknown value for each of them", () => {
    const at = (content.rules as Json[]).findIndex((r) => r.id === "alc.restricted");
    const cases: Array<[string, unknown]> = [
      ["requirement_id", ""], ["requirement_id", null],
      ["url", ""], ["url", "not a url"], ["url", "http://transparency.meta.com/policies/ad-standards/"], ["url", "ftp://example.com/policy"],
      ["retrieved_at", ""], ["retrieved_at", "2026-12-07"], ["retrieved_at", "yesterday"], ["retrieved_at", "2026-13-45T00:00:00Z"],
      ["basis", ""], ["basis", "guess"], ["basis", "Verified"], ["basis", "V1 restriction"],
    ];
    for (const [field, value] of cases) {
      const { state, result } = decideWith((c) => { c.rules[at][field] = value; });
      expect(problems(state), `${field} = ${JSON.stringify(value)}`).toContain(`schema: rules.${at}.${field}`);
      expect(result, `${field} = ${JSON.stringify(value)}`).toMatchObject({ kind: "refused", step: 3, code: "policy_ruleset_invalid" });
    }
  });
});
