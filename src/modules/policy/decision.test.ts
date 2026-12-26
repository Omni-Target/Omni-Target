import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { deepFreeze } from "@/modules/briefs/evidence-package/canonical";
import type { AssessmentRequest, PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, type CorpusProduct } from "./corpus/harness";
import { decide, freshnessAt, selectStep, type PolicyContext, type PolicyResult, type StepConditions } from "./decision";
import { prepareRegistry } from "./registry";
import { loadRuleset, rulesetContentSha256, type PreparedRuleset, type RulesetState } from "./ruleset";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 2: the decision procedure. Steps 1 to 3 are tested on the registry and ruleset states; steps 4 to 10
 * on every combination of their conditions and on real products; the stale ruleset and the time state on the
 * ruleset's own freshness dates.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
const content = read("rulesets/meta/v1.json") as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
// The committed registry names v3. These tests run v1's file, so their copy of the registry names v1.
const committedRegistry = read("rulesets/channels.json") as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const registryRaw = { ...committedRegistry, channels: committedRegistry.channels.map((c: { channel: string }) => (c.channel === "meta" ? { ...c, ruleset: "meta/v1.json" } : c)) };
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
const registry = prepareRegistry(registryRaw);
const state = loadRuleset({ kind: "loaded", path: "meta/v1.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
if (state.kind !== "ready") throw new Error("ruleset did not load");
const ruleset = state.ruleset;
const context: PolicyContext = { registry, ruleset: state };

const DEFAULTS: CorpusProduct = {
  category_id: null, title: "", description: "", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"],
  variants: [{ title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false }],
  is_bundle: false, combined_listing_role: null,
};
const product = (p: CorpusProduct): PolicyProductEvidence => corpusEvidence(DEFAULTS, p, 1);
const request = (p: CorpusProduct, answers: Record<string, string | string[]> = {}, overrides: Partial<AssessmentRequest> = {}): AssessmentRequest => {
  const evidence = product(p);
  return { channel: "meta", assessed_at: CORPUS_ASSESSED_AT, evidence, answers: corpusAnswers(ruleset, evidence, answers), authorisations: [], ...overrides };
};
const assessed = (result: PolicyResult) => {
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
};

const TEE = { category_id: "aa-1-13-8", title: "Plain cotton crew-neck tee" };
const CLEAR = { composition_origin: ["none"], design_depiction: ["none"] };
const WINE = { category_id: "fb-1-1-7", title: "Tempranillo red wine 750 ml" };
const CLUTCH = { category_id: "aa-5-4-5", title: "Python-skin evening clutch" };
const CLUTCH_LISTED = { composition_origin: ["wild_animal_skin"], design_depiction: ["none"], species_listing: "listed" };
const RX = { category_id: "hb-1-16-1", title: "Prescription antihistamine nasal spray" };
const RX_ANSWERS = { composition_origin: ["none"], prescription_status: "prescription_only", cannabinoid_content: "none" };
const COFFEE = { category_id: "fb-1-3", title: "Single-origin coffee beans 250 g" };

const HARD_LIMIT = ruleset.freshness.hard_limit_at;
const WARNING = ruleset.freshness.review_warning_at;
const justBefore = (iso: string) => new Date(Date.parse(iso) - 1).toISOString();

describe("steps 1 and 2: the channel registry", () => {
  it("refuses a channel the registry does not list, and records nothing", () => {
    for (const channel of ["snapchat", "Meta", "META", "", " meta", "constructor", "__proto__", "unknown"]) {
      expect(decide(request(TEE, CLEAR, { channel }), context), channel).toEqual({ kind: "refused", step: 1, channel, code: "policy_channel_unknown", problems: [] });
    }
  });

  it("labels unsupported channels not_assessed without running the engine, whatever the ruleset", () => {
    for (const channel of ["google", "tiktok", "pinterest"]) {
      const states: RulesetState[] = [state, { kind: "missing" }, { kind: "invalid", problems: ["x"] }];
      for (const ruleset of states) {
        const malformed = { channel, assessed_at: "not a time", evidence: null } as unknown as AssessmentRequest;
        expect(decide(malformed, { registry, ruleset })).toEqual({ kind: "not_assessed", step: 2, channel, decision: "not_assessed", registry_sha256: expect.any(String) });
      }
    }
  });

  it("gives no policy decision for a channel that is not advertising", () => {
    for (const channel of ["email", "direct", "referral", "in_person", "shop_app", "other_social"]) {
      expect(decide(request(TEE, CLEAR, { channel }), context)).toMatchObject({ kind: "no_policy_decision", channel, mode: "not_advertising" });
    }
  });

  it("refuses everything with policy_unavailable when the registry itself is invalid", () => {
    const broken = prepareRegistry({ ...registryRaw, unknown: { mode: "allowed" } });
    expect(broken.ok).toBe(false);
    for (const channel of ["meta", "google", "email"]) expect(decide(request(TEE, CLEAR, { channel }), { registry: broken, ruleset: state })).toMatchObject({ kind: "refused", step: 1, code: "policy_unavailable" });
    expect(prepareRegistry({ ...registryRaw, channels: [...registryRaw.channels, registryRaw.channels[0]] }).ok).toBe(false);
    expect(prepareRegistry({ ...registryRaw, channels: [{ channel: "meta", mode: "required" }] }).ok).toBe(false);
  });

  it("hashes the registry into every decision", () => {
    if (!registry.ok) throw new Error("registry did not load");
    expect(assessed(decide(request(TEE, CLEAR), context)).registry_sha256).toBe(registry.registry.sha256);
    expect(registry.registry.sha256).toBe(rulesetContentSha256(registryRaw));
  });
});

describe("step 3: the required ruleset", () => {
  it("refuses a missing, invalid or unavailable ruleset with its own code, never not_assessed", () => {
    expect(decide(request(TEE, CLEAR), { registry, ruleset: { kind: "missing" } })).toEqual({ kind: "refused", step: 3, channel: "meta", code: "policy_ruleset_missing", problems: [] });
    expect(decide(request(TEE, CLEAR), { registry, ruleset: { kind: "invalid", problems: ["hash"] } })).toMatchObject({ step: 3, code: "policy_ruleset_invalid" });
    expect(decide(request(TEE, CLEAR), { registry, ruleset: { kind: "unavailable", detail: "timeout" } })).toMatchObject({ step: 3, code: "policy_unavailable", problems: ["timeout"] });
    const draftForGuidance = loadRuleset({ kind: "loaded", path: "meta/v1.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "guidance" }, taxonomy);
    expect(decide(request(TEE, CLEAR), { registry, ruleset: draftForGuidance })).toMatchObject({ step: 3, code: "policy_ruleset_invalid" });
  });

  it("refuses a ruleset that is not the registry's ruleset for the channel", () => {
    const other = (overrides: Partial<PreparedRuleset>): PolicyContext => ({ registry, ruleset: { kind: "ready", ruleset: { ...ruleset, ...overrides } } });
    expect(decide(request(TEE, CLEAR), other({ channel: "google" }))).toMatchObject({ step: 3, code: "policy_ruleset_invalid" });
    expect(decide(request(TEE, CLEAR), other({ path: "meta/v2.json" }))).toMatchObject({ step: 3, code: "policy_ruleset_invalid" });
  });

  it("refuses with policy_unavailable when the engine fails, rather than deciding", () => {
    const broken: PreparedRuleset = { ...ruleset, requirements: new Map() };
    expect(decide(request(TEE, CLEAR), { registry, ruleset: { kind: "ready", ruleset: broken } })).toMatchObject({ kind: "refused", step: 3, code: "policy_unavailable" });
  });
});

describe("steps 4 to 10", () => {
  const FLAGS: Array<keyof StepConditions> = ["prohibited", "not_covered", "unresolved", "requirement_outstanding", "stale", "restricted"];
  /** An independent statement of the procedure, for comparison. */
  function oracle(c: StepConditions) {
    if (c.prohibited) return { step: 4, decision: "withhold", primary_reason: "prohibited", route_code: "policy_withheld" };
    if (c.not_covered) return { step: 5, decision: "withhold", primary_reason: "not_covered", route_code: "policy_withheld" };
    if (c.unresolved) return { step: 6, decision: "withhold", primary_reason: "unresolved", route_code: "policy_withheld" };
    if (c.requirement_outstanding) return { step: 7, decision: "withhold", primary_reason: "requirement_outstanding", route_code: "policy_withheld" };
    if (c.stale) return { step: 8, decision: "withhold", primary_reason: c.restricted ? "restricted" : "clear", route_code: "policy_ruleset_stale" };
    if (c.restricted) return { step: 9, decision: "allow_with_constraints", primary_reason: "restricted", route_code: null };
    return { step: 10, decision: "allow", primary_reason: "clear", route_code: null };
  }

  it("decides by the first condition that holds and records every one, in all 64 combinations", () => {
    for (let mask = 0; mask < 64; mask++) {
      const conditions = Object.fromEntries(FLAGS.map((flag, i) => [flag, (mask & (1 << i)) !== 0])) as unknown as StepConditions;
      const selected = selectStep(conditions);
      expect(selected, JSON.stringify(conditions)).toMatchObject(oracle(conditions));
      const recorded = FLAGS.filter((flag) => conditions[flag]).map((flag) => (flag === "stale" ? "policy_ruleset_stale" : flag));
      expect(selected.decision_reasons).toEqual(recorded);
      if (selected.decision !== "withhold") expect(conditions.prohibited || conditions.not_covered || conditions.unresolved || conditions.requirement_outstanding || conditions.stale).toBe(false);
    }
  });

  it("reaches each step with a real product", () => {
    const cases: Array<[number, AssessmentRequest]> = [
      [4, request(CLUTCH, CLUTCH_LISTED)],
      [5, request(COFFEE)],
      [6, request(TEE, { design_depiction: ["none"] })],
      [7, request(RX, RX_ANSWERS)],
      [8, request(TEE, CLEAR, { assessed_at: HARD_LIMIT })],
      [9, request(WINE)],
      [10, request(TEE, CLEAR)],
    ];
    for (const [step, req] of cases) expect(assessed(decide(req, context)).step, `step ${step}`).toBe(step);
  });

  it("keeps known restrictions and every reason when withholding", () => {
    const wineAndKnife = assessed(decide(request({ ...WINE, description: "with a pocket knife" }), context));
    expect(wineAndKnife).toMatchObject({ step: 6, decision: "withhold", decision_reasons: ["unresolved", "restricted"] });
    expect(wineAndKnife.assessment.constraint_rules).toEqual(["alc.restricted"]);
    const coffeeWithKnife = assessed(decide(request({ ...COFFEE, title: "Coffee and pocket knife set" }), context));
    expect(coffeeWithKnife.decision_reasons.slice(0, 1)).toEqual(["not_covered"]);
    const rx = assessed(decide(request(RX, RX_ANSWERS), context));
    expect(rx.decision_reasons).toEqual(["requirement_outstanding", "restricted"]);
    expect(rx.assessment.constraint_rules).toEqual(["drg.rx_withheld"]);
  });
});

describe("the time state", () => {
  it("is fresh before the review date, review_due from it, stale from the hard limit", () => {
    expect(freshnessAt(ruleset, Date.parse(justBefore(WARNING))).status).toBe("fresh");
    expect(freshnessAt(ruleset, Date.parse(WARNING)).status).toBe("review_due");
    expect(freshnessAt(ruleset, Date.parse(justBefore(HARD_LIMIT))).status).toBe("review_due");
    expect(freshnessAt(ruleset, Date.parse(HARD_LIMIT)).status).toBe("stale");
  });

  it("never gives a positive decision under a stale ruleset, and keeps the restrictive outcomes", () => {
    const later = "2027-06-01T00:00:00.000Z";
    const clean = assessed(decide(request(TEE, CLEAR, { assessed_at: HARD_LIMIT }), context));
    expect(clean).toMatchObject({ step: 8, decision: "withhold", primary_reason: "clear", route_code: "policy_ruleset_stale", decision_reasons: ["policy_ruleset_stale"] });
    const wine = assessed(decide(request(WINE, {}, { assessed_at: HARD_LIMIT }), context));
    expect(wine).toMatchObject({ step: 8, decision: "withhold", primary_reason: "restricted", route_code: "policy_ruleset_stale" });
    expect(wine.assessment.constraint_rules).toEqual(["alc.restricted"]);
    const clutch = assessed(decide(request(CLUTCH, CLUTCH_LISTED, { assessed_at: later }), context));
    expect(clutch).toMatchObject({ step: 4, decision: "withhold", primary_reason: "prohibited", route_code: "policy_withheld" });
    expect(clutch.decision_reasons).toContain("policy_ruleset_stale");
    expect(assessed(decide(request(TEE, CLEAR, { assessed_at: WARNING }), context))).toMatchObject({ step: 10, decision: "allow", freshness: { status: "review_due" } });
  });

  it("takes the earliest limit across the sources and every register entry", () => {
    const changed = structuredClone(content);
    changed.interpretation_register[0].hard_limit = "2027-01-15";
    const earlier = loadRuleset({ kind: "loaded", path: "meta/v1.json", content: changed, recorded_sha256: rulesetContentSha256(changed), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
    if (earlier.kind !== "ready") throw new Error("did not load");
    expect(earlier.ruleset.freshness.hard_limit_at).toBe("2027-01-15T00:00:00.000Z");
    expect(assessed(decide(request(TEE, CLEAR, { assessed_at: "2027-01-15T00:00:00.000Z" }), { registry, ruleset: earlier })).step).toBe(8);
  });
});

describe("the decision record", () => {
  it("records the ruleset, taxonomy and registry it used, the engine version and the not-assessed list", () => {
    const r = assessed(decide(request(TEE, CLEAR), context));
    expect(r.ruleset).toEqual({ channel: "meta", version: 1, path: "meta/v1.json", sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" });
    expect(r.taxonomy).toEqual({ release: "2026-08", sha256: content.taxonomy.snapshot_sha256 });
    expect(r.engine_version).toBe(1);
    expect(r.assessed_at).toBe(CORPUS_ASSESSED_AT);
    expect(r.not_assessed).toEqual(content.not_assessed);
  });

  it("is deterministic and leaves its inputs unchanged", () => {
    const req = deepFreeze(request({ ...WINE, tags: ["red", "gift"] }, {}));
    const first = decide(req as AssessmentRequest, context);
    const second = decide(structuredClone(req) as AssessmentRequest, context);
    expect(second).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
  });
});
