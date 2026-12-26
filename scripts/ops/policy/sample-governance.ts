/**
 * Phase 6.5, task 6.5-6: what the staging sample's commands share about the ruleset: the reviewed draft Meta ruleset
 * loaded in memory (nothing is registered), the reference and the product facts a blind review file holds, and one
 * product's assessment as the pools need it. Used by `draw`, `census` and `freeze` (sample.ts), so both ways of making a
 * sample evaluate a product by the same code. No staging read, write, clock or model.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PolicyProductEvidence } from "@/modules/policy/contract";
import { registryAt } from "@/modules/policy/corpus/harness";
import { decide, type PolicyContext } from "@/modules/policy/decision";
import { categoryCoverage } from "@/modules/policy/engine";
import { namedEvidenceFields } from "@/modules/policy/extension";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import type { AssessedProduct, ProductFacts, ReviewReference, SampleDecision } from "./sample-core";

export const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
export const POLICY = join(ROOT, "src/modules/policy");
/** The independent P22 reviewer, as the owner named them (2026-12-22) and as their finished review file names them. */
export const SECOND_REVIEWER = "Dante";
export const CHANNEL = "meta";
/** The version the G2 sample was drawn and reviewed against. The live registry has named v3 since 2026-12-26. */
const RULESET_VERSION = 1;
const RULESET_PATH = `${CHANNEL}/v${RULESET_VERSION}.json`;

/** A refusal whose message is safe to print: it never holds product evidence, a decision, a pool or the seed. */
export class Refused extends Error {}

/** The sample's ruleset (v1), the pinned taxonomy and a copy of the channel registry that names it, loaded in memory: nothing is registered. */
export function draftGovernance() {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(POLICY, path), "utf8"));
  const content = read(`rulesets/${RULESET_PATH}`) as Record<string, unknown>;
  const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
  const registry = registryAt(read("rulesets/channels.json"), RULESET_VERSION, CHANNEL);
  const state = loadRuleset({ kind: "loaded", path: RULESET_PATH, content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  if (state.kind !== "ready") throw new Refused(`the draft ruleset does not load: ${JSON.stringify(state).slice(0, 500)}`);
  if (!registry.ok || registry.registry.lookup(CHANNEL)?.mode !== "required") throw new Refused("the channel registry does not require meta");
  if (!taxonomy.ok) throw new Refused("the pinned taxonomy does not load");
  const named = namedEvidenceFields(content);
  if (!named.ok) throw new Refused(`the ruleset's named evidence fields are invalid: ${named.problems.join("; ")}`);
  const context: PolicyContext = { registry, ruleset: state };
  return { content, ruleset: state.ruleset, taxonomy: taxonomy.taxonomy, context, named: named.fields };
}
export type Governance = ReturnType<typeof draftGovernance>;

/** What a reviewer may label with: decisions, reasons, areas, the restricted rules and the owner questions. */
export function reference(g: Governance): ReviewReference {
  const questions = (g.content.questions as Array<{ id: string; text: string }>).map((q) => ({ id: q.id, text: q.text }));
  return {
    decisions: ["allow", "allow_with_constraints", "withhold"],
    withhold_reasons: ["prohibited", "unresolved", "requirement_outstanding", "not_covered"],
    areas: g.ruleset.areas.map((a) => ({ id: a.id, class: a.class })),
    constraint_rules: [...g.ruleset.rules.values()].filter((r) => r.outcome === "restricted").map((r) => ({
      id: r.id, area: r.area, constraints: r.constraints.map((c) => JSON.stringify(c)),
    })).sort((a, b) => (a.id < b.id ? -1 : 1)),
    questions,
  };
}

/** The facts the engine read about a product, for the blind review files. */
export function facts(shop: string, e: PolicyProductEvidence, g: Governance): ProductFacts {
  return {
    shop, title: e.title, product_type: e.product_type ?? "", vendor: e.vendor ?? "", category_id: e.category_id,
    category_path: e.category_id ? [...(g.taxonomy.path(e.category_id) ?? [])].reverse().concat(e.category_name ? [`(${e.category_name})`] : []) : [],
    tags: [...e.tags], description_excerpt: e.description_excerpt ?? "", description_truncated: e.description_truncated,
    option_names: [...e.option_names],
    variants: e.variants.map((v) => ({ title: v.title, options: v.selected_options.map((o) => `${o.name}: ${o.value}`), requires_components: v.requires_components })),
    is_bundle: e.is_bundle, combined_listing_role: e.combined_listing_role,
  };
}

/** The category's top-level node, or "uncategorised". */
export const verticalOf = (categoryId: string | null) => (categoryId ? categoryId.split("-")[0] : "uncategorised");

/** One product's assessment with no owner answer or authorisation (staging holds none), as the pools need it; null when the engine refuses it. */
export function assessProduct(shop: string, productId: number, evidence: PolicyProductEvidence, g: Governance, assessedAt: string): AssessedProduct | null {
  const result = decide({ channel: CHANNEL, assessed_at: assessedAt, evidence, answers: [], authorisations: [] }, g.context);
  if (result.kind !== "assessed") return null;
  const coverage = categoryCoverage(g.ruleset, evidence.category_id);
  const a = result.assessment;
  return {
    key: `${shop}:${productId}`, shop, product_id: productId, vertical: verticalOf(evidence.category_id),
    decision: result.decision as SampleDecision, primary_reason: result.primary_reason, route_code: result.route_code, coverage: a.coverage,
    engaged_areas: coverage.engaged_areas, restricted_areas: g.ruleset.areas.map((x) => x.id).filter((id) => a.areas[id]?.outcome === "restricted"),
    constraint_rules: [...a.constraint_rules].sort(),
  };
}
