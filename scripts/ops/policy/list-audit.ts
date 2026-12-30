/**
 * Keeps the restricted list up to date (ruleset v4, owner decision RESTRICTED-LIST-2026-12-30). Run it when Shopify
 * publishes a new product taxonomy, and when the list changes: it lists the categories whose own name contains a word
 * that points to one of Meta's rules while the list says nothing about them. Each one needs a decision: an entry in the
 * list, or the word among the category's expected words. It reads files only, and changes nothing.
 *
 *   pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/list-audit.ts --names <categories.en.json.gz> [--ruleset meta/v4.json] [--all]
 *
 * The names file is the asset of the same name in Shopify's product-taxonomy release. Exit code 1: something to decide.
 * The second part shows only the categories the pinned taxonomy does not know yet; --all shows every one.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { gunzipSync } from "node:zlib";
import type { PreparedRuleset } from "@/modules/policy/ruleset";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { signalHits } from "@/modules/policy/signals";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";

/** Words that can mean a listed kind but are too ordinary to ask a merchant about. A category named with one is worth a look. */
export const WATCH_WORDS = [
  "weapon", "weapons", "knife", "knives", "blade", "blades", "gun", "guns", "rifle", "pistol", "ammunition", "firework", "fireworks", "explosive", "explosives", "sword", "swords", "tactical", "hunting",
  "medicine", "medicines", "medication", "prescription", "pharmaceutical", "supplement", "supplements", "weight", "steroid", "hormone", "drug", "drugs", "cannabis", "hemp", "cbd",
  "erotic", "sex", "adult", "contraceptive", "condom", "tobacco", "nicotine", "vape", "vaping", "cigar", "cigarette", "smoking", "alcohol", "alcoholic", "wine", "beer", "liquor",
  "fur", "ivory", "live animals", "taxidermy", "fuel", "pesticide", "herbicide", "poison", "chemical", "chemicals", "solvent", "jammer", "jammers", "currency", "loan", "insurance", "gambling", "lottery", "casino",
];

export interface AuditFinding { id: string; name: string; area: string | null; words: string[] }

/** `undecided`: a signal word the list does not explain. `look`: a watch word in a category that no entry covers in any area. A category so broad that it is asked about anyway is neither. */
export function auditList(ruleset: Pick<PreparedRuleset, "map" | "signals" | "restricted_list">, names: ReadonlyMap<string, string>): { undecided: AuditFinding[]; look: AuditFinding[] } {
  const expected = ruleset.restricted_list?.expected_words;
  if (!expected) throw new Error("the ruleset has no restricted list");
  const undecided: AuditFinding[] = [], look: AuditFinding[] = [];
  for (const [id, name] of names) {
    const parts = id.split("-"), path = parts.map((_, i) => parts.slice(0, i + 1).join("-")), leaf = name.split(" > ").at(-1)!;
    const broad = ruleset.restricted_list!.broad.get(id);
    const listed = (area: string) => broad?.has(area) || path.some((node) => ruleset.map.get(node)?.has(area));
    for (const [area, hits] of signalHits(ruleset.signals, [leaf])) {
      if (listed(area)) continue;
      const words = [...hits].filter((word) => !path.some((node) => expected.get(node)?.get(area)?.has(word)));
      if (words.length > 0) undecided.push({ id, name, area, words });
    }
    const explained = new Set(path.flatMap((node) => [...(expected.get(node)?.values() ?? [])].flatMap((words) => [...words])));
    // An entry on the shop's own root only (apparel) says nothing about the category itself.
    const covered = broad !== undefined || path.slice(1).some((node) => ruleset.map.has(node));
    const text = ` ${leaf.toLowerCase().replace(/[^a-z0-9]+/g, " ")} `, words = WATCH_WORDS.filter((word) => text.includes(` ${word} `) && !explained.has(word));
    if (!covered && words.length > 0) look.push({ id, name, area: null, words });
  }
  return { undecided, look };
}

/** Shopify's file: every category's ID and full name, wherever it stands in the tree. */
export function categoryNames(file: unknown): Map<string, string> {
  const names = new Map<string, string>(), open: unknown[] = [file];
  while (open.length > 0) {
    const value = open.pop();
    if (Array.isArray(value)) open.push(...value);
    else if (value && typeof value === "object") {
      const { id, full_name } = value as { id?: unknown; full_name?: unknown };
      const category = typeof id === "string" ? /^gid:\/\/shopify\/TaxonomyCategory\/([a-z]{2}(?:-\d+)*)$/.exec(id)?.[1] : undefined;
      if (category && typeof full_name === "string") names.set(category, full_name);
      open.push(...Object.values(value));
    }
  }
  return names;
}

function main() {
  const { values } = parseArgs({ options: { names: { type: "string" }, ruleset: { type: "string", default: "meta/v4.json" }, all: { type: "boolean", default: false } } });
  if (!values.names || !/^[a-z]+\/v\d+\.json$/.test(values.ruleset)) throw new Error("usage: --names <categories.en.json.gz> [--ruleset meta/v4.json]");
  const policy = join(process.cwd(), "src/modules/policy"), json = (path: string): unknown => JSON.parse(readFileSync(join(policy, path), "utf8"));
  const content = json(`rulesets/${values.ruleset}`), pinned = json("taxonomy/2026-08.json") as { release: string; asset_sha256: string };
  const taxonomy = prepareTaxonomy(pinned), known = (id: string) => taxonomy.ok && taxonomy.taxonomy.lookup(id) !== undefined;
  const state = loadRuleset({ kind: "loaded", path: values.ruleset, content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  if (state.kind !== "ready") throw new Error(`the ruleset does not load: ${JSON.stringify(state)}`);
  const bytes = readFileSync(values.names), names = categoryNames(JSON.parse((values.names.endsWith(".gz") ? gunzipSync(bytes) : bytes).toString("utf8")));
  if (names.size === 0) throw new Error("no categories in the names file");
  const same = createHash("sha256").update(bytes).digest("hex") === pinned.asset_sha256, { undecided, look: all } = auditList(state.ruleset, names), look = values.all ? all : all.filter((f) => !known(f.id));
  console.log(`${names.size} categories. ${same ? `This is release ${pinned.release}, the one the list was written for.` : `This is not release ${pinned.release}: the pinned taxonomy has to be updated too.`}`);
  console.log(`\nTo decide (${undecided.length}): an entry in the list, or an expected word`);
  for (const f of undecided) console.log(`  ${f.id}  ${f.name}  [${f.area}: ${f.words.join(", ")}]`);
  console.log(`\nWorth a look (${look.length}${values.all ? "" : ", new categories only"}): the name could mean a listed kind, and the list says nothing about it`);
  for (const f of look) console.log(`  ${f.id}  ${f.name}  [${f.words.join(", ")}]`);
  process.exitCode = undecided.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
