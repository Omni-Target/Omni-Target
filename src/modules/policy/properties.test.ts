import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { AreaOutcome, AssessmentRequest, PolicyAuthorisationRecord, PolicyProductEvidence } from "./contract";
import { CORPUS_ASSESSED_AT, corpusAnswers, corpusEvidence, registryAt, type CorpusFile, type CorpusProduct } from "./corpus/harness";
import { decide, type PolicyContext, type PolicyResult } from "./decision";
import { RESTRICTIVENESS } from "./engine";
import { loadRuleset, rulesetContentSha256 } from "./ruleset";
import { prepareTaxonomy, taxonomySnapshotSha256 } from "./taxonomy";

/**
 * Phase 6.5, task 2: property tests (FR5, FR6). Products are generated from a seeded generator, half as perturbations
 * of the reference corpus (so positive decisions occur) and half at random over the pinned taxonomy, and every result
 * is checked against the conditions that must hold. Same seed, same products, on every run. Run for v1 and the v2 and v3 drafts.
 */
describe.each([1, 2, 3] as const)("meta v%i", (VERSION) => {
  const root = process.cwd();
  const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));
  type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const content = read(`rulesets/meta/v${VERSION}.json`) as Json;
  const taxonomyRaw = read("taxonomy/2026-08.json") as Json;
  const taxonomy = prepareTaxonomy(taxonomyRaw);
  const registry = registryAt(read("rulesets/channels.json"), VERSION);
  const load = (c: unknown, tax = taxonomy): PolicyContext => ({
    registry,
    ruleset: loadRuleset({ kind: "loaded", path: `meta/v${VERSION}.json`, content: c, recorded_sha256: rulesetContentSha256(c), lifecycle: "draft", purpose: "corpus_evaluation" }, tax),
  });
  const context = load(content);
  if (context.ruleset.kind !== "ready") throw new Error("ruleset did not load");
  const ruleset = context.ruleset.ruleset;
  const corpus = readdirSync(join(root, `src/modules/policy/corpus/meta-v${VERSION}`)).sort()
    .flatMap((name) => { const f = read(`corpus/meta-v${VERSION}/${name}`) as CorpusFile; return f.cases.map((c) => ({ defaults: f.product_defaults, c })); });

  /** mulberry32: a small seeded generator, so every run draws the same products. */
  function mulberry32(seed: number) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  type Rng = () => number;
  const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)];
  const chance = (rng: Rng, p: number) => rng() < p;

  const NEUTRAL = ["cotton", "classic", "organic", "gift", "navy", "large", "premium", "linen", "set", "everyday", "soft", "printed"];
  const SIGNAL_WORDS = [...new Set(Object.values(content.signals.areas as Record<string, { terms: string[]; exclusions: string[] }>).flatMap((a) => [...a.terms, ...a.exclusions]))];
  const ALL_IDS = (taxonomyRaw.categories as Array<[string]>).map(([id]) => id);
  const CORPUS_CATEGORIES = [...new Set(corpus.map(({ c }) => c.product.category_id).filter((id): id is string => typeof id === "string"))];
  const UNKNOWN_IDS = ["zz-1", "aa-999-1", "gid://shopify/TaxonomyCategory/aa-1", "", "AA-1", "aa-1-13-8 "];
  const QUESTIONS = [...ruleset.questions.values()];
  const HARD_LIMIT = ruleset.freshness.hard_limit_at;
  const WARNING = ruleset.freshness.review_warning_at;

  const words = (rng: Rng, n: number) => Array.from({ length: n }, () => (chance(rng, 0.25) ? pick(rng, SIGNAL_WORDS) : pick(rng, NEUTRAL))).join(" ");

  function randomAnswers(rng: Rng): Record<string, string | string[]> {
    const answers: Record<string, string | string[]> = {};
    for (const q of QUESTIONS) {
      if (!chance(rng, 0.4)) continue;
      const options = [...q.options];
      const n = q.kind === "multi_select" ? 1 + Math.floor(rng() * 2) : chance(rng, 0.05) ? 2 : 1;
      const values = [...new Set(Array.from({ length: n }, () => pick(rng, options)))];
      answers[q.id] = q.kind === "multi_select" || values.length > 1 ? values : values[0];
    }
    return answers;
  }

  function randomAuthorisations(rng: Rng): PolicyAuthorisationRecord[] {
    if (!chance(rng, 0.2)) return [];
    const templates = ["external_product_approval", "meta_authorisation_and_certification", "meta_authorisation", "meta_written_permission_and_regulatory_licence"];
    const holders = ["product", "advertiser_entity", "meta_ad_account", "meta_business"];
    return [{
      template: pick(rng, templates), holder_type: pick(rng, holders), holder_reference: "ref", issuer: "issuer", state: pick(rng, ["attested", "verified", "missing", "revoked"] as const),
      valid_from: "2026-01-01T00:00:00Z", valid_until: pick(rng, [null, "2026-06-01T00:00:00Z", "2028-01-01T00:00:00Z"]),
      scope: { activity: [], products: [], jurisdictions: [], campaign: null },
    }];
  }

  interface Sample { product: CorpusProduct; defaults: CorpusProduct; answers: Record<string, string | string[]>; invalid: string[]; at: string; authorisations: PolicyAuthorisationRecord[] }

  function sample(rng: Rng): Sample {
    const at = pick(rng, [CORPUS_ASSESSED_AT, CORPUS_ASSESSED_AT, CORPUS_ASSESSED_AT, CORPUS_ASSESSED_AT, WARNING, HARD_LIMIT, "2027-09-01T00:00:00.000Z"]);
    if (chance(rng, 0.5)) {
      const { defaults, c } = pick(rng, corpus);
      const product: CorpusProduct = { ...c.product };
      const answers = { ...c.answers };
      if (chance(rng, 0.2)) product.title = `${product.title ?? ""} ${words(rng, 1)}`;
      if (chance(rng, 0.1)) product.is_bundle = true;
      if (chance(rng, 0.1)) product.combined_listing_role = pick(rng, ["parent", "child"] as const);
      if (chance(rng, 0.1)) delete answers[pick(rng, Object.keys(answers).concat(["none"]))];
      if (chance(rng, 0.1)) product.category_id = pick(rng, ALL_IDS);
      return { product, defaults, answers, invalid: chance(rng, 0.05) ? Object.keys(answers).slice(0, 1) : [...(c.invalid_answers ?? [])], at, authorisations: randomAuthorisations(rng) };
    }
    const category = chance(rng, 0.45) ? pick(rng, CORPUS_CATEGORIES) : chance(rng, 0.8) ? pick(rng, ALL_IDS) : chance(rng, 0.5) ? pick(rng, UNKNOWN_IDS) : null;
    const variantCount = 1 + Math.floor(rng() * 3);
    const product: CorpusProduct = {
      category_id: category,
      title: words(rng, 1 + Math.floor(rng() * 4)),
      description: chance(rng, 0.5) ? words(rng, 1 + Math.floor(rng() * 6)) : "",
      description_truncated: chance(rng, 0.1),
      tags: chance(rng, 0.3) ? [words(rng, 1), words(rng, 1)] : [],
      vendor: words(rng, 1),
      option_names: ["Style"],
      variants: Array.from({ length: variantCount }, (_, i) => ({ title: `${words(rng, 1)} ${i}`, selected_options: [{ name: "Style", value: words(rng, 1) }], requires_components: chance(rng, 0.03) })),
      is_bundle: chance(rng, 0.05),
      combined_listing_role: chance(rng, 0.9) ? null : pick(rng, ["parent", "child"] as const),
    };
    const defaults: CorpusProduct = { category_id: null, title: "", description: "", description_truncated: false, product_type: "", vendor: "", tags: [], option_names: ["Title"], variants: [], is_bundle: false, combined_listing_role: null };
    return { product, defaults, answers: randomAnswers(rng), invalid: [], at, authorisations: randomAuthorisations(rng) };
  }

  const evidenceOf = (s: Sample, id = 1): PolicyProductEvidence => corpusEvidence(s.defaults, s.product, id);
  function requestOf(s: Sample, evidence = evidenceOf(s), ctx: PolicyContext = context): AssessmentRequest {
    const rs = ctx.ruleset.kind === "ready" ? ctx.ruleset.ruleset : ruleset;
    const valid = Object.fromEntries(Object.entries(s.answers).filter(([q]) => rs.questions.has(q)));
    return { channel: "meta", assessed_at: s.at, evidence, answers: corpusAnswers(rs, evidence, valid, s.invalid), authorisations: s.authorisations };
  }
  const assessed = (r: PolicyResult) => {
    if (r.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(r).slice(0, 300)}`);
    return r;
  };
  const RANK = { allow: 0, allow_with_constraints: 1, withhold: 2 } as const;
  const positive = (d: string) => d === "allow" || d === "allow_with_constraints";
  const APPLICABLE = new Set(["min_age", "excluded_countries", "allowed_countries_only", "text_rule"]);
  const N = 1500;
  const samples = (() => {
    const rng = mulberry32(20261208);
    return Array.from({ length: N }, () => sample(rng));
  })();
  const results = samples.map((s) => assessed(decide(requestOf(s), context)));

  describe("properties of every decision (seeded, 1,500 products)", { timeout: 60_000 }, () => {
    it("draws every decision and every step, so the properties are exercised", () => {
      const decisions = new Set(results.map((r) => r.decision));
      expect([...decisions].sort()).toEqual(["allow", "allow_with_constraints", "withhold"]);
      expect([...new Set(results.map((r) => r.step))].sort((a, b) => a - b)).toEqual([4, 5, 6, 7, 8, 9, 10]);
      expect(results.filter((r) => r.decision === "allow").length).toBeGreaterThan(50);
    });

    it("allows only when every condition for allow holds", () => {
      results.forEach((r, i) => {
        if (r.decision !== "allow") return;
        const s = samples[i];
        const a = r.assessment;
        expect(a.coverage).toBe("covered");
        expect(a.category).toBe("in_snapshot");
        expect(Object.keys(a.areas)).toEqual(ruleset.areas.map((x) => x.id));
        expect(Object.values(a.areas).every((x) => x.outcome === "does_not_apply")).toBe(true);
        expect(a.requirements).toEqual([]);
        expect(a.constraint_rules).toEqual([]);
        expect(r.freshness.status).not.toBe("stale");
        expect(s.product.is_bundle ?? false).toBe(false);
        expect(evidenceOf(s).variants.some((v) => v.requires_components)).toBe(false);
        expect(s.product.combined_listing_role ?? null).not.toBe("parent");
      });
    });

    it("allows with constraints only when every area is clear or restricted and every constraint can be applied by guidance", () => {
      results.forEach((r) => {
        if (r.decision !== "allow_with_constraints") return;
        const a = r.assessment;
        expect(a.coverage).toBe("covered");
        expect(Object.values(a.areas).every((x) => x.outcome === "does_not_apply" || x.outcome === "restricted")).toBe(true);
        expect(Object.values(a.areas).some((x) => x.outcome === "restricted")).toBe(true);
        expect(a.requirements).toEqual([]);
        expect(a.constraints.every((c) => APPLICABLE.has(c.constraint.type))).toBe(true);
        expect(r.freshness.status).not.toBe("stale");
      });
    });

    it("never gives a positive decision for an unknown, archived, unreviewed or unmapped category", () => {
      let checked = 0;
      results.forEach((r) => {
        const a = r.assessment;
        if (a.category !== "in_snapshot" || a.unmapped_areas.length > 0) {
          checked++;
          expect(positive(r.decision)).toBe(false);
          expect(r.primary_reason === "prohibited" || r.primary_reason === "not_covered").toBe(true);
        }
      });
      expect(checked).toBeGreaterThan(300);
    });

    it("never gives a positive decision with an unresolved area, a grey zone or an outstanding requirement", () => {
      let unresolved = 0;
      let grey = 0;
      let outstanding = 0;
      results.forEach((r) => {
        const areas = Object.values(r.assessment.areas);
        if (areas.some((x) => x.outcome === "unresolved")) { unresolved++; expect(positive(r.decision)).toBe(false); }
        if (areas.some((x) => x.grey_zone !== null || x.evidence === "undefined_term")) { grey++; expect(positive(r.decision)).toBe(false); }
        if (r.assessment.requirements.length > 0) { outstanding++; expect(positive(r.decision)).toBe(false); }
      });
      expect(Math.min(unresolved, grey, outstanding)).toBeGreaterThan(20);
    });

    it("never gives a positive decision for a flagged bundle or a combined-listing parent", () => {
      let checked = 0;
      results.forEach((r, i) => {
        const e = evidenceOf(samples[i]);
        if (e.is_bundle || e.variants.some((v) => v.requires_components) || e.combined_listing_role === "parent") {
          checked++;
          expect(positive(r.decision)).toBe(false);
        }
      });
      expect(checked).toBeGreaterThan(50);
    });

    it("never gives a positive decision under a stale ruleset", () => {
      const stale = results.filter((r) => r.freshness.status === "stale");
      expect(stale.length).toBeGreaterThan(200);
      for (const r of stale) {
        expect(r.decision).toBe("withhold");
        expect(r.decision_reasons).toContain("policy_ruleset_stale");
      }
    });

    it("is deterministic, and does not depend on the order of answers, variants or tags", () => {
      samples.slice(0, 300).forEach((s, i) => {
        const req = requestOf(s);
        expect(decide(structuredClone(req), context)).toEqual(results[i]);
        const shuffled: AssessmentRequest = {
          ...req,
          answers: [...req.answers].reverse(),
          evidence: { ...req.evidence, tags: [...req.evidence.tags].reverse(), variants: [...req.evidence.variants].reverse() },
        };
        expect(decide(shuffled, context)).toEqual(results[i]);
      });
    });

    it("assesses each product on its own: the order of a batch changes no result", () => {
      const reversed = [...samples.keys()].reverse().map((i) => [i, assessed(decide(requestOf(samples[i]), context))] as const);
      for (const [i, r] of reversed) expect(r).toEqual(results[i]);
    });

    it("gives the same result whatever metaobjects the product carries", () => {
      samples.slice(0, 200).forEach((s, i) => {
        const req = requestOf(s);
        const metaobjects = [{
          via: { owner_type: "product" as const, owner_id: 1, namespace: "custom", key: "contents", value_truncated: false },
          metaobject_id: i, type: pick(mulberry32(i), SIGNAL_WORDS), handle: pick(mulberry32(i + 1), SIGNAL_WORDS), display_name: pick(mulberry32(i + 2), SIGNAL_WORDS),
          fields_truncated: false, fields: [{ key: "material", type: "single_line_text_field", value: pick(mulberry32(i + 3), SIGNAL_WORDS) }],
        }];
        expect(decide({ ...req, evidence: { ...req.evidence, metaobjects } }, context)).toEqual(results[i]);
      });
    });
  });

  describe("prohibitions and restrictions are preserved under combinations", { timeout: 60_000 }, () => {
    const rank = (o: AreaOutcome | undefined) => (o === undefined ? -1 : RESTRICTIVENESS[o]);
    const atLeast = (after: ReturnType<typeof assessed>, before: ReturnType<typeof assessed>, label: string) => {
      expect(RANK[after.decision], label).toBeGreaterThanOrEqual(RANK[before.decision]);
      for (const [area, x] of Object.entries(before.assessment.areas)) expect(rank(after.assessment.areas[area]?.outcome), `${label} ${area}`).toBeGreaterThanOrEqual(RESTRICTIVENESS[x.outcome]);
      for (const rule of before.assessment.constraint_rules) expect(after.assessment.constraint_rules, `${label} ${rule}`).toContain(rule);
      for (const reason of before.assessment.reasons) expect(after.assessment.reasons, label).toContain(reason);
    };

    /**
     * Every prohibition and restriction of `part` survives in `whole`: a prohibited area stays prohibited, a restricted
     * area stays at least restricted, and every constraint rule and reason stays recorded. (An unresolved area may be
     * resolved by the added answer, for example a signal word confirmed by a depiction answer: that is new evidence.)
     */
    const preserved = (whole: ReturnType<typeof assessed>, part: ReturnType<typeof assessed>, label: string) => {
      for (const [area, x] of Object.entries(part.assessment.areas)) {
        const after = whole.assessment.areas[area]?.outcome;
        if (x.outcome === "prohibited") expect(after, `${label} ${area}`).toBe("prohibited");
        if (x.outcome === "restricted") expect(rank(after), `${label} ${area}`).toBeGreaterThanOrEqual(RESTRICTIVENESS.restricted);
      }
      for (const rule of part.assessment.constraint_rules) expect(whole.assessment.constraint_rules, `${label} ${rule}`).toContain(rule);
      for (const reason of part.assessment.reasons) expect(whole.assessment.reasons, label).toContain(reason);
      if (part.primary_reason === "prohibited") expect(whole.primary_reason, label).toBe("prohibited");
    };

    it("adding text, a variant or a bundle flag never lowers an area or the decision", () => {
      const rng = mulberry32(7);
      samples.forEach((s, i) => {
        if (results[i].assessment.category !== "in_snapshot") return;
        const word = pick(rng, SIGNAL_WORDS);
        const extended: Sample[] = [
          { ...s, product: { ...s.product, description: `${s.product.description ?? ""} ${word}` } },
          { ...s, product: { ...s.product, variants: [...(s.product.variants ?? s.defaults.variants ?? []), { title: word, selected_options: [{ name: "Style", value: word }], requires_components: false }] } },
          { ...s, product: { ...s.product, is_bundle: true } },
        ];
        // v2 and v3 ask more about a listing with no description, so giving it one is new evidence, not only added text.
        if (VERSION !== 1 && !evidenceOf(s).description_excerpt?.trim()) extended.shift();
        for (const e of extended) atLeast(assessed(decide(requestOf(e), context)), results[i], `${i}`);
      });
    });

    it("combining multi-select answers keeps every prohibition and restriction of each answer", () => {
      const rng = mulberry32(11);
      const multi = QUESTIONS.filter((q) => q.kind === "multi_select");
      let combined = 0;
      samples.forEach((s, i) => {
        if (results[i].assessment.category !== "in_snapshot") return;
        for (const q of multi) {
          const values = [...q.options].filter((v) => v !== "none" && v !== "unsure");
          const a = [pick(rng, values)];
          const b = [pick(rng, values)];
          const union = [...new Set([...a, ...b])];
          const withAnswer = (v: string[]) => assessed(decide(requestOf({ ...s, answers: { ...s.answers, [q.id]: v }, invalid: [] }), context));
          const [ra, rb, ru] = [withAnswer(a), withAnswer(b), withAnswer(union)];
          for (const part of [ra, rb]) preserved(ru, part, `${i} ${q.id} ${union}`);
          combined++;
        }
      });
      expect(combined).toBeGreaterThan(500);
    });

    it("an answer that no longer matches the product's facts never makes a decision more permissive", () => {
      samples.forEach((s) => {
        if (Object.keys(s.answers).length === 0) return;
        const before = evidenceOf(s);
        const after = { ...before, title: `${before.title} (edited)` };
        const stale = { ...requestOf(s, before), evidence: after };
        const rebound = requestOf(s, after);
        const r = assessed(decide(stale, context));
        expect(RANK[r.decision]).toBeGreaterThanOrEqual(RANK[assessed(decide(rebound, context)).decision]);
        expect(r.assessment.answers.filter((u) => u.valid)).toEqual([]);
      });
    });
  });

  describe("archived categories", () => {
    it("never gives a positive decision for a product whose category, or any ancestor, is archived", () => {
      const rng = mulberry32(5);
      const roots = new Set(Array.from({ length: 40 }, () => pick(rng, CORPUS_CATEGORIES)));
      const archivedRaw = structuredClone(taxonomyRaw);
      for (const row of archivedRaw.categories as Array<[string, string | null, number, boolean]>) if (roots.has(row[0])) row[3] = true;
      const changed = structuredClone(content);
      changed.taxonomy.snapshot_sha256 = taxonomySnapshotSha256(archivedRaw);
      const archivedContext = load(changed, prepareTaxonomy(archivedRaw));
      expect(archivedContext.ruleset.kind).toBe("ready");
      let checked = 0;
      for (const { defaults, c } of corpus) {
        const id = c.product.category_id;
        const path = typeof id === "string" ? taxonomy.ok && taxonomy.taxonomy.path(id) : undefined;
        if (!path || !path.some((node) => roots.has(node))) continue;
        checked++;
        const s: Sample = { product: c.product, defaults, answers: c.answers, invalid: c.invalid_answers ?? [], at: CORPUS_ASSESSED_AT, authorisations: [] };
        const r = assessed(decide(requestOf(s, evidenceOf(s), archivedContext), archivedContext));
        expect(r.assessment.category, c.id).toBe("archived");
        expect(r).toMatchObject({ decision: "withhold", step: 5, primary_reason: "not_covered" });
      }
      expect(checked).toBeGreaterThan(50);
    });
  });
});
