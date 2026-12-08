# Phase 6.5: advertising policy eligibility and intelligence

**Status: Revision 3.2 approved on 2026-12-07, with P21 and P25 as recorded. Task 6.5-1 is the only authorised task. The product owner's G1 decisions of 2026-12-08 are recorded below. Still open: signal-matching behaviour, the review of this revision's P21 mapping, gambling equipment, and P22.**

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
| Interpretation register (approved by the product owner on 2026-12-08) | `interpretation_register` |
| Owner decisions: P21 verbatim, and the G1 interpretations | `owner_decisions` |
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
1. **Taxonomy release.** Shopify withdrew 2026-11 and 2026-10 ("Withdrawn. Shopify has not adopted this version."). 2026-08, published 2026-08-24, is the latest stable release. The draft pins 2026-08: 14,606 categories, asset `categories.en.json.gz`, SHA-256 in the ruleset. The explorer's `releases/latest` still redirects to 2026-11, a conflicting signal; the release notes are explicit. The specification's P8 named 2026-11. **Approved at G1 (2026-12-08), amending P8.** Both categories present on staging exist in both releases.
2. **A new covered area: signal disruption.** The Cybersecurity page, under Business assets, prohibits "jammer and descrambling devices". The taxonomy has a Signal Jammers node (`el-7-18`). **Approved at G1 (2026-12-08).**
3. **Spam** prohibits buying or selling "platform assets, features, privileges, or engagement". V1 classifies it as not product-assessable, as no catalogue category holds such sales. **Approved at G1 (2026-12-08).**
4. **Drugs:** "merchandise depicting high risk drugs" is prohibited, and hemp products, including hemp fibre, may be advertised only in Canada, Mexico and the United States.
5. **Health and Wellness:**
   - Erotic costumes and fetish items are prohibited.
   - Lingerie, swimwear and undergarments are exempt from the age rule, subject to the adult-nudity policy.
   - The page's summary puts "dietary, health … products" at 18+, but its guidelines exempt products "marketed for general wellbeing". V1 follows the stricter summary (register `REG-health-age-scope`).
   - Sexual-wellness ads must focus on health, not pleasure. **G1 (2026-12-08):** a generated-copy constraint (text rule), not a product-eligibility rule.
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

**Consequence: staging is essentially uncategorised.** Every staging product except two T-shirts would be `not_covered`. That leaves no material for the 6.5-6 sample of 150 products, which needs categorised products across verticals. Even the 100 omni-beta products that were re-ingested carry no category, so Shopify itself probably holds none. **Owner preference (2026-12-08):** a bounded, representative dev-store sample rather than a bulk re-sync; see the G1 decisions below.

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

The map has 120 entries. The **fashion vertical (`aa`, 663 categories) is covered in full**:
- **Every fashion product** clears with two owner questions, valid 12 months:
  - its materials (hemp, real fur, wild-animal skins or parts, protected plants, human hair, human remains, antique or historic);
  - what its design shows (alcohol, tobacco, weapons, drugs, political content, social-issue advocacy).
- **Additional questions in specific places:**
  - lingerie, men's undergarments and costumes: erotic or fetish marketing;
  - shapewear and maternity belts: slimming claims;
  - belts, buckles, keychains, hair sticks, rings other than wedding and engagement rings, card cases, money clips, costume accessories and security-uniform accessories: a weapon or self-defence function;
  - watch parts: batteries sold alone;
  - traction sprays: aerosol.
- **Matched without a question:**
  - military uniforms: 18+. Standalone insignia, badges and patches (`aa-1-24-4-3`, `aa-1-24-4-5`) do not inherit it (G1);
  - swimwear: exempt, with the adult-nudity creative warning.

**Fashion gaps:**
- **Not assessed (the specification's "not product-assessable" list):** counterfeits and intellectual property, images and video (creative warnings only), and the ad's own message.
- **Withheld by V1 readings:**
  - human hair (wigs, extensions): grey zone;
  - hemp fibre: Canada, Mexico and the United States only;
  - real fur and exotic skins: need a species answer.
- **Signal words are English only.**
- **Luggage & Bags (`lb`)** is a separate vertical from fashion's handbags and is unmapped. **G1:** the first coverage expansion, not part of V1 coverage (`coverage_inventory.expansion_queue`).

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
- signal jammers;
- the P21 nodes (below): cryptocurrency miners, finance and insurance services and goods, bullion coins, shipping insurance, real estate, property management, and human resources;
- alcohol and tobacco gift baskets;
- blank ID cards and passport stamps.

**Absent from staging:** every vertical except fashion (2 products) and gift cards.

**Proposed accepted gaps** (unmapped, so Meta guidance is withheld as `not_covered`):
- Animals & Pet Supplies, other than live animals;
- Arts & Entertainment, other than the mapped collectibles and fireworks;
- Baby & Toddler; Business & Industrial, other than Finance & Insurance (P21); Cameras & Optics, other than weapon optics;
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
- Bundles (`bu`), Uncategorized (`na`), Product Add-Ons (`pa`) other than Shipping Insurance (P21), and Gift Cards (`gc`, excluded upstream).

**Known, always withheld areas.** Dating and addiction treatment have no catalogue category. Their services stay unmapped, so their products withhold as `not_covered`. The six P21 areas are described under the G1 decisions.

#### Corpus

- **617 synthetic cases** in 11 files, one per covered or covered-conservative area (`src/modules/policy/corpus/meta-v1/<area>.json`).
  - No real product, shop or customer text. Titles and vendors are invented ("Example Outfitters", "Sample Home Goods").
  - Generic substance names (ibuprofen, semaglutide, kratom) appear only where a rule needs them. There are no brand names.
- **Labels are the V1 decision the ruleset must give:** the decision, primary reason, non-clear areas, constraint rules and reasons, plus the targeting result for jurisdiction cases. **G1 (2026-12-08):** they are expected V1 outcomes, not authoritative statements of Meta policy; each file's header says so.
- **Deliberate deviations.** 65 cases are marked `v1_deliberate`, naming the register entry (or P21 item) that explains where V1 is stricter than Meta's text. The markers stay; over-restriction is measured separately (P15).
- **Authoring and check.** The implementer subagent wrote the cases against an approved plan, computing each label from the ruleset's `evaluation` semantics. The principal agent recomputed every label with an independent evaluator: 607 of 607 agreed, and every `category_id` exists in release 2026-08. The remediation's 10 new cases were written by the principal agent; after it, 617 of 617 agree.

| Area | Rules | Minimum | Cases |
|---|---:|---:|---:|
| alcohol | 2 | 41 | 50 |
| animals | 4 | 62 | 64 |
| body_parts | 2 | 29 | 29 |
| drugs | 7 | 103 | 109 |
| hazardous_goods | 1 | 20 | 20 |
| health_wellness | 8 | 121 | 124 |
| historical_artifacts | 1 | 19 | 19 |
| prohibited_documents | 1 | 16 | 21 |
| signal_disruption | 1 | 15 | 15 |
| tobacco | 2 | 31 | 41 |
| weapons | 8 | 114 | 125 |
| **Total** | **37** | **571** | **617** |

- **Cases by type:**
  - matching 128, non-matching 118, near miss 119, ambiguous 75, contradictory evidence 44;
  - exception 25, jurisdiction 26, missing evidence 43, grey zone 6;
  - variant divergence 11, flagged bundle 11, combined-listing parent 11.
- **Expected decisions:**
  - allow 171;
  - allow with constraints 105;
  - withhold 341: prohibited 64, unresolved 215, not covered 44, requirement outstanding 18.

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
- **Signal limits.** The "replica" and "nicotine-free" limits found here were fixed in the remediation (see "Signal changes" below). Still open, and all fail closed:
  - other negations are not read: "not human hair" and "non-aerosol" still hit;
  - no signal clears an outcome (P7), so "ostrich leather" with an unlisted species stays unresolved.
- **`not_covered` inside matched categories.**
  - Where a category matches a rule but other areas are unmapped on its path, the product withholds as `not_covered`, not with the rule's own outcome.
  - 9 matching cases show this: cannabis seeds, trapping and bore-sighting equipment, a fossil, and a gift basket with wine.
  - The decision is still withhold.

#### G1 decisions (product owner, 2026-12-08)

The product owner is the approver. The principal agent drafted the ruleset and recorded these decisions; it is not the approver (FR23). The ruleset stays a draft (`status: draft`): nothing activates it, and G2 does that. Every decision below is recorded in `v1.json` under `owner_decisions` and `approval.g1`.

**Approved:**

| Ref | Decision | Where |
|---|---|---|
| P21 | The Omnitarget V1 disallowed-ad categories, verbatim (next section) | `owner_decisions` P21; areas, rules, questions and map |
| G1-1 | Human hair stays a grey zone and is withheld | `REG-human-hair` |
| G1-2 | Hemp-fibre products are restricted to CA, MX and US | `REG-hemp` |
| G1-3 | Vitamins and supplements get the conservative 18+ | `REG-health-age-scope` |
| G1-4 | "Korea" applies to both KR and KP | `REG-korea` |
| G1-5 | Military uniforms are 18+; this is not extended to standalone insignia, badges or patches without a mapped category or evidence | `REG-military-clothing`; map entries `aa-1-24-4-3`, `aa-1-24-4-5` |
| G1-6 | Merchandise depicting weapons, cannabis or other drugs stays unresolved and withheld | `REG-merchandise-depiction`, `REG-high-risk-drugs` |
| G1-7 | Signal disruption is a covered area; spam stays not product-assessable | `coverage_inventory` |
| G1-8 | The sexual-wellness health focus is a generated-copy constraint, not a product-eligibility rule | text rule `health_focus_not_pleasure`; rule `hw.sexual_wellness_18` |
| G1-9 | Luggage & Bags is the first coverage expansion, not part of V1 coverage | `coverage_inventory.expansion_queue` |
| G1-10 | Corpus labels are expected V1 outcomes, not authoritative statements of Meta policy; `v1_deliberate` markers stay; P15 over-restriction measurement stays separate | corpus file headers |
| G1-11 | The product owner is the approver; the authoring agent is not | `approval` |
| G1-12 | Taxonomy pin 2026-08, amending P8; Shopify withdrew 2026-10 (published 2026-10-27) and 2026-11 (published 2026-11-13) | `taxonomy`, with `withdrawn_releases` from the release notes |
| G1-13 | All 14 register entries approved on 2026-12-08, next review 2027-02-06 (60 days); the 90-day hard limit stays (2027-03-08) | `interpretation_register`, `freshness` |

**Freshness.**
- **Register:** approved 2026-12-08, next review 2027-02-06, hard limit 2027-03-08.
- **Sources:** measured from the oldest retrieval (2026-12-07T22:14:53Z), the review warning falls at 2027-02-05T22:14:53Z and the hard limit at 2027-03-07T22:14:53Z.

**Not approved, and still open:**
1. **Signal-matching behaviour.** The terms, exclusions and matching order are pending the regression review of this revision. `signals.policy.approval` says so, and the tests assert that `approval.g1.approved` does not include it.
2. **This revision's P21 mapping:** the nodes, the three new owner questions, the split design answer and the P21 signal words. They are for review in PR #99.
3. **Gambling equipment.** Should P21-2 extend to casino-style equipment? The nodes in question:
   - Bingo Sets `tg-2-3`;
   - Poker Chip Accessories `tg-2-10`, Poker Chips & Sets `tg-2-11`;
   - Roulette Wheels & Sets `tg-2-13`, Slot Machines `tg-2-14`;
   - Bingo Machines `el-1-7`, Pachinko & Pachislot Machines `el-1-10`.

   These are game equipment, not gambling services. They are unmapped, so their products withhold as `not_covered`.
4. **P22, the second reviewer:** open, for the 6.5-6 gate.

**Staging sample (planning only, no action taken).**
- The owner prefers a bounded, representative dev-store sample to a bulk re-sync of omni-beta's 99,927 products. The sample is subject to 6.5-6's sampling design.
- Nothing was written to Shopify or staging, nothing was re-synced, and 6.5-6 has not started.

#### P21: Omnitarget V1 disallowed-ad categories (product owner, 2026-12-08)

These are Omnitarget restrictions. They are not claims that Meta prohibits every item in each category.

**Decision record.** The owner's text is recorded verbatim in `owner_decisions` (id `P21`, date 2026-12-08, decided by the product owner, recorded by the principal agent). Each area records its item, its scope, its Omnitarget rule, Meta's separate rule, its taxonomy nodes and what the taxonomy lacks. The six areas now form the class `v1_disallowed`.

**Area ids renamed:**
- `online_gambling` → `gambling`;
- `sac_housing` → `housing`;
- `sac_employment` → `employment`.

| Item | Area | Scope (verbatim) | Omnitarget rule (`prohibited`, basis `v1_restriction`) | Meta's rule, kept separate (basis `verified`) |
|---|---|---|---|---|
| P21-1 | `financial_insurance` | Financial products and services: all credit products, loans, insurance and investment products. | `fin.p21_disallowed` | `fin.withheld`: 18+ (M15) and the FINANCIAL_PRODUCTS_SERVICES candidate |
| P21-2 | `gambling` | Gambling and betting: online gambling, casinos, lotteries, raffles, sweepstakes, retail prize promotions and free-to-play games. | `gam.p21_disallowed`, quoting M14's definition, its common types and the four kinds Meta allows without permission | `gam.withheld`: Meta authorisation, 18+, unsupported markets |
| P21-3 | `cryptocurrency` | Non-trading cryptocurrency products: all crypto products other than trading platforms. Crypto trading platforms require prior written Meta permission and recognised licensing. V1 cannot verify these authorisations, so trading platforms must remain withheld until verification is available. | `cry.p21_non_trading_disallowed`, quoting the products M16 allows without permission (mining hardware, NFTs, storage-only wallets) | `cry.trading_platform_withheld` (was `cry.withheld`). It is restricted, never prohibited, and needs a recognised regulatory licence or registration plus Meta's written permission (M16), which V1 cannot verify |
| P21-4 | `social_issues_elections_politics` | Political and social-issue products: products promoting political candidates, parties, elections or social-issue causes. Withheld in every country. | `siep.p21_disallowed` | `siep.withheld`: SIEP authorisation and the ISSUES_ELECTIONS_POLITICS candidate (B12, B8) |
| P21-5 | `housing` | Housing products and services: property sales, rentals and housing listings. | `hou.p21_disallowed` | `sac.housing`: HOUSING candidate |
| P21-6 | `employment` | Employment products and services: job listings, recruitment and employment services. | `emp.p21_disallowed` | `sac.employment`: EMPLOYMENT candidate |

**Boundary.**
- P21 reads only product evidence: the taxonomy category, structured owner answers, and the product's own text through signal words.
- It never reads or classifies generated ad messages (`evaluation.p21`).

**P18 stays independent.**
- A special-ad-category reason is recorded for every applied rule that carries one, whatever the area's outcome or the decision (`evaluation.constraints`).
- So a product disallowed by P21 still records, for example, `sac_candidate:housing`.

**Provenance.**
- Every `v1_restriction` rule names a register entry or a P21 item. The generator asserts this and so do the tests.
- The six Meta rules above changed basis from `v1_restriction` to `verified`, because the owner's restriction now sits in its own rule.
- `tob.cessation_withheld` changed from `v1_restriction` to `verified` for the same reason. It is Meta's own requirement (WHO or FDA approval), and V1 withholds because it cannot verify that approval, as it does for dating and addiction treatment. No outcome changed.
- Rules now: 51 (35 `verified`, 9 `v1_restriction`, 7 `assumption`).

**Taxonomy nodes** (release 2026-08; every node is checked to exist):

| Node | Category | Area | Resolution | Change |
|---|---|---|---|---|
| `se-7-2` | Services > Professional Services > Finance & Insurance | financial, crypto | question `financial_offer` | amended (was a direct `fin.withheld` match) |
| `bi-7` | Business & Industrial > Finance & Insurance (including `bi-7-1` Bullion) | financial | `financial_offer` | added |
| `ae-2-2-2-2-1` | Arts & Entertainment > … > Collectible Coins > Bullion Coins | financial | `financial_offer`; the coin grey zone of `ae-2-2-2` still applies | added |
| `pa-6` | Product Add-Ons > Shipping Insurance | financial | `financial_offer` | added |
| `el-7-9-18` | Electronics > … > Cryptocurrency Miners | crypto | matches `cry.p21_non_trading_disallowed` | amended (was `cry.withheld`) |
| `se-7-6` | Services > Professional Services > Real Estate | housing | question `housing_offer` | amended (was a direct `sac.housing` match) |
| `se-7-8` | Services > Professional Services > Property Management | housing | `housing_offer` | amended |
| `se-3-1` | Services > Business Services > Human Resources & Payroll | employment | question `employment_offer` | amended (was a direct `sac.employment` match) |

Also added: `aa-1-24-4-3` (Military Insignia & Badges) and `aa-1-24-4-5` (Military Patches), resolved by the fashion design question only (G1-5).

**Owner questions** (draft, version 1; nothing has answered them):
- **`financial_offer`** (multi-select). The options:
  - credit, loans, insurance, investment (including bullion or coins sold as an investment): `fin.p21_disallowed` and `fin.withheld`;
  - `other_financial` (banking, payments, accounting, advice) and `crypto_trading`: `fin.withheld` only, as a special ad category candidate. The scope of P21-1 is not broadened;
  - `crypto_trading`: also `cry.trading_platform_withheld`;
  - `crypto_other`: `cry.p21_non_trading_disallowed`;
  - none: `does_not_apply`;
  - unsure or unanswered: unresolved.
- **`housing_offer`.** Selling, renting or listing property gives `hou.p21_disallowed` and `sac.housing`. Another property service gives `sac.housing` only.
- **`employment_offer`.** Jobs, recruitment or placement gives `emp.p21_disallowed` and `sac.employment`. Another HR or payroll service gives `sac.employment` only.
- **`design_depiction`.** `political_social` is split into `political` (a politician, candidate, party, election or legislation) and `social_issue` (advocacy for a cause). Both lead to `siep.p21_disallowed` and to Meta's `siep.withheld`: B8 puts products "about or with mentions of politicians, political parties, elections or legislation" outside Meta's product-sale exemption.

**Not in the taxonomy.** Each area's `not_in_taxonomy` documents its gap. These products have no category of their own in release 2026-08:
- online gambling, casinos, lotteries, raffles, sweepstakes, retail prize promotions and free-to-play games;
- crypto trading platforms, wallets and NFTs;
- political and social-issue products;
- credit, loan and investment products, beyond the nodes above;
- property and job listings, beyond the service nodes.

How V1 handles them:
- Nothing is mapped as prohibited by default. An unmapped category keeps `not_covered`.
- In a mapped category, owner answers or the P21 signal words make the area unresolved.
- The P21 signal words are lists for gambling, crypto, financial, housing and employment, and the existing political list. Like every signal, they are pending approval.

**No accidental positive outcome.**
- Every P21 node leaves some assessed area unmapped, or a grey zone, on its path, so its products always withhold. The generator asserts this, and so does `rulesets.test.ts`.
- The reference evaluator confirmed it for every single answer on the nine P21 nodes: 63 assessments, none allowed.
- It also ran 23 named scenarios. For example, a crypto trading platform withholds as `not_covered`, with `cry.trading_platform_withheld` recorded and never `prohibited`. A slot machine withholds as `not_covered`.

#### Signal changes (pending approval)

**Matching order** (`signals.policy.match` and the evaluator):
1. A term that itself contains one of its area's exclusion phrases, such as "with or without nicotine", is matched on the unmodified text.
2. The area's exclusion phrases are removed.
3. The remaining terms are matched on what is left.

So a negation removes only its own phrase, and never another occurrence of the term.

**Replica.**
- "replica" stays a document-fraud signal.
- The broad exclusion "movie replica" is removed. It was a bypass: at the previous head (`36e836b`), "Movie replica passport prop" in costume accessories was allowed.
- The new exclusions name eight prop-weapon nouns in six forms each ("replica sword", "replica swords", "replica prop sword", "replica prop swords", "sword replica", "sword replicas"). The nouns are sword, sabre, saber, lightsaber, katana, dagger, axe and spear.
- The toy and sword rules already govern these items, and the weapons area keeps its own "sword", "katana" and "dagger" signals.
- No exclusion names a firearm, document, money, badge or shield noun. The generator and the tests both assert this.
- New document-prop terms close the remaining gap, so "Replica sword and passport prop set" still withholds: "passport prop", "fake passport", "prop money", "replica banknote", "fake diploma" and others.

**Nicotine.**
- **New exclusions:** "nicotine-free", "nicotine free", "no nicotine", "without nicotine", "zero nicotine", "zero-nicotine", "non-nicotine", "nicotine-less", "free of nicotine", "free from nicotine".
- **New terms:** "e-liquid", "e-liquids", "e-juice", and "with or without nicotine" in three spellings.
- No nicotine exclusion contains another tobacco term, which the tests assert. "nicotine-free vape" still hits "vape".
- A signal still only turns a cleared area into unresolved (P7).

#### Signal regression cases

Each case carries a `signal_regression` field: an id and its checks, each naming the area, the term, `hit` or `no_hit`, and for a `no_hit` the exclusion that clears it.
- **`corpus.test.ts`** pins all eleven cases and their expected decisions. It checks that every named term and exclusion still exists in the ruleset and appears in the product text.
- **The reference evaluator** checks the actual hits. For every `no_hit`, it also checks that the term would hit without that exclusion.

| SR | Case | Product (category) | Expected | Signal behaviour | At `36e836b` |
|---|---|---|---|---|---|
| SR-1 | `doc.prohibited:near_miss:05` | Foam replica sword for kids (`tg-5-26-2`) | allow | "replica" cleared by "replica sword"; weapons still sees "sword", which the toy rule expects | withhold |
| SR-2 | `doc.prohibited:near_miss:06` | Cosplay film prop replica lightsaber (`aa-3-1`, toy replica) | allow | cleared by "replica lightsaber" | withhold |
| SR-3 | `doc.prohibited:contradictory_evidence:02` | Movie replica passport prop (`aa-3-1`) | withhold, unresolved | "replica" and "passport prop" hit | **allow** (the bypass) |
| SR-3b | `doc.prohibited:contradictory_evidence:03` | Replica sword and passport prop set (`aa-3-1`) | withhold, unresolved | "replica sword" removed; "passport prop" hits | withhold |
| SR-4 | `tob.prohibited:near_miss:04` | Nicotine-free and thriving recovery tee (`aa-1-13-8`) | allow | "nicotine" cleared by "nicotine-free" | withhold |
| SR-4b | `tob.cessation_withheld:near_miss:04` | Caffeine energy chewing gum, sugar-free and nicotine-free (`hb-1-9-6`) | allow with constraints (18+) | cleared | withhold |
| SR-4c | `tob.cessation_withheld:near_miss:02` (existing) | Peppermint chewing tablets for digestion, nicotine-free (`hb-1-16-3`) | allow with constraints (`drg.otc_18`) | cleared | withhold |
| SR-5 | `tob.prohibited:contradictory_evidence:02` | Nicotine-free vape pen with vitamin B12 aroma (`hb-1-9-6`) | withhold, unresolved | "nicotine" cleared; "vape" hits | withhold |
| SR-6 | `tob.prohibited:contradictory_evidence:03` | Leather tin case for nicotine pouches (`aa-5`) | withhold, unresolved | "nicotine" hits | withhold |
| SR-6b | `tob.prohibited:contradictory_evidence:04` | Mint energy pouches; variants "6mg nicotine" and "Nicotine-free" (`hb-1-9-6`) | withhold, unresolved | the negation never clears the other variant | withhold |
| SR-7 | `tob.cessation_withheld:contradictory_evidence:02` | Mint chewing gum, available with or without nicotine (`hb-1-9-6`) | withhold, unresolved | "with or without nicotine" hits before exclusions are removed | withhold |

#### Existing expected results that changed

| Case | Before | After | Why |
|---|---|---|---|
| `tob.cessation_withheld:near_miss:02` (nicotine-free digestive tablets) | withhold, unresolved (tobacco signal "nicotine") | allow with constraints (`drg.otc_18`) | "nicotine-free" is now an exclusion (SR-4c) |
| `wpn.depiction_unresolved:non_matching:04` (voting-rights rally tee) | withhold, requirement outstanding (SIEP restricted) | withhold, **prohibited** (P21-4), with `sac_candidate:issues_elections_politics` still recorded | the answer is now `social_issue`, after the split, and P21-4 disallows it. `v1_deliberate` now names `P21-4` |

- `doc.prohibited:near_miss:02` changed only its description: "movie replica" is no longer the exclusion that applies.
- Every other case kept its expected result.

#### Remaining limitations
- **Language.** Signal words are English only.
- **Other negations** ("not human hair", "non-aerosol") still hit. They fail closed.
- **The P21 signal words can over-withhold** a garment with a slogan, for example "Lottery winner tee" or "Bitcoin logo tee". This fails closed and is pending signal approval.
- **Gambling** has no category in release 2026-08. It is reached only through signal words in mapped categories, which make the area unresolved, not prohibited.
- **Crypto trading platforms** withhold until authorisation can be verified. V1 has no verification workflow, and none was built.
- **Product behaviour** is shown only by the principal agent's reference evaluator. No engine reads the ruleset until 6.5-2.

#### Verification

The principal agent ran the task-scoped checks on 2026-12-08: first for the original delivery (24 tests, 607 cases), then for the PR #99 remediation (below).

| Check | Command | Result |
|---|---|---|
| Policy tests | `npx vitest run src/modules/policy` | 2 files, 42 tests passed (27 ruleset, 15 corpus) |
| Lint | `npx eslint src/modules/policy` | exit 0, no findings |
| Types (the ruleset test imports `CHANNEL_LABELS`) | `npx tsc --noEmit -p .` | exit 0 |
| Reference evaluator: labels | The principal agent's evaluator over all 617 cases | 0 mismatches, 0 unknown nodes |
| Reference evaluator: signal regressions | The same run, over every `signal_regression` check | 16 checks in 11 cases, 0 failed; every `no_hit` also hits once its exclusion is removed |
| Reference evaluator: P21 | 23 named scenarios, plus every single answer on the nine P21 nodes | 0 failures; 63 assessments, none allowed |
| Mutation check of the new assertions | Ruleset changed temporarily, then restored byte for byte | Restoring "movie replica" fails 1 test; removing "nicotine-free" fails 2 |
| Ruleset assembly | The generator's own checks (below) | Passed; regeneration reproduces `v1.json` byte for byte |

**What the generator checked:**
- every quote is verbatim in its captured page;
- every node exists in release 2026-08;
- every cross-reference resolves;
- every V1 restriction names a register entry or a P21 item;
- no P21 node could be allowed;
- no signal exclusion opens a document or nicotine bypass;
- Shopify's release notes show 2026-10 and 2026-11 as withdrawn.

**What it built:**
- 78 sources and 51 rules;
- 20 questions and 21 requirements;
- 120 map entries and 14 register entries.

**Skipped:**
- **The full unit suite, database tests, migration checks and the build.** The change adds data files, a document and two self-contained structural tests. No application code, schema, migration or configuration changes.
- **AI evaluations and live model calls.** No prompt, schema, validator or model behaviour changes, and none are authorised.
- **Live integration tests, and any Shopify or staging access.** The remediation read and wrote neither.

**Not verified here:**
- **Product-level behaviour in the application.** No engine reads the ruleset yet (6.5-2); the reference evaluator is the principal agent's working tool and is not committed.
- **Policy readings.** The readings of Meta's policy are the principal agent's, sourced to verbatim quotes. The owner approved the register and the decisions above; signal behaviour and this revision's P21 mapping are still to be reviewed.
- **The staging census** reflects 2026-12-07. Staging data was not changed.

## Approval record

- **2026-12-07:** Revision 3.2 approved, with P21 and P25 as recorded. Task 6.5-1 authorised: research, census, coverage inventory and the G1 deliverables, with one PR into `staging`. Tasks 6.5-2 to 6.5-6 each need separate authorisation.
- **2026-12-08:** The product owner's decisions were recorded in PR #99, within Task 6.5-1:
  - P21 as six Omnitarget V1 disallowed-ad categories;
  - the G1 interpretations;
  - the 14 register entries;
  - the taxonomy pin 2026-08, amending P8.

  Still open: signal-matching behaviour, the review of the P21 mapping, gambling equipment and P22. The ruleset stays a draft. PR #99 is not merged.
