/**
 * Phase 6.5, task 6.5-6: the read-only staging census and the human-reviewed sample (spec "The staging census and the
 * review sample are read-only operator commands for policy validation"). Operator tooling, run by the main agent or the
 * rule owner; no application code imports it.
 *
 *   pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/sample.ts census \
 *     --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk
 *   ... sample.ts draw --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --seed <seed>
 *   ... sample.ts measure --run evals/policy/.local/<run id>
 *
 * census and draw read staging inside one read-only transaction (staging.ts verifies the target first) and never
 * write to it: no assessment, extension, answer or authorisation is recorded, and no ruleset is registered. The
 * reviewed draft Meta ruleset is evaluated in memory (purpose corpus_evaluation), as the corpus is. A product is
 * assessed only with its own stored Task 4 package and the policy evidence extension built in memory from the mirror,
 * which must describe the same product sync (extensionMatchesPackage); nothing is rebuilt or invented, and a product
 * without that evidence is not assessed and is reported. No owner answers or authorisations exist on staging (checked).
 *
 * census prints aggregate counts only. draw writes, only inside the gitignored evals/policy/.local/<run id>/: the sample
 * with the engine's results (sample.json, for measurement only), and one blind review file per reviewer, with no engine
 * result or pool. measure reads those files offline, checks both reviews and any reconciliation and acceptance, and
 * prints the aggregate report: counts and rates, no product data.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStoredPackage } from "@/modules/briefs/evidence-package/build";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import type { PolicyProductEvidence } from "@/modules/policy/contract";
import { decide, type PolicyContext } from "@/modules/policy/decision";
import { categoryCoverage } from "@/modules/policy/engine";
import { buildPolicyEvidenceExtension, engineEvidence, extensionMatchesPackage, namedEvidenceFields, readExtensionMirror, type MirrorReads, type NamedMetafield } from "@/modules/policy/extension";
import { prepareRegistry } from "@/modules/policy/registry";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { TEST_SHOP_DOMAINS } from "../../../evals/brief/config.mjs";
import {
  acceptanceTemplate, checkAcceptance, checkReconciliation, checkReview, labelsAgree, measureSample, reconciliationTemplate, reviewFile, reviewId,
  sampleGate, selectSample, SEED_PATTERN, type AssessedProduct, type Label, type Pool, type ProductFacts, type ReviewReference, type SampledProduct,
  type SampleDecision, type SampleSelection,
} from "./sample-core";
import { samePerson } from "./operator-core";
import { connectStaging, readEnvFile, stagingTarget, withReadOnly, type Query, type StagingIdentity } from "./staging";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const LOCAL = join(ROOT, "evals/policy/.local");
const POLICY = join(ROOT, "src/modules/policy");
const CHANNEL = "meta";
const RULESET_PATH = "meta/v1.json";
export const SAMPLE_SCHEMA = "omnitarget.policy.sample.v1";
export const REPORT_SCHEMA = "omnitarget.policy.sample-report.v1";

// ------------------------------------------------------------------------------------------------------ arguments

class Refused extends Error {}

function args(argv: readonly string[], allowed: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i];
    const value = argv[i + 1];
    if (!allowed.includes(flag)) throw new Refused(`unknown argument ${flag}; allowed: ${allowed.join(" ")}`);
    if (value === undefined || value.startsWith("--")) throw new Refused(`${flag} needs a value`);
    if (out.has(flag)) throw new Refused(`${flag} given twice`);
    out.set(flag, value);
  }
  return out;
}

const required = (map: Map<string, string>, flag: string) => {
  const value = map.get(flag);
  if (!value) throw new Refused(`${flag} is required`);
  return value;
};

// ------------------------------------------------------------------------------------------------------ governance

/** The reviewed draft ruleset, the pinned taxonomy and the channel registry, loaded in memory: nothing is registered. */
function draftGovernance() {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(POLICY, path), "utf8"));
  const content = read(`rulesets/${RULESET_PATH}`) as Record<string, unknown>;
  const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
  const registry = prepareRegistry(read("rulesets/channels.json"));
  const state = loadRuleset({ kind: "loaded", path: RULESET_PATH, content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  if (state.kind !== "ready") throw new Refused(`the draft ruleset does not load: ${JSON.stringify(state).slice(0, 500)}`);
  if (!registry.ok || registry.registry.lookup(CHANNEL)?.mode !== "required") throw new Refused("the channel registry does not require meta");
  if (!taxonomy.ok) throw new Refused("the pinned taxonomy does not load");
  const named = namedEvidenceFields(content);
  if (!named.ok) throw new Refused(`the ruleset's named evidence fields are invalid: ${named.problems.join("; ")}`);
  const context: PolicyContext = { registry, ruleset: state };
  return { content, ruleset: state.ruleset, taxonomy: taxonomy.taxonomy, context, named: named.fields };
}
type Governance = ReturnType<typeof draftGovernance>;

function reference(g: Governance): ReviewReference {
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

// ---------------------------------------------------------------------------------------------- the staging reads

/** The mirror reads of the 6.5-4 extension, in SQL, inside the read-only transaction. */
function pgMirror(query: Query): MirrorReads {
  return {
    product: async (shopKey, productId) => (await query(`select shopify_id, title, vendor, category, category_id, description_excerpt, description_truncated,
      is_bundle, combined_listing_role, option_names, shopify_updated_at, synced_at from public.products where shop_key = $1 and shopify_id = $2`, [shopKey, productId]))[0] as never ?? null,
    variants: async (shopKey, productId) => (await query(`select shopify_id, title, selected_options, requires_components, shopify_updated_at, synced_at
      from public.product_variants where shop_key = $1 and product_shopify_id = $2 order by shopify_id`, [shopKey, productId])) as never,
    metafields: async (shopKey, owners, named) => {
      const out: unknown[] = [];
      for (const ownerType of ["product", "variant"] as const) {
        const wanted = named.filter((n) => n.owner_type === ownerType);
        const ids = ownerType === "product" ? [owners.product] : [...owners.variants];
        if (wanted.length === 0 || ids.length === 0) continue;
        out.push(...await query(`select owner_type, owner_shopify_id, namespace, key, type, value_excerpt, value_truncated, shopify_updated_at, synced_at
          from public.metafields where shop_key = $1 and owner_type = $2 and owner_shopify_id = any($3::bigint[]) and namespace = any($4::text[]) and key = any($5::text[])`,
        [shopKey, ownerType, ids, [...new Set(wanted.map((n) => n.namespace))], [...new Set(wanted.map((n) => n.key))]]));
      }
      return out as never;
    },
    metaobjects: async (shopKey, ids) => (await query(`select shopify_id, type, handle, display_name, fields, fields_truncated, shopify_updated_at, synced_at
      from public.metaobjects where shop_key = $1 and shopify_id = any($2::bigint[])`, [shopKey, ids])) as never,
  };
}

const shopLabel = (domain: string) => (domain === TEST_SHOP_DOMAINS[0] ? "omni-dev" : domain === TEST_SHOP_DOMAINS[1] ? "omni-beta" : "unknown");
const verticalOf = (categoryId: string | null) => (categoryId ? categoryId.split("-")[0] : "uncategorised");
const bump = (record: Record<string, number>, key: string, by = 1) => {
  record[key] = (record[key] ?? 0) + by;
};

export interface ShopCensus {
  shop: string;
  products: number;
  by_status: Record<string, number>;
  /** Category state (engine.categoryCoverage): in_snapshot, uncategorised, not_in_snapshot or archived. */
  by_category_state: Record<string, number>;
  coverage: { covered: number; not_covered: number };
  by_vertical: Record<string, { products: number; covered: number }>;
  /** Products whose category engages each area. */
  by_area: Record<string, number>;
  evidence: { with_package: number; consistent: number; inconsistent: number; unreadable: number; no_mirror_row: number };
  assessed: { products: number; decisions: Record<string, number>; primary_reasons: Record<string, number>; refused: number };
  owner_records: { answers: number; authorisations: number };
}

interface Assessed {
  product: AssessedProduct;
  evidence: PolicyProductEvidence;
  package_sha256: string;
  extension_sha256: string;
}

/** The census of both shops and the assessed population: products with usable evidence, assessed in memory. */
async function readStaging(query: Query, g: Governance, assessedAt: string): Promise<{ census: ShopCensus[]; assessed: Assessed[] }> {
  const shops = await query<{ shop_key: number; myshopify_domain: string; workspace_id: string | null }>(`select s.shop_key, s.myshopify_domain, b.workspace_id
    from public.shops s left join public.shop_bindings b on b.shop_id = s.id and b.released_at is null order by s.myshopify_domain`);
  const census: ShopCensus[] = [];
  const assessed: Assessed[] = [];
  const mirror = pgMirror(query);
  for (const shop of shops) {
    const label = shopLabel(shop.myshopify_domain);
    const shopKey = Number(shop.shop_key);
    const c: ShopCensus = {
      shop: label, products: 0, by_status: {}, by_category_state: {}, coverage: { covered: 0, not_covered: 0 }, by_vertical: {}, by_area: {},
      evidence: { with_package: 0, consistent: 0, inconsistent: 0, unreadable: 0, no_mirror_row: 0 },
      assessed: { products: 0, decisions: {}, primary_reasons: {}, refused: 0 }, owner_records: { answers: 0, authorisations: 0 },
    };
    for (const row of await query<{ category_id: string | null; status: string; n: string }>(
      "select category_id, status, count(*) as n from public.products where shop_key = $1 group by 1, 2", [shopKey])) {
      const n = Number(row.n);
      const coverage = categoryCoverage(g.ruleset, row.category_id);
      c.products += n;
      bump(c.by_status, row.status, n);
      bump(c.by_category_state, coverage.category, n);
      c.coverage[coverage.coverage] += n;
      const vertical = (c.by_vertical[verticalOf(row.category_id)] ??= { products: 0, covered: 0 });
      vertical.products += n;
      if (coverage.coverage === "covered") vertical.covered += n;
      for (const area of coverage.engaged_areas) bump(c.by_area, area, n);
    }
    const [answers] = await query<{ n: string }>("select count(*) as n from public.policy_review_answers where shop_key = $1", [shopKey]);
    const [records] = await query<{ n: string }>("select count(*) as n from public.policy_authorisation_records where shop_key = $1", [shopKey]);
    c.owner_records = { answers: Number(answers.n), authorisations: Number(records.n) };
    if (c.owner_records.answers > 0 || c.owner_records.authorisations > 0) throw new Refused(`${label} holds owner answers or authorisation records; the sample assumes none`);

    // The latest stored package of each product, as the service reads it (captured_at descending, then SHA-256).
    const packages = shop.workspace_id === null ? [] : await query<{ product_shopify_id: string; sha256: string; canonical: string }>(`select distinct on (product_shopify_id)
        product_shopify_id, sha256, canonical from public.brief_evidence_packages where workspace_id = $1 and shop_key = $2
       order by product_shopify_id, captured_at desc, sha256`, [shop.workspace_id, shopKey]);
    for (const row of packages) {
      const productId = Number(row.product_shopify_id);
      c.evidence.with_package += 1;
      let pkg: EvidencePackage;
      try {
        pkg = parseStoredPackage(row.canonical);
      } catch {
        c.evidence.unreadable += 1;
        continue;
      }
      const rows = await readExtensionMirror(mirror, shopKey, productId, g.named as readonly NamedMetafield[]);
      if (!rows) {
        c.evidence.no_mirror_row += 1;
        continue;
      }
      const built = buildPolicyEvidenceExtension({
        packageSha256: row.sha256, rulesetSha256: g.ruleset.sha256, taxonomy: { release: g.taxonomy.release, sha256: g.taxonomy.sha256 }, shopKey, mirror: rows, named: g.named,
      });
      if (extensionMatchesPackage(pkg, row.sha256, built.extension).length > 0) {
        c.evidence.inconsistent += 1;
        continue;
      }
      c.evidence.consistent += 1;
      const evidence = engineEvidence(pkg, built.extension);
      const result = decide({ channel: CHANNEL, assessed_at: assessedAt, evidence, answers: [], authorisations: [] }, g.context);
      if (result.kind !== "assessed") {
        c.assessed.refused += 1;
        continue;
      }
      c.assessed.products += 1;
      bump(c.assessed.decisions, result.decision);
      bump(c.assessed.primary_reasons, result.primary_reason);
      const coverage = categoryCoverage(g.ruleset, evidence.category_id);
      const a = result.assessment;
      assessed.push({
        product: {
          key: `${label}:${productId}`, shop: label, product_id: productId, vertical: verticalOf(evidence.category_id),
          decision: result.decision as SampleDecision, primary_reason: result.primary_reason, route_code: result.route_code, coverage: a.coverage,
          engaged_areas: coverage.engaged_areas, restricted_areas: g.ruleset.areas.map((x) => x.id).filter((id) => a.areas[id]?.outcome === "restricted"),
          constraint_rules: [...a.constraint_rules].sort(),
        },
        evidence, package_sha256: row.sha256, extension_sha256: built.sha256,
      });
    }
    census.push(c);
  }
  return { census, assessed };
}

async function staging<T>(flags: Map<string, string>, work: (query: Query, identity: StagingIdentity) => Promise<T>): Promise<T> {
  const target = stagingTarget(readEnvFile(required(flags, "--env-file")), required(flags, "--expect-ref"));
  const client = await connectStaging(target);
  try {
    return await withReadOnly(client, work);
  } finally {
    await client.end().catch(() => {});
  }
}

// ------------------------------------------------------------------------------------------------------- the files

/** Refuses any output path outside the gitignored local folder, or one git does not ignore. */
function localPath(path: string): string {
  const full = resolve(path);
  const rel = relative(LOCAL, full);
  if (rel === "" || rel.startsWith("..") || rel.startsWith("/")) throw new Refused("local data goes only inside evals/policy/.local/");
  try {
    execFileSync("git", ["check-ignore", "-q", full], { cwd: ROOT, stdio: "ignore" });
  } catch {
    throw new Refused(`${relative(ROOT, full)} is not ignored by git: refusing to write staging data there`);
  }
  return full;
}

const writeLocal = (path: string, value: unknown) => writeFileSync(localPath(path), `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600, flag: "wx" });
const readJson = (path: string): unknown => JSON.parse(readFileSync(localPath(path), "utf8"));

function facts(shop: string, e: PolicyProductEvidence, g: Governance): ProductFacts {
  return {
    shop, title: e.title, product_type: e.product_type ?? "", vendor: e.vendor ?? "", category_id: e.category_id,
    category_path: e.category_id ? [...(g.taxonomy.path(e.category_id) ?? [])].reverse().concat(e.category_name ? [`(${e.category_name})`] : []) : [],
    tags: [...e.tags], description_excerpt: e.description_excerpt ?? "", description_truncated: e.description_truncated,
    option_names: [...e.option_names],
    variants: e.variants.map((v) => ({ title: v.title, options: v.selected_options.map((o) => `${o.name}: ${o.value}`), requires_components: v.requires_components })),
    is_bundle: e.is_bundle, combined_listing_role: e.combined_listing_role,
  };
}

interface SampleRecord {
  schema: typeof SAMPLE_SCHEMA;
  run_id: string;
  created_at: string;
  seed: string;
  assessed_at: string;
  ruleset: { channel: string; version: number; sha256: string; lifecycle: "draft"; evaluation: "in memory, not registered" };
  taxonomy: { release: string; sha256: string };
  identity: StagingIdentity;
  census: ShopCensus[];
  selection: Omit<SampleSelection, "selected">;
  products: Array<SampledProduct & { key: string; package_sha256: string; extension_sha256: string }>;
}

// ---------------------------------------------------------------------------------------------------- the commands

async function census(argv: readonly string[]) {
  const flags = args(argv, ["--env-file", "--expect-ref"]);
  const g = draftGovernance();
  const assessedAt = new Date().toISOString();
  const { census: shops, assessed } = await staging(flags, (query) => readStaging(query, g, assessedAt));
  const selection = selectSample(assessed.map((a) => a.product), "census-preview");
  const { selected: _selected, ...pools } = selection;
  void _selected;
  return { assessed_at: assessedAt, ruleset_sha256: g.ruleset.sha256, shops, pools_if_drawn_now: { ...pools, seed: "preview only: draw records its own seed" } };
}

async function draw(argv: readonly string[]) {
  const flags = args(argv, ["--env-file", "--expect-ref", "--seed"]);
  const seed = required(flags, "--seed");
  if (!SEED_PATTERN.test(seed)) throw new Refused("--seed is 4 to 64 letters, digits, '.', '_' or '-'");
  const g = draftGovernance();
  const createdAt = new Date().toISOString();
  const runId = `p656-${createdAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  const dir = join(LOCAL, runId);
  if (existsSync(dir)) throw new Refused(`${runId} exists`);
  localPath(join(dir, "sample.json"));
  const read = await staging(flags, async (query, identity) => ({ identity, ...(await readStaging(query, g, createdAt)) }));
  const selection = selectSample(read.assessed.map((a) => a.product), seed);
  const byKey = new Map(read.assessed.map((a) => [a.product.key, a]));
  const products = selection.selected.map((s) => {
    const a = byKey.get(s.key);
    if (!a) throw new Error(`selected ${s.key} was not assessed`);
    return {
      key: s.key, review_id: reviewId(seed, s.key), pool: s.pool as Pool, group: s.group, vertical: a.product.vertical,
      engine: { decision: a.product.decision, primary_reason: a.product.primary_reason, constraint_rules: [...a.product.constraint_rules] },
      package_sha256: a.package_sha256, extension_sha256: a.extension_sha256,
    };
  });
  const { selected: _selected, ...summary } = selection;
  void _selected;
  if (products.length === 0) {
    // Nothing is eligible: no review file is written, and nothing is kept locally. The census and the shortfall are reported.
    return { run_id: runId, seed, sampled: 0, shortfall: summary.shortfall, files_written: false, selection: summary, census: read.census };
  }
  const record: SampleRecord = {
    schema: SAMPLE_SCHEMA, run_id: runId, created_at: createdAt, seed, assessed_at: createdAt,
    ruleset: { channel: CHANNEL, version: g.ruleset.version, sha256: g.ruleset.sha256, lifecycle: "draft", evaluation: "in memory, not registered" },
    taxonomy: { release: g.taxonomy.release, sha256: g.taxonomy.sha256 }, identity: read.identity, census: read.census, selection: summary, products,
  };
  mkdirSync(localPath(dir), { recursive: true, mode: 0o700 });
  writeLocal(join(dir, "sample.json"), record);
  const items = products.map((p) => ({ review_id: p.review_id, product: facts(p.key.split(":")[0], byKey.get(p.key)!.evidence, g) }));
  const rulesetRef = { channel: CHANNEL, version: g.ruleset.version, sha256: g.ruleset.sha256 };
  for (const role of ["rule_owner", "second_reviewer"] as const) {
    writeLocal(join(dir, `review-${role}.json`), reviewFile({ role, runId, seed, ruleset: rulesetRef, reference: reference(g), items }));
  }
  writeFileSync(localPath(join(dir, "README.txt")), [
    `Phase 6.5 task 6.5-6 staging sample ${runId}. Local only: never commit, copy into a fixture, screenshot or paste any of it.`,
    "review-rule_owner.json goes to the rule owner only, and review-second_reviewer.json to the second reviewer (the CEO, P22) only.",
    "sample.json holds the engine's results and the pools: nobody opens it, and it is never shown to a reviewer.",
    "After both reviews: sample.ts measure --run <this folder>. Delete this folder at closure.",
    "",
  ].join("\n"), { mode: 0o600, flag: "wx" });
  return { run_id: runId, folder: relative(ROOT, dir), seed, sampled: products.length, selection: summary, census: read.census };
}

/** The final label of every sampled product: the agreed one, or the reconciled one. */
function finalLabels(dir: string, record: SampleRecord, g: Governance) {
  const reviewIds = new Set(record.products.map((p) => p.review_id));
  const rules = new Set(reference(g).constraint_rules.map((r) => r.id));
  const status: Record<string, unknown> = {};
  const reviews = new Map<string, { reviewer: string; labels: Map<string, Label> }>();
  for (const role of ["rule_owner", "second_reviewer"] as const) {
    const checked = checkReview(readJson(join(dir, `review-${role}.json`)), { runId: record.run_id, role, reviewIds, rules });
    status[role] = checked.ok ? { complete: true, reviewer_named: true } : { complete: false, problems: checked.problems.slice(0, 20), problem_count: checked.problems.length };
    if (checked.ok) reviews.set(role, checked.value);
  }
  const owner = reviews.get("rule_owner");
  const second = reviews.get("second_reviewer");
  if (!owner || !second) return { ok: false as const, stage: "reviews outstanding", status };
  if (samePerson(owner.reviewer, second.reviewer)) return { ok: false as const, stage: "the two reviews name the same reviewer", status };
  const disagreements = new Map<string, { rule_owner: Label; second_reviewer: Label }>();
  for (const id of reviewIds) {
    const a = owner.labels.get(id) as Label;
    const b = second.labels.get(id) as Label;
    if (!labelsAgree(a, b)) disagreements.set(id, { rule_owner: a, second_reviewer: b });
  }
  const labels = new Map<string, Label>([...reviewIds].map((id) => [id, owner.labels.get(id) as Label]));
  let reconciliation: { disagreements: number; reconciled: number } = { disagreements: disagreements.size, reconciled: 0 };
  if (disagreements.size > 0) {
    const path = join(dir, "reconciliation.json");
    if (!existsSync(path)) {
      writeLocal(path, reconciliationTemplate(record.run_id, [...disagreements].map(([review_id, d]) => ({ review_id, ...d }))));
      return { ok: false as const, stage: "reconciliation outstanding (template written)", status, reconciliation };
    }
    const checked = checkReconciliation(readJson(path), { runId: record.run_id, reviewers: { rule_owner: owner.reviewer, second_reviewer: second.reviewer }, rules, disagreements });
    if (!checked.ok) return { ok: false as const, stage: "reconciliation outstanding", status, reconciliation, problems: checked.problems.slice(0, 20) };
    for (const [id, r] of checked.value) labels.set(id, r.label);
    reconciliation = { disagreements: disagreements.size, reconciled: checked.value.size };
  }
  return { ok: true as const, labels, owner: owner.reviewer, status, reconciliation };
}

function measure(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const dir = localPath(required(flags, "--run"));
  const record = readJson(join(dir, "sample.json")) as SampleRecord;
  if (record.schema !== SAMPLE_SCHEMA) throw new Refused("not a sample record");
  const g = draftGovernance();
  if (g.ruleset.sha256 !== record.ruleset.sha256) throw new Refused("the ruleset changed since the sample was drawn: draw a new sample");
  const header = {
    schema: REPORT_SCHEMA, run_id: record.run_id, seed: record.seed, assessed_at: record.assessed_at, ruleset_sha256: record.ruleset.sha256,
    census: record.census, selection: record.selection,
  };
  if (record.products.length === 0) return { ...header, stage: "nothing to review: the sample is empty", gate: { passed: false, failures: ["no product was sampled"] } };
  const labels = finalLabels(dir, record, g);
  if (!labels.ok) return { ...header, stage: labels.stage, reviews: labels.status, reconciliation: "reconciliation" in labels ? labels.reconciliation : null, gate: { passed: false, failures: [labels.stage] } };
  const m = measureSample(record.products, labels.labels);
  let accepted: { accepted: number; rejected: number } | null = null;
  let acceptance: unknown = { required: m.to_accept.length };
  if (m.to_accept.length > 0) {
    const path = join(dir, "acceptance.json");
    if (!existsSync(path)) writeLocal(path, acceptanceTemplate(record.run_id, m.to_accept));
    const checked = checkAcceptance(readJson(path), { runId: record.run_id, ruleOwner: labels.owner, items: new Map(m.to_accept.map((x) => [x.review_id, x.outcome_class])) });
    if (checked.ok) accepted = checked.value;
    acceptance = checked.ok ? { required: m.to_accept.length, ...checked.value } : { required: m.to_accept.length, outstanding: true, problems: checked.problems.slice(0, 20) };
  }
  const { to_accept: _toAccept, ...aggregate } = m;
  void _toAccept;
  return { ...header, stage: "measured", reviews: labels.status, reconciliation: labels.reconciliation, measurement: aggregate, acceptance, gate: sampleGate(m, accepted) };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const commands: Record<string, (argv: readonly string[]) => unknown> = { census, draw, measure };
  const run = command ? commands[command] : undefined;
  if (!run) throw new Refused(`usage: sample.ts <${Object.keys(commands).join("|")}> [arguments]`);
  process.stdout.write(`${JSON.stringify(await run(rest), null, 1)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`sample refused: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  });
}
