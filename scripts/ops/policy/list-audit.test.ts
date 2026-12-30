import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { auditList, categoryNames } from "./list-audit";

const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const content = read("rulesets/meta/v4.json");
const state = loadRuleset({ kind: "loaded", path: "meta/v4.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft", purpose: "corpus_evaluation" }, prepareTaxonomy(read("taxonomy/2026-08.json")));
if (state.kind !== "ready") throw new Error("ruleset did not load");
const audit = (names: Record<string, string>) => auditList(state.ruleset, new Map(Object.entries(names)));

describe("the audit of the restricted list", () => {
  it("names a new category whose name points to a rule the list says nothing about", () => {
    expect(audit({ "hg-99": "Home & Garden > Flamethrower Fuel, Kerosene" }).undecided).toEqual([expect.objectContaining({ id: "hg-99", area: "hazardous_goods", words: ["kerosene"] })]);
    expect(audit({ "co-3-99": "Cameras & Optics > Optics > Weapon Lights" }).look).toEqual([expect.objectContaining({ id: "co-3-99", words: ["weapon"] })]);
  });
  it("is quiet about what is on the list, what is explained and what means nothing", () => {
    expect(audit({ "fb-3-99": "Food, Beverages & Tobacco > Tobacco Products > New Cigars", "ha-15-23": "Hardware > Tools > Heat Guns", "sg-4-17-2-6": "Sporting Goods > Snowboards", fb: "Food, Beverages & Tobacco" })).toEqual({ undecided: [], look: [] });
  });
  it("reads the names wherever they stand in Shopify's file", () => {
    const file = { verticals: [{ categories: [{ id: "gid://shopify/TaxonomyCategory/aa", full_name: "Apparel", children: [{ id: "gid://shopify/TaxonomyCategory/aa-1", name: "x" }] }, { id: "gid://shopify/TaxonomyCategory/aa-1", full_name: "Apparel > Clothing", attributes: [{ id: "gid://shopify/TaxonomyAttribute/1", full_name: "no" }] }] }] };
    expect(Object.fromEntries(categoryNames(file))).toEqual({ aa: "Apparel", "aa-1": "Apparel > Clothing" });
  });
});
