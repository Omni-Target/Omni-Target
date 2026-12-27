import { FACTUAL_CLAIM_PATTERNS, hasPositiveEvidence, normalize, type ProductFactualEvidence } from "@/lib/campaigns/factual-claims";
import { checkedEvidenceTerms, OFFER_CLAIM_PATTERNS, validateCopy } from "@/lib/campaigns/validate-copy";
import { getForbiddenSiblingProducts } from "@/lib/validate-brief";
import { EVIDENCE_RULES_VERSION, type EvidencePackage, type Fact } from "./types";

/**
 * Validation against an evidence package under evidence rules 1 (Phase 6, task 4; F4, I1). Kept to re-validate the briefs
 * saved with those rules; a brief written since task 6 is checked by modules/creative/claims.ts, and only the sibling
 * titles below are still read from here. The validators run unchanged, on inputs
 * taken only from the package: the copy is checked against the facts the evidence rules accept (title, Shopify
 * description, catalogue claims), and against the package's own sibling titles. Product type, category and tags are
 * hints for the validator's category check only, never evidence. Each claim the validators recognise is mapped to the
 * facts that support it. Pure: the same package and copy always give the same errors and mapping, so re-validating the
 * stored package reproduces what was decided when the brief was saved.
 */

export interface PackageValidatorInputs {
  groundedProductEvidence: string;
  forbiddenProductNames: string[];
  factualEvidence: ProductFactualEvidence;
}

export interface ClaimMapping {
  /** factual_claim: a material, provenance, certification or commercial phrase; product_term: a material, closure or
   *  construction term; offer: an offer or guarantee phrase. */
  kind: "factual_claim" | "product_term" | "offer";
  claim: string;
  /** The supporting facts, by ID; empty when none supports the claim (the copy is then refused). */
  fact_ids: string[];
}

export interface Revalidation {
  rules_version: typeof EVIDENCE_RULES_VERSION;
  errors: string[];
  mapping: ClaimMapping[];
}

interface CopyFields {
  headline?: string;
  primaryText?: string;
  description?: string;
  cta?: string;
}

const claimFacts = (pkg: EvidencePackage): readonly Fact[] => pkg.facts.filter((f) => f.supports_claims);
/** A fact as the validators read it: a catalogue claim as "key: value", as in the snapshot's catalog claims. */
const factText = (f: Fact) => (f.kind === "catalogue_claim" && f.key ? `${f.key}: ${f.text}` : f.text);

export function validatorInputs(pkg: EvidencePackage): PackageValidatorInputs {
  const title = pkg.product.title;
  const description = pkg.facts.find((f) => f.kind === "description" && f.supports_claims)?.text ?? "";
  const claims = claimFacts(pkg).filter((f) => f.kind === "catalogue_claim").map(factText).join("; ");
  const tags = [...pkg.context.tags.value];
  return {
    groundedProductEvidence: [title, description, claims].filter(Boolean).join("\n"),
    forbiddenProductNames: getForbiddenSiblingProducts(
      { id: `product-${pkg.product.shopify_id}`, title, description, tags },
      pkg.code_only.sibling_titles.map((siblingTitle, index) => ({ id: `sibling-${index}`, title: siblingTitle })),
    ).map((sibling) => sibling.title),
    factualEvidence: {
      title,
      description,
      tags,
      catalog_claims: claims,
      category_hints: [pkg.context.product_type.value, pkg.context.category.value].filter((v): v is string => !!v),
    },
  };
}

/** Each claim the validators recognise in the copy, with the facts that support it. Deterministic order. */
export function mapClaims(pkg: EvidencePackage, copy: CopyFields): ClaimMapping[] {
  const text = [copy.headline, copy.primaryText, copy.description].filter((v): v is string => typeof v === "string").join(" ");
  const facts = claimFacts(pkg);
  const inputs = validatorInputs(pkg);
  const found = new Map<string, ClaimMapping>();
  const add = (kind: ClaimMapping["kind"], claim: string, supports: (fact: Fact) => boolean) => {
    const key = `${kind}:${normalize(claim)}`;
    if (!found.has(key)) found.set(key, { kind, claim, fact_ids: facts.filter(supports).map((f) => f.id) });
  };

  for (const pattern of FACTUAL_CLAIM_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags))) {
      add("factual_claim", match[0], (f) => hasPositiveEvidence(normalize(factText(f)), match[0]));
    }
  }
  for (const term of checkedEvidenceTerms(text, inputs.factualEvidence)) {
    if (term.negated) continue;
    add("product_term", term.term, (f) => term.variants.some((v) => new RegExp(`\\b${v}\\b`, "i").test(factText(f))));
  }
  for (const pattern of OFFER_CLAIM_PATTERNS) {
    for (const match of text.matchAll(new RegExp(pattern.source, pattern.flags))) {
      const phrase = match[0].toLowerCase().replace(/-/g, " ");
      add("offer", match[0], (f) => factText(f).toLowerCase().replace(/-/g, " ").includes(phrase));
    }
  }
  const order = { factual_claim: 0, product_term: 1, offer: 2 };
  return [...found.values()].sort((a, b) => order[a.kind] - order[b.kind] || (normalize(a.claim) < normalize(b.claim) ? -1 : normalize(a.claim) > normalize(b.claim) ? 1 : 0));
}

/**
 * The copy checked against the package: the validators' errors, and, when they find none, any recognised claim that no
 * single fact supports (a claim the validators accepted only across two facts). The mapping is returned either way.
 */
export function revalidate(pkg: EvidencePackage, copy: CopyFields): Revalidation {
  const inputs = validatorInputs(pkg);
  const errors = validateCopy(copy, inputs.groundedProductEvidence, inputs.forbiddenProductNames, inputs.factualEvidence);
  const mapping = mapClaims(pkg, copy);
  if (errors.length === 0) {
    for (const entry of mapping) {
      if (entry.fact_ids.length === 0) errors.push(`Unsupported claim: "${entry.claim}" — no single fact in the product's Shopify data supports it. Remove or rephrase.`);
    }
  }
  return { rules_version: EVIDENCE_RULES_VERSION, errors, mapping };
}
