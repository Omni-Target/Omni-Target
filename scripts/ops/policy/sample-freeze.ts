/**
 * Phase 6.5, task 6.5-6, G2 method amendment G2-AM-1 (owner, 2026-12-22): the staging sample as a fixed, approved cohort
 * (architecture/phase-6.5-policy.md, "G2 method amendment G2-AM-1"). `sample.ts freeze` reads staging (read-only) and
 * passes everything in; this file holds the rules, with no database, clock or network.
 *
 * What the amendment allows, and nothing more:
 *   - the sample is exactly the 150 products of the approved catalogue file, named by the file's SHA-256 recorded before
 *     its import. The hash is always given by the operator from that record; nothing here derives a trusted one. Every
 *     product must still be the one the file describes: handle, title, vendor, type, tags, category, description, options
 *     and variants;
 *   - a product with a stored Task 4 package uses the latest one byte for byte, never rebuilt, resealed or replaced;
 *   - a product without one gets a package built in memory by Task 4's own builder from Task 4's own evidence source, with
 *     economics and assessment recorded as not recorded, frozen in the private run folder and never stored in staging.
 *     This is not merchant capture: that module and migration 0070 stay excluded from G2 (boundaries.test.ts).
 *
 * Unchanged: the extension, the engine, the ruleset, the pools, quotas, order, seed, spare slots, review files and the
 * report's validation. selectSample still selects; a cohort it would not select whole is refused, so the seed can decide
 * review IDs and each reviewer's order, never membership.
 *
 * All or nothing: every product must pass before one file is written, the files are written to a temporary folder, read
 * back and verified, and only then renamed into place.
 *
 * `captured_at` of a built package is the latest time recorded in its own inputs (sync times and the snapshot's
 * computation time), not the time of the run, so unchanged inputs always give the same package and the same SHA-256.
 */
import { randomBytes } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { StoreData } from "@/lib/store-data";
import { buildEvidencePackage, parseStoredPackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { EVIDENCE_PACKAGE_SCHEMA_VERSION, EVIDENCE_RULES_VERSION, type EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { POLICY_ENGINE_VERSION } from "@/modules/policy/contract";
import {
  buildPolicyEvidenceExtension, engineEvidence, extensionMatchesPackage, instant, POLICY_EVIDENCE_EXTENSION_VERSION, type MirrorRows, type PolicyEvidenceExtension,
} from "@/modules/policy/extension";
import { writeCreateOnly } from "./evidence-store";
import {
  placement, POOLS, REVIEWER_ROLES, reviewFile, reviewId, SAMPLE_SIZE, selectSample, type AssessedProduct, type ProductFacts, type ReviewFile, type SampledProduct,
} from "./sample-core";
import { assessProduct, CHANNEL, facts, reference, verticalOf, type Governance } from "./sample-governance";
import { sampleDigest, sha256Hex } from "./sample-report";
import type { SampleRecord, ShopCensus } from "./sample";
import type { StagingIdentity } from "./staging";

export const G2_METHOD = Object.freeze({
  id: "omnitarget.g2.method.v2-fixed-cohort",
  amendment: "G2-AM-1",
  approved: "2026-12-22",
  summary: "The sample is exactly the approved cohort. Stored Task 4 packages are reused unchanged; a missing one is built in memory by Task 4's builder and frozen privately. No merchant capture, brief, model call, credit or staging write.",
});
export const EVIDENCE_SCHEMA = "omnitarget.policy.g2-evidence.v1";
export const FREEZE_REPORT_SCHEMA = "omnitarget.policy.g2-freeze-report.v1";
/** Recorded where a brief's package names its prompt and routing: no prompt, model or routing took part. */
const NO_GENERATION = "none: G2 fixed cohort, no brief generated";
export const FREEZE_FILES = Object.freeze({
  sample: "sample.json", evidence: "evidence.json", report: "freeze-report.json", readme: "README.txt",
  review: (role: string) => `review-${role}.json`,
});
export type Origin = "stored" | "built_in_memory";

/** One thing wrong, and with which product. Private: it can hold a handle, so it is written to a file, never printed. */
export interface FreezeProblem {
  product: string | null;
  problem: string;
}
type Result<T> = { ok: true; value: T } | { ok: false; stage: string; problems: FreezeProblem[] };
const refuse = (stage: string, ...problems: Array<FreezeProblem | string>): { ok: false; stage: string; problems: FreezeProblem[] } =>
  ({ ok: false, stage, problems: problems.map((p) => (typeof p === "string" ? { product: null, problem: p } : p)) });

// ------------------------------------------------------------------------------------------------ the approved cohort

export interface CohortProduct {
  handle: string;
  title: string;
  vendor: string;
  product_type: string;
  category_id: string;
  tags: string[];
  /** The description's text, without markup or whitespace. */
  description: string;
  option_names: string[];
  /** Each variant's option values, joined. */
  variants: string[];
}
export interface Cohort {
  sha256: string;
  products: CohortProduct[];
}

/** RFC 4180 rows: quoted fields may hold commas, quotes and line breaks. */
export function csvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "," || c === "\n") {
      row.push(c === "\n" ? field.replace(/\r$/, "") : field);
      field = "";
      if (c === "\n") {
        rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw new Error("a quoted field is not closed");
  if (field !== "" || row.length > 0) rows.push([...row, field]);
  return rows;
}

const ENTITIES: Record<string, string> = { "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'", "&apos;": "'", "&nbsp;": " " };
/** Text as both sides can be compared: Shopify drops the markup and re-flows the whitespace of an imported description. */
const comparable = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);/g, (e) => ENTITIES[e]).normalize("NFC").replace(/\s+/g, "");
const COLUMNS = ["Title", "URL handle", "Description", "Vendor", "Product category", "Type", "Tags", "Status"] as const;
const OPTIONS = [1, 2, 3] as const;
const VALUE_SEPARATOR = "\u0000";

/**
 * The approved cohort from the catalogue file's text, checked first against the SHA-256 recorded when it was approved.
 * A file with another hash is not read at all.
 */
export function readCohort(text: string, expectedSha256: string): Result<Cohort> {
  const stage = "the approved cohort";
  if (!/^[0-9a-f]{64}$/.test(expectedSha256)) return refuse(stage, "the expected SHA-256 is not 64 lowercase hexadecimal digits");
  const sha256 = sha256Hex(text);
  if (sha256 !== expectedSha256) return refuse(stage, "the file's SHA-256 is not the expected one");
  let rows: string[][];
  try {
    rows = csvRows(text);
  } catch (error) {
    return refuse(stage, `the file does not parse: ${error instanceof Error ? error.message : "error"}`);
  }
  const [header, ...lines] = rows;
  const at = new Map((header ?? []).map((name, i) => [name, i]));
  const missing = [...COLUMNS, ...OPTIONS.flatMap((n) => [`Option${n} name`, `Option${n} value`])].filter((name) => !at.has(name));
  if (missing.length > 0) return refuse(stage, `the file lacks the columns ${missing.join(", ")}`);
  const problems: FreezeProblem[] = [];
  const products = new Map<string, CohortProduct>();
  for (const line of lines) {
    const cell = (name: string) => line[at.get(name) as number] ?? "";
    const handle = cell("URL handle");
    if (line.length !== header.length || !handle) {
      problems.push({ product: handle || null, problem: "a malformed row" });
      continue;
    }
    const values = OPTIONS.map((n) => cell(`Option${n} value`)).filter(Boolean).join(VALUE_SEPARATOR);
    const known = products.get(handle);
    if (!known) {
      if (!cell("Title")) problems.push({ product: handle, problem: "its first row has no title" });
      if (cell("Status").toLowerCase() !== "active") problems.push({ product: handle, problem: "not approved as active" });
      products.set(handle, {
        handle, title: cell("Title"), vendor: cell("Vendor"), product_type: cell("Type"), category_id: cell("Product category"),
        tags: cell("Tags").split(",").map((t) => t.trim()).filter(Boolean).sort(), description: comparable(cell("Description")),
        option_names: OPTIONS.map((n) => cell(`Option${n} name`)).filter(Boolean), variants: [values],
      });
    } else if (cell("Title") && cell("Title") !== known.title) problems.push({ product: handle, problem: "listed twice" });
    else known.variants.push(values);
  }
  for (const p of products.values()) if (new Set(p.variants).size !== p.variants.length) problems.push({ product: p.handle, problem: "listed twice, or with a repeated variant" });
  if (products.size !== SAMPLE_SIZE) problems.push({ product: null, problem: `the file holds ${products.size} products, not ${SAMPLE_SIZE}` });
  return problems.length > 0 ? { ok: false, stage, problems } : { ok: true, value: { sha256, products: [...products.values()] } };
}

// ------------------------------------------------------------------------------------------------------ the inputs

export interface CohortRow {
  handle: string;
  /** Task 4's evidence source for the product (brief_evidence_source, migration 0066), read now. */
  source: EvidenceSource | null;
  /** The extension's mirror rows. */
  mirror: MirrorRows | null;
  /** The latest stored package, as the brief workflow stored it. */
  stored: { sha256: string; canonical: string } | null;
}

export interface FreezeInput {
  cohort: Cohort;
  /** The one shop the cohort was approved for, as staging has it. */
  shop: { label: string; shop_key: number; domain: string; workspace_id: string };
  approvedDomain: string;
  rows: readonly CohortRow[];
  /** The shop's stored snapshot; it never reaches the engine. */
  snapshot: StoreData | null;
  ownerRecords: { answers: number; authorisations: number };
  /** How many stored packages the operator expects to reuse. */
  expectStored: number;
  g: Governance;
  seed: string;
  runId: string;
  createdAt: string;
  codeCommit: string;
  identity: StagingIdentity;
}

/** The latest time recorded in a package's own inputs: what the evidence is as of, and what a built package calls captured_at. */
export function sourceAsOf(source: EvidenceSource, snapshot: StoreData | null): string {
  const times = [
    source.product.synced_at, ...source.variants.map((v) => v.synced_at), ...source.metafields.map((m) => m.synced_at), ...source.metaobjects.map((o) => o.synced_at),
    source.settings?.synced_at, source.context?.synced_at, snapshot?.generated_at,
  ].flatMap((value) => instant(value ?? null) ?? []);
  if (times.length === 0) throw new Error("the evidence source records no time");
  return times.reduce((a, b) => (a > b ? a : b));
}

/** What differs between the approved file and the product as staging holds it. Field names only. */
function cohortDifferences(approved: CohortProduct, source: EvidenceSource): string[] {
  const p = source.product;
  const options = source.variants.map((v) => (Array.isArray(v.selected_options) ? (v.selected_options as Array<{ name?: unknown; value?: unknown }>) : []));
  const same = (a: readonly string[], b: readonly string[]) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
  const checks: Array<[string, boolean]> = [
    ["handle", p.handle === approved.handle], ["title", p.title === approved.title], ["vendor", (p.vendor ?? "") === approved.vendor],
    ["product type", (p.product_type ?? "") === approved.product_type], ["category", p.category_id === approved.category_id],
    ["tags", same((p.tags ?? []).map((t) => t.trim()), approved.tags)], ["description", comparable(p.description_excerpt ?? "") === approved.description],
    ["options", options.every((o) => same(o.map((x) => String(x.name)), approved.option_names))],
    ["variants", same(options.map((o) => o.map((x) => String(x.value)).join(VALUE_SEPARATOR)), approved.variants)], ["status", p.status.toLowerCase() === "active"],
  ];
  return checks.filter(([, ok]) => !ok).map(([name]) => name);
}

// ---------------------------------------------------------------------------------------------------- the packages

export interface EvidenceItem {
  handle: string;
  product_id: number;
  origin: Origin;
  package: { sha256: string; canonical: string };
  extension: { sha256: string; canonical: string };
}
interface Prepared {
  item: EvidenceItem;
  pkg: EvidencePackage;
  assessed: AssessedProduct;
  facts: ProductFacts;
}

/** One product's package, extension and assessment, or an error naming what failed. */
function prepare(row: CohortRow, input: FreezeInput): Prepared {
  const { source, mirror, stored } = row;
  const { g, shop } = input;
  if (!source || !mirror) throw new Error("not in the approved shop's mirror");
  const approved = input.cohort.products.find((p) => p.handle === row.handle) as CohortProduct;
  const differences = cohortDifferences(approved, source);
  if (differences.length > 0) throw new Error(`no longer the approved product: ${differences.join(", ")}`);
  if (source.workspace_id !== shop.workspace_id || Number(source.shop.shop_key) !== shop.shop_key || source.shop.myshopify_domain !== shop.domain) throw new Error("the evidence source is another shop's");
  if (source.product.description_truncated !== false || mirror.product.description_truncated !== false) throw new Error("its description is truncated in the mirror");
  const productId = Number(source.product.shopify_id);
  let origin: Origin;
  let sealed: { sha256: string; canonical: string };
  let pkg: EvidencePackage;
  if (stored) {
    origin = "stored";
    if (sha256Hex(stored.canonical) !== stored.sha256) throw new Error("the stored package does not match its SHA-256");
    pkg = parseStoredPackage(stored.canonical);
    sealed = { sha256: stored.sha256, canonical: stored.canonical };
  } else {
    origin = "built_in_memory";
    const draft = buildEvidencePackage({
      source, snapshot: input.snapshot, capturedAt: sourceAsOf(source, input.snapshot), merchantDescription: null,
      versions: { copySystemPrompt: NO_GENERATION, modelRouting: NO_GENERATION },
    });
    const built = sealEvidencePackage(draft, { economics: null, assessment: null });
    pkg = built.pkg;
    sealed = { sha256: built.sha256, canonical: built.canonical };
  }
  if (Number(pkg.product.shopify_id) !== productId || Number(pkg.shop.shop_key) !== shop.shop_key || pkg.workspace.id !== shop.workspace_id) throw new Error("the package is another product's");
  const extension = buildPolicyEvidenceExtension({
    packageSha256: sealed.sha256, rulesetSha256: g.ruleset.sha256, taxonomy: { release: g.taxonomy.release, sha256: g.taxonomy.sha256 }, shopKey: shop.shop_key, mirror, named: g.named,
  });
  const mismatches = extensionMatchesPackage(pkg, sealed.sha256, extension.extension);
  if (mismatches.length > 0) throw new Error(`the package and the extension differ: ${mismatches.join(", ")}`);
  if (!extension.extension.completeness.complete) throw new Error("the extension is incomplete");
  const evidence = engineEvidence(pkg, extension.extension);
  const assessed = assessProduct(shop.label, productId, evidence, g, input.createdAt);
  if (!assessed) throw new Error("the engine did not assess it");
  const place = placement(assessed);
  if ("excluded" in place) throw new Error(`the approved rules exclude it: ${place.excluded}`);
  return {
    item: { handle: row.handle, product_id: productId, origin, package: sealed, extension: { sha256: extension.sha256, canonical: extension.canonical } },
    pkg, assessed, facts: facts(shop.label, evidence, g),
  };
}

// ----------------------------------------------------------------------------------------------------- the freeze

/** Every file of a frozen run, as text. Nothing is on disk yet. */
export interface FrozenRun {
  runId: string;
  files: Record<string, string>;
  /** Safe to print: counts and digests; no pool, decision, seed or product. */
  summary: { run_id: string; products: number; stored: number; built_in_memory: number; assessed: number; cohort_sha256: string; digests: Record<string, string> };
}

const json = (value: unknown) => `${JSON.stringify(value, null, 1)}\n`;

/** The whole cohort frozen, or every problem found. A cohort is never made smaller, larger or different to pass. */
export function freezeCohort(input: FreezeInput): Result<FrozenRun> {
  const { cohort, shop, g } = input;
  if (shop.domain !== input.approvedDomain) return refuse("the shop", "this is not the shop the cohort was approved for");
  if (input.ownerRecords.answers > 0 || input.ownerRecords.authorisations > 0) return refuse("the shop", "the shop holds owner answers or authorisation records; the sample assumes none");
  const approved = new Set(cohort.products.map((p) => p.handle));
  const problems: FreezeProblem[] = [];
  const count = new Map<string, number>();
  for (const row of input.rows) count.set(row.handle, (count.get(row.handle) ?? 0) + 1);
  for (const [handle, n] of count) {
    if (!approved.has(handle)) problems.push({ product: handle, problem: "not in the approved cohort" });
    if (n > 1) problems.push({ product: handle, problem: `found ${n} times in the shop` });
  }
  for (const handle of approved) if (!count.has(handle)) problems.push({ product: handle, problem: "missing from the shop" });
  if (problems.length > 0) return { ok: false, stage: "membership", problems };

  const prepared: Prepared[] = [];
  for (const row of input.rows) {
    try {
      prepared.push(prepare(row, input));
    } catch (error) {
      problems.push({ product: row.handle, problem: error instanceof Error ? error.message : String(error) });
    }
  }
  if (problems.length > 0) return { ok: false, stage: "evidence and assessment", problems };
  prepared.sort((a, b) => a.item.product_id - b.item.product_id);
  if (new Set(prepared.map((p) => p.item.product_id)).size !== SAMPLE_SIZE) return refuse("membership", "the products do not have 150 different Shopify IDs");
  const stored = prepared.filter((p) => p.item.origin === "stored").length;
  if (stored !== input.expectStored) return refuse("evidence and assessment", `${stored} stored packages found, not the ${input.expectStored} expected`);

  const byKey = new Map(prepared.map((p) => [p.assessed.key, p]));
  const selection = selectSample(prepared.map((p) => p.assessed), input.seed);
  if (selection.size !== SAMPLE_SIZE || selection.shortfall !== 0 || selection.selected.some((s) => !byKey.has(s.key)) || new Set(selection.selected.map((s) => s.key)).size !== SAMPLE_SIZE) {
    return refuse("selection", `the approved rules select ${selection.size} of the ${SAMPLE_SIZE} products`);
  }

  const { selected, ...summary } = selection;
  const products = selected.map((s) => {
    const p = byKey.get(s.key) as Prepared;
    return {
      key: s.key, review_id: reviewId(input.seed, s.key), pool: s.pool, group: s.group, vertical: p.assessed.vertical,
      engine: { decision: p.assessed.decision, primary_reason: p.assessed.primary_reason, constraint_rules: [...p.assessed.constraint_rules] },
      package_sha256: p.item.package.sha256, extension_sha256: p.item.extension.sha256,
      origin: p.item.origin, package_captured_at: p.pkg.captured_at, product_synced_at: p.pkg.product.synced_at, product_updated_at: p.pkg.product.shopify_updated_at,
    };
  });
  const record: SampleRecord = {
    schema: "omnitarget.policy.sample.v1", run_id: input.runId, created_at: input.createdAt, seed: input.seed, assessed_at: input.createdAt,
    ruleset: { channel: CHANNEL, version: g.ruleset.version, sha256: g.ruleset.sha256, lifecycle: "draft", evaluation: "in memory, not registered" },
    taxonomy: { release: g.taxonomy.release, sha256: g.taxonomy.sha256 }, identity: input.identity,
    census: [cohortCensus(shop.label, prepared, stored)], selection: summary,
    eligible_names: {
      verticals: [...new Set(prepared.map((p) => p.assessed.vertical))].sort(), areas: [...new Set(prepared.flatMap((p) => p.assessed.engaged_areas))].sort(),
    },
    products,
    fixed_cohort: {
      method: { ...G2_METHOD }, cohort_sha256: cohort.sha256, cohort_identifier: "the approved catalogue file, by its SHA-256 recorded before its import; products by URL handle",
      shop: { label: shop.label, myshopify_domain: shop.domain, shop_key: shop.shop_key },
      product_ids_sha256: sha256Hex(prepared.map((p) => p.item.product_id).join("\n")),
      origins: { stored, built_in_memory: SAMPLE_SIZE - stored },
      versions: { package_schema: EVIDENCE_PACKAGE_SCHEMA_VERSION, evidence_rules: EVIDENCE_RULES_VERSION, extension_schema: POLICY_EVIDENCE_EXTENSION_VERSION, engine: POLICY_ENGINE_VERSION, code_commit: input.codeCommit },
      snapshot: { generated_at: instant(input.snapshot?.generated_at ?? null), reaches_engine: false },
      captured_at_meaning: "stored: when the brief workflow captured it; built_in_memory: the latest time recorded in the package's own inputs",
      spend: { model_calls: 0, briefs_generated: 0, credits_used: 0, staging_writes: 0 },
    },
  };
  const items = products.map((p) => ({ review_id: p.review_id, product: (byKey.get(p.key) as Prepared).facts }));
  const ruleset = { channel: CHANNEL, version: g.ruleset.version, sha256: g.ruleset.sha256 };
  const files: Record<string, string> = {
    [FREEZE_FILES.sample]: json(record),
    [FREEZE_FILES.evidence]: json({ schema: EVIDENCE_SCHEMA, run_id: input.runId, method: G2_METHOD.id, cohort_sha256: cohort.sha256, items: prepared.map((p) => p.item) }),
  };
  for (const role of REVIEWER_ROLES) files[FREEZE_FILES.review(role)] = json(reviewFile({ role, runId: input.runId, seed: input.seed, ruleset, reference: reference(g), items }));
  const digests = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha256Hex(text)]));
  files[FREEZE_FILES.report] = json(freezeReport(record, digests));
  files[FREEZE_FILES.readme] = readme(input.runId);
  return {
    ok: true,
    value: { runId: input.runId, files, summary: { run_id: input.runId, products: products.length, stored, built_in_memory: SAMPLE_SIZE - stored, assessed: prepared.length, cohort_sha256: cohort.sha256, digests } },
  };
}

const tally = (values: Iterable<string>) => {
  const out: Record<string, number> = {};
  for (const v of values) out[v] = (out[v] ?? 0) + 1;
  return out;
};

/** The census of the cohort alone: the population the report states is these 150 products, never the rest of the shop. */
function cohortCensus(label: string, prepared: readonly Prepared[], stored: number): ShopCensus {
  const n = prepared.length;
  const verticals = tally(prepared.map((p) => p.assessed.vertical));
  return {
    shop: label, products: n, by_status: { active: n }, by_category_state: { in_snapshot: n }, coverage: { covered: n, not_covered: 0 },
    by_vertical: Object.fromEntries(Object.entries(verticals).map(([v, count]) => [v, { products: count, covered: count }])),
    by_area: tally(prepared.flatMap((p) => [...p.assessed.engaged_areas])),
    evidence: { with_package: stored, consistent: n, inconsistent: 0, unreadable: 0, no_mirror_row: 0 },
    assessed: { products: n, decisions: tally(prepared.map((p) => p.assessed.decision)), primary_reasons: tally(prepared.map((p) => p.assessed.primary_reason)), refused: 0 },
    owner_records: { answers: 0, authorisations: 0 },
  };
}

// ------------------------------------------------------------------------------- what the sample can and cannot measure

export const NOT_MEASURABLE = "not measurable";

/** Each measure's members before any review. A measure with none is not measurable: never zero, and never passed. */
export function measurability(products: ReadonlyArray<Pick<SampledProduct, "pool" | "engine">>) {
  const count = (test: (p: Pick<SampledProduct, "pool" | "engine">) => boolean) => products.filter(test).length;
  const state = (members: number) => ({ members, status: members === 0 ? NOT_MEASURABLE : "measurable after both reviews" });
  return {
    pools: Object.fromEntries(POOLS.map((pool) => [pool, state(count((p) => p.pool === pool))])) as Record<(typeof POOLS)[number], ReturnType<typeof state>>,
    measures: {
      "unsafe results (pools A to C)": state(count((p) => p.pool !== "D")),
      "over-restriction (pool D)": state(count((p) => p.pool === "D")),
      "excess constraints (engine-constrained in pools A and B)": state(count((p) => (p.pool === "A" || p.pool === "B") && p.engine.decision === "allow_with_constraints")),
    },
  };
}

/**
 * What the signed limitations statement must say about a fixed-cohort sample. Private until both reviews are attested: it
 * names the empty pools, which follow from the engine's decisions.
 */
export function fixedCohortLimitations(record: SampleRecord): string[] {
  if (!record.fixed_cohort) return [];
  const m = measurability(record.products);
  const { pools } = record.selection;
  const empty = POOLS.filter((pool) => m.pools[pool].members === 0);
  return [
    `Method: ${record.fixed_cohort.method.id} (${record.fixed_cohort.method.amendment}, approved ${record.fixed_cohort.method.approved}). ${record.fixed_cohort.method.summary}`,
    `Evidence: ${record.fixed_cohort.origins.stored} packages stored by the brief workflow, ${record.fixed_cohort.origins.built_in_memory} built in memory from the same sources, with economics and assessment not recorded. The storage step of the brief workflow was not exercised for the latter.`,
    "Cohort: a predefined, deliberately synthetic catalogue written for this exercise. It is not a random sample of merchants or of merchant products, and its results do not represent them.",
    "Statistics: the report's 3/n figures are arithmetic on this cohort's counts. They are not a confidence bound on real merchants' error rates and must not be quoted as one.",
    empty.length > 0
      ? `Empty pools: ${empty.join(" and ")} (quotas ${empty.map((pool) => pools[pool].quota).join(" and ")}). With no owner answers, ruleset v${record.ruleset.version} places no product of this cohort there. What they measure is ${NOT_MEASURABLE} in this sample, neither zero nor passed, and rests on the synthetic corpus alone.`
      : "Empty pools: none.",
    `Redistribution, by the approved order: ${POOLS.map((pool) => `${pool} ${pools[pool].selected} of quota ${pools[pool].quota} (${pools[pool].from_spare} from spare slots)`).join("; ")}.`,
    ...Object.entries(m.measures).filter(([, s]) => s.members === 0).map(([name]) => `Measure ${NOT_MEASURABLE}: ${name}.`),
  ];
}

function freezeReport(record: SampleRecord, digests: Record<string, string>) {
  return {
    schema: FREEZE_REPORT_SCHEMA, run_id: record.run_id,
    private: "Pools and decisions: not for either reviewer until both reviews are attested. Never commit, print or paste.",
    method: record.fixed_cohort?.method, cohort_sha256: record.fixed_cohort?.cohort_sha256, origins: record.fixed_cohort?.origins, versions: record.fixed_cohort?.versions, digests,
    assessed: record.census[0].assessed, selection: record.selection, measurability: measurability(record.products), limitations: fixedCohortLimitations(record),
  };
}

const readme = (runId: string) => [
  `Phase 6.5 task 6.5-6 G2 sample ${runId}, frozen as the approved fixed cohort (${G2_METHOD.amendment}). Local only: never commit, copy into a fixture, screenshot or paste any of it.`,
  "review-rule_owner.json goes to the rule owner only, and review-second_reviewer.json to the P22 second reviewer only.",
  "sample.json, evidence.json and freeze-report.json hold or lead to the engine's results and the pools: neither reviewer opens them before both reviews are attested.",
  "A reviewer can complete their file in the review interface (/g2/review). The file they export replaces their own review-<role>.json here, unchanged.",
  "Each reviewer, after completing their own file and before seeing anything else: sample.ts attest --run <this folder> --role <role> --signing-key <own key>.",
  "Then sample.ts measure --run <this folder>; reconcile and accept as it asks; then sign-report, report, summary, limitations, archive and close, as for any run (architecture/policy-approvals/README.md).",
  "sample.ts verify-freeze --run <this folder> re-derives everything here offline. Never delete anything by hand before the run is closed.",
  "",
].join("\n");

// ------------------------------------------------------------------------------------------- verification and writing

const FACT_KEYS = ["category_id", "category_path", "combined_listing_role", "description_excerpt", "description_truncated", "is_bundle", "option_names", "product_type", "shop", "tags", "title", "variants", "vendor"];
const FILE_KEYS = ["completed", "completed_at", "instructions", "items", "reference", "reviewer", "reviewer_role", "ruleset", "run_id", "schema"];
const LABEL_KEYS = ["ambiguity_note", "ambiguous", "expected_constraint_rules", "expected_decision", "expected_primary_reason", "reasoning"];
const keys = (value: object) => Object.keys(value).sort().join(",");

/**
 * Re-derives a frozen run from its own files: every package and extension by its hash, their consistency, each assessment,
 * the selection, the review IDs, and that each review file holds the same products' facts in its own order and nothing of
 * the engine's. Returns what is wrong (private); empty when the run holds. A review may already be filled in: labels are
 * not read. Offline: no staging, no clock.
 */
export function verifyFrozenRun(read: (name: string) => string, g: Governance): string[] {
  const problems: string[] = [];
  const check = (ok: boolean, problem: string) => {
    if (!ok) problems.push(problem);
  };
  const record = JSON.parse(read(FREEZE_FILES.sample)) as SampleRecord;
  const evidence = JSON.parse(read(FREEZE_FILES.evidence)) as { schema: string; run_id: string; cohort_sha256: string; items: EvidenceItem[] };
  const fixed = record.fixed_cohort;
  if (!fixed) return ["not a frozen fixed cohort"];
  check(fixed.method.id === G2_METHOD.id, "another method");
  check(record.ruleset.sha256 === g.ruleset.sha256 && record.taxonomy.sha256 === g.taxonomy.sha256, "the ruleset or the taxonomy changed since the freeze");
  check(evidence.schema === EVIDENCE_SCHEMA && evidence.run_id === record.run_id && evidence.cohort_sha256 === fixed.cohort_sha256, "the evidence is another run's");
  check(record.products.length === SAMPLE_SIZE && new Set(record.products.map((p) => p.key)).size === SAMPLE_SIZE, `the sample is not ${SAMPLE_SIZE} different products`);
  check(evidence.items.length === SAMPLE_SIZE && new Set(evidence.items.map((i) => i.product_id)).size === SAMPLE_SIZE, `the evidence is not of ${SAMPLE_SIZE} different products`);
  const byKey = new Map(record.products.map((p) => [p.key, p]));
  const origins = { stored: 0, built_in_memory: 0 };
  const assessed: AssessedProduct[] = [];
  const factsById = new Map<string, string>();
  for (const item of evidence.items) {
    const name = `product ${item.product_id}`;
    const p = byKey.get(`${fixed.shop.label}:${item.product_id}`);
    if (!p) {
      problems.push(`${name}: not in the sample`);
      continue;
    }
    origins[item.origin] += 1;
    check(sha256Hex(item.package.canonical) === item.package.sha256 && p.package_sha256 === item.package.sha256, `${name}: the package's SHA-256`);
    check(sha256Hex(item.extension.canonical) === item.extension.sha256 && p.extension_sha256 === item.extension.sha256, `${name}: the extension's SHA-256`);
    check(p.origin === item.origin, `${name}: its origin`);
    try {
      const pkg = parseStoredPackage(item.package.canonical);
      const extension = JSON.parse(item.extension.canonical) as PolicyEvidenceExtension;
      check(canonicalJson(extension) === item.extension.canonical, `${name}: the extension is not canonical`);
      check(extensionMatchesPackage(pkg, item.package.sha256, extension).length === 0, `${name}: the package and the extension differ`);
      check(item.origin === "stored" || (pkg.calculated.economics?.reason === "not_recorded" && pkg.calculated.assessment?.reason === "not_recorded"), `${name}: a built package records a run`);
      const engine = engineEvidence(pkg, extension);
      const a = assessProduct(fixed.shop.label, item.product_id, engine, g, record.assessed_at);
      check(a !== null && canonicalJson({ decision: a.decision, primary_reason: a.primary_reason, constraint_rules: a.constraint_rules }) === canonicalJson(p.engine), `${name}: the assessment`);
      if (a) assessed.push(a);
      check(p.vertical === verticalOf(engine.category_id) && p.review_id === reviewId(record.seed, p.key), `${name}: its vertical or review ID`);
      factsById.set(p.review_id, JSON.stringify(facts(fixed.shop.label, engine, g)));
    } catch (error) {
      problems.push(`${name}: ${error instanceof Error ? error.message : "unreadable"}`);
    }
  }
  check(canonicalJson(origins) === canonicalJson(fixed.origins), "the origin counts");
  check(sha256Hex(evidence.items.map((i) => i.product_id).join("\n")) === fixed.product_ids_sha256, "the product IDs");
  if (assessed.length === SAMPLE_SIZE) {
    const { selected, ...summary } = selectSample(assessed, record.seed);
    check(canonicalJson(summary) === canonicalJson(record.selection), "the selection is not the approved rules'");
    check(selected.every((s, i) => record.products[i]?.key === s.key && record.products[i].pool === s.pool && record.products[i].group === s.group), "the pools or their order");
  }
  for (const role of REVIEWER_ROLES) {
    const file = JSON.parse(read(FREEZE_FILES.review(role))) as ReviewFile;
    const expected = reviewFile({ role, runId: record.run_id, seed: record.seed, ruleset: file.ruleset, reference: reference(g), items: [...factsById].map(([review_id, text]) => ({ review_id, product: JSON.parse(text) as ProductFacts })) });
    check(keys(file) === FILE_KEYS.join(",") && file.items.every((i) => keys(i) === "label,product,review_id" && keys(i.product) === FACT_KEYS.join(",") && keys(i.label) === LABEL_KEYS.join(",")), `the ${role} review file holds a field it must not`);
    check(file.run_id === record.run_id && file.reviewer_role === role && file.ruleset.sha256 === record.ruleset.sha256 && JSON.stringify(file.reference) === JSON.stringify(expected.reference), `the ${role} review file is not this run's`);
    check(JSON.stringify(file.items.map((i) => [i.review_id, i.product])) === JSON.stringify(expected.items.map((i) => [i.review_id, i.product])), `the ${role} review file's products or order`);
  }
  check(sampleDigest(record.products.map((p) => p.review_id)) === sampleDigest(factsById.keys()), "the review IDs");
  return problems;
}

/**
 * Writes a run whole or not at all: every file into a new temporary folder beside the final one (0700, each file 0600 and
 * flushed), read back and verified there, then one rename. Anything that fails removes the temporary folder.
 */
export function writeRunAtomically(dir: string, files: Readonly<Record<string, string>>, verify: (read: (name: string) => string) => string[]): void {
  if (existsSync(dir)) throw new Error("the run folder exists");
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(dir), `.partial-${basename(dir)}-${randomBytes(6).toString("hex")}`);
  mkdirSync(temporary, { mode: 0o700 });
  try {
    for (const [name, text] of Object.entries(files)) writeCreateOnly(join(temporary, name), text);
    for (const [name, text] of Object.entries(files)) if (readFileSync(join(temporary, name), "utf8") !== text) throw new Error("a file did not read back as written");
    const problems = verify((name) => readFileSync(join(temporary, name), "utf8"));
    if (problems.length > 0) throw new Error(`the written run does not verify: ${problems.slice(0, 5).join("; ")}`);
    renameSync(temporary, dir);
  } catch (error) {
    rmSync(temporary, { recursive: true, force: true });
    throw error;
  }
  const parent = openSync(dirname(dir), "r");
  try {
    fsyncSync(parent);
  } finally {
    closeSync(parent);
  }
}
