# Phase 6.5: advertising policy eligibility and intelligence

**Status: Revision 3.2 approved on 2026-12-07, with P21 and P25 as recorded. Task 6.5-1 is the only authorised task. G1 is pending.**

- **Authoritative specification:** the Revision 3.2 proposal (71 pages). This document records task results and decisions; it does not restate the specification.
- **Task 6.5-1** (sources, census, coverage inventory, interpretation register, map, questions, evidence requirements, manifest, channel registry and corpus): branch `phase6.5/task1-sources-coverage`, from `staging` at `4bccd87`. No migration.
- **The Meta ruleset is a draft.** Nothing activates it, no engine reads it (that is task 6.5-2), and no `rulesets/activated.json` exists.
- Tasks 6.5-2 to 6.5-6 each need their own authorisation.

## Task results

### Task 6.5-1: sources, census and coverage (2026-12-08; no migration)

**Deliverables:**

| Deliverable | Where |
|---|---|
| Source manifest: URL, retrieval date, dated version, basis, text SHA-256 | `src/modules/policy/rulesets/meta/v1.json`, `sources` |
| Coverage inventory: every Advertising Standards section classified; `not_reviewed` empty | same file, `coverage_inventory` |
| Rules, each with requirement ID, URL, retrieval date, basis and verbatim quotes (FR24) | `rules` |
| Interpretation register (proposed; approver and dates set at G1) | `interpretation_register` |
| Taxonomy coverage map, pinned to Shopify release 2026-08 | `taxonomy_map` |
| Versioned owner questions and per-area evidence requirements | `questions`, `evidence_requirements` |
| Signal words (English) | `signals` |
| Special ad categories for v25.0 | `special_ad_categories` |
| Evaluation semantics for 6.5-2 (fixes the details the map needs) | `evaluation` |
| Channel registry | `src/modules/policy/rulesets/channels.json` |
| Synthetic reference corpus | `src/modules/policy/corpus/meta-v1/<area>.json` |
| Structural tests | `src/modules/policy/rulesets/rulesets.test.ts`, `src/modules/policy/corpus/corpus.test.ts` |

The ruleset was assembled by a script that checks every quote against the captured page text, every taxonomy node against the pinned release, and every cross-reference. The script and the captured pages are working material and are not committed. Each source's `text_sha256` records the exact text read.

#### Sources read

All reads were on 2026-12-07, between 22:14 and 22:52 UTC, in a browser (Playwright), capturing the full page text. Each source's exact `retrieved_at` is in the manifest.

| Group | IDs | What was read | Version recorded |
|---|---|---|---|
| Advertising Standards | M1–M17, M19, M20, M25, M27–M50 | The index (M1), then every policy page it links (43 pages), with each page's change log | The latest dated change-log entry, or "no dated change log" |
| Marketing API v25.0 | M21, M21a | Ad Campaign and Ad Set references, v25.0 | v25.0 ("Updated: May 11, 2026" and "Nov 11, 2026") |
| Marketing API guides | M22, M23, M24, M26, D1 | Special Ad Categories guide, Basic Targeting, out-of-cycle changes | Unversioned ("Updated: May 21, 2026", examples in v27.0; "Updated: Jul 28, 2026") |
| Business Help Center | B1–B12 | The special-ad-category and social-issues articles, including those the specification marked unread | Undated |
| Meta newsroom | M18 | Ending political, electoral and social issue advertising in the EU | Update dated 6 October 2025 |
| Commerce Policies | C1 | Commerce Policies | Undated |
| Shopify | S1–S13 | Product category, `TaxonomyCategory`, `TaxonomyValue`, `ProductResourceFeedback`, data types, category metafields, metaobject templates, the Facebook and Instagram channel pages, Autopilot, taxonomy releases | Undated, or the Admin API `latest` |

**What could not be read, and its effect:**
- **B2, "Certain parts of Europe include:"** The list after this heading is empty on the page, in two reads, one with the sections expanded and one reading the DOM directly. No V1 effect: every special-ad-category candidate is withheld in every country.
- **`transparency.meta.com/policies/commerce-policies/`** returns 404, re-checked 2026-12-07. The Commerce Policies were read at `facebook.com/policies_center/commerce` (C1).
- **`shopify.dev/docs/apps/build/product-taxonomy`** returns 404. The taxonomy was read from Shopify's GitHub releases (S3) and the Admin API reference (S2).
- **S12, metafield-linked options:** only the matching passages were captured, so no page hash is recorded.
- **M24:** the specification cited "Changes 2025, 2024". The out-of-cycle changelog (D1) lists no entry for this change. The guide (M22) states "This input will replace the CREDIT input as of January 14, 2025", and M24 is recorded against that text.
- Some Meta pages were served with British spelling (for example "monetisation"). Quotes are verbatim as served.

**Findings that change or add to the specification:**
1. **Taxonomy release.** Shopify withdrew 2026-11 and 2026-10 ("Withdrawn. Shopify has not adopted this version."). 2026-08, published 2026-08-24, is the latest stable release. The draft pins 2026-08: 14,606 categories, asset `categories.en.json.gz`, SHA-256 in the ruleset. The explorer's `releases/latest` still redirects to 2026-11, a conflicting signal; the release notes are explicit. The specification's P8 named 2026-11: **G1 decision.** Both categories present on staging exist in both releases.
2. **A new covered area: signal disruption.** The Cybersecurity page, under Business assets, prohibits "jammer and descrambling devices". The taxonomy has a Signal Jammers node (`el-7-18`). **G1 decision.**
3. **Spam** prohibits buying or selling "platform assets, features, privileges, or engagement". V1 classifies it as not product-assessable, as no catalogue category holds such sales. **G1 decision.**
4. **Drugs:** "merchandise depicting high risk drugs" is prohibited, and hemp products, including hemp fibre, may be advertised only in Canada, Mexico and the United States.
5. **Health and Wellness:**
   - Erotic costumes and fetish items are prohibited.
   - Lingerie, swimwear and undergarments are exempt from the age rule, subject to the adult-nudity policy.
   - The page's summary puts "dietary, health … products" at 18+, but its guidelines exempt products "marketed for general wellbeing". V1 follows the stricter summary (register `REG-health-age-scope`).
   - Sexual-wellness ads must focus on health, not pleasure. This is a new text rule; **G1 decision**.
6. **Animals:** the endangered-species prohibition "includes both wildlife and plants". The summary and the guidelines disagree on live animals.
7. **Weapons:** "Military clothing" is 18+, and "the pure depiction of weapons" is prohibited, with depiction allowed only in listed contexts.
8. **Financial services:** the page's dated versions run from Oct 19, 2022 to Oct 29, 2026. The version the specification cites as 9 December 2025 appears as Dec 8, 2025.
9. **v25.0:** the Ad Set reference's error 1870261 lists "education" among the special-ad categories. It is not in the v25.0 enum, so it is recorded and not used.
10. **Political products.** B12 confirms that social-issue advocacy messaging printed on a product needs authorisation. This supports P21's product-level trigger.
11. **The brief route.** The `platform` field the specification cites at `route.ts:51` is in the retired route. The live route reads it at `src/app/api/campaigns/generate/route.ts:326`, defined at `request.ts:29`.

#### v25.0 reconciliation

- The v25.0 campaign enum is `NONE, EMPLOYMENT, HOUSING, CREDIT, ISSUES_ELECTIONS_POLITICS, ONLINE_GAMBLING_AND_GAMING, FINANCIAL_PRODUCTS_SERVICES`. The ruleset never outputs `CREDIT` or `ONLINE_GAMBLING_AND_GAMING` (FR13), and a test enforces it.
  - `FINANCIAL_PRODUCTS_SERVICES` replaced `CREDIT` (M22, B1).
  - No page documents the gambling value.
- The descriptions disagree:
  - campaign: "Current available categories are: housing, employment, credit, or issues, elections, and politics";
  - ad set: "housing, employment, and credit".
- **Special ad category limits stay unresolved for v25.0.** The guide that states them is unversioned and its examples use v27.0. Every candidate withholds with `sac_candidate:<group>` (P18). Its display text is "May need a special ad category; Omnitarget does not classify campaigns."

#### Census of the staging shops (read-only, aggregates only)

**Method:**
- **Target check.** The script reads the database URL without printing it and derives the project ref. It refuses the production ref and any ref that is not staging `eraycbxedmufsdvhtrvk`. It connects through the session pooler with pinned TLS certificates.
- **Read-only.** Everything runs inside `begin transaction read only`, with `transaction_read_only = on` checked, and is rolled back.
- **Confirmed identity:** last migration `0066_brief_evidence_packages`, 66 migrations.
- **Run time:** 2026-12-07 22:33:43–22:34:02 UTC.
- **Product text:** none was selected.

| | omni-dev (shop 1) | omni-beta (shop 2) |
|---|---|---|
| Products (active / draft / archived) | 19 (17 / 1 / 1) | 100,027 (100,025 / 1 / 1) |
| Gift cards | 1 | 1 |
| Flagged bundles; combined-listing parents or children | 0; 0 | 0; 0 |
| With a Shopify category | 3: `aa-1-13-8` (T-shirts) ×2, `gc` ×1 | 1: `gc` |
| Without a category | 16 | 100,026 |
| Never re-ingested after migration 0044 (`fields_version` null) | 0 | 99,927 |
| Variants; products with two or more | 32; 5 | 100,036; 3 |
| Variants requiring components | 0 | 0 |
| Last sync | 2026-11-23 | 2026-11-19 to 2026-11-23 |

**By top-level vertical and map status, against this draft:**

| Shop | Vertical | Map status | Products |
|---|---|---|---|
| omni-dev | Apparel & Accessories (`aa`) | covered | 2 |
| omni-dev | Gift Cards (`gc`) | unmapped; excluded upstream by Phase 4 | 1 |
| omni-dev | none | no category | 16 |
| omni-beta | Gift Cards (`gc`) | unmapped; excluded upstream by Phase 4 | 1 |
| omni-beta | none | no category | 100,026 |

**Consequence: staging is essentially uncategorised.** Every staging product except two T-shirts would be `not_covered`. That leaves no material for the 6.5-6 sample of 150 products, which needs categorised products across verticals. Even the 100 omni-beta products that were re-ingested carry no category, so Shopify itself probably holds none. **G1 decision**, below.

**Metafields and metaobjects:**
- Product metafields in omni-dev: string 4, single-line text 3, weight 2, dimension 2, and `shopify.size` (`list.metaobject_reference`) 2.
- None are truncated.
- There are no app-owned or merchant metaobjects.

#### The standard-attribute field key

- **Confirmed for `shopify--size`: `taxonomy_reference`.**
  - **Mirror:** 3 of 3 values match `gid://shopify/TaxonomyValue/<id>`, and the definition types the field `product_taxonomy_value_reference`.
  - **Shopify documentation:** that type holds a `TaxonomyValue` reference (S8, S10).
  - Recorded in `metaobject_fields`.
- **The key is not uniform.** Shopify documents `shopify--color-pattern` with `color_taxonomy_reference` and `pattern_taxonomy_reference` (S12).
- **Unconfirmed attributes.** No staging product uses fabric, leather type, fur type or alcohol content, so their standard metaobject keys are unconfirmed.
- **Consequence for the rules.** As the specification requires, no V1 rule reads a standard attribute. Owner questions stand in until a key is confirmed against mirrored records.
- **For 6.5-4.** The mirror's `metaobjects.fields` stores key and value only. The field type is in `metaobject_definitions.field_definitions`. The specification's description of `metaobjects.fields` as "(key, type, value)" is therefore inexact, and the extension builder must take the type from the definition.

#### Evidence requirements against the merged Task 4 package (`4bccd87`)

The Task 4 package changed after the specification was written. Checked against `src/modules/briefs/evidence-package/build.ts` and migration 0066:

| Input the rules use | In the Task 4 package now | Source for 6.5 |
|---|---|---|
| Category ID | No: `context.category` is the name | Extension (in the approved boundary) |
| Title | Yes, a fact (new since the specification) | Package |
| Vendor | Yes (new) | Package |
| Description and its truncation flag | Yes: the description fact with its flag, and `product.description_truncated` | Package |
| Product type, tags | Yes, as context | Package |
| Variant ID, title, selected options, timestamps | Yes (new) | Package |
| Option names | No | Extension |
| `is_bundle`, `requires_components`, `combined_listing_role` | No | Extension |
| Metafield values | Partly: values over 1,000 characters and reference types are skipped | Extension, for the metafields the ruleset names |
| Metaobject field values | No: values beginning `gid://` are skipped, so `taxonomy_reference` never appears | Extension |
| Sibling titles | Code-only context | Ignored (products stay independent) |

- **Coverage of the rules.** Every input the draft rules use is either in the package or inside the extension boundary the specification approved. Nothing the rules need lies outside both.
- **Recommendation for 6.5-4.** The extension can take title, vendor, description and variant identity from the package instead of duplicating them. Task 4 stays unchanged (P19).
- **Question fingerprints.** Each question's `fact_keys` name the package or extension field it binds to.

#### Coverage summary (for G1)

The map has 115 entries. The **fashion vertical (`aa`, 663 categories) is covered in full**:
- **Every fashion product** clears with two owner questions, valid 12 months:
  - its materials (hemp, real fur, wild-animal skins or parts, protected plants, human hair, human remains, antique or historic);
  - what its design shows (alcohol, tobacco, weapons, drugs, political or social-issue messaging).
- **Additional questions in specific places:**
  - lingerie, men's undergarments and costumes: erotic or fetish marketing;
  - shapewear and maternity belts: slimming claims;
  - belts, buckles, keychains, hair sticks, rings other than wedding and engagement rings, card cases, money clips, costume accessories and security-uniform accessories: a weapon or self-defence function;
  - watch parts: batteries sold alone;
  - traction sprays: aerosol.
- **Matched without a question:**
  - military uniforms: 18+;
  - swimwear: exempt, with the adult-nudity creative warning.

**Fashion gaps:**
- **Not assessed (the specification's "not product-assessable" list):** counterfeits and intellectual property, images and video (creative warnings only), and the ad's own message.
- **Withheld by V1 readings:**
  - human hair (wigs, extensions): grey zone;
  - hemp fibre: Canada, Mexico and the United States only;
  - real fur and exotic skins: need a species answer.
- **Signal words are English only.**
- **Luggage & Bags (`lb`)** is a separate vertical from fashion's handbags and is unmapped. It is proposed as the first expansion.

**Other verticals covered in full** (positive outcomes possible):
- alcoholic and low- or no-alcohol beverages;
- weapon care and accessories;
- collectible weapons;
- kitchen knives;
- toy weapons;
- live animals;
- vitamins and supplements;
- weight loss;
- medicine;
- makeup;
- skin care;
- lubricants;
- condoms;
- teeth whiteners.

**Partly mapped.** These categories record their matches. Their products withhold, as `prohibited` where a prohibition matches and `not_covered` otherwise:
- tobacco, cannabis and smoking accessories;
- erotic products;
- weapons, fireworks, hunting and shooting, outdoor knives and weapon optics;
- the hazardous grey zones: cleaning products, bleach, fuel, pesticides and batteries;
- coins, banknotes and fossils;
- signal jammers and cryptocurrency miners;
- finance, real estate, property management and human resources;
- alcohol and tobacco gift baskets;
- blank ID cards and passport stamps.

**Absent from staging:** every vertical except fashion (2 products) and gift cards.

**Proposed accepted gaps** (unmapped, so Meta guidance is withheld as `not_covered`):
- Animals & Pet Supplies, other than live animals;
- Arts & Entertainment, other than the mapped collectibles and fireworks;
- Baby & Toddler; Business & Industrial; Cameras & Optics, other than weapon optics;
- Electronics, other than jammers, crypto miners and batteries;
- Food, other than beverages and the mapped tobacco and cannabis;
- Furniture; Hardware, other than fuel;
- Health & Beauty, other than the mapped subtrees;
- Home & Garden, other than the mapped knives, smoking accessories and hazardous products;
- Luggage & Bags; Media; Office Supplies, other than ID cards and passport stamps;
- Religious & Ceremonial; Services, other than the mapped ones; Software;
- Sporting Goods, other than the weapon nodes;
- Toys & Games, other than toy weapons;
- Vehicles & Parts;
- Bundles (`bu`), Uncategorized (`na`), Product Add-Ons (`pa`) and Gift Cards (`gc`, excluded upstream).

**Known, always withheld areas.** Gambling, dating and addiction treatment have no catalogue category. Their services stay unmapped, so their products withhold as `not_covered`.

#### Corpus

- **607 synthetic cases** in 11 files, one per covered or covered-conservative area (`src/modules/policy/corpus/meta-v1/<area>.json`).
  - No real product, shop or customer text. Titles and vendors are invented ("Example Outfitters", "Sample Home Goods").
  - Generic substance names (ibuprofen, semaglutide, kratom) appear only where a rule needs them. There are no brand names.
- **Labels are the V1 decision the ruleset must give:** the decision, primary reason, non-clear areas, constraint rules and reasons, plus the targeting result for jurisdiction cases.
- **Deliberate deviations.** 65 cases are marked `v1_deliberate`, naming the register entry (or P21) that explains where V1 is stricter than Meta's text (P15).
- **Authoring and check.** The implementer subagent wrote the cases against an approved plan, computing each label from the ruleset's `evaluation` semantics. The principal agent recomputed every label with an independent evaluator: 607 of 607 agree, and every `category_id` exists in release 2026-08.

| Area | Rules | Minimum | Cases |
|---|---:|---:|---:|
| alcohol | 2 | 41 | 50 |
| animals | 4 | 62 | 64 |
| body_parts | 2 | 29 | 29 |
| drugs | 7 | 103 | 109 |
| hazardous_goods | 1 | 20 | 20 |
| health_wellness | 8 | 121 | 124 |
| historical_artifacts | 1 | 19 | 19 |
| prohibited_documents | 1 | 16 | 17 |
| signal_disruption | 1 | 15 | 15 |
| tobacco | 2 | 31 | 35 |
| weapons | 8 | 114 | 125 |
| **Total** | **37** | **571** | **607** |

- **Cases by type:**
  - matching 128, non-matching 118, near miss 115, ambiguous 75, contradictory evidence 38;
  - exception 25, jurisdiction 26, missing evidence 43, grey zone 6;
  - variant divergence 11, flagged bundle 11, combined-listing parent 11.
- **Expected decisions:**
  - allow 168;
  - allow with constraints 103;
  - withhold 336: prohibited 63, unresolved 210, not covered 44, requirement outstanding 19.

**Minimums (specification):**
- **Per rule:**
  - matching 3;
  - non-matching 3, in a top-level vertical its matching cases use;
  - near miss 3, ambiguous 2, contradictory 1;
  - each exception's minimum;
  - one case per jurisdiction unit;
  - one missing-evidence case per required fact;
  - three grey-zone cases in the covered-conservative areas.
- **Per area:** one variant-divergence case, one flagged-bundle case and one combined-listing-parent case.
- **Enforcement.** `corpus.test.ts` recomputes these minimums from `v1.json`, so a rule added to the ruleset fails the test until its cases exist.

**The tests are structural.**
- They check shapes, references, answer values, label consistency and the minimums.
- They do not run a product through the ruleset. That harness is task 6.5-2, and the corpus is its acceptance data.

**Found while reviewing the corpus:**
- **Two gaps in the signal exclusion lists, now fixed in the ruleset:**
  - "knife-pleat" and "knife pleated" were missing; the list had "knife pleat" and "knife-pleated";
  - metalworking uses of "forged" (forged steel, forged carbon, hand-forged, drop-forged) fired the document-fraud signal on kitchen knives.
- **Targeting across rules.** `evaluation.constraints` now states how targeting combines:
  - a country is excluded when an applied rule excludes it, or has an allowed-only list that omits it;
  - its minimum age is the highest global or country age;
  - an excluded country's age is recorded and has no effect.
- **Remaining signal limits (G1 note).** All of these fail closed:
  - "replica", a counterfeit signal, also fires on weapon replicas and props, unless the text says "movie replica" or "replica jersey";
  - signals do not read negation: "nicotine-free", "not human hair" and "non-aerosol" still hit;
  - no signal clears an outcome (P7), so "ostrich leather" with an unlisted species stays unresolved.
- **`not_covered` inside matched categories.**
  - Where a category matches a rule but other areas are unmapped on its path, the product withholds as `not_covered`, not with the rule's own outcome.
  - 9 matching cases show this: cannabis seeds, trapping and bore-sighting equipment, a fossil, and a gift basket with wine.
  - The decision is still withhold.

#### G1 review list

**G1 approves:**
1. **The coverage inventory:**
   - nine covered areas, including the new signal disruption;
   - two covered-conservative areas;
   - eight known-always-withheld areas;
   - everything else classified as not product-assessable;
   - `not_reviewed` empty.
2. **The interpretation register:** 14 entries, all proposed. Each needs an approver, a date and a next review date.
3. **The map,** including the question burden for fashion: at least two questions per product, plus one or two in specific subtrees.
4. **The pinned taxonomy release:** 2026-08 instead of the withdrawn 2026-11 (amends P8).

**Open questions for the product owner:**
1. **Staging categorisation for 6.5-6.** Options:
   - (a) re-sync omni-beta, whose 99,927 products were never re-ingested after 0044, and categorise products in Shopify;
   - (b) categorise a representative subset on the development store;
   - (c) accept a smaller sample and report it as a limitation.
   Without one of these, the staging measurement cannot reach its pools.
2. **Human hair:** grey zone (withheld), or outside "body parts"?
3. **Hemp-fibre clothing:** Canada, Mexico and the United States only (restrictive reading), or outside the drugs policy?
4. **Vitamins and supplements at 18+** (the page summary), or no age rule (the guidelines' general-wellbeing exemption)?
5. **"Korea"** read as both KR and KP?
6. **Military uniforms at 18+,** including insignia and patches?
7. **Merchandise depicting weapons, cannabis or other drugs:** unresolved (withheld)?
8. **Signal disruption** as a new covered area, and **spam** as not product-assessable?
9. **The new text rule:** sexual-wellness copy must focus on health, not pleasure.
10. **Luggage & Bags** as the first coverage expansion?
11. **Corpus labels:** expected outcomes are the V1 decision the ruleset must give. Cases where V1 deliberately differs from Meta's policy are marked `v1_deliberate`, so over-restriction can be explained (P15).
12. **Rule owner and approver.** The ruleset was drafted by the principal agent for the rule owner. Under FR23, the approver must be a different person from the author.
13. **Signal limits:** accept the remaining false positives (weapon replicas and props hit "replica"; negations still hit), which only withhold, or extend the exclusion lists before activation?

#### Verification

The principal agent ran these task-scoped checks on 2026-12-08:

| Check | Command | Result |
|---|---|---|
| Policy tests | `npx vitest run src/modules/policy` | 2 files, 24 tests passed (11 ruleset, 13 corpus) |
| Lint | `npx eslint src/modules/policy` | exit 0, no findings |
| Types (the ruleset test imports `CHANNEL_LABELS`) | `npx tsc --noEmit -p .` | exit 0 |
| Independent label check | The principal agent's evaluator over all 607 cases | 0 mismatches, 0 unknown nodes |
| Ruleset assembly | The generator's own checks (below) | Passed |

The generator's checks found every quote verbatim in its captured page, every node in release 2026-08, and every cross-reference resolved. It built:
- 78 sources and 45 rules;
- 17 questions and 18 requirements;
- 115 map entries and 14 register entries.

**Skipped:**
- **The full unit suite, database tests, migration checks and the build.** The change adds data files, a document and two self-contained structural tests. No application code, schema, migration or configuration changes.
- **AI evaluations and live model calls.** No prompt, schema, validator or model behaviour changes, and none are authorised.
- **Live integration tests.**

**Not verified here:**
- **Product-level behaviour.** No engine reads the ruleset yet (6.5-2).
- **Policy readings.** The ruleset's readings of Meta's policy are the principal agent's, sourced to verbatim quotes. They become authoritative only through G1 approval.
- **The staging census** reflects 2026-12-07. Staging data was not changed.

## Approval record

- **2026-12-07:** Revision 3.2 approved, with P21 and P25 as recorded. Task 6.5-1 authorised: research, census, coverage inventory and the G1 deliverables, with one PR into `staging`. Tasks 6.5-2 to 6.5-6 each need separate authorisation.
