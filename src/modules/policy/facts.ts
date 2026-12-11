import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { PolicyProductEvidence } from "./contract";

/**
 * Fact keys and fingerprints (Phase 6.5, task 2). A question declares the product facts its answer depends on
 * (`fact_keys`). An answer records the SHA-256 of those facts' canonical values when it was given, and it counts only
 * while the same facts hash the same way. A truncated description brings its truncation flag and the product's Shopify
 * updated_at, so any edit invalidates the answer (fail closed, at the cost of re-asking).
 *
 * Only the keys below are resolvable. A ruleset that declares any other key is refused (ruleset.ts): no fact can come
 * from outside the typed contract.
 */
const RESOLVERS: Readonly<Record<string, (evidence: PolicyProductEvidence) => unknown>> = Object.freeze({
  "package:facts[product.title].text": (e) => e.title,
  "package:facts[product.description].text": (e) => e.description_excerpt,
  "package:facts[product.description].truncated": (e) => e.description_truncated,
  "package:product.shopify_updated_at": (e) => e.shopify_updated_at,
  "package:context.product_type.value": (e) => e.product_type,
  // Tags are a set: their order is not a fact.
  "package:context.tags.value": (e) => [...e.tags].sort(),
  "package:facts[variant:*].(text,selected_options,shopify_updated_at)": (e) =>
    [...e.variants]
      .sort((a, b) => a.variant_id - b.variant_id)
      .map((v) => ({ variant_id: v.variant_id, text: v.title, selected_options: v.selected_options.map((o) => ({ name: o.name, value: o.value })), shopify_updated_at: v.shopify_updated_at })),
  "extension:category_id": (e) => e.category_id,
  "extension:option_names": (e) => [...e.option_names],
});

export const KNOWN_FACT_KEYS: readonly string[] = Object.freeze(Object.keys(RESOLVERS).sort());

export function isKnownFactKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(RESOLVERS, key);
}

/** SHA-256 of the canonical values of the given fact keys. Throws on an unknown key (a loaded ruleset has none). */
export function factFingerprint(evidence: PolicyProductEvidence, keys: readonly string[]): string {
  const facts: Record<string, unknown> = {};
  for (const key of keys) {
    if (!isKnownFactKey(key)) throw new Error(`unknown fact key ${key}`);
    facts[key] = RESOLVERS[key](evidence);
  }
  return sha256Hex(canonicalJson(facts));
}
