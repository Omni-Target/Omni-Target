import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { prepareTaxonomy, taxonomySnapshotSha256 } from "./taxonomy";

/**
 * Phase 6.5, task 2: the pinned taxonomy snapshot. It is the owner-approved 2026-08 release (G1-12), reduced to id,
 * parent, level and archived, and its canonical SHA-256 is recorded in the ruleset. The release asset itself was
 * verified when the snapshot was built (asset SHA-256 equal to the 6.5-1 record and to GitHub's digest); these tests
 * check what is committed, offline.
 */
const root = process.cwd();
const read = (path: string): unknown => JSON.parse(readFileSync(join(root, "src/modules/policy", path), "utf8"));

interface Snapshot {
  release: string; source: string; asset: string; asset_sha256: string; category_count: number; fields: string[];
  categories: Array<[string, string | null, number, boolean]>;
}
interface Ruleset {
  taxonomy: { release: string; source: string; asset: string; asset_sha256: string; category_count: number; snapshot: string; snapshot_sha256: string;
    withdrawn_releases: Array<{ release: string }> };
  taxonomy_map: { entries: Array<{ node: string }> };
  interpretation_register: Array<{ id: string; grey_zone_nodes?: string[]; excluded_nodes?: Array<{ node: string }> }>;
  coverage_inventory: { areas: Array<{ id: string; taxonomy_nodes?: string[]; owner_exclusions?: Array<{ nodes: string[] }> }> };
}

const raw = read("taxonomy/2026-08.json") as Snapshot;
const ruleset = read("rulesets/meta/v1.json") as Ruleset;
const load = prepareTaxonomy(raw);
if (!load.ok) throw new Error(load.problems.join("\n"));
const taxonomy = load.taxonomy;
const clone = (): Snapshot => structuredClone(raw);

describe("pinned taxonomy snapshot", () => {
  it("is the approved 2026-08 release, never a withdrawn one", () => {
    expect(raw.release).toBe("2026-08");
    expect(ruleset.taxonomy.release).toBe("2026-08");
    expect(ruleset.taxonomy.withdrawn_releases.map((r) => r.release)).not.toContain(raw.release);
    expect(raw.source).toBe("https://github.com/Shopify/product-taxonomy/releases/tag/v2026-08");
  });

  it("records the release asset verified in 6.5-1", () => {
    expect(raw.asset).toBe(ruleset.taxonomy.asset);
    expect(raw.asset_sha256).toBe(ruleset.taxonomy.asset_sha256);
    expect(raw.asset_sha256).toBe("bb400431cf6c28cc1ddad9f2d9c5c3c918db94454ebeb68238ffa8740ee89d05");
  });

  it("hashes to the SHA-256 the ruleset records, whatever the file's layout", () => {
    expect(ruleset.taxonomy.snapshot).toBe("src/modules/policy/taxonomy/2026-08.json");
    expect(taxonomy.sha256).toBe(ruleset.taxonomy.snapshot_sha256);
    expect(taxonomySnapshotSha256(JSON.parse(JSON.stringify(raw, null, 2)))).toBe(ruleset.taxonomy.snapshot_sha256);
    const changed = clone();
    changed.categories[0] = [changed.categories[0][0], changed.categories[0][1], changed.categories[0][2], true];
    expect(taxonomySnapshotSha256(changed)).not.toBe(ruleset.taxonomy.snapshot_sha256);
  });

  it("holds the four reduced fields for all 14,606 categories, one row each, sorted, none archived", () => {
    expect(raw.fields).toEqual(["id", "parent", "level", "archived"]);
    expect(raw.category_count).toBe(14606);
    expect(ruleset.taxonomy.category_count).toBe(14606);
    expect(taxonomy.categoryCount).toBe(14606);
    const ids = raw.categories.map(([id]) => id);
    expect(ids).toEqual([...ids].sort());
    expect(raw.categories.every((row) => row.length === 4 && row[3] === false)).toBe(true);
    expect(raw.categories.every(([id]) => /^[a-z]{2}(-\d+)*$/.test(id))).toBe(true);
  });

  it("is a tree: each path runs from the category to a level-0 root, one level at a time", () => {
    expect(taxonomy.path("aa-1-13-8")).toEqual(["aa-1-13-8", "aa-1-13", "aa-1", "aa"]);
    for (const [id, , level] of raw.categories) {
      const path = taxonomy.path(id) ?? [];
      expect(path.length, id).toBe(level + 1);
      expect(taxonomy.lookup(path[path.length - 1])?.parent).toBeNull();
    }
    expect(taxonomy.path("zz-1")).toBeUndefined();
    expect(taxonomy.path("gid://shopify/TaxonomyCategory/aa-1")).toBeUndefined();
  });

  it("contains every node the ruleset names", () => {
    const named = new Set<string>([
      ...ruleset.taxonomy_map.entries.map((e) => e.node),
      ...ruleset.interpretation_register.flatMap((r) => [...(r.grey_zone_nodes ?? []), ...(r.excluded_nodes ?? []).map((x) => x.node)]),
      ...ruleset.coverage_inventory.areas.flatMap((a) => [...(a.taxonomy_nodes ?? []), ...(a.owner_exclusions ?? []).flatMap((x) => x.nodes)]),
    ]);
    expect(named.size).toBeGreaterThan(120);
    expect([...named].filter((node) => !taxonomy.lookup(node))).toEqual([]);
  });

  it("refuses a malformed snapshot", () => {
    const cases: Array<[string, (s: Snapshot) => void, RegExp]> = [
      ["duplicate", (s) => s.categories.push(s.categories[5]), /duplicate category|categories, header/],
      ["unknown parent", (s) => { s.categories[5] = [s.categories[5][0], "zz-9", s.categories[5][2], false]; }, /unknown parent/],
      ["level", (s) => { const r = s.categories.find(([, p]) => p !== null)!; r[2] += 1; }, /level/],
      ["root level", (s) => { const r = s.categories.find(([, p]) => p === null)!; r[2] = 1; }, /root/],
      ["count", (s) => { s.category_count += 1; }, /header says/],
      ["fields", (s) => { s.fields = ["id", "parent", "level"]; }, /fields/],
      ["release", (s) => { s.release = "latest"; }, /release/],
    ];
    for (const [name, mutate, pattern] of cases) {
      const s = clone();
      mutate(s);
      const result = prepareTaxonomy(s);
      expect(result.ok, name).toBe(false);
      if (!result.ok) expect(result.problems.join("\n"), name).toMatch(pattern);
    }
  });
});
