/**
 * Phase 6.5, task 6.5-6: the read-only staging census and the human-reviewed sample (spec "The staging census and the
 * review sample are read-only operator commands for policy validation"). Operator tooling, run by the main agent or the
 * rule owner; no application code imports it.
 *
 *   pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/sample.ts census \
 *     --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk
 *   ... sample.ts draw --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --seed <seed>
 *   ... sample.ts freeze --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --cohort <approved catalogue file> \
 *         --expect-cohort-sha256 <its recorded SHA-256> --expect-stored <packages to reuse> --seed <seed>
 *   ... sample.ts verify-freeze --run evals/policy/.local/<run id>
 *   ... sample.ts attest --run evals/policy/.local/<run id> --role <rule_owner|second_reviewer> --signing-key <own key>
 *   ... sample.ts measure --run evals/policy/.local/<run id>
 *   ... sample.ts sign-report --run evals/policy/.local/<run id> --role <rule_owner|second_reviewer>
 *   ... sample.ts sign-report --run evals/policy/.local/<run id> --role <role> --signing-key <own key> --confirm <body sha256>
 *   ... sample.ts report --run evals/policy/.local/<run id>
 *   ... sample.ts summary --run evals/policy/.local/<run id>
 *   ... sample.ts limitations --run evals/policy/.local/<run id>
 *   ... sample.ts recipients-check
 *   ... sample.ts recipient-proof --identity <own age identity> [--as <own age recipient>]
 *   ... sample.ts archive --run evals/policy/.local/<run id> --write-env <evidence write env file> [--read-env <file>] \
 *         --identity <own age identity> [--as <recipient>]
 *   ... sample.ts fetch --sha256 <report sha256> --size <bytes> --out evals/policy/.local/<run id>/fetched-sample-report.json \
 *         --read-env <evidence read env file> --identity <own age identity> [--as <recipient>]
 *   ... sample.ts close --run evals/policy/.local/<run id> --write-env <file> [--read-env <file>] --identity <own age identity>
 *   (archive, fetch and close take --store-dir <dir> in place of the env files: a local create-only stand-in for the
 *   bucket, for rehearsals and tests, never for real evidence; with it, --recipients <file> may replace the reviewed list)
 *   ... sample.ts evidence-acceptance --write-env <file> --read-env <file> [--other-buckets <bucket>,<bucket>]
 *   ... sample.ts evidence-probe --probe-env <another credential, in the same four names> --bucket <evidence bucket>
 *   (the owner's live acceptance of the bucket, Stage C: scratch keys under acceptance/ only; scripts/ops/runbooks/policy-evidence.md)
 *
 * census and draw read staging inside one read-only transaction (staging.ts verifies the target first) and never
 * write to it: no assessment, extension, answer or authorisation is recorded, and no ruleset is registered. The
 * reviewed draft Meta ruleset is evaluated in memory (purpose corpus_evaluation), as the corpus is. A product is
 * assessed only with its own stored Task 4 package and the policy evidence extension built in memory from the mirror,
 * which must describe the same product sync (extensionMatchesPackage); draw rebuilds and invents nothing, and a product
 * without that evidence is not assessed and is reported. No owner answers or authorisations exist on staging (checked).
 *
 * freeze (G2-AM-1, sample-freeze.ts) makes the same files for the approved fixed cohort instead of drawing: a product's
 * stored package is reused byte for byte, and a missing one is built in memory by Task 4's builder, in this command only.
 * It refuses the whole cohort if one product fails, and prints no pool, decision, seed or product.
 *
 * draw writes, only inside the gitignored evals/policy/.local/<run id>/: the sample with the engine's results
 * (sample.json, for measurement only), and one blind review file per reviewer, with no engine result or pool. The rest
 * is offline, in that folder (PR #104 remediation; sample-report.ts):
 *   - attest: a reviewer, having completed their own review, signs a label attestation with their own key (the rule
 *     owner's rule_owner key, the second reviewer's p22_second_reviewer key; authority.ts). Refused once a
 *     reconciliation exists, so every attestation is made blind;
 *   - measure: checks both reviews and verifies both attestations (a review changed after its attestation is refused),
 *     only then writes the reconciliation of the disagreements, then the rule owner's acceptance of every
 *     over-restriction and excess constraint, and, when all are complete, the report body: aggregate counts only;
 *   - sign-report: each reviewer first reads the whole aggregate report, validated, with its SHA-256 and whose key signs
 *     it; then signs exactly that body with their own key, repeating its SHA-256 as --confirm;
 *   - report: writes the private report (the body and both signatures, canonical JSON) to sample-report.json, mode 0600,
 *     once validateSampleReport accepts it, exactly as the activation command will validate it. It holds no product,
 *     merchant, customer, review ID or label, but it does hold reviewer names, times, signatures and small counts, so it
 *     is never committed (PR 2, D2 to D4);
 *   - summary: writes the exact public summary (sample-summary.ts), which the authority record carries in its place;
 *   - limitations: names (no counts) the covered areas and the verticals with no eligible staging product, for the
 *     signed limitations statement (D4);
 *   - archive, fetch, close: the encrypted private archive (evidence-envelope.ts, evidence-store.ts). The evidence
 *     credentials come only from their own env files, never the process environment; the age identity stays the
 *     operator's.
 * Nothing here prints report content: the seed, a group, vertical or cell figure, a reviewer's name, an attestation, a
 * signature, a review or a validation detail. What a reviewer must read (the statement they attest, the report they
 * sign) and every detailed problem list are written to files in the run's folder, mode 0600; the console gets paths,
 * digests, stages and counts of problems.
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseStoredPackage } from "@/modules/briefs/evidence-package/build";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import type { EvidenceSource } from "@/modules/briefs/evidence-package/build";
import type { PolicyProductEvidence } from "@/modules/policy/contract";
import { categoryCoverage } from "@/modules/policy/engine";
import {
  buildPolicyEvidenceExtension, engineEvidence, extensionMatchesPackage, readExtensionMirror, type MirrorProduct, type MirrorReads, type MirrorVariant, type NamedMetafield,
} from "@/modules/policy/extension";
import type { StoreData } from "@/lib/store-data";
import { TEST_SHOP_DOMAINS } from "../../../evals/brief/config.mjs";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import {
  NAMESPACES, parseTrustRoot, personFor, samePerson, signersFor, sshKeygenSign, sshKeygenVerifier, TRUST_ROOT_PATH, verifySigned, type TrustRoot,
} from "./authority";
import {
  acceptanceTemplate, checkAcceptance, checkReconciliation, checkReview, labelsAgree, measureSample, placement, POOLS, reconciliationTemplate, REVIEWER_ROLES, reviewFile,
  reviewId, selectSample, SEED_PATTERN, type AssessedProduct, type Label, type Pool, type ReviewerRole, type SampledProduct, type SampleSelection,
} from "./sample-core";
import {
  labelAttestationProblems, labelStatement, renderReportBody, REVIEWER_TRUST_ROLE, reportBody, reportBodySchema, reportBodyText, SAMPLE_REPORT_SCHEMA, sampleDigest,
  sha256Hex, validateReportBody, validateSampleReport, type LabelAttestation, type ReportBody, type ReportContext,
} from "./sample-report";
import { evidenceAcceptance, evidenceProbe } from "./evidence-acceptance";
import { ageKem, heldRecipients, open, parseRecipients, recipientProblems, RECIPIENTS_PATH, seal, type Recipient } from "./evidence-envelope";
import {
  archiveReport, BUCKET_NAME, closeRun, evidenceKey, fetchReport, loadEvidenceEnv, localStore, operatorFile, r2Store, RUN_FILES, type ObjectStore, type Runtime,
} from "./evidence-store";
import { fixedCohortLimitations, freezeCohort, readCohort, verifyFrozenRun, writeRunAtomically, type CohortRow, type FreezeProblem, type G2_METHOD, type Origin } from "./sample-freeze";
import { assessProduct, CHANNEL, draftGovernance, facts, POLICY, reference, Refused, ROOT, verticalOf, type Governance } from "./sample-governance";
import { sampleSummary } from "./sample-summary";
import { connectStaging, readEnvFile, stagingTarget, withReadOnly, type Query, type StagingIdentity } from "./staging";

const LOCAL = join(ROOT, "evals/policy/.local");
export const SAMPLE_SCHEMA = "omnitarget.policy.sample.v1";

// ------------------------------------------------------------------------------------------------------ arguments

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
      const result = assessProduct(label, productId, evidence, g, assessedAt);
      if (!result) {
        c.assessed.refused += 1;
        continue;
      }
      c.assessed.products += 1;
      bump(c.assessed.decisions, result.decision);
      bump(c.assessed.primary_reasons, result.primary_reason);
      assessed.push({ product: result, evidence, package_sha256: row.sha256, extension_sha256: built.sha256 });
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
const readText = (path: string): string => readFileSync(localPath(path), "utf8");

/**
 * Something only the operator may read (what a reviewer attests or signs, a problem list): written to the run's folder,
 * mode 0600, replacing an earlier copy, never printed. Returns its path relative to the repository, for the console.
 */
function privately(dir: string, name: string, content: unknown): string {
  const path = localPath(join(dir, name));
  writeFileSync(path, typeof content === "string" ? content : `${JSON.stringify(content, null, 1)}\n`, { mode: 0o600 });
  return relative(ROOT, path);
}
const readJson = (path: string): unknown => JSON.parse(readText(path));

/** The trust root on origin/staging (authority.ts): whose keys sign the attestations and the report. */
function stagingTrust(): TrustRoot {
  let text: string;
  try {
    text = execFileSync("git", ["show", `origin/staging:${TRUST_ROOT_PATH}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    throw new Refused(`no trust root at origin/staging:${TRUST_ROOT_PATH}: fetch origin`);
  }
  const trust = parseTrustRoot(JSON.parse(text));
  if (!trust.ok) throw new Refused(trust.problems.join("; "));
  return trust.root;
}

/** Who must have done each review: the reviewed ruleset's approver (the rule owner) and the trust root's P22 reviewer. */
function reviewerFor(role: ReviewerRole, g: Governance, trust: TrustRoot): string {
  const person = role === "rule_owner" ? (g.content.approval as { approver?: unknown } | undefined)?.approver : personFor(trust, "p22_second_reviewer");
  if (typeof person !== "string") throw new Refused(role === "rule_owner" ? "the ruleset names no approver" : "the trust root names no single P22 second reviewer: the owner must provision one");
  return person;
}

const roleOf = (value: string): ReviewerRole => {
  if (!(REVIEWER_ROLES as readonly string[]).includes(value)) throw new Refused(`--role is ${REVIEWER_ROLES.join(" or ")}`);
  return value as ReviewerRole;
};

/** What a run was made from. A run drawn from stored packages (`draw`) has no `fixed_cohort`; a frozen one (`freeze`, G2-AM-1) does. */
export interface SampleRecord {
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
  /** Which verticals and areas have any eligible product (names only), for the limitations statement (D4). */
  eligible_names: { verticals: string[]; areas: string[] };
  products: Array<SampledProduct & {
    key: string; package_sha256: string; extension_sha256: string;
    /** A frozen run only: where the package came from and the times it and its product record. */
    origin?: Origin; package_captured_at?: string; product_synced_at?: string | null; product_updated_at?: string | null;
  }>;
  fixed_cohort?: {
    method: typeof G2_METHOD;
    cohort_sha256: string;
    cohort_identifier: string;
    shop: { label: string; myshopify_domain: string; shop_key: number };
    product_ids_sha256: string;
    origins: Record<Origin, number>;
    versions: { package_schema: number; evidence_rules: number; extension_schema: number; engine: number; code_commit: string };
    snapshot: { generated_at: string | null; reaches_engine: false };
    captured_at_meaning: string;
    spend: { model_calls: 0; briefs_generated: 0; credits_used: 0; staging_writes: 0 };
  };
}

/** Pool-level totals only: what the public summary may also show (D4); never a group. */
const poolTotals = (selection: Omit<SampleSelection, "selected">) => Object.fromEntries(POOLS.map((pool) => {
  const { eligible, quota, selected, from_spare } = selection.pools[pool];
  return [pool, { eligible, quota, selected, from_spare }];
}));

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
    // Nothing is eligible: no review file is written, and nothing is kept locally. The shortfall is reported, pool by pool.
    return { run_id: runId, sampled: 0, shortfall: summary.shortfall, files_written: false, pools: poolTotals(summary) };
  }
  const eligible = read.assessed.filter((a) => !("excluded" in placement(a.product)));
  const record: SampleRecord = {
    schema: SAMPLE_SCHEMA, run_id: runId, created_at: createdAt, seed, assessed_at: createdAt,
    ruleset: { channel: CHANNEL, version: g.ruleset.version, sha256: g.ruleset.sha256, lifecycle: "draft", evaluation: "in memory, not registered" },
    taxonomy: { release: g.taxonomy.release, sha256: g.taxonomy.sha256 }, identity: read.identity, census: read.census, selection: summary,
    eligible_names: {
      verticals: [...new Set(eligible.map((a) => a.product.vertical))].sort(),
      areas: [...new Set(eligible.flatMap((a) => a.product.engaged_areas))].sort(),
    },
    products,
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
    "review-rule_owner.json goes to the rule owner only, and review-second_reviewer.json to the P22 second reviewer only.",
    "sample.json holds the engine's results and the pools: nobody opens it, and it is never shown to a reviewer.",
    "Each reviewer, after completing their own file and before seeing anything else: sample.ts attest --run <this folder> --role <role> --signing-key <own key>.",
    "Then sample.ts measure --run <this folder>; reconcile and accept as it asks; then each reviewer runs sample.ts sign-report --run <this folder> --role <role>, reads the report it writes (report-view-<role>.txt), and signs it with --signing-key <own key> --confirm <the SHA-256 it shows>; then sample.ts report and sample.ts summary.",
    "Then the rule owner archives the report (sample.ts archive) and, once it is verified, closes the run (sample.ts close), which removes this folder's files but the receipt and the public summary. Never delete anything by hand before then.",
    "",
  ].join("\n"), { mode: 0o600, flag: "wx" });
  return { run_id: runId, folder: relative(ROOT, dir), sampled: products.length, shortfall: summary.shortfall, pools: poolTotals(summary) };
}

/** The commit the freeze runs from. The code that decides must be committed, so the record can name it. */
function committedCode(): string {
  const git = (...rest: string[]) => execFileSync("git", rest, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  if (git("status", "--porcelain", "--untracked-files=all", "--", "src", "scripts", "evals", "package.json", "pnpm-lock.yaml") !== "") throw new Refused("the code has uncommitted changes: commit them, so the run can name the commit it was made by");
  return git("rev-parse", "HEAD");
}

/** A refused freeze leaves no run: its problems go to one private file beside the runs, and the console gets their number. */
function refuseFreeze(stage: string, problems: readonly FreezeProblem[]): never {
  const at = new Date().toISOString();
  mkdirSync(LOCAL, { recursive: true, mode: 0o700 });
  const path = localPath(join(LOCAL, `freeze-refused-${at.replace(/[-:.]/g, "")}.json`));
  writeFileSync(path, `${JSON.stringify({ at, stage, problems }, null, 1)}\n`, { mode: 0o600, flag: "wx" });
  throw new Refused(`nothing was frozen: ${problems.length} problem(s) at "${stage}", listed in ${relative(ROOT, path)}`);
}

/** Everything the freeze needs of the approved shop, read in the one read-only transaction. */
async function readCohortRows(query: Query, handles: readonly string[], g: Governance) {
  const domain = TEST_SHOP_DOMAINS[0];
  const shops = await query<{ shop_key: number; workspace_id: string; actor: string }>(`select s.shop_key, b.workspace_id, w.owner_clerk_user_id as actor
    from public.shops s join public.shop_bindings b on b.shop_id = s.id and b.released_at is null join public.workspaces w on w.id = b.workspace_id and w.status = 'active'
    where s.myshopify_domain = $1`, [domain]);
  if (shops.length !== 1) throw new Refused("the approved shop is not bound to exactly one active workspace on staging");
  const shopKey = Number(shops[0].shop_key);
  const { workspace_id: workspaceId, actor } = shops[0];
  const [owner] = await query<{ answers: string; authorisations: string }>(`select (select count(*) from public.policy_review_answers where shop_key = $1) as answers,
    (select count(*) from public.policy_authorisation_records where shop_key = $1) as authorisations`, [shopKey]);
  const products = await query<MirrorProduct & { handle: string; source: EvidenceSource | null }>(`select handle, shopify_id, title, vendor, category, category_id, description_excerpt,
      description_truncated, is_bundle, combined_listing_role, option_names, shopify_updated_at, synced_at, public.brief_evidence_source($2, $3, shopify_id) as source
    from public.products where shop_key = $1 and handle = any($4::text[]) order by shopify_id`, [shopKey, workspaceId, actor, handles]);
  const ids = products.map((p) => Number(p.shopify_id));
  const variants = await query<MirrorVariant & { product_id: number }>(`select product_shopify_id as product_id, shopify_id, title, selected_options, requires_components, shopify_updated_at, synced_at
    from public.product_variants where shop_key = $1 and product_shopify_id = any($2::bigint[]) order by shopify_id`, [shopKey, ids]);
  const packages = await query<{ product_shopify_id: string; sha256: string; canonical: string }>(`select distinct on (product_shopify_id) product_shopify_id, sha256, canonical
    from public.brief_evidence_packages where workspace_id = $1 and shop_key = $2 and product_shopify_id = any($3::bigint[]) order by product_shopify_id, captured_at desc, sha256`, [workspaceId, shopKey, ids]);
  const [insights] = await query<{ data: StoreData }>("select data from public.shop_insights where shop_key = $1", [shopKey]);
  // The product and variant rows above, through the extension's own reader; a named metafield is still read one by one.
  const mirror = pgMirror(query);
  const reads: MirrorReads = {
    ...mirror,
    product: async (_shop, id) => products.find((p) => Number(p.shopify_id) === id) ?? null,
    variants: async (_shop, id) => variants.filter((v) => Number(v.product_id) === id),
  };
  const rows: CohortRow[] = [];
  for (const p of products) {
    const id = Number(p.shopify_id);
    const stored = packages.find((row) => Number(row.product_shopify_id) === id);
    rows.push({
      handle: p.handle, source: p.source, mirror: await readExtensionMirror(reads, shopKey, id, g.named as readonly NamedMetafield[]),
      stored: stored ? { sha256: stored.sha256, canonical: stored.canonical } : null,
    });
  }
  return {
    rows, snapshot: insights?.data ?? null, shop: { label: shopLabel(domain), shop_key: shopKey, domain, workspace_id: workspaceId },
    ownerRecords: { answers: Number(owner.answers), authorisations: Number(owner.authorisations) },
  };
}

/**
 * The approved fixed cohort, frozen (G2-AM-1; sample-freeze.ts). Reads staging in the one read-only transaction; writes
 * only the run's private folder, whole or not at all. The console gets counts, digests and the folder: never a pool, a
 * decision, the seed or a product. The cohort file's SHA-256 is the operator's to give, from the record made when it was approved.
 */
async function freeze(argv: readonly string[]) {
  const flags = args(argv, ["--env-file", "--expect-ref", "--cohort", "--expect-cohort-sha256", "--expect-stored", "--seed"]);
  const seed = required(flags, "--seed");
  if (!SEED_PATTERN.test(seed)) throw new Refused("--seed is 4 to 64 letters, digits, '.', '_' or '-'");
  const expectStored = Number(required(flags, "--expect-stored"));
  if (!Number.isInteger(expectStored) || expectStored < 0) throw new Refused("--expect-stored is how many stored packages will be reused");
  const codeCommit = committedCode();
  let text: string;
  try {
    text = readFileSync(resolve(required(flags, "--cohort")), "utf8");
  } catch {
    throw new Refused("the cohort file cannot be read");
  }
  const cohort = readCohort(text, required(flags, "--expect-cohort-sha256"));
  if (!cohort.ok) refuseFreeze(cohort.stage, cohort.problems);
  const g = draftGovernance();
  const createdAt = new Date().toISOString();
  const runId = `p656-${createdAt.replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}`;
  const dir = localPath(join(LOCAL, runId));
  const read = await staging(flags, async (query, identity) => ({ identity, ...(await readCohortRows(query, cohort.value.products.map((p) => p.handle), g)) }));
  const frozen = freezeCohort({ ...read, cohort: cohort.value, approvedDomain: TEST_SHOP_DOMAINS[0], expectStored, g, seed, runId, createdAt, codeCommit });
  if (!frozen.ok) refuseFreeze(frozen.stage, frozen.problems);
  try {
    writeRunAtomically(dir, frozen.value.files, (name) => verifyFrozenRun(name, g));
  } catch (error) {
    refuseFreeze("writing and verifying the run", [{ product: null, problem: error instanceof Error ? error.message : String(error) }]);
  }
  return { ...frozen.value.summary, folder: relative(ROOT, dir), verified: true, private: "pools, redistribution and what cannot be measured are in the folder's freeze-report.json, for neither reviewer until both reviews are attested" };
}

/** Re-derives a frozen run from its own files, offline. The console gets the number of problems; the list is private. */
function verifyFreeze(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const dir = localPath(required(flags, "--run"));
  const problems = verifyFrozenRun((name) => readText(join(dir, name)), draftGovernance());
  if (problems.length > 0) throw new Refused(`the frozen run does not verify: ${problems.length} problem(s), listed in ${privately(dir, "verify-problems.json", problems)}`);
  const { record, sha256 } = readSample(dir);
  return { run_id: record.run_id, verified: true, products: record.products.length, origins: record.fixed_cohort?.origins, cohort_sha256: record.fixed_cohort?.cohort_sha256, sample_record_sha256: sha256 };
}

/** sample.json, and the SHA-256 of its exact bytes (which both attestations and the report name). */
function readSample(dir: string): { record: SampleRecord; sha256: string } {
  const text = readText(join(dir, "sample.json"));
  const record = JSON.parse(text) as SampleRecord;
  if (record.schema !== SAMPLE_SCHEMA) throw new Refused("not a sample record");
  return { record, sha256: sha256Hex(text) };
}

interface RunContext {
  dir: string;
  record: SampleRecord;
  sampleRecordSha256: string;
  sampleDigest: string;
  g: Governance;
  trust: TrustRoot;
  rules: Set<string>;
  reviewIds: Set<string>;
}

function runContext(dirFlag: string): RunContext {
  const dir = localPath(dirFlag);
  const { record, sha256 } = readSample(dir);
  const g = draftGovernance();
  if (g.ruleset.sha256 !== record.ruleset.sha256) throw new Refused("the ruleset changed since the sample was drawn: draw a new sample");
  const reviewIds = new Set(record.products.map((p) => p.review_id));
  if (reviewIds.size === 0) throw new Refused("the sample is empty: there is nothing to review, attest or measure");
  return {
    dir, record, sampleRecordSha256: sha256, sampleDigest: sampleDigest(reviewIds), g, trust: stagingTrust(),
    rules: new Set(reference(g).constraint_rules.map((r) => r.id)), reviewIds,
  };
}

const expectation = (ctx: RunContext, role: ReviewerRole, person: string, reviewText: string) => ({
  role, person, run_id: ctx.record.run_id, seed: ctx.record.seed, ruleset_sha256: ctx.record.ruleset.sha256, sample_digest: ctx.sampleDigest,
  sample_record_sha256: ctx.sampleRecordSha256, review_file_sha256: sha256Hex(reviewText), labels: ctx.reviewIds.size,
});

/** A reviewer attests their own completed review with their own key, before any reconciliation exists. */
function attest(argv: readonly string[]) {
  const flags = args(argv, ["--run", "--role", "--signing-key"]);
  const ctx = runContext(required(flags, "--run"));
  const role = roleOf(required(flags, "--role"));
  if (existsSync(join(ctx.dir, "reconciliation.json"))) throw new Refused("the reconciliation has begun: an attestation made now would not be blind");
  const path = join(ctx.dir, `attestation-${role}.json`);
  if (existsSync(path)) throw new Refused(`the ${role} review is already attested`);
  const person = reviewerFor(role, ctx.g, ctx.trust);
  const reviewText = readText(join(ctx.dir, `review-${role}.json`));
  const checked = checkReview(JSON.parse(reviewText), { runId: ctx.record.run_id, role, reviewIds: ctx.reviewIds, rules: ctx.rules });
  if (!checked.ok) throw new Refused(`the ${role} review is not complete: ${checked.problems.slice(0, 10).join("; ")}`);
  if (checked.value.reviewer !== person) throw new Refused(`the ${role} review names ${checked.value.reviewer}; it must be ${person}, as the trust root and the ruleset name them`);
  const expected = expectation(ctx, role, person, reviewText);
  const { review_file_sha256: reviewSha, ...rest } = expected;
  const statement = labelStatement({ ...rest, review_file_sha256: reviewSha, completed_at: checked.value.completed_at });
  const view = privately(ctx.dir, `attestation-statement-${role}.json`, statement);
  process.stderr.write(`The statement you are about to sign (namespace ${NAMESPACES.sample_labels}) is in ${view}: read it before you use your key.\n`);
  const signature = sshKeygenSign(resolve(required(flags, "--signing-key")), NAMESPACES.sample_labels, canonicalJson(statement), { interactive: true });
  const attestation: LabelAttestation = { statement, signature };
  const problems = labelAttestationProblems(attestation, expected, ctx.trust, sshKeygenVerifier);
  if (problems.length > 0) throw new Refused(problems.join("; "));
  writeLocal(path, attestation);
  return { attested: role, run_id: ctx.record.run_id };
}

/** The final label of every sampled product: the agreed one, or the reconciled one. Needs both attested reviews first. */
function finalLabels(ctx: RunContext, write: boolean) {
  const status: Record<string, unknown> = {};
  const reviews = new Map<ReviewerRole, { person: string; labels: Map<string, Label>; attestation: LabelAttestation }>();
  for (const role of REVIEWER_ROLES) {
    const person = reviewerFor(role, ctx.g, ctx.trust);
    const reviewText = readText(join(ctx.dir, `review-${role}.json`));
    const checked = checkReview(JSON.parse(reviewText), { runId: ctx.record.run_id, role, reviewIds: ctx.reviewIds, rules: ctx.rules });
    if (!checked.ok) {
      status[role] = { complete: false, problems: checked.problems.slice(0, 20), problem_count: checked.problems.length };
      continue;
    }
    const path = join(ctx.dir, `attestation-${role}.json`);
    if (!existsSync(path)) {
      status[role] = { complete: true, attested: false };
      continue;
    }
    const attestation = readJson(path) as LabelAttestation;
    const problems = labelAttestationProblems(attestation, expectation(ctx, role, person, reviewText), ctx.trust, sshKeygenVerifier);
    if (checked.value.reviewer !== person) problems.push(`the ${role} review names ${checked.value.reviewer}, not ${person}`);
    if (problems.length > 0) {
      status[role] = { complete: true, attested: false, problems };
      continue;
    }
    status[role] = { complete: true, attested: true };
    reviews.set(role, { person, labels: checked.value.labels, attestation });
  }
  const owner = reviews.get("rule_owner");
  const second = reviews.get("second_reviewer");
  if (!owner || !second) return { ok: false as const, stage: "reviews or attestations outstanding", status };
  if (samePerson(owner.person, second.person)) return { ok: false as const, stage: "the two reviews are the same person's", status };
  const disagreements = new Map<string, { rule_owner: Label; second_reviewer: Label }>();
  for (const id of ctx.reviewIds) {
    const a = owner.labels.get(id) as Label;
    const b = second.labels.get(id) as Label;
    if (!labelsAgree(a, b)) disagreements.set(id, { rule_owner: a, second_reviewer: b });
  }
  const labels = new Map<string, Label>([...ctx.reviewIds].map((id) => [id, owner.labels.get(id) as Label]));
  let reconciliation: ReportBody["reconciliation"] = { disagreements: disagreements.size, reconciled: 0, file_sha256: null };
  if (disagreements.size > 0) {
    const path = join(ctx.dir, "reconciliation.json");
    if (!existsSync(path)) {
      if (!write) return { ok: false as const, stage: "reconciliation outstanding", status, reconciliation };
      writeLocal(path, reconciliationTemplate(ctx.record.run_id, [...disagreements].map(([review_id, d]) => ({ review_id, ...d }))));
      return { ok: false as const, stage: "reconciliation outstanding (template written)", status, reconciliation };
    }
    const text = readText(path);
    const checked = checkReconciliation(JSON.parse(text), { runId: ctx.record.run_id, reviewers: { rule_owner: owner.person, second_reviewer: second.person }, rules: ctx.rules, disagreements });
    if (!checked.ok) return { ok: false as const, stage: "reconciliation outstanding", status, reconciliation, problems: checked.problems.slice(0, 20) };
    for (const [id, r] of checked.value) labels.set(id, r.label);
    reconciliation = { disagreements: disagreements.size, reconciled: checked.value.size, file_sha256: sha256Hex(text) };
  }
  return { ok: true as const, labels, owner, second, status, reconciliation };
}

const headerOf = (ctx: RunContext) => ({ run_id: ctx.record.run_id, ruleset_sha256: ctx.record.ruleset.sha256 });

/** What the report is validated against: this ruleset, its rule owner and the trust root's P22 reviewer. */
const reportContext = (ctx: RunContext): ReportContext => ({
  channel: CHANNEL, version: ctx.g.ruleset.version, contentSha256: ctx.g.ruleset.sha256,
  ruleOwner: reviewerFor("rule_owner", ctx.g, ctx.trust), secondReviewer: reviewerFor("second_reviewer", ctx.g, ctx.trust), trust: ctx.trust, verify: sshKeygenVerifier,
});

/**
 * The report body the local files give now (both attested reviews, the reconciliation and the acceptance), or the stage
 * still outstanding. Only `measure` passes `write`, to write the reconciliation or acceptance template when it is due.
 */
function measuredBody(ctx: RunContext, write: boolean): { ok: true; body: ReportBody } | { ok: false; outcome: Record<string, unknown> } {
  const header = headerOf(ctx);
  const labels = finalLabels(ctx, write);
  if (!labels.ok) return { ok: false, outcome: { ...header, stage: labels.stage, reviews: labels.status, reconciliation: "reconciliation" in labels ? labels.reconciliation : null } };
  const m = measureSample(ctx.record.products, labels.labels);
  let acceptance: ReportBody["acceptance"] = { required: 0, explained: 0, accepted: 0, rejected: 0, file_sha256: null };
  if (m.to_accept.length > 0) {
    const path = join(ctx.dir, "acceptance.json");
    if (!existsSync(path)) {
      if (!write) return { ok: false, outcome: { ...header, stage: "acceptance outstanding", required: m.to_accept.length } };
      writeLocal(path, acceptanceTemplate(ctx.record.run_id, m.to_accept));
      return { ok: false, outcome: { ...header, stage: "acceptance outstanding (template written)", required: m.to_accept.length } };
    }
    const text = readText(path);
    const checked = checkAcceptance(JSON.parse(text), { runId: ctx.record.run_id, ruleOwner: labels.owner.person, items: new Map(m.to_accept.map((x) => [x.review_id, x.outcome_class])) });
    if (!checked.ok) return { ok: false, outcome: { ...header, stage: "acceptance outstanding", required: m.to_accept.length, problems: checked.problems.slice(0, 20) } };
    acceptance = { required: m.to_accept.length, explained: m.to_accept.length, ...checked.value, file_sha256: sha256Hex(text) };
  }
  const census = ctx.record.census;
  const assessed = census.reduce((n, shop) => n + shop.assessed.products, 0);
  const excluded = { not_covered: ctx.record.selection.excluded.not_covered ?? 0, ruleset_problem: ctx.record.selection.excluded.ruleset_problem ?? 0 };
  return {
    ok: true,
    body: reportBody({
      run: { run_id: ctx.record.run_id, seed: ctx.record.seed, assessed_at: ctx.record.assessed_at, sample_record_sha256: ctx.sampleRecordSha256, sample_digest: ctx.sampleDigest },
      ruleset: { channel: ctx.record.ruleset.channel, version: ctx.record.ruleset.version, sha256: ctx.record.ruleset.sha256 },
      population: { assessed, eligible: assessed - excluded.not_covered - excluded.ruleset_problem, excluded },
      selection: ctx.record.selection, reviews: { rule_owner: labels.owner.attestation, second_reviewer: labels.second.attestation },
      reconciliation: labels.reconciliation, measurement: m, acceptance,
    }),
  };
}

/** Checks the reviews, attestations, reconciliation and acceptance; when all are complete, writes the report body. */
function measure(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const ctx = runContext(required(flags, "--run"));
  const measured = measuredBody(ctx, true);
  if (!measured.ok) {
    const details = privately(ctx.dir, "measure-status.json", measured.outcome);
    return { ...headerOf(ctx), stage: measured.outcome.stage, details };
  }
  const { body } = measured;
  const path = join(ctx.dir, "report-body.json");
  const text = reportBodyText(body);
  if (existsSync(path)) {
    if (readText(path) !== text) throw new Refused("report-body.json differs from the measurement now: something changed since it was written");
  } else writeFileSync(localPath(path), text, { mode: 0o600, flag: "wx" });
  const validation = validateReportBody(body, reportContext(ctx));
  return {
    ...headerOf(ctx), stage: "measured: each reviewer now reads the report and signs it (sign-report)", body_sha256: sha256Hex(text), gate_passed: validation.gate.passed,
    ...(validation.problems.length > 0 ? { problems: validation.problems.length, details: privately(ctx.dir, "measure-problems.json", validation.problems) } : {}),
  };
}

/**
 * The report body as written and signed: report-body.json, which must still be exactly the body the local files give
 * now, so what a reviewer reads, what they sign and what `report` validates are one text.
 */
function currentBody(ctx: RunContext): { body: ReportBody; text: string; digest: string } {
  const path = join(ctx.dir, "report-body.json");
  if (!existsSync(path)) throw new Refused("no report body yet: run sample.ts measure until it writes report-body.json");
  const text = readText(path);
  const measured = measuredBody(ctx, false);
  if (!measured.ok) throw new Refused(`the measurement is not complete now (${String(measured.outcome.stage)}): run sample.ts measure`);
  if (reportBodyText(measured.body) !== text) throw new Refused("report-body.json differs from the measurement the local files give now: something changed since it was written");
  return { body: reportBodySchema.parse(JSON.parse(text)), text, digest: sha256Hex(text) };
}

/**
 * A reviewer signs the report body with their own key, in two steps.
 *   1. Without --signing-key: shows the whole aggregate report (every pool, group and vertical figure, the cross-tab,
 *      the measures with their denominators and rates, the bounds, the reconciliation, the acceptance and the derived
 *      gate), its SHA-256, and whose key in which role signs it. It signs nothing, and refuses a body that does not
 *      validate (every check `report` and activation make, but the two signatures over the body).
 *   2. With --signing-key and --confirm <that SHA-256>: shows it again and asks ssh-keygen to sign only if the body is
 *      still the one confirmed; the signature must verify under the trust root's key for that reviewer.
 * The display is aggregates only: no product, label or review ID, as in the body itself.
 */
function signReport(argv: readonly string[]) {
  const flags = args(argv, ["--run", "--role", "--signing-key", "--confirm"]);
  const ctx = runContext(required(flags, "--run"));
  const role = roleOf(required(flags, "--role"));
  const signingKey = flags.get("--signing-key");
  const confirm = flags.get("--confirm");
  if ((signingKey === undefined) !== (confirm === undefined)) throw new Refused("--signing-key and --confirm go together: first run without them, read the report and take its SHA-256");
  const signaturePath = join(ctx.dir, `report-signature-${role}.json`);
  if (existsSync(signaturePath)) throw new Refused(`the ${role} has already signed the report body`);
  const { body, text, digest } = currentBody(ctx);
  const validation = validateReportBody(body, reportContext(ctx));
  const person = reviewerFor(role, ctx.g, ctx.trust);
  const trustRole = REVIEWER_TRUST_ROLE[role];
  const keys = signersFor(ctx.trust, trustRole, person).map((s) => s.fingerprint);
  const view = privately(ctx.dir, `report-view-${role}.txt`, `${renderReportBody(body, validation.gate)}\n${fixedCohortLimitations(ctx.record).map((line) => `\n${line}`).join("")}\n\nTo be signed by: ${role}, ${person}, with their ${trustRole} key (the trust root lists ${keys.length > 0 ? keys.join(", ") : "none"}), namespace ${NAMESPACES.sample_report}.\nBody SHA-256: ${digest}\n`);
  if (validation.problems.length > 0) {
    const details = privately(ctx.dir, `sign-report-problems-${role}.json`, validation.problems);
    throw new Refused(`the report body does not validate (${validation.problems.length} problem(s), listed in ${details}), so it is not offered for signature`);
  }
  if (signingKey === undefined) {
    return { role, body_sha256: digest, view, next: `read ${view}; to sign exactly that report, repeat with --signing-key <your ${trustRole} key> --confirm ${digest}` };
  }
  if (confirm !== digest) throw new Refused(`--confirm is not this report body's SHA-256 (${digest}): read the report again before signing`);
  const signature = sshKeygenSign(resolve(signingKey), NAMESPACES.sample_report, text, { interactive: true });
  const verified = verifySigned({ root: ctx.trust, role: trustRole, person, namespace: NAMESPACES.sample_report, message: text, signature, verify: sshKeygenVerifier, what: `the ${role} report signature` });
  if (!verified.ok) throw new Refused(verified.problem);
  writeLocal(signaturePath, { role, person, body_sha256: digest, key: verified.signer.fingerprint, signature });
  return { signed: role, key: verified.signer.fingerprint, body_sha256: digest };
}

/**
 * The private report: the same body both reviewers read and signed, with both signatures, validated exactly as the
 * activation command validates it, written as canonical JSON to sample-report.json (mode 0600, create-only; rerun, it
 * must be byte for byte the same). The console gets its path, SHA-256, size and whether its derived gate passed.
 */
function report(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const ctx = runContext(required(flags, "--run"));
  const { body, digest } = currentBody(ctx);
  const signatureOf = (role: ReviewerRole) => {
    const file = readJson(join(ctx.dir, `report-signature-${role}.json`)) as { role?: unknown; body_sha256?: unknown; signature?: unknown };
    if (file.role !== role || file.body_sha256 !== digest) throw new Refused(`the ${role}'s signature is not over this report body (${digest})`);
    return file.signature;
  };
  const signed = { schema: SAMPLE_REPORT_SCHEMA, body, signatures: { rule_owner: signatureOf("rule_owner"), second_reviewer: signatureOf("second_reviewer") } };
  const validation = validateSampleReport(signed, reportContext(ctx));
  if (validation.problems.length > 0) {
    const details = privately(ctx.dir, "report-problems.json", validation.problems);
    throw new Refused(`the report does not validate (${validation.problems.length} problem(s), listed in ${details})`);
  }
  const text = canonicalJson(signed);
  const path = join(ctx.dir, RUN_FILES.report);
  if (existsSync(path)) {
    if (readText(path) !== text) throw new Refused(`${RUN_FILES.report} exists and is not this report: something changed since it was written`);
  } else writeFileSync(localPath(path), text, { mode: 0o600, flag: "wx" });
  return { report: relative(ROOT, path), sha256: sha256Hex(text), size: Buffer.byteLength(text, "utf8"), gate_passed: validation.gate.passed, body_sha256: digest };
}

/** The public summary (D4) of the run's private report, written to sample-summary.json; it is public, so it is printed too. */
function summary(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const ctx = runContext(required(flags, "--run"));
  const reportText = readText(join(ctx.dir, RUN_FILES.report));
  const computed = sampleSummary(JSON.parse(reportText), reportContext(ctx));
  if (!computed.ok) {
    const details = privately(ctx.dir, "summary-problems.json", computed.problems);
    throw new Refused(`the report does not validate (${computed.problems.length} problem(s), listed in ${details})`);
  }
  const path = join(ctx.dir, RUN_FILES.summary);
  if (existsSync(path)) {
    if (readText(path) !== computed.text) throw new Refused(`${RUN_FILES.summary} exists and is not this report's summary`);
  } else writeFileSync(localPath(path), computed.text, { mode: 0o600, flag: "wx" });
  return { summary_file: relative(ROOT, path), summary_sha256: sha256Hex(computed.text), report_sha256: sha256Hex(reportText), summary: computed.summary };
}

/**
 * For the signed limitations statement (D4): the covered areas and the taxonomy's verticals with no eligible product in
 * this run's population. Names only, never a count.
 */
function limitations(argv: readonly string[]) {
  const flags = args(argv, ["--run"]);
  const ctx = runContext(required(flags, "--run"));
  const names = ctx.record.eligible_names;
  if (!names) throw new Refused("this sample record predates the eligible names: draw a new sample");
  const areas = (ctx.g.content.coverage_inventory as { areas: Array<{ id: string; class: string }> }).areas.filter((a) => a.class === "covered").map((a) => a.id);
  const taxonomy = JSON.parse(readFileSync(join(POLICY, "taxonomy/2026-08.json"), "utf8")) as { categories: Array<[string, string | null, number, boolean]> };
  const verticals = taxonomy.categories.filter(([, parent, level, archived]) => parent === null && level === 0 && !archived).map(([id]) => id);
  // A fixed cohort's statement also names its empty pools, which follow from the engine's decisions: written, not printed.
  const cohort = fixedCohortLimitations(ctx.record);
  return {
    run_id: ctx.record.run_id,
    ...(cohort.length > 0 ? { fixed_cohort_statement: privately(ctx.dir, "limitations-fixed-cohort.txt", `${cohort.join("\n\n")}\n`) } : {}),
    covered_areas_without_eligible_products: areas.filter((id) => !names.areas.includes(id)).sort(),
    verticals_without_eligible_products: verticals.filter((id) => !names.verticals.includes(id)).sort(),
    note: "Names only, for the signed limitations statement; no count is given or needed.",
  };
}

// ------------------------------------------------------------------------------------------------ the private archive

const STORE_FLAGS = ["--write-env", "--read-env", "--store-dir", "--recipients", "--identity", "--as"] as const;

/** Who may decrypt (D3): the reviewed list on origin/staging, its rule owner and P22 reviewer those of the ruleset and trust root. */
function evidenceRecipients(g: Governance, trust: TrustRoot, rehearsal: string | undefined): Recipient[] {
  let text: string;
  if (rehearsal !== undefined) text = readFileSync(resolve(rehearsal), "utf8");
  else {
    try {
      text = execFileSync("git", ["show", `origin/staging:${RECIPIENTS_PATH}`], { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      throw new Refused(`no evidence recipients at origin/staging:${RECIPIENTS_PATH}: fetch origin`);
    }
  }
  const parsed = parseRecipients(JSON.parse(text));
  if (!parsed.ok) throw new Refused(parsed.problems.join("; "));
  const problems = recipientProblems(parsed.recipients, { ruleOwner: reviewerFor("rule_owner", g, trust), secondReviewer: reviewerFor("second_reviewer", g, trust) });
  if (problems.length > 0) throw new Refused(problems.join("; "));
  return parsed.recipients;
}

/**
 * The stores: R2 with the credentials from their own env files (never the process environment), or, for a rehearsal, a
 * local create-only folder outside the repository (or inside evals/policy/.local/). Never both.
 */
function storesFor(flags: Map<string, string>, need: "write" | "read"): { write?: ObjectStore; read?: ObjectStore } {
  const dir = flags.get("--store-dir");
  if (dir !== undefined) {
    if (flags.has("--write-env") || flags.has("--read-env")) throw new Refused("--store-dir is a local rehearsal: it takes no evidence credential");
    const full = resolve(dir);
    const rel = relative(ROOT, full);
    if (!(rel.startsWith("..") || isAbsolute(rel))) localPath(join(full, "x"));
    mkdirSync(full, { recursive: true, mode: 0o700 });
    const store = localStore(full);
    return { write: store, read: store };
  }
  if (flags.has("--recipients")) throw new Refused("--recipients replaces the reviewed list only in a --store-dir rehearsal");
  const store = (flag: "--write-env" | "--read-env") => r2Store(loadEvidenceEnv(required(flags, flag), { repoRoot: ROOT }));
  if (need === "write") return { write: store("--write-env"), ...(flags.has("--read-env") ? { read: store("--read-env") } : {}) };
  if (flags.has("--write-env")) throw new Refused("fetch uses the read credential only (--read-env)");
  return { read: store("--read-env") };
}

/** The decrypted report's full check: canonical JSON, the sample-report schema and validateSampleReport, as activation checks it. */
const reportProblems = (ctx: ReportContext) => (plaintext: Buffer): string[] => {
  const text = plaintext.toString("utf8");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return ["the report is not JSON"];
  }
  if (canonicalJson(json) !== text) return ["the report is not in canonical form"];
  return validateSampleReport(json, ctx).problems;
};

function runtimeFor(flags: Map<string, string>, ctx: ReportContext): Runtime {
  const identityPath = operatorFile(required(flags, "--identity"), ROOT, "the age identity");
  return { kem: ageKem, identityPath, recipient: flags.get("--as"), validate: reportProblems(ctx) };
}

/** The current ruleset's report context, for a fetch outside a run (an auditor's, or activation's). */
function currentContext(): ReportContext {
  const g = draftGovernance();
  const trust = stagingTrust();
  return {
    channel: CHANNEL, version: g.ruleset.version, contentSha256: g.ruleset.sha256,
    ruleOwner: reviewerFor("rule_owner", g, trust), secondReviewer: reviewerFor("second_reviewer", g, trust), trust, verify: sshKeygenVerifier,
  };
}

/** The console's account of an archive, fetch or close: statuses, attempts and digests; validation details go to a file. */
function outcome(dir: string | null, result: Record<string, unknown>) {
  const { details, ...rest } = result as { details?: string[] } & Record<string, unknown>;
  if (!["archived", "already_archived", "fetched", "closed"].includes(String(rest.status))) process.exitCode = 1;
  if (details && details.length > 0) return { ...rest, details: dir ? privately(dir, "archive-problems.json", details) : `${details.length} validation problem(s)` };
  return rest;
}

/** Whether the reviewed recipients list is usable: who can decrypt, by role. Public keys only; nothing secret. */
function recipientsCheck(argv: readonly string[]) {
  const flags = args(argv, ["--recipients"]);
  const g = draftGovernance();
  const list = evidenceRecipients(g, stagingTrust(), flags.get("--recipients"));
  return { recipients: list.map((r) => ({ person: r.person, role: r.role, recipient: `${r.recipient.slice(0, 12)}...${r.recipient.slice(-6)}` })) };
}

/**
 * A recipient proves, with age itself, that their identity decrypts what is sealed to the reviewed list (a random
 * challenge, sealed and opened in memory): run by each recipient, for each of their keys (spares included), before the
 * first real archive, so recovery is shown to work (D3).
 */
function recipientProof(argv: readonly string[]) {
  const flags = args(argv, ["--identity", "--as", "--recipients"]);
  const g = draftGovernance();
  const recipients = evidenceRecipients(g, stagingTrust(), flags.get("--recipients"));
  const identityPath = operatorFile(required(flags, "--identity"), ROOT, "the age identity");
  const held = heldRecipients(ageKem, identityPath, flags.get("--as"));
  if (!recipients.some((r) => held.includes(r.recipient))) throw new Refused("this identity is none of the reviewed recipients");
  const challenge = randomBytes(32);
  const sealed = seal({ plaintext: challenge, contentSchema: "omnitarget.policy.recipient-proof.v1", recipients, kem: ageKem });
  const opened = open({ bytes: sealed.bytes, identityPath, kem: ageKem, recipient: flags.get("--as") });
  if (!opened.ok || !opened.plaintext.equals(challenge)) throw new Refused(`this identity could not decrypt: ${opened.ok ? "another plaintext" : opened.problem}`);
  return { proved: true, person: opened.recipient.person, role: opened.recipient.role, recipient: `${opened.recipient.recipient.slice(0, 12)}...${opened.recipient.recipient.slice(-6)}` };
}

/** Encrypts and archives the run's private report (evidence-store.ts archiveReport); the rule owner runs it. */
async function archive(argv: readonly string[]) {
  const flags = args(argv, ["--run", ...STORE_FLAGS]);
  const ctx = runContext(required(flags, "--run"));
  const report = readFileSync(localPath(join(ctx.dir, RUN_FILES.report)));
  const recipients = evidenceRecipients(ctx.g, ctx.trust, flags.get("--recipients"));
  const stores = storesFor(flags, "write");
  const result = await archiveReport({
    dir: ctx.dir, plaintext: report, contentSchema: SAMPLE_REPORT_SCHEMA, recipients, write: stores.write as ObjectStore, read: stores.read, rt: runtimeFor(flags, reportContext(ctx)),
  });
  return outcome(ctx.dir, result as unknown as Record<string, unknown>);
}

/** Downloads, decrypts and verifies an archived report into a new local file, with the read credential (evidence-store.ts fetchReport). */
async function fetchCommand(argv: readonly string[]) {
  const flags = args(argv, ["--sha256", "--size", "--out", ...STORE_FLAGS.filter((f) => f !== "--write-env" && f !== "--recipients")]);
  const sha256 = required(flags, "--sha256");
  const size = Number(required(flags, "--size"));
  const out = localPath(required(flags, "--out"));
  const stores = storesFor(flags, "read");
  const result = await fetchReport({ store: stores.read as ObjectStore, key: evidenceKey(sha256), sha256, size, out, rt: runtimeFor(flags, currentContext()) });
  return outcome(null, { ...(result as unknown as Record<string, unknown>), ...("out" in result ? { out: relative(ROOT, result.out) } : {}) });
}

/** Re-verifies the archive and its lock, then removes the run's local files but the receipt and the public summary (evidence-store.ts closeRun). */
async function close(argv: readonly string[]) {
  const flags = args(argv, ["--run", ...STORE_FLAGS.filter((f) => f !== "--recipients")]);
  const ctx = runContext(required(flags, "--run"));
  const stores = storesFor(flags, "write");
  const result = await closeRun({ dir: ctx.dir, write: stores.write as ObjectStore, read: stores.read, rt: runtimeFor(flags, reportContext(ctx)) });
  return outcome(ctx.dir, result as unknown as Record<string, unknown>);
}

/** Stage C: the owner's live acceptance of the evidence bucket with both evidence credentials (evidence-acceptance.ts). */
async function acceptanceCommand(argv: readonly string[]) {
  const flags = args(argv, ["--write-env", "--read-env", "--other-buckets"]);
  const write = loadEvidenceEnv(required(flags, "--write-env"), { repoRoot: ROOT });
  const read = loadEvidenceEnv(required(flags, "--read-env"), { repoRoot: ROOT });
  const others = (flags.get("--other-buckets") ?? "").split(",").filter((b) => b !== "");
  for (const bucket of others) if (!BUCKET_NAME.test(bucket) || bucket === write.bucket) throw new Refused("--other-buckets lists the application's other bucket names, comma-separated, never the evidence bucket");
  const result = await evidenceAcceptance({ write: r2Store(write), read: r2Store(read), others: others.map((bucket) => r2Store({ ...write, bucket })) });
  if (!result.passed) process.exitCode = 1;
  return result;
}

/** Stage C, D5: another credential (the application's, the backups', the brief archive's) must be refused on the evidence bucket. */
async function probeCommand(argv: readonly string[]) {
  const flags = args(argv, ["--probe-env", "--bucket"]);
  const bucket = required(flags, "--bucket");
  if (!BUCKET_NAME.test(bucket)) throw new Refused("--bucket is the evidence bucket's name");
  const result = await evidenceProbe({ store: r2Store({ ...loadEvidenceEnv(required(flags, "--probe-env"), { repoRoot: ROOT }), bucket }) });
  if (!result.passed) process.exitCode = 1;
  return result;
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const commands: Record<string, (argv: readonly string[]) => unknown> = {
    census, draw, freeze, "verify-freeze": verifyFreeze, attest, measure, "sign-report": signReport, report, summary, limitations,
    "recipients-check": recipientsCheck, "recipient-proof": recipientProof, archive, fetch: fetchCommand, close,
    "evidence-acceptance": acceptanceCommand, "evidence-probe": probeCommand,
  };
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
