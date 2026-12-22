// @vitest-environment node
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { StoreData } from "@/lib/store-data";
import { buildEvidencePackage, sealEvidencePackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { categoryCoverage } from "@/modules/policy/engine";
import type { MirrorRows } from "@/modules/policy/extension";
import { checkReview, POOLS, REVIEWER_ROLES, type ReviewFile } from "./sample-core";
import {
  csvRows, fixedCohortLimitations, freezeCohort, G2_METHOD, measurability, NOT_MEASURABLE, readCohort, sourceAsOf, verifyFrozenRun, writeRunAtomically,
  type CohortRow, type EvidenceItem, type FreezeInput, type FrozenRun,
} from "./sample-freeze";
import { draftGovernance, POLICY } from "./sample-governance";
import { sha256Hex } from "./sample-report";
import type { SampleRecord } from "./sample";

/**
 * The fixed-cohort freeze (G2-AM-1), on a synthetic catalogue generated here: 150 invented products, the real draft
 * ruleset, taxonomy, package builder, extension and engine. No staging, no real product, and no statement of which pools
 * a cohort reaches (a reviewer may read this file).
 */
const g = draftGovernance();
const DOMAIN = "synthetic-freeze.myshopify.com";
const WORKSPACE = "8fe41d08-0000-4000-8000-0000000000aa";
const SHOP = { label: "synthetic-freeze", shop_key: 41, domain: DOMAIN, workspace_id: WORKSPACE };
const SYNCED = "2027-01-02T08:00:00.000Z";
const LATEST = "2027-01-02T08:30:00.000Z";
const UPDATED = "2027-01-01T00:00:00.000Z";
const CREATED = "2027-01-03T10:00:00.000Z";
const RUN = "p656-20270103T100000Z";
const VERSIONS = { copySystemPrompt: "synthetic-prompt", modelRouting: "synthetic-routing" };
const SNAPSHOT = { generated_at: "2027-01-01T12:00:00.000Z" } as unknown as StoreData;
const STORED = 4;

/** One covered category from each of up to eight top-level nodes, taken from the pinned taxonomy itself. */
const CATEGORIES = (() => {
  const raw = JSON.parse(readFileSync(join(POLICY, "taxonomy/2026-08.json"), "utf8")) as { categories: Array<[string, ...unknown[]]> };
  const out = new Map<string, string>();
  for (const [id] of raw.categories) {
    const top = id.split("-")[0];
    if (!out.has(top) && id.includes("-") && categoryCoverage(g.ruleset, id).coverage === "covered") out.set(top, id);
    if (out.size === 8) break;
  }
  return [...out.values()];
})();

interface Synthetic { handle: string; id: number; title: string; category: string; tags: string[]; html: string; text: string; sizes: string[] }
const PRODUCTS: Synthetic[] = Array.from({ length: 150 }, (_, i) => ({
  handle: `synthetic-item-${i}`, id: 9_000 + i, title: `Synthetic item ${i}, "plain"`, category: CATEGORIES[i % CATEGORIES.length], tags: ["zeta", "alpha"],
  html: `<p>An invented item &amp; nothing else.</p>\n<p>Number ${i}.</p>`, text: `An invented item & nothing else. Number ${i}.`, sizes: i % 3 === 0 ? ["Small", "Large"] : ["Default Title"],
}));

const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const HEADER = ["Title", "URL handle", "Description", "Vendor", "Product category", "Type", "Tags", "Status", ...[1, 2, 3].flatMap((n) => [`Option${n} name`, `Option${n} value`])];
const optionName = (p: Synthetic) => (p.sizes.length > 1 ? "Size" : "Title");
const csv = (products: readonly Synthetic[]) => `${[HEADER.join(","), ...products.flatMap((p) => p.sizes.map((size, i) => (i === 0
  ? [p.title, p.handle, p.html, "Synthetic Vendor", p.category, "Synthetic type", p.tags.join(", "), "Active", optionName(p), size, "", "", "", ""]
  : ["", p.handle, "", "", "", "", "", "", "", size, "", "", "", ""]).map(quote).join(",")))].join("\r\n")}\r\n`;
const FILE = csv(PRODUCTS);

function source(p: Synthetic): EvidenceSource {
  return {
    workspace_id: WORKSPACE, shop: { shop_key: SHOP.shop_key, shopify_shop_id: "777", myshopify_domain: DOMAIN },
    product: {
      shopify_id: p.id, title: p.title, handle: p.handle, status: "active", product_type: "Synthetic type", vendor: "Synthetic Vendor", category: "Synthetic category",
      category_id: p.category, tags: [...p.tags].sort(), description_excerpt: p.text, description_truncated: false, is_gift_card: false, published_at: UPDATED,
      shopify_created_at: UPDATED, shopify_updated_at: UPDATED, synced_at: SYNCED, fields_version: 3, online_store_url: null,
    },
    variants: p.sizes.map((size, i) => ({
      shopify_id: p.id * 10 + i, title: size, position: i + 1, selected_options: [{ name: optionName(p), value: size }], price: "10.00", compare_at_price: null,
      available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: UPDATED, synced_at: SYNCED,
    })),
    metafields: [], metaobjects: [], settings: { country_code: "US", currency: "USD", policies: null, shopify_updated_at: UPDATED, synced_at: LATEST },
    context: null, sibling_titles: [],
  };
}
function mirror(p: Synthetic): MirrorRows {
  const s = source(p);
  return {
    product: {
      shopify_id: p.id, title: p.title, vendor: "Synthetic Vendor", category: "Synthetic category", category_id: p.category, description_excerpt: p.text,
      description_truncated: false, is_bundle: false, combined_listing_role: null, option_names: [optionName(p)], shopify_updated_at: UPDATED, synced_at: SYNCED,
    },
    variants: s.variants.map((v) => ({ shopify_id: v.shopify_id, title: v.title, selected_options: v.selected_options, requires_components: false, shopify_updated_at: UPDATED, synced_at: SYNCED })),
    metafields: [], metaobjects: [],
  };
}
/** A package as the brief workflow stores one: captured at its own time, with its own versions. */
function storedPackage(p: Synthetic) {
  const { sha256, canonical } = sealEvidencePackage(
    buildEvidencePackage({ source: source(p), snapshot: SNAPSHOT, capturedAt: "2027-01-02T09:00:00.000Z", merchantDescription: null, versions: VERSIONS }),
    { economics: null, assessment: null },
  );
  return { sha256, canonical };
}
const rows = (): CohortRow[] => PRODUCTS.map((p, i) => ({ handle: p.handle, source: source(p), mirror: mirror(p), stored: i < STORED ? storedPackage(p) : null }));

const approved = () => {
  const cohort = readCohort(FILE, sha256Hex(FILE));
  if (!cohort.ok) throw new Error(JSON.stringify(cohort.problems.slice(0, 3)));
  return cohort.value;
};
const input = (o: Partial<FreezeInput> = {}): FreezeInput => ({
  cohort: approved(), shop: SHOP, approvedDomain: DOMAIN, rows: rows(), snapshot: SNAPSHOT, ownerRecords: { answers: 0, authorisations: 0 }, expectStored: STORED, g,
  seed: "synthetic-freeze-seed", runId: RUN, createdAt: CREATED, codeCommit: "0".repeat(40), identity: { ref: "synthetic" } as unknown as FreezeInput["identity"], ...o,
});
const frozen = (o: Partial<FreezeInput> = {}): FrozenRun => {
  const result = freezeCohort(input(o));
  if (!result.ok) throw new Error(`${result.stage}: ${JSON.stringify(result.problems.slice(0, 3))}`);
  return result.value;
};
const refused = (o: Partial<FreezeInput>) => {
  const result = freezeCohort(input(o));
  if (result.ok) throw new Error("it was frozen");
  return result;
};
const edit = (at: number, change: (row: CohortRow) => void) => {
  const all = rows();
  change(all[at]);
  return all;
};
const RUN_FILES = frozen();
const record = (run: FrozenRun) => JSON.parse(run.files["sample.json"]) as SampleRecord;
const evidence = (run: FrozenRun) => (JSON.parse(run.files["evidence.json"]) as { items: EvidenceItem[] }).items;

describe("the approved cohort file", () => {
  it("is read only when its bytes have the expected SHA-256", () => {
    expect(approved().products).toHaveLength(150);
    const other = readCohort(`${FILE} `, sha256Hex(FILE));
    expect(other).toMatchObject({ ok: false, problems: [{ problem: "the file's SHA-256 is not the expected one" }] });
    expect(readCohort(FILE, "")).toMatchObject({ ok: false });
    expect(readCohort(FILE, sha256Hex(FILE).toUpperCase())).toMatchObject({ ok: false });
  });

  it("must hold exactly 150 different products, whatever its hash", () => {
    for (const products of [PRODUCTS.slice(1), [...PRODUCTS, { ...PRODUCTS[0], handle: "one-more" }], [...PRODUCTS.slice(1), PRODUCTS[5]], [...PRODUCTS, PRODUCTS[0]]]) {
      const text = csv(products);
      expect(readCohort(text, sha256Hex(text)).ok).toBe(false);
    }
    const draft = FILE.replace('"Active"', '"Draft"');
    expect(readCohort(draft, sha256Hex(draft)).ok).toBe(false);
  });

  it("parses quoted commas, quotes and line breaks", () => {
    expect(csvRows('a,"b ""c"", d","e\nf"\r\n1,,3\n')).toEqual([["a", 'b "c", d', "e\nf"], ["1", "", "3"]]);
    expect(() => csvRows('a,"b')).toThrow();
  });
});

describe("the freeze", () => {
  it("freezes all 150, reuses stored packages byte for byte and builds the rest in memory", () => {
    const items = evidence(RUN_FILES);
    expect(items).toHaveLength(150);
    expect(RUN_FILES.summary).toMatchObject({ products: 150, stored: STORED, built_in_memory: 146, assessed: 150 });
    for (let i = 0; i < STORED; i += 1) {
      const item = items.find((x) => x.product_id === PRODUCTS[i].id) as EvidenceItem;
      expect(item.origin).toBe("stored");
      expect(item.package).toEqual(storedPackage(PRODUCTS[i]));
    }
    for (const item of items.filter((x) => x.origin === "built_in_memory")) {
      const pkg = JSON.parse(item.package.canonical);
      expect(pkg.captured_at).toBe(LATEST);
      expect(pkg.calculated.economics).toMatchObject({ reason: "not_recorded" });
      expect(pkg.calculated.assessment).toMatchObject({ reason: "not_recorded" });
    }
    expect(verifyFrozenRun((name) => RUN_FILES.files[name], g)).toEqual([]);
  });

  it("records the method, the origins, the versions and that nothing was spent or written", () => {
    expect(record(RUN_FILES).fixed_cohort).toMatchObject({
      method: { id: G2_METHOD.id, amendment: "G2-AM-1" }, cohort_sha256: sha256Hex(FILE), shop: { myshopify_domain: DOMAIN }, origins: { stored: 4, built_in_memory: 146 },
      versions: { package_schema: 1, extension_schema: 1, engine: 1, code_commit: "0".repeat(40) }, spend: { model_calls: 0, briefs_generated: 0, credits_used: 0, staging_writes: 0 },
    });
  });

  it("gives the same packages, extensions and results from unchanged inputs, whenever it runs", () => {
    const later = frozen({ createdAt: "2027-01-04T10:00:00.000Z", runId: "p656-20270104T100000Z", rows: rows().reverse() });
    expect(evidence(later)).toEqual(evidence(RUN_FILES));
    expect(record(later).products.map((p) => [p.key, p.engine])).toEqual(record(RUN_FILES).products.map((p) => [p.key, p.engine]));
  });

  it("dates a built package by its latest source time, and refuses a source with none", () => {
    expect(sourceAsOf(source(PRODUCTS[0]), SNAPSHOT)).toBe(LATEST);
    const s = source(PRODUCTS[0]);
    s.product.synced_at = null;
    s.settings = null;
    s.variants = [];
    expect(sourceAsOf(s, SNAPSHOT)).toBe("2027-01-01T12:00:00.000Z");
    expect(() => sourceAsOf(s, null)).toThrow();
  });

  it("lets the seed decide review IDs and order, never membership", () => {
    const keys = (run: FrozenRun) => record(run).products.map((p) => p.key).sort();
    const orders = new Set<string>();
    for (const seed of ["seed-one", "seed-two", "seed-three"]) {
      const run = frozen({ seed });
      expect(keys(run)).toEqual(keys(RUN_FILES));
      orders.add((JSON.parse(run.files["review-rule_owner.json"]) as ReviewFile).items.map((i) => i.product.title).join());
    }
    expect(orders.size).toBe(3);
  });
});

describe("one failure refuses the whole cohort", () => {
  const cases: Array<[string, () => Partial<FreezeInput>, string]> = [
    ["another shop", () => ({ shop: { ...SHOP, domain: "other.myshopify.com" } }), "the shop"],
    ["a shop with owner answers", () => ({ ownerRecords: { answers: 1, authorisations: 0 } }), "the shop"],
    ["a missing product", () => ({ rows: rows().slice(1) }), "membership"],
    ["a duplicated product", () => ({ rows: [...rows(), rows()[0]] }), "membership"],
    ["an unexpected product", () => ({ rows: [...rows(), { ...rows()[0], handle: "unexpected" }] }), "membership"],
    ["a product no longer as approved", () => ({ rows: edit(10, (r) => { (r.source as EvidenceSource).product.title = "Edited"; }) }), "evidence and assessment"],
    ["a changed description", () => ({ rows: edit(10, (r) => { (r.source as EvidenceSource).product.description_excerpt = "Edited"; }) }), "evidence and assessment"],
    ["a removed variant", () => ({ rows: edit(12, (r) => { (r.source as EvidenceSource).variants.pop(); }) }), "evidence and assessment"],
    ["no evidence source", () => ({ rows: edit(10, (r) => { r.source = null; }) }), "evidence and assessment"],
    ["another workspace's source", () => ({ rows: edit(10, (r) => { (r.source as EvidenceSource).workspace_id = "8fe41d08-0000-4000-8000-0000000000bb"; }) }), "evidence and assessment"],
    ["a truncated description", () => ({ rows: edit(10, (r) => { (r.source as EvidenceSource).product.description_truncated = true; (r.mirror as MirrorRows).product.description_truncated = true; }) }), "evidence and assessment"],
    ["a mirror that moved on", () => ({ rows: edit(10, (r) => { (r.mirror as MirrorRows).product.shopify_updated_at = "2027-01-02T00:00:00.000Z"; }) }), "evidence and assessment"],
    ["a stored package with another hash", () => ({ rows: edit(0, (r) => { (r.stored as { sha256: string }).sha256 = "0".repeat(64); }) }), "evidence and assessment"],
    ["a malformed stored package", () => ({ rows: edit(0, (r) => { r.stored = { canonical: "{}", sha256: sha256Hex("{}") }; }) }), "evidence and assessment"],
    ["a stored package of another product", () => ({ rows: edit(0, (r) => { r.stored = storedPackage(PRODUCTS[1]); }) }), "evidence and assessment"],
    ["another number of stored packages", () => ({ expectStored: 3 }), "evidence and assessment"],
    ["a product outside the approved coverage", () => {
      const text = FILE.replaceAll(CATEGORIES[0], "zz-0");
      const cohort = readCohort(text, sha256Hex(text));
      if (!cohort.ok) throw new Error("the synthetic cohort");
      const all = rows().map((r) => ({ ...r, stored: null }));
      for (const r of all) if (r.source?.product.category_id === CATEGORIES[0] && r.mirror) r.source.product.category_id = r.mirror.product.category_id = "zz-0";
      return { cohort: cohort.value, rows: all, expectStored: 0 };
    }, "evidence and assessment"],
  ];
  it.each(cases)("%s", (_name, change, stage) => {
    const result = refused(change());
    expect(result.stage).toBe(stage);
    expect(result.problems.length).toBeGreaterThan(0);
  });

  it("never replaces an inconsistent stored package with a built one", () => {
    const old = rows();
    const s = source(PRODUCTS[0]);
    s.product.shopify_updated_at = "2026-12-01T00:00:00.000Z";
    const { sha256, canonical } = sealEvidencePackage(buildEvidencePackage({ source: s, snapshot: SNAPSHOT, capturedAt: "2026-12-02T00:00:00.000Z", merchantDescription: null, versions: VERSIONS }), { economics: null, assessment: null });
    old[0].stored = { sha256, canonical };
    const result = refused({ rows: old });
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toMatchObject({ product: PRODUCTS[0].handle, problem: expect.stringContaining("differ") });
  });
});

describe("what leaves the freeze", () => {
  it("gives each reviewer a blind file the reconciliation tooling accepts once filled in", () => {
    const known = new Set(record(RUN_FILES).products.map((p) => p.review_id));
    const texts = REVIEWER_ROLES.map((role) => RUN_FILES.files[`review-${role}.json`]);
    const [mine, theirs] = texts.map((text) => JSON.parse(text) as ReviewFile);
    expect(mine.items.map((i) => i.review_id)).not.toEqual(theirs.items.map((i) => i.review_id));
    expect(new Set(mine.items.map((i) => i.review_id))).toEqual(known);
    const forbidden = ['"pool', '"seed', '"engine', '"decision"', '"primary_reason', '"group"', '"vertical', '"origin', record(RUN_FILES).products[0].package_sha256, "product_id", "synthetic-item-", "synthetic-freeze-seed"];
    for (const text of texts) expect(forbidden.filter((word) => text.includes(word))).toEqual([]);
    const filled = structuredClone(mine);
    Object.assign(filled, { reviewer: "Synthetic Reviewer", completed: true, completed_at: "2027-01-05T10:00:00.000Z" });
    for (const item of filled.items) item.label = { ...item.label, expected_decision: "allow", reasoning: "synthetic", ambiguous: false };
    const rules = new Set(filled.reference.constraint_rules.map((rule) => rule.id));
    expect(checkReview(filled, { role: "rule_owner", runId: RUN, reviewIds: known, rules })).toMatchObject({ ok: true });
    expect(checkReview(mine, { role: "rule_owner", runId: RUN, reviewIds: known, rules }).ok).toBe(false);
  });

  it("prints counts and digests only", () => {
    const text = JSON.stringify(RUN_FILES.summary);
    expect(text).not.toMatch(/pool|seed|decision|withhold|synthetic-item|Synthetic item/i);
  });
});

describe("a measure with no member", () => {
  it.each(POOLS)("is not measurable, never zero or passed, when pool %s is empty", (empty) => {
    const products = POOLS.filter((pool) => pool !== empty).map((pool) => ({ pool, engine: { decision: "allow_with_constraints" as const, primary_reason: "restricted" as const, constraint_rules: [] } }));
    const m = measurability(products as never);
    expect(m.pools[empty]).toEqual({ members: 0, status: NOT_MEASURABLE });
    for (const pool of POOLS) if (pool !== empty) expect(m.pools[pool].status).not.toBe(NOT_MEASURABLE);
    const base = record(RUN_FILES);
    const text = fixedCohortLimitations({ ...base, products: products as never }).join("\n");
    expect(text).toContain(`Empty pools: ${empty} `);
    expect(text).toContain("not a random sample");
    expect(text).toContain("not a confidence bound");
  });

  it("says nothing about a run that is not a fixed cohort", () => {
    const drawn = record(RUN_FILES);
    delete drawn.fixed_cohort;
    expect(fixedCohortLimitations(drawn)).toEqual([]);
  });
});

describe("verification and the write", () => {
  const base = mkdtempSync(join(tmpdir(), "omnitarget-freeze-"));
  afterAll(() => rmSync(base, { recursive: true, force: true }));
  const verify = (read: (name: string) => string) => verifyFrozenRun(read, g);

  it("writes a whole private run, and never over an existing one", () => {
    const dir = join(base, RUN);
    writeRunAtomically(dir, RUN_FILES.files, verify);
    expect(readdirSync(dir).sort()).toEqual(["README.txt", "evidence.json", "freeze-report.json", "review-rule_owner.json", "review-second_reviewer.json", "sample.json"]);
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    for (const name of readdirSync(dir)) expect(statSync(join(dir, name)).mode & 0o777).toBe(0o600);
    expect(verify((name) => readFileSync(join(dir, name), "utf8"))).toEqual([]);
    expect(() => writeRunAtomically(dir, RUN_FILES.files, verify)).toThrow("exists");
    expect(readdirSync(base)).toEqual([RUN]);
  });

  it("leaves nothing behind when a write or the verification fails", () => {
    const dir = join(base, "p656-20270103T100001Z");
    expect(() => writeRunAtomically(dir, RUN_FILES.files, () => ["wrong"])).toThrow("does not verify");
    expect(() => writeRunAtomically(dir, { ...RUN_FILES.files, "no-such-folder/x.json": "{}" }, verify)).toThrow();
    expect(existsSync(dir)).toBe(false);
    expect(readdirSync(base)).toEqual([RUN]);
  });

  it("finds a changed package, result, origin, review file or product list", () => {
    const changed = (name: string, change: (text: string) => string) => verify((n) => (n === name ? change(RUN_FILES.files[n]) : RUN_FILES.files[n]));
    expect(changed("evidence.json", (t) => t.replace("An invented item", "Another item"))).not.toEqual([]);
    expect(changed("sample.json", (t) => t.replace('"origin": "stored"', '"origin": "built_in_memory"'))).not.toEqual([]);
    expect(changed("sample.json", (t) => t.replace(/"decision": "[a-z_]+"/, '"decision": "none"'))).not.toEqual([]);
    expect(changed("review-rule_owner.json", (t) => t.replace("Synthetic Vendor", "Other Vendor"))).not.toEqual([]);
    expect(changed("review-second_reviewer.json", () => RUN_FILES.files["review-rule_owner.json"])).not.toEqual([]);
    expect(changed("review-rule_owner.json", (t) => t.replace('"review_id"', '"pool": "x", "review_id"'))).not.toEqual([]);
  });

  it("still verifies once a reviewer has filled in their labels", () => {
    const file = JSON.parse(RUN_FILES.files["review-rule_owner.json"]) as ReviewFile;
    file.completed = true;
    file.reviewer = "Synthetic Reviewer";
    for (const item of file.items) item.label.reasoning = "synthetic";
    expect(verify((n) => (n === "review-rule_owner.json" ? JSON.stringify(file) : RUN_FILES.files[n]))).toEqual([]);
  });
});
