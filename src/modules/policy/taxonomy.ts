import { z } from "zod";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";

/**
 * The pinned Shopify product taxonomy (Phase 6.5, task 2): the owner-approved 2026-08 release (G1-12), reduced to each
 * category's id, parent, level and archived flag (`taxonomy/2026-08.json`). The snapshot is data: it is parsed by the
 * caller and passed in, never fetched. Its SHA-256 is the SHA-256 of its canonical JSON (Task 4's rules), so the hash
 * does not depend on whitespace, and the ruleset records it (`taxonomy.snapshot_sha256`).
 */

const categoryRow = z.tuple([z.string().min(1), z.string().min(1).nullable(), z.number().int().nonnegative(), z.boolean()]);

const snapshotSchema = z.object({
  schema_version: z.literal(1),
  release: z.string().regex(/^\d{4}-\d{2}$/),
  source: z.string().min(1),
  asset: z.string().min(1),
  asset_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  category_count: z.number().int().positive(),
  fields: z.tuple([z.literal("id"), z.literal("parent"), z.literal("level"), z.literal("archived")]),
  archived_note: z.string().min(1),
  categories: z.array(categoryRow),
});

export interface TaxonomyCategory {
  readonly parent: string | null;
  readonly level: number;
  readonly archived: boolean;
}

export interface PreparedTaxonomy {
  readonly release: string;
  readonly sha256: string;
  readonly categoryCount: number;
  lookup(id: string): TaxonomyCategory | undefined;
  /** The category and its ancestors, deepest first. Undefined when the ID is not in the snapshot. */
  path(id: string): readonly string[] | undefined;
}

export type TaxonomyLoad = { ok: true; taxonomy: PreparedTaxonomy } | { ok: false; problems: string[] };

/** SHA-256 of the snapshot's canonical JSON: the value recorded in the ruleset. */
export function taxonomySnapshotSha256(snapshot: unknown): string {
  return sha256Hex(canonicalJson(snapshot));
}

/**
 * Validates a parsed snapshot and indexes it. Every category's parent must exist, its level must be its parent's level
 * plus one, and roots are level 0, so the tree is acyclic and every path ends at a root.
 */
export function prepareTaxonomy(raw: unknown): TaxonomyLoad {
  const parsed = snapshotSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.map((issue) => `taxonomy: ${issue.path.join(".")}: ${issue.message}`) };
  const snapshot = parsed.data;
  const problems: string[] = [];
  const categories = new Map<string, TaxonomyCategory>();
  for (const [id, parent, level, archived] of snapshot.categories) {
    if (categories.has(id)) problems.push(`taxonomy: duplicate category ${id}`);
    categories.set(id, Object.freeze({ parent, level, archived }));
  }
  if (categories.size !== snapshot.category_count) problems.push(`taxonomy: ${categories.size} categories, header says ${snapshot.category_count}`);
  for (const [id, category] of categories) {
    if (category.parent === null) {
      if (category.level !== 0) problems.push(`taxonomy: root ${id} has level ${category.level}`);
      continue;
    }
    const parent = categories.get(category.parent);
    if (!parent) problems.push(`taxonomy: ${id} has unknown parent ${category.parent}`);
    else if (category.level !== parent.level + 1) problems.push(`taxonomy: ${id} level ${category.level} under level ${parent.level}`);
  }
  if (problems.length > 0) return { ok: false, problems };

  const paths = new Map<string, readonly string[]>();
  const taxonomy: PreparedTaxonomy = {
    release: snapshot.release,
    sha256: taxonomySnapshotSha256(raw),
    categoryCount: categories.size,
    lookup: (id) => categories.get(id),
    path(id) {
      const cached = paths.get(id);
      if (cached) return cached;
      if (!categories.has(id)) return undefined;
      const path: string[] = [];
      for (let node: string | null = id; node !== null; node = categories.get(node)?.parent ?? null) path.push(node);
      const frozen = Object.freeze(path);
      paths.set(id, frozen);
      return frozen;
    },
  };
  return { ok: true, taxonomy: Object.freeze(taxonomy) };
}
