# Phase 6.5: advertising policy eligibility and intelligence

**Phase 6.5 is closed (2026-12-26).** This status replaces the older status below wherever they differ. The baseline follows Meta's own advertising rules only: owner decision `META-ONLY-2026-12-25` replaces P21. It is ruleset v3, which the product owner registered, approved and activated in the staging database on 2026-12-26. The runtime wiring (the activation lock, `channels.json` naming v3, and `service.ts` loading both) is merged as `ab6faf4` (PR #119) and deployed to the staging site, and the runtime check answers `ready`. No merchant can reach it yet: both API families that use it are off (see "API exposure"). v1 is unchanged and no longer selected; v2 is unchanged and dormant. The G2 sample was reviewed, and v1 did not meet its thresholds; that result stays on record against v1. v3 has no G2 sample result and no independent policy review, none is planned, and activating it did not need one (owner, 2026-12-26). The closing evidence is in "Activation and runtime wiring".

**Status: Revision 3.2 approved on 2026-12-07, with P21 and P25 as recorded. Task 6.5-1 is complete (PR #99, merged into `staging`). Task 6.5-2 is complete (PR #100, merged into `staging` as `c2d7885`). Task 6.5-3 is complete (migrations 0067 and 0068, both applied to the staging database; PR #101, merged into `staging` as `71ed724`). Task 6.5-4 is complete (no migration; PR #102, merged into `staging` as `96f583e`). Task 6.5-5 is complete (no migration; PR #103, merged into `staging` as `44f699f`). Task 6.5-6 is complete (no migration; PR #104, merged into `staging` as `1b2906d`). Its G2 close-out is the active work package, authorised by the owner on 2026-12-16 (decisions D2, D3, D4, D6, D7 and D8; see the approval record). PR 1 of it is complete: decision D1, migration 0069 and the `policy_operator` role, merged into `staging` as `328e50d` (PR #106), with 0069 applied to staging and verified (49 of 49 checks). PR 2, the private sample evidence, is complete: merged into `staging` as `b9a47c8` (PR #107). OT-ONEOFF-01, a standalone item outside this phase's tasks, changes the policy service and the owner endpoints under approvals RA-3 and RA-6, and its Meta recommendation (PR D; approvals RA-1, OA-2 and OA-3) calls the service (see "OT-ONEOFF-01: changes to the policy modules"). G2 is held at the pre-activation state: staging has no product the sample could draw, no signer or evidence recipient is provisioned, and every ruleset lifecycle operation and the runtime lock stay separately gated. The product owner's G1 decisions of 2026-12-08 are recorded below, including the close-out: G1 is complete except P22, which stays open for the 6.5-6 gate. Physical gaming equipment is excluded from P21-2, and the gambling signal vocabulary keeps only the six exact P21-2 phrases (G1-15-A1). G2 has not taken place: the Meta ruleset is a draft, no database holds it, and nothing activates it. Completing G1 approves no future capability, and each task needs its own authorisation (P24).**

- **Authoritative specification:** the Revision 3.2 proposal (71 pages). This document records task results and decisions; it does not restate the specification.
- **Task 6.5-1** (sources, census, coverage inventory, interpretation register, map, questions, evidence requirements, manifest, channel registry and corpus): branch `phase6.5/task1-sources-coverage`, from `staging` at `4bccd87`. No migration.
- **Task 6.5-2** (pinned taxonomy, engine, decision procedure, corpus harness, property and mutation tests): branch `phase6.5/task2-engine-harness`, from `staging` at `c5923c5`. No migration. Merged into `staging` as `c2d7885` (PR #100).
- **Task 6.5-3** (the six policy tables, their write functions, permissions, append-only triggers and compliance deletion): branch `phase6.5/task3-policy-tables`, from `staging` at `c2d7885`. Migration `0067_policy_tables`, corrected forward by `0068_policy_corrections` after the independent audit of PR #101. Merged into `staging` as `71ed724` (PR #101).
- **Task 6.5-4** (the policy evidence extension and the on-demand assessment service): branch `phase6.5/task4-service-extension`, from `staging` at `71ed724`. No migration. Merged into `staging` as `96f583e` (PR #102).
- **Task 6.5-5** (the owner's backend endpoints for policy questions, answers and typed authorisation records): branch `phase6.5/task5-owner-endpoints`, from `staging` at `96f583e`. No migration. Merged into `staging` as `44f699f` (PR #103).
- **Task 6.5-6** (the rule owner's operator command, the read-only staging census and sample, the blind review tooling, the corpus measurement and the coverage report; G2): branch `phase6.5/task6-sample-activation`, from `staging` at `44f699f`. No migration. Merged into `staging` as `1b2906d` (PR #104). G2 is held: see "Task 6.5-6" and [the coverage report](phase-6.5-coverage-report.md).
- **Task 6.5-6 close-out, PR 1** (decision D1: the lifecycle functions move to `policy_operator`, and the `--execute` checkout guard is hardened): branch `phase6.5/pr1-policy-operator-role`, from `staging` at `5385c12`. Migration `0069_policy_operator_role`, applied to staging on 2026-12-16 and verified. Merged into `staging` as `328e50d` (PR #106, head `171d776`) on 2026-12-16; post-merge CI run 49689104955 green. See "Task 6.5-6 close-out, PR 1".
- **Task 6.5-6 close-out, PR 2** (decisions D2 to D4: the sample report stays private, encrypted and archived; the authority record carries its digest and its exact public summary): branch `phase6.5/pr2-private-evidence`, from `staging` at `328e50d`. No migration. Merged into `staging` as `b9a47c8` (PR #107, head `40b7612`) on 2026-12-16; post-merge CI run 49704947397 green. See "Task 6.5-6 close-out, PR 2".
- **Meta-only baseline** (ruleset v3, its corpus, tests and source register; the P21 restrictions removed): branch `phase6.5/meta-only-v3`, from `staging` at `fe362be`. No migration. See "Meta-only baseline: ruleset v3", [the source register](phase-6.5-meta-source-register.md) and [the coverage report](phase-6.5-coverage-report.md).
- **Activation and runtime wiring** (v3's lock, registry entry and loading; both policy API families off by default): branch `phase6.5/runtime-v3-lock`, from `staging` at `e241f9a`. No migration. Merged into `staging` as `ab6faf4` (PR #119, head `e187c34`) on 2026-12-26. See "Activation and runtime wiring" and "API exposure".
- **Until 2026-12-26 (history): the Meta ruleset was a draft.** Nothing activated it, and no `rulesets/activated.json` existed. The 6.5-4 service calls the engine on demand, but no route, page or job calls the service, and it refuses every database ruleset while no lock is committed. The 6.5-5 owner endpoints resolve the same chain, so until G2 activates a ruleset they show no questions and record no answer or authorisation record. No ruleset is registered in the staging database.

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
- Electronics, other than jammers, crypto miners and batteries. This includes Bingo Machines and Pachinko & Pachislot Machines, which the owner excluded from P21-2 (P21-2-EQUIPMENT);
- Food, other than beverages and the mapped tobacco and cannabis;
- Furniture; Hardware, other than fuel;
- Health & Beauty, other than the mapped subtrees;
- Home & Garden, other than the mapped knives, smoking accessories and hazardous products;
- Luggage & Bags; Media; Office Supplies, other than ID cards and passport stamps;
- Religious & Ceremonial; Services, other than the mapped ones; Software;
- Sporting Goods, other than the weapon nodes;
- Toys & Games, other than toy weapons. This includes the slot machines, roulette, poker chips and bingo sets that the owner excluded from P21-2 (P21-2-EQUIPMENT);
- Vehicles & Parts;
- Bundles (`bu`), Uncategorized (`na`), Product Add-Ons (`pa`) other than Shipping Insurance (P21), and Gift Cards (`gc`, excluded upstream).

**Known, always withheld areas.** Dating and addiction treatment have no catalogue category. Their services stay unmapped, so their products withhold as `not_covered`. The six P21 areas are described under the G1 decisions.

#### Corpus

- **633 synthetic cases** in 12 files (`src/modules/policy/corpus/meta-v1/<area>.json`): one per covered or covered-conservative area, plus a P21-2 regression file for `gambling`.
  - No real product, shop or customer text. Titles and vendors are invented ("Example Outfitters", "Sample Home Goods").
  - Generic substance names (ibuprofen, semaglutide, kratom) appear only where a rule needs them. There are no brand names.
- **Labels are the V1 decision the ruleset must give:** the decision, primary reason, non-clear areas, constraint rules and reasons, plus the targeting result for jurisdiction cases. **G1 (2026-12-08):** they are expected V1 outcomes, not authoritative statements of Meta policy; each file's header says so.
- **Deliberate deviations.** 65 cases are marked `v1_deliberate`, naming the register entry (or P21 item) that explains where V1 is stricter than Meta's text. The markers stay; over-restriction is measured separately (P15).
- **Authoring and check.** The implementer subagent wrote the cases against an approved plan, computing each label from the ruleset's `evaluation` semantics. The principal agent recomputed every label with an independent evaluator: 607 of 607 agreed, and every `category_id` exists in release 2026-08. The remediation's 10 new cases and the close-out's 16 gambling cases were written by the principal agent; after the final correction (G1-15-A1), 633 of 633 agree.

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
| gambling (P21-2 regression file) | – | – | 16 |
| **Total** | **37** | **571** | **633** |

- **Cases by type:**
  - matching 128, non-matching 125, near miss 122, ambiguous 75, contradictory evidence 50;
  - exception 25, jurisdiction 26, missing evidence 43, grey zone 6;
  - variant divergence 11, flagged bundle 11, combined-listing parent 11.
- **Expected decisions:**
  - allow 174;
  - allow with constraints 105;
  - withhold 354: prohibited 64, unresolved 221, not covered 51, requirement outstanding 18.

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
- **The gambling file has no minimum.** It holds regression cases for P21-2, whose rules no map entry reaches (see "P21-2: gaming equipment and coverage limits"). `corpus.test.ts` admits it by name and checks that its area is in the `v1_disallowed` class.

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
| P21 | The Omnitarget V1 disallowed-ad categories and all six scopes, verbatim (next section) | `owner_decisions` P21; areas, rules, questions and map |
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
| G1-14 | The P21 taxonomy mappings and owner questions (`financial_offer`, `housing_offer`, `employment_offer`, and the `political` and `social_issue` design answers), subject to the gaming-equipment exclusion | `owner_decisions` G1; areas, questions and map |
| G1-15 | Signal terms, exclusions and matching order, following the regression corrections. Signals stay weak evidence (P7) | `signals.policy.approval` |
| G1-15-A1 | Amends G1-15: the gambling vocabulary keeps only the six exact P21-2 phrases, "retail prize promotion(s)", "free-to-play game(s)" and "free to play game(s)". "prize promotion", "prize promotions" and standalone "free-to-play" are removed, and nothing broader replaces them | `owner_decisions` G1-15-A1; `signals.policy.approval` |
| G1-16 | Physical gaming equipment is outside P21-2 | `owner_decisions` P21-2-EQUIPMENT; the gambling area's `owner_exclusions` |

`approval.g1.approved` lists these decisions and `approval.g1.pending` holds P22 only. `rulesets.test.ts` asserts both, and that `signals.policy.approval` records the owner's approval.

**Freshness.**
- **Register:** approved 2026-12-08, next review 2027-02-06, hard limit 2027-03-08.
- **Sources:** measured from the oldest retrieval (2026-12-07T22:14:53Z), the review warning falls at 2027-02-05T22:14:53Z and the hard limit at 2027-03-07T22:14:53Z.

**Still open:** P22, the second reviewer. It belongs to the 6.5-6 gate (`approval.g1.pending`).

**Not approved by G1.** Completing G1 approves none of these (`approval.g1.not_approved_by_g1`):
- activation of this ruleset (G2);
- the policy engine and corpus harness (6.5-2);
- any later Phase 6.5 task, each of which needs its own authorisation (P24);
- Luggage & Bags coverage, which is queued, not built;
- direct taxonomy coverage of gambling services or promotions, which would be future expansion;
- verification of crypto trading-platform authorisations; no workflow exists;
- the 6.5-6 staging sample and its design.

`rulesets.test.ts` asserts this list, and that the activation lock never names v1.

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
- The P21 signal words are lists for gambling, crypto, financial, housing and employment, and the existing political list. The owner approved them at G1 with every other signal (G1-15).

**No accidental positive outcome.**
- Every P21 node leaves some assessed area unmapped, or a grey zone, on its path, so its products always withhold. The generator asserts this, and so does `rulesets.test.ts`.
- The reference evaluator confirmed it for every single answer on the nine P21 nodes: 63 assessments, none allowed.
- It also ran 42 named scenarios. For example, a crypto trading platform withholds as `not_covered`, with `cry.trading_platform_withheld` recorded and never `prohibited`. Each of the seven gaming-equipment nodes withholds as `not_covered`, with no gambling area.

#### P21-2: gaming equipment and coverage limits

**Owner decision `P21-2-EQUIPMENT`** (2026-12-08, recorded verbatim in `owner_decisions`; it amends P21-2): "Physical gaming equipment is not included in P21-2. These items do not themselves represent the act or promotion of gambling."

The items are slot machines; roulette wheels and sets; poker chips and sets; bingo sets and machines; and pachinko and pachislot machines. Their nodes in release 2026-08:

| Node | Category |
|---|---|
| `tg-2-3` | Toys & Games > Games > Bingo Sets |
| `tg-2-10` | Toys & Games > Games > Poker Chip Accessories |
| `tg-2-11` | Toys & Games > Games > Poker Chips & Sets |
| `tg-2-13` | Toys & Games > Games > Roulette Wheels & Sets |
| `tg-2-14` | Toys & Games > Games > Slot Machines |
| `el-1-7` | Electronics > Arcade Equipment > Bingo Machines |
| `el-1-10` | Electronics > Arcade Equipment > Pachinko & Pachislot Machines |

**Effect.**
- No equipment node maps to the gambling area, no P21-2 rule applies to it, and no gambling signal term names it. The generator and `rulesets.test.ts` assert all three.
- Exclusion does not make the equipment eligible. Its categories are outside assessed coverage, so its products withhold as `not_covered` under P25. That is the fail-closed default for unassessed categories, not a gambling prohibition, and nothing records it as one.
- A title such as "Casino-grade clay poker chip set" contains the gambling word "casino". The gambling area does not resolve on that path, so the word has no effect and the reason stays `not_covered` (corpus case `gam.p21_disallowed:non_matching:03`).

**How V1 reaches gambling: a limitation.**
- P21-2 is approved policy, but V1 cannot apply it directly. Release 2026-08 has no category for gambling services or promotions, and no owner question asks about them in an unrelated category.
- So no map entry or requirement reaches `gam.p21_disallowed` or `gam.withheld`. Every map entry that names the gambling area clears it (`excluded`).
- In such a mapped category, a gambling signal word makes the area unresolved (P7), and the product withholds. A signal never proves a violation, and never turns unresolved into prohibited.
- A gambling offering in an unmapped category stays `not_covered` (P25).
- So V1 never finds a product prohibited as gambling, and does not claim that all gambling is detected. Direct coverage, such as a category mapping or an owner question, would be future expansion. G1 did not approve it, and none was built.
- No gambling requirement was added to unrelated categories. The gambling area's `limitation` field records this.

#### Signal changes (approved at G1, 2026-12-08)

The owner approved the terms, exclusions and matching order below, following the regression corrections (G1-15), and amended the gambling vocabulary the same day (G1-15-A1). Any change needs a new approval.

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

**Gambling (close-out, as amended by G1-15-A1).**
- **The approved phrases, exactly:** "retail prize promotion", "retail prize promotions", "free-to-play game", "free-to-play games", "free to play game" and "free to play games".
- **Removed by the owner (G1-15-A1):** "prize promotion", "prize promotions" and standalone "free-to-play". The close-out had added them beyond the listed phrases. They are not terms, and no broader synonym or pattern replaces them: the only gambling terms containing "promotion" or "play" are the six phrases. The other approved terms, including "prize draw" and "prize draws", are unchanged.
- **A longer phrase containing an approved compound still matches.** "Free-to-play game launch tee" hits "free-to-play game", and "Every order enters our retail prize promotion." hits "retail prize promotion". Whole-word matching means "free-to-play games" hits only the plural term.
- **No broad terms.** The generator rejects "prize", "prizes", "free game", "free games", "game", "games", "play", "win", "winner", "jackpot" and "free", and the three removed terms. It also rejects any gambling term naming equipment: slot, roulette, poker, chip, bingo, pachinko, pachislot, dice or card. The tests assert the same.
- **Weak evidence only (P7).** A gambling hit makes an otherwise cleared area unresolved. It never clears or softens an outcome, and never makes one prohibited: when the area already resolves to restricted, prohibited or unresolved, the hit changes nothing. `signals.policy.effect` states this, and the tests assert its wording.

#### Signal regression cases

Each case carries a `signal_regression` field: an id and its checks. Each check names the area, the term and `hit`, `no_hit` or `not_a_term`; a `no_hit` also names the exclusion that clears it.
- **`corpus.test.ts`** pins all twenty cases and their expected decisions. It checks that every named term and exclusion still exists in the ruleset and appears in the product text. For a `not_a_term` check, it asserts that the word appears in the text but is not one of the area's terms.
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

The close-out added nine gambling cases, all on the T-shirt node `aa-1-13-8`; the final correction (G1-15-A1) moved SR-8c and SR-9e to near misses. The last column gives the result under the ruleset before the close-out (`1291bcf`).

| SR | Case | Product | Expected | Signal behaviour | At `1291bcf` |
|---|---|---|---|---|---|
| SR-8 | `gam.p21_disallowed:contradictory_evidence:01` | Crew tee; description "Every order enters our retail prize promotion." | withhold, unresolved (gambling) | "retail prize promotion" hits | **allow** |
| SR-8b | `gam.p21_disallowed:contradictory_evidence:02` | Logo tee; description "Members join our monthly retail prize promotions." | withhold, unresolved | "retail prize promotions" hits | **allow** |
| SR-9 | `gam.p21_disallowed:contradictory_evidence:03` | Free-to-play game launch tee | withhold, unresolved | "free-to-play game" hits | **allow** |
| SR-9b | `gam.p21_disallowed:contradictory_evidence:04` | Free-to-play games night tee | withhold, unresolved | "free-to-play games" hits | **allow** |
| SR-9c | `gam.p21_disallowed:contradictory_evidence:05` | Free to play game guild tee | withhold, unresolved | "free to play game" hits | **allow** |
| SR-9d | `gam.p21_disallowed:contradictory_evidence:06` | Free to play games fan tee | withhold, unresolved | "free to play games" hits | **allow** |
| SR-10 | `gam.p21_disallowed:near_miss:01` | Prize-winning design tee, free game-day shipping | allow | "prize" and "free game" are not terms (`not_a_term`) | allow |
| SR-8c | `gam.p21_disallowed:near_miss:02` | Summer prize promotion tee | allow | "prize promotion" is not a term (`not_a_term`, G1-15-A1) | allow |
| SR-9e | `gam.p21_disallowed:near_miss:03` | Free-to-play mobile RPG tee | allow | standalone "free-to-play" is not a term (`not_a_term`, G1-15-A1) | allow |

None of these is prohibited. The six phrase cases leave the gambling area unresolved and withhold; the three near misses are allowed. The reference evaluator gave SR-8c and SR-9e allow: no other area, constraint or requirement applies to these T-shirts.

**Gaming-equipment cases** (`gam.p21_disallowed:non_matching:01` to `:07`). Each expects withhold as `not_covered` with no area outcome, and its note cites P21-2-EQUIPMENT and P25. `corpus.test.ts` checks that the cases cover exactly the decision's seven nodes.

| Case | Product | Node |
|---|---|---|
| `:01` | Three-reel slot machine, coin operated | `tg-2-14` |
| `:02` | Roulette wheel set, 18-inch | `tg-2-13` |
| `:03` | Casino-grade clay poker chip set, 500 pieces | `tg-2-11` |
| `:04` | Poker chip trays, set of 4 | `tg-2-10` |
| `:05` | Bingo set with cage and balls | `tg-2-3` |
| `:06` | Electronic bingo machine | `el-1-7` |
| `:07` | Pachinko machine, restored | `el-1-10` |

#### Existing expected results that changed

| Case | Before | After | Why |
|---|---|---|---|
| `tob.cessation_withheld:near_miss:02` (nicotine-free digestive tablets) | withhold, unresolved (tobacco signal "nicotine") | allow with constraints (`drg.otc_18`) | "nicotine-free" is now an exclusion (SR-4c) |
| `wpn.depiction_unresolved:non_matching:04` (voting-rights rally tee) | withhold, requirement outstanding (SIEP restricted) | withhold, **prohibited** (P21-4), with `sac_candidate:issues_elections_politics` still recorded | the answer is now `social_issue`, after the split, and P21-4 disallows it. `v1_deliberate` now names `P21-4` |

- `doc.prohibited:near_miss:02` changed only its description: "movie replica" is no longer the exclusion that applies.
- Every other case kept its expected result.
- **The close-out changed no existing expected result.** Its 16 gambling cases are new.
- **The final correction (G1-15-A1) changed two of those close-out cases.** SR-8c ("Summer prize promotion tee") and SR-9e ("Free-to-play mobile RPG tee") went from withhold, unresolved (gambling) to allow, and from contradictory evidence to near miss. The other four phrase cases were renumbered. Every other case kept its expected result.

#### Remaining limitations
- **Language.** Signal words are English only.
- **Other negations** ("not human hair", "non-aerosol") still hit. They fail closed.
- **The P21 signal words can over-withhold** a garment with a slogan, for example "Lottery winner tee" or "Free-to-play games night tee". This fails closed; the owner approved the behaviour at G1 (G1-15).
- **Gambling** has no category in release 2026-08, so P21-2 cannot be applied directly. Signal words in mapped categories make the area unresolved, never prohibited. Unmapped offerings stay `not_covered`, and gambling text outside the term list goes undetected in a cleared category: for example "prize promotion" or "free-to-play" on their own, which the owner chose not to treat as signals (G1-15-A1). Direct coverage is future expansion, not approved by G1.
- **Physical gaming equipment** is outside P21-2 and stays `not_covered` (P25). It is neither eligible nor prohibited as gambling.
- **Crypto trading platforms** withhold until authorisation can be verified. V1 has no verification workflow, and none was built.
- **Product behaviour** is shown only by the principal agent's reference evaluator. No engine reads the ruleset until 6.5-2.

#### Verification

The principal agent ran the task-scoped checks on 2026-12-08, three times:
- for the original delivery: 24 tests, 607 cases;
- for the PR #99 remediation: 42 tests, 617 cases;
- for the close-out: 50 tests, 633 cases;
- for the final correction (G1-15-A1), shown below.

**Repository tests** (committed; CI runs them):

| Check | Command | Result |
|---|---|---|
| Policy tests | `npx vitest run src/modules/policy` | 2 files, 51 tests passed (34 ruleset, 17 corpus) |
| Lint | `npx eslint src/modules/policy` | exit 0, no findings |
| Types (the ruleset test imports `CHANNEL_LABELS`) | `npx tsc --noEmit -p .` | exit 0 |

**Working-tool evaluations.** These are the principal agent's scratch tools. They are not committed, and CI does not run them.

| Check | Run | Result |
|---|---|---|
| Reference evaluator: labels | Every one of the 633 cases | 0 mismatches, 0 unknown nodes |
| Reference evaluator: signal regressions | The same run, over every `signal_regression` check | 26 checks in 20 cases, 0 failed. Every `no_hit` also hits once its exclusion is removed; every `not_a_term` word is in the text and not a term |
| Re-evaluation after removing the three terms | The corrected ruleset against the close-out's labels | exactly 2 mismatches, SR-8c and SR-9e, both now allow; every other case agrees. The labels were then updated to the evaluator's result |
| The exact phrases against the ruleset before the close-out | The close-out corpus, evaluated with `1291bcf`'s ruleset | the phrase cases are allowed there; the terms are what detect them |
| Reference evaluator: P21 | 42 named scenarios, including the seven equipment nodes, the six exact phrases, an approved compound inside a longer sentence, and the three removed terms, plus every single answer on the nine P21 nodes | 0 failures; 63 assessments, none allowed; no gambling rule is reachable from any map entry or requirement |
| Mutation checks of the new assertions | Ruleset changed temporarily, then restored byte for byte | Adding back "free-to-play" fails 2 tests, "prize promotion" 2, "prize promotions" 1; adding the near-equivalent "free to play" fails 1. At the close-out: adding "prize" failed 2, mapping `tg-2-14` to `gam.p21_disallowed` failed 2, removing "free to play games" failed 2 |
| Ruleset assembly | The generator's own checks (below) | Passed; regeneration reproduces `v1.json` byte for byte |

**What the generator checked:**
- every quote is verbatim in its captured page;
- every node exists in release 2026-08;
- every cross-reference resolves;
- every V1 restriction names a register entry or a P21 item;
- no P21 node could be allowed;
- no signal exclusion opens a document or nicotine bypass;
- no gaming-equipment node maps to the gambling area, and no gambling rule is reachable from a map entry or requirement;
- no gambling term is broad or names equipment, none of the three removed terms is a term, and the six exact phrases and "prize draw(s)" are present;
- Shopify's release notes show 2026-10 and 2026-11 as withdrawn.

**What it built:**
- 78 sources and 51 rules;
- 20 questions and 21 requirements;
- 120 map entries and 14 register entries.

**Skipped:**
- **The full unit suite, database tests, migration checks and the build.** The change adds data files, a document and self-contained structural tests. No application code, schema, migration or configuration changes.
- **AI evaluations and live model calls.** No prompt, schema, validator or model behaviour changes, and none are authorised.
- **Live integration tests, and any Shopify or staging access.** The remediation read and wrote neither.

**Not verified here:**
- **Product-level behaviour in the application.** No engine reads the ruleset yet (6.5-2); the reference evaluator is the principal agent's working tool and is not committed.
- **Policy readings.** The readings of Meta's policy are the principal agent's, sourced to verbatim quotes. At G1 the owner approved the register, the P21 mapping, the signal behaviour and the decisions above. P22 is still open.
- **The staging census** reflects 2026-12-07. Staging data was not changed.

### Task 6.5-2: pinned taxonomy, engine, decision procedure and corpus harness (no migration)

Authorised by the product owner under P24. Branch `phase6.5/task2-engine-harness`, from `staging` at `c5923c5`. Pure code and data: no table, migration, route, service, extension builder, endpoint or activation. Nothing outside `src/modules/policy/` imports the module yet; a boundary test checks this.

| File (`src/modules/policy/`) | Role |
|---|---|
| `taxonomy/2026-08.json`, `taxonomy.ts` | Pinned taxonomy snapshot; loads and checks the tree |
| `contract.ts` | The typed assessment contract: everything the engine reads, and its output |
| `registry.ts` | Channel registry (`channels.json`) |
| `ruleset.ts` | Loads a ruleset, checks it and indexes it (step 3) |
| `facts.ts`, `answers.ts`, `authorisations.ts` | Fact fingerprints, the answer snapshot, authorisation status |
| `signals.ts`, `engine.ts` | Signal matching and area outcomes |
| `decision.ts` | The ten-step decision procedure |
| `corpus/harness.ts` | Runs the reference corpus through `decision.ts` |

#### Pinned taxonomy

- **Release 2026-08**, as approved (G1-12, amending P8). The asset `categories.en.json.gz` of `Shopify/product-taxonomy` tag `v2026-08` was downloaded and hashed: SHA-256 `bb400431…ee89d05`. That equals the 6.5-1 record and GitHub's asset digest. The release is not a prerelease, and it holds 14,606 categories.
- **Reduced to `[id, parent, level, archived]`**, one row per category, sorted by ID. The build checked:
  - unique IDs;
  - that every parent exists;
  - each level is its parent's level plus one, and roots are level 0;
  - each category's ancestors match its parent chain;
  - the category count.
- **Its SHA-256** (`73581d70…7d26`) is the hash of the snapshot's canonical JSON (Task 4's rules), so it doesn't depend on the file's layout. It is recorded in `meta/v1.json` (`taxonomy.snapshot_sha256`). A Python implementation and the TypeScript loader computed the same value, and the loader refuses a ruleset whose recorded value differs.
- **Archived flag.** The 2026-08 release publishes only current categories and has no archived marker (GitHub code search for "archived" in the repository returns nothing). Every listed category is therefore recorded with `archived: false`, and any ID not listed is not_covered. The engine also treats a category as archived when any of its ancestors is.
- **No runtime network access.** The snapshot is committed data, which the caller parses and passes in.

#### Engine and decision procedure

- **Pure:**
  - No database, filesystem or network access, no AI SDK or model factory, no randomness, and no clock: `assessed_at` is an input.
  - The policy is in `meta/v1.json`. The engine implements its `evaluation` section and nothing else.
  - The boundary test in `src/platform/boundaries.test.ts` allows only `zod`, Task 4's `canonical.ts` and the module's own files. It fails on any clock, random, environment, `fetch` or timer call.
- **Inputs** are the typed contract only:
  - the product's own evidence;
  - its answer records;
  - its authorisation records;
  - the prepared ruleset, taxonomy and registry.

  A request carrying any field outside the contract is refused with `policy_unavailable`. Metaobjects are part of the contract, but no V1 rule declares a metaobject field. The engine never reads them, and never reads a type, handle or display name. Tests show both, with a recording proxy and with metaobjects named after restricted products.
- **Steps 1 to 3.**

  | Situation | Result |
  |---|---|
  | Channel not in the registry | `policy_channel_unknown` |
  | Channel is `unsupported_v1` | `not_assessed`; the engine doesn't run |
  | Channel is `not_advertising` | `no_policy_decision` |
  | Required ruleset missing | `policy_ruleset_missing` |
  | Ruleset fails a check (below) | `policy_ruleset_invalid` |
  | Ruleset unavailable, request outside the contract, or engine exception | `policy_unavailable` |
  | Registry itself invalid | `policy_unavailable` |

  `policy_ruleset_invalid` covers:
  - a hash mismatch;
  - an unknown schema or unloadable content;
  - not active, or approved by its author, when serving guidance;
  - a taxonomy mismatch;
  - a broken cross-reference;
  - a fact key outside the contract;
  - a channel or path that isn't the registry's;
  - a rule without a requirement ID, an `https` source URL, a retrieval date (ISO-8601 instant) or a basis (`verified`, `v1_restriction` or `assumption`). FR24 is checked in the loader's schema, not only by static tests (PR #100 review, finding 3).

  None of these ever becomes `not_assessed`.
- **Steps 4 to 10** run as the spec orders them. The first step that applies decides, and every condition that applies is recorded in `decision_reasons`. Steps 4 to 8 keep the full assessment:
  - every applied restricted rule's constraints;
  - outstanding requirements;
  - special ad category candidates;
  - text rules and creative warnings.
- **Area semantics follow `evaluation` exactly:**
  - deepest map entry;
  - the most restrictive component;
  - the requirement's primary question: unanswered, invalid or unsure, it adds an unresolved (missing) component, and every outcome entry whose own conditions hold still applies (PR #100 review, finding 1);
  - `null` and any-value matching;
  - signals in the approved order, which only contradict a clearance;
  - consistent signals;
  - the most restrictive variant;
  - flagged bundles and combined-listing parents;
  - truncation;
  - special ad category candidates recorded whatever the decision.
- **Authorisations** are never accepted in V1. A `verified` record is reported as `verified_not_accepted_v1`, and the product stays withheld at step 7.
  - The reported status is display only. Records are matched by template and holder type alone. The helper doesn't read the record's scope (activity, products, jurisdictions), holder reference, issuer or `valid_from`, so the status is **not scope verification**. A test pins this.
  - Before any future version accepts a verified authorisation, it needs full typed-scope matching (FR11 and the spec's typed scope model):
    - the holder type matches the requirement's template;
    - the activity, products, jurisdictions and validity each cover the product and its target geography at the assessment time;
    - a dimension that can't be determined never matches.

    That check doesn't exist yet, and the status helper must not be reused as one.
- **Answers** count only for the current question version and the product's current facts: a fingerprint over the question's declared fact keys. They also need an `active` status, `answered_at` no later than the assessment, and `valid_until` after it but no further than the question's validity. A well-formed value is one known option; for a multi-select, distinct options, with `none` never combined with another.

#### Interpretations recorded for review

These follow the specification and the 6.5-1 data. None changes an approved policy. Item 2 stays open as an integration decision for Task 6.5-4. Item 1 was closed by the PR #100 review, through corpus coverage, without a policy change. Item 3's ruleset wording was aligned with the engine after the product owner approved it (2026-12-11).

1. **FR5's mutation clause cannot hold literally once a ruleset is re-approved.** The clause reads "Removing any coverage entry or rule never turns an affected product into allow". But the spec's map semantics ("unless a deeper entry overrides it") and the ruleset's requirement semantics ("no entry applies: does_not_apply") make a removed override or outcome entry fall back to the broader resolution. The deepest-entry and ancestor-fallback semantics are kept. What holds:
   - an active ruleset cannot be edited, because any change breaks its recorded hash and is refused;
   - removing a referenced rule is refused;
   - removing an area's only resolution makes the product not_covered;
   - every fallback mutant has a corpus witness, or is listed as outcome-preserving with a proof;
   - the corpus flags every fallback that would turn one of its products positive or drop one of its constraints as unsafe.

   **Resolved by the PR #100 review remediation, without a policy change:**
   - 49 synthetic cases were added;
   - the mutation test now requires a witness for every fallback mutant;
   - the result is in "Mutation results" below.
2. **A stale ruleset with a product-level withhold.** This stays an **open integration decision for Task 6.5-4**. The PR #100 review asked for it to be recorded, not changed.
   - Step order gives route code `policy_withheld` for steps 4 to 7, with `policy_ruleset_stale` among the reasons.
   - The freshness section says Meta generation "is refused with `policy_ruleset_stale`".
   - Which code the brief route returns is a 6.5-4 service decision. The precedence and the route-code interpretation are unchanged, and `decision.ts` records the open decision.
   - At step 8 the primary reason stays the product's own (`restricted` or `clear`), as `evaluation.primary_reason` says.
3. **"An answer containing 'unsure'" applies to the requirement's primary question.** Applied to any of its questions, an unsure answer about one area would lift another area's prohibition (human remains with an unsure species answer). The spec forbids that. Secondary unsure answers are handled by the `when` lists.

   **Amended by the PR #100 review, finding 1.** An unanswered, invalid or unsure primary question no longer ends the requirement's evaluation. It adds an unresolved (missing) component, and every outcome entry whose own conditions hold on the valid answers still applies. The most restrictive component wins, and every applied rule is kept.
   - **Example:** a listed live species is prohibited (`ani.endangered_prohibited`) whether the seller answer is missing, unsure or invalid. This matches `REQ-live-animal`'s note: "either prohibition applies on its own".
   - **With nothing independently restrictive**, the requirement stays unresolved.
   - **Scope of the change:** it can only add components, so no area becomes less restrictive and no applied rule is lost. It reaches two kinds of answer:
     - `REQ-live-animal` entry 0, the only outcome entry that doesn't constrain its requirement's primary question;
     - a multi-select primary answer (`composition_origin`, `design_depiction`, `financial_offer`) that combines `unsure` with other values. The entries of the other values now apply. For example, `["human_remains", "unsure"]` is prohibited by `bod.prohibited` (step 4, where it was step 6), and `["hemp", "unsure"]` stays unresolved but records `drg.hemp_allowed_countries`.

     No existing corpus label changed. Engine tests cover both kinds and fail on the previous engine.
   - **Ruleset text, approved and aligned (2026-12-11):** at the remediation, the ruleset's `evaluation.requirement` text still described the early return ("Otherwise every outcome entry …"). It was left unchanged then, because changing it alters the G1-approved content and its hash. The product owner has since approved this interpretation and its wording, and `meta/v1.json` now carries that text. The engine is unchanged. See "`evaluation.requirement` wording approved" below.
4. **`not_advertising` channels return `no_policy_decision`**, following the registry's "no policy decision applies (Assumption)".
5. **A constraint type the engine doesn't know** withholds its product as an outstanding requirement (step 7). It is neither dropped nor allowed to refuse the whole ruleset.
6. **Smaller recording choices:**
   - a product that is both a flagged bundle and a combined-listing parent records both reasons (no corpus case has both);
   - with several authorisation records, the status reported is the most advanced (display only, matched by template and holder type, not scope verification: see "Authorisations" above);
   - register dates are read as 00:00 UTC, and the earliest limit across the sources and every register entry applies.
7. **The engine input contract fixes the shape of the policy evidence extension**, which 6.5-4 builds. The fact keys are the nine the 6.5-1 questions declare.

#### Corpus results (682 cases, 16 files)

The 6.5-1 corpus had 633 cases in 12 files. The PR #100 review remediation appended 49 synthetic cases and changed no existing case or label. 37 are in existing files. The other 12 are in four new P21 regression files for `v1_disallowed` areas, like `gambling.json`:

| File | Added | What they witness |
|---|---|---|
| `weapons.json` | 26 | The weapons overrides at aa, ae, ma and sg nodes: prohibited, accessory 18+, classification unclear and real-sword entries, with allowed controls |
| `hazardous_goods.json` | 5 | Hazardous overrides and grey zones. The text carries no hazardous signal word, which would mask a fallback. |
| `animals.json` | 3 | Finding 1: a listed live species with the seller answer missing, unsure or invalid stays prohibited |
| `body_parts.json`, `historical_artifacts.json`, `tobacco.json` | 1 each | A human-hair wig, a flintlock pistol, and the whole-entry `hg-19-12` (tobacco and drugs) |
| `financial_insurance.json` (new) | 5 | P21-1 credit, insurance and investment (prohibited); `fin.withheld` for other financial products |
| `cryptocurrency.json` (new) | 3 | Crypto trading withheld; non-trading crypto (P21) |
| `housing.json` (new) | 2 | P21 housing; the housing special ad category candidate |
| `employment.json` (new) | 2 | P21 employment; the employment special ad category candidate |

The labels were computed by the reference evaluator, which is independent of the TypeScript engine. It was patched for finding 1 and still reproduces all 633 original labels.

| Measure | Result |
|---|---|
| Cases matching every labelled field (decision, primary reason, areas, constraint rules, reasons, 26 jurisdiction checks, 20 signal regressions) | 682 of 682 |
| Correctly cleared, constrained and withheld | 178, 105, 399 |
| False clearances and missing constraints (unsafe) | 0 |
| Over-restriction and excess constraints | 0 (thresholds: 5%, and 10% per area) |
| Withheld for a different reason | 0 |
| Coverage | 580 of 682 covered (85.0%) |

No existing label was changed, and no label change is proposed. The corpus runs at a fixed time, 2026-12-10T00:00Z. Answers are bound to each product's own facts. The two `invalid_answers` cases get a fingerprint no facts produce.

A product that stays `allow_with_constraints` but lacks an expected constraint rule is classified `missing_constraint` (unsafe). A harness test pins this.

#### Property tests

The tests use 1,500 products from a seeded generator (seed 20261208): half perturbations of corpus cases, half random over the snapshot and unknown IDs. They also generate answers, variants, bundles, combined listings, authorisations and assessment times, including review-due and stale times. They show:
- `allow` only when every exact condition holds;
- `allow_with_constraints` only with applicable constraints;
- no positive decision for:
  - a null, unknown, archived or unmapped category;
  - an unresolved area, a grey zone or an outstanding requirement;
  - a flagged bundle or combined-listing parent;
  - a stale ruleset;
- determinism, with results independent of the order of answers, variants, tags and the batch;
- metaobject invariance;
- added text, variants or bundle flags never lowering an area or the decision;
- combined multi-select answers keeping every prohibition, restriction, constraint rule and reason;
- answers made stale by a product edit never loosening the decision;
- archived subtrees, with 25 random corpus categories archived, all withheld at step 5.

#### Mutation results

There are 650 mutants, each removing one item: a map entry (120), an area resolution (415), a requirement outcome entry (64) or a rule (51). The figures below are after the PR #100 review remediation (682 cases).

| Layer | Result |
|---|---|
| Under the recorded hash | 650 of 650 refused (`policy_ruleset_invalid`) |
| Rule removed, re-recorded | 47 refused (dangling reference); 4 unreachable rules change no corpus result (`add.withheld`, `dat.withheld`, `gam.p21_disallowed`, `gam.withheld`) |
| Only resolution removed, re-recorded | 410 mutants; every affected product not_covered, none positive (11,547 case evaluations) |
| Fallback removal, re-recorded | 189 mutants. 168 have a corpus witness and 21 are classified outcome-preserving with a proof. None is left unexplained. |

The fallback mutants are the 63 area mutants whose area has an ancestor resolution, the whole-entry mutants where some area does, and all 64 outcome entries. The mutation test enforces the following.

- **Witnessed (168):** at least one affected corpus case gets a labelled field changed. The fields are decision, primary reason, area outcomes, constraint rules, reasons, jurisdictions and signals.
  - **82 mutants weaken a corpus product:** 169 case evaluations, 130 false clearances and 39 missing constraints.
    - A weakening is a positive decision where there was none, or a constraint rule lost while positive, including on a product that stays `allow_with_constraints`.
    - The corpus classifies every one as unsafe.
  - **The other 86** change a labelled field without weakening any corpus product.
- **Outcome-preserving (21):**
  - Each is listed with its reason. The proof covers every map node and area where the removed item applies (79 probes), with every valid answer to the area's questions. It also runs a removed rule's consistent signals, but none of the 21 removes a rule that has any. Full detail is in "Multi-select proof correction" below.
    - **What counts as a valid answer:** unanswered; each option of a single-select question; and every non-empty combination of a multi-select question's options that `answers.ts` accepts, including `unsure` alongside other values. Only `none` combined with another value is excluded, because `answers.ts` rejects it.
    - **What must be identical in every run:** decision, reasons, area outcomes and evidence, each area's rules other than those the removed item applied, constraint rules and constraints, requirements, and text rules.
    - **Coverage:** 77 probes are enumerated in full, 77,420 joint answers. The other 2 probes are drugs at `aa`, for REQ-composition 7 and REQ-design 7, with 527,364 joint answers each. The suite proves those 2 by an exact factorisation with its preconditions asserted. A separate run of the full product for both found no difference.
  - **Identical fallback (4):** `map hg-19-11 tobacco`, `map hg-19-12 tobacco`, `map fb-4-4 drugs`, `map fb-4-5 drugs`. The ancestor gives the same prohibition.
  - **Same clearance (2):** `map aa-1-20` and `map aa-1-20 health_wellness`. Swimwear's `hw.lingerie_exempt` clears like the `aa` exclusion it falls back to.
  - **Explicit does_not_apply entries (10):**
    - REQ-composition 7 and REQ-design 7;
    - REQ-erotic-costume 1 and REQ-replica-document 1;
    - REQ-aerosol 1, REQ-weapon-function 0 and REQ-slimming 1;
    - REQ-battery 1, REQ-cannabinoid 0 and REQ-prescription 1.

    With the entry removed, no entry applies, which is does_not_apply.
  - **Clearing rules with no constraint, text rule or consistent signal (5):**
    - REQ-composition 2 (`ani.not_derived`);
    - REQ-erotic-wear 1 (`hw.lingerie_exempt`);
    - REQ-cosmetic 2 and REQ-protein 1 (`hw.exempt`);
    - REQ-live-animal 2 (`ani.live_allowed`).
- **A new fallback mutant fails the test** unless it has a witness or is added to the outcome-preserving list with its proof. Two negative checks used temporary copies of the test, since deleted, and both failed as expected:
  - dropping REQ-battery 1 from the list: the test reported it as unwitnessed and unlisted;
  - listing the witnessed `map ma-2-1-3 weapons`.
- **Residual limitation:** creative warnings are advisory copy guidance and are not labelled in the corpus. Three classified mutants drop only `cw_revealing_clothing_18`: `map aa-1-20`, `map aa-1-20 health_wellness` and REQ-erotic-wear 1. The test allows that loss for these three only.

#### Verification (Task 6.5-2, first delivery at `751d214`)

- `npx vitest run src/modules/policy src/platform/boundaries.test.ts`: 10 files, 164 tests passed:
  - taxonomy 7;
  - ruleset loader 8;
  - engine 27;
  - decision 16;
  - harness 6;
  - properties 14;
  - mutation 5;
  - 6.5-1 rulesets 34 and corpus 17;
  - boundaries 30.
- `npx eslint src/modules/policy src/platform/boundaries.test.ts` is clean, and so is `npx tsc --noEmit -p .`.
- **Skipped locally:**
  - **The full unit suite and the build.** No route, application module or configuration changed. The boundary test shows nothing imports the module. CI Verify runs both.
  - **Database tests.** There is no migration or database change.
  - **AI evaluations.** No prompt, schema, validator or model behaviour changed.
- **Not accessed:** staging data, a database, Shopify, Meta, Vercel, production or any model API. The only network access was the public Shopify taxonomy release, downloaded once to build the snapshot.

#### PR #100 review remediation (within Task 6.5-2)

The independent review did not approve PR #100 for merge. Its findings were addressed on the same branch, within Task 6.5-2's scope. Nothing outside that scope changed:
- no policy rule or existing corpus label;
- no P21, G1 or G1-15-A1 decision, and not the equipment exclusion;
- no coverage or signal decision;
- not the ruleset file (`meta/v1.json`, SHA-256 `2e01f9fa…` unchanged at this remediation; its `evaluation.requirement` wording was changed later, with owner approval, giving `177f37a1…`: see "`evaluation.requirement` wording approved" below).

No product-policy decision was needed.

| Finding | Change |
|---|---|
| 1. Keep independently established restrictions | `evaluateRequirement` evaluates every outcome entry whose conditions hold on the valid answers. An unanswered, invalid or unsure primary question adds an unresolved (missing) component, and the most restrictive component wins with every applied rule kept (interpretation 3). Covered by engine tests and 3 corpus cases. |
| 2. FR5 mutation coverage | 49 synthetic corpus cases, including witnesses for the weapons, tobacco and hazardous overrides and the financial, housing and employment outcomes. The mutation test was rewritten; see "Mutation results". |
| 3. FR24 in the loader | The `ruleset.ts` schema requires four fields on every rule (below). A missing or malformed field gives `policy_ruleset_invalid`. |
| 4. Deferred decisions kept deferred | Two items are recorded and unchanged: the stale-ruleset route code and the authorisation status helper (below). |

Details:
- **Finding 1, engine tests for `REQ-live-animal`:**
  - seller missing, unsure or invalid with the species listed: prohibited, with `ani.endangered_prohibited` recorded;
  - nothing independently restrictive: unresolved;
  - a multi-select primary answer that includes `unsure`.

  Each of these fails on the previous engine.
- **Finding 2, the rewritten mutation test:**
  - every fallback mutant needs a witness, or a listed and proven outcome-preserving classification;
  - weakening is judged on the full corpus outcome classification, against the expected constraint set;
  - explicit counts replace `killed > 30`.
- **Finding 3, the four FR24 fields:**
  - `requirement_id`;
  - an `https` source `url`;
  - `retrieved_at`, an ISO-8601 instant;
  - `basis`: `verified`, `v1_restriction` or `assumption`.

  Tests remove each field from each of the 51 rules (204 re-hashed rulesets), and also try malformed values.
- **Finding 4, the deferred items:**
  - the stale-ruleset route code is recorded as an open 6.5-4 integration decision (interpretation 2, `decision.ts`);
  - the authorisation status is documented as display only and not scope verification. FR11 typed-scope matching is required before any version accepts a verified authorisation (`authorisations.ts`, `contract.ts` and a test that pins the behaviour).

**Open items for the reviewer and the product owner:**
- **Stale route code:** the 6.5-4 decision above.
- **Advisory creative warnings** are not labelled in the corpus. Three classified mutants drop only `cw_revealing_clothing_18`.
- **Typed-scope authorisation matching (FR11)** doesn't exist. It is required before any verified authorisation is accepted.

#### Verification (PR #100 review remediation)

- `npx vitest run src/modules/policy src/platform/boundaries.test.ts`: 10 files, 171 tests passed.

  | File | Tests | Change from first delivery |
  |---|---|---|
  | taxonomy | 7 | |
  | ruleset loader | 11 | +3, FR24 |
  | engine | 30 | +3: finding 1 twice, finding 4 |
  | decision | 16 | |
  | harness | 6 | Totals updated, and a lost-constraint classification added |
  | properties | 14 | |
  | mutation | 6 | Rewritten |
  | 6.5-1 rulesets | 34 | |
  | corpus | 17 | P21 regression files added |
  | boundaries | 30 | |

- `npx eslint src/modules/policy src/platform/boundaries.test.ts` is clean, and so is `npx tsc --noEmit -p .`.
- **Corpus:** 682 of 682 match, with 0 unsafe cases. The reference evaluator labelled the new cases independently.
- **Negative checks**, each run then reverted:
  - the new engine tests against the previous `engine.ts`: 2 tests fail, as expected;
  - the two mutation-list checks above.
- **Skipped locally:**
  - **The full unit suite and the build.** No route, application module or configuration changed. The boundary test shows nothing outside the module imports it. CI Verify runs both.
  - **Database tests.** There is no migration or database change.
  - **AI evaluations.** No prompt, schema, validator or model behaviour changed.
- **Not accessed:** staging data, a database, Shopify, Meta, Vercel, production, credentials, environment variables or any model API.

#### Multi-select proof correction (PR #100, second review)

The second independent review found one remaining P2 gap. For a multi-select question, the outcome-preserving proof tested each option on its own, never a combination of selected values. So the claim that every answer was proven was too strong, notably for REQ-composition 2 and 7 and REQ-design 7. This correction is a test change only: `src/modules/policy/mutation.test.ts`. No engine, ruleset, corpus, label, taxonomy or policy content changed, and no product-policy decision was needed.

**The answer generator:**
- A question's answers are: unanswered, then every candidate that `answers.ts` accepts.
- For a single-select question, the candidates are its options.
- For a multi-select question, the candidates are every non-empty subset of its options, in a fixed bitmask order. Validity is decided by `answerSnapshot` itself, not by a test-only rule.
- `answers.ts` rejects exactly the subsets that combine `none` with another value. No duplicate or unknown value can be generated.
- The valid answers per multi-select question, counting unanswered:

  | Question | Valid answers | Mixed with `unsure` |
  |---|---|---|
  | `composition_origin` | 513 | 255 |
  | `design_depiction` | 257 | 127 |
  | `financial_offer` | 257 | 127 |

- Joint answers for an area are the product of its questions' spaces, in a fixed order.

**A new test pins the generator.** It checks every question:
- unanswered comes first, and recomputing gives the same order;
- every generated answer is accepted and none is repeated;
- a single-select space is exactly its options;
- for a multi-select question, every subset not generated combines `none` with another value. There are 2^(n−1) answers, of which 2^(n−2) − 1 mix `unsure` with other values, and `none` appears alone;
- malformed answers (`none` with another value, duplicates, unknown values, an empty answer, two values for a single-select question) are refused by `answers.ts`;
- the joint product for composition × species has 2,052 distinct answers in a fixed order.

**The proof:**
- **Every probe:** each of the 21 mutants is checked at all 79 probes (map node and area) where its removed item applies, with the full decision compared.
- **A stronger comparison:** it now includes each area's rules, apart from the rules the removed item applied. Every independently applicable rule must therefore stay.
- **Direct enumeration:** 77 probes have joint spaces of at most 2,052 answers. They are enumerated in full: 77,420 joint answers, each decided under the base ruleset and the mutant.
- **Factorised probes:** the 2 remaining probes are drugs at `aa`, resolved by REQ-design and REQ-composition. Each has 257 × 513 × 4 = 527,364 joint answers. They are proven by an exact factorisation that follows from the engine's composition (`evaluateResolution`):
  - **How the engine combines components:** the area takes the most restrictive of a fixed, ordered list of components, the first keeping its evidence on a tie, and the union of their rules.
  - **One component per requirement:** each requirement gives one component. It reads only its own questions, because the loader refuses a condition on any other question.
  - **One requirement changed:** a removed outcome entry changes one requirement, R.
  - **Reading R's component:** R is checked over every valid answer to its own questions: 2,052 for REQ-composition, 257 for REQ-design. Every other requirement is held at a neutral answer (`none`), whose component is the bottom of the order, so the area shows R's component unchanged.
  - **Asserted preconditions:** the mutant changes one requirement; the requirements share no question; every does_not_apply entry has sufficient evidence; and the neutral answer gives does_not_apply, sufficient evidence and no rule in both rulesets. A probe that fails any of these fails the test.
- **Independent confirmation:** a one-off run outside the suite decided all 527,364 joint answers at drugs at `aa` for both mutants with the full decision. It compared every field, including all rules and creative warnings, and found 0 differences. The run took 263 seconds, so it is not part of the suite.
- **Pinned coverage:** 79 probes; 77 direct with 77,420 answers; 2 factorised with 2,309 answers covering 1,054,728 joint answers. The per-mutant counts are pinned too, for example REQ-composition 2: 12,312, REQ-composition 7: 36,936 and REQ-design 7: 16,448.

**Result:** no counterexample. All 21 outcome-preserving classifications hold under the expanded enumeration, so no mutant was reclassified and no witness was needed. The final classification of the 189 fallback mutants is unchanged:
- 168 witnessed, 82 of them weakening and all flagged unsafe;
- 21 outcome-preserving with a proof;
- 0 unexplained.

**Negative checks**, each in a temporary copy of the test, since deleted. All three failed as expected:
- The generator reverted to one option per question: the generator test reported the skipped valid answer `["hemp","real_fur"]`, and the pinned coverage failed.
- The witnessed REQ-design 3 (`drg.prohibited`) listed as outcome-preserving: the factorised proof caught it at drugs at `aa` with `design_depiction: ["high_risk_drugs"]`, where the mutant allows the product.
- The earlier check, dropping REQ-battery 1 from the list, still applies.

**Verification:**
- `npx vitest run src/modules/policy src/platform/boundaries.test.ts`: 10 files, 172 tests passed.
  - mutation 7: the generator test is new and the proof was rewritten;
  - the other files are unchanged: taxonomy 7, ruleset 11, engine 30, decision 16, harness 6, properties 14, rulesets 34, corpus 17, boundaries 30.
- The mutation test file takes about 40 seconds locally, up from 18. On the CI runner it took 86 seconds, within its 180-second limit.
- **CI on the first push of this correction (`9d8f808`, run 48813028086):** Database passed and Verify failed.
  - **Cause:** the only failure was a timeout. The FR24 re-hash test in `ruleset.test.ts`, added in the first remediation, took longer than Vitest's default 5 seconds per test on the busy runner. It loads 204 rulesets, which takes about 2 seconds on its own.
  - **Fix:** the FR24 block now has an explicit 60-second timeout, like the property tests. No assertion changed.
- `npx eslint src/modules/policy src/platform/boundaries.test.ts` is clean, and so is `npx tsc --noEmit -p .`.
- **Skipped locally:** the full unit suite and the build (no application code changed; CI Verify runs both); database tests (no migration or database change); AI evaluations (no prompt, schema or model behaviour changed).

#### `evaluation.requirement` wording approved (PR #100)

On 2026-12-11 the product owner explicitly approved interpretation 3, as amended by finding 1, and the wording of the ruleset's `evaluation.requirement`. The approved text replaces the previous value in `meta/v1.json` verbatim, including its backticks:

> The first question listed is the requirement's primary question. If the primary answer is unanswered, invalid or contains 'unsure', an unresolved component with missing evidence is added. Every outcome entry for the area whose own `when` conditions hold is still evaluated. The most restrictive component wins, and every applied rule is retained. A null in a `when` list matches a question with no valid answer; a multi-select answer matches when any selected value is listed. If neither an unresolved primary component nor an outcome entry applies, the requirement is `does_not_apply`. An answer of 'none' never combines with another value.

**This aligns the wording only.** It is not a new policy interpretation, and the engine is unchanged.
- In `meta/v1.json`, only that one string changed.
- Nothing else changed: not `engine.ts` or `answers.ts`, and no outcome entry, rule, question, taxonomy, corpus label or coverage. No P21, G1, G1-15-A1 or equipment-exclusion decision changed.

**Hashes:**
- **Ruleset content:** SHA-256 changed from `2e01f9fa…4e8a` to `177f37a1…6144`, as any content change must. Nothing pins the old value: the tests compute the recorded hash from the file, and no ruleset is active.
- **Taxonomy snapshot:** unchanged, `73581d70…7d26` (`taxonomy.snapshot_sha256`).

**How the text matches the engine** (`evaluateRequirement` in `engine.ts`):

| Clause | Engine |
|---|---|
| Primary answer unanswered, invalid or containing 'unsure' | Adds an unresolved component with missing evidence. The answer snapshot holds only valid answers, so an invalid answer counts as no answer. |
| Every entry whose own `when` conditions hold is still evaluated | Every entry for the area is checked, whatever the primary answer |
| Most restrictive component wins; every applied rule retained | `mostRestrictive`, and the union of the components' rules |
| A null matches a question with no valid answer | `null` matches when the snapshot has no value, which covers unanswered and invalid answers |
| Multi-select: any selected value | `answer.some(…)` |
| Neither applies: `does_not_apply` | No component gives does_not_apply, with sufficient evidence |
| 'none' never combines | `answers.ts` refuses 'none' with another value |

**One focused test change.** The old text said a null matches "an unanswered question". The approved text says "a question with no valid answer", which also covers an invalid one. The engine already behaved that way, but only the unanswered case was tested.
- The existing engine test for null matching now also checks an invalid answer. A stale `species_listing: "listed"` answer is matched by null exactly as a missing one (unresolved, missing evidence, no rule), never by its stale value.
- With the same answer valid, the area is prohibited (`ani.endangered_prohibited`). So a regression that read stale values fails the test.
- No test was added, so the engine still has 30 tests.

**The `engine.ts` header comment, since corrected:**
- **At `1a2ef85`:** the header comment of `engine.ts` (lines 23 and 24) still said the ruleset text "is left unchanged because it is part of the G1-approved ruleset". The wording approval excluded changes to `engine.ts`, so the comment was left as it was and recorded as open, awaiting separate approval.
- **Approval:** the product owner then approved the correction separately.
- **Commit `18943c3`:** replaced the comment with "The ruleset's `evaluation.requirement` states these semantics in the wording the product owner approved on 2026-12-11."

The change touched comments only, and no executable engine behaviour changed. The item is closed.

**Verification:**
- `npx vitest run src/modules/policy src/platform/boundaries.test.ts`: 10 files, 172 tests passed. Each file's count is unchanged. This covers:
  - ruleset loading;
  - engine semantics;
  - the mutation proof: 650 of 650 mutants refused under the recorded hash, and every classification and pinned proof count unchanged;
  - the properties;
  - the corpus: 682 of 682 match, with 0 unsafe.
- `npx eslint src/modules/policy src/platform/boundaries.test.ts` is clean, and so is `npx tsc --noEmit -p .`.
- **Skipped locally:**
  - **The full unit suite and the build.** No application code or configuration changed. CI Verify runs both.
  - **Database tests.** There is no migration or database change.
  - **AI evaluations.** No prompt, schema, validator or model behaviour changed.
- **CI on the pushed head** is recorded in PR #100.

### Task 6.5-3: policy tables, write functions, permissions and compliance deletion (migrations 0067 and 0068)

- **Branch:** `phase6.5/task3-policy-tables`, from `staging` at `c2d7885` (the PR #100 merge).
- **Migration:** `0067_policy_tables.sql`, with `0067_policy_tables.down.sql`. The number was read from the staging ledger before writing: 66 applied, latest `0066_brief_evidence_packages`, none pending.
- **Corrective migration:** `0068_policy_corrections.sql`, with `0068_policy_corrections.down.sql`. It corrects two defects in 0067 that the independent audit of PR #101 found, without editing 0067. See "Corrective migration 0068" below. The sections below describe the state after 0068.
- **Nothing calls the tables yet.** The extension builder and the assessment service are 6.5-4, the owner endpoints are 6.5-5, and activation is 6.5-6 (G2). No ruleset is registered, approved or activated.

#### Tables

| Table | Scope | Integrity | On shop deletion |
|---|---|---|---|
| `policy_rulesets` | Global | The stored SHA-256 is the hash of the stored canonical text. The content's own `channel`, `version` and `taxonomy.snapshot_sha256` equal the columns. `channel` and `version` are unique together, and at most one ruleset is `active` per channel. The approver is not the author, and each status carries exactly its lifecycle fields. | Kept |
| `policy_ruleset_reviews` | Global | Names its ruleset by ID and content hash together. One entry per source, and the approver is not the reviewer. | Kept |
| `policy_evidence_extensions` | Shop | Keyed by the SHA-256 of its canonical text. The envelope's `schema_version`, `evidence_package_sha256`, `ruleset_sha256`, `shop.shop_key`, `product.shopify_id`, `product.synced_at` and `product.shopify_updated_at` equal the columns. Names a registered ruleset. 1 MiB cap. | Deleted |
| `product_policy_assessments` | Shop | `assessment_key` is unique per shop. The extension must be this shop's, for this product. The decision checks below apply. `inputs` and `output` are capped as in 0064. | Deleted |
| `policy_review_answers` | Shop | One chain per product and question, each row superseded at most once and only within its shop, product and question. An answer is a non-empty array of option values (strings), with fact keys, a fingerprint, a package and a `valid_until` after `answered_at`. A revocation carries none of these. | Deleted |
| `policy_authorisation_records` | Shop | The seven holder types. `verified` is refused (`policy_authorisation_records_no_verified_v1`), and `campaign_scope` must be null. An attestation needs an issuer, holder reference, reference and expiry, and a revocation must supersede a record. Scope formats are checked. Each record is superseded at most once, and only within its shop. | Deleted |

#### Database checks on decisions

- `allow` and `allow_with_constraints` need:
  - coverage `covered`;
  - at least one area, none `prohibited` or `unresolved`;
  - no outstanding requirement;
  - ruleset freshness `fresh` or `review_due`.
- `allow` needs `primary_reason` `clear` and no restricted area. `allow_with_constraints` needs `restricted` and at least one restricted area.
- `not_assessed` applies exactly when the recorded channel mode is `unsupported_v1`, with coverage `not_assessed`. Such a row has no extension, ruleset, area, requirement, constraint or reason code.
- Every other decision records every input hash, the engine version and the freshness.
- Every area has a known outcome and evidence status.

#### Functions and permissions

- **Tables:** RLS is on for all six, with no policies. Every table and sequence privilege is revoked from `public`, `anon`, `authenticated` and `service_role`. `service_role` is then granted SELECT on the six tables.
- **Writes:** every write is a security-definer function owned by the migration role, with `search_path` set to `public, pg_temp`.
- **Runtime functions (EXECUTE for `service_role` only):**
  - `policy_record_evidence_extension`;
  - `policy_record_assessment`;
  - `policy_record_answer` and `policy_revoke_answer`;
  - `policy_record_authorisation`;
  - the read-only `policy_ruleset_oldest_source_review`.

  Each takes the workspace and actor from the server's session, never a shop key. It resolves the actor's own active workspace and that workspace's bound shop, as `brief_evidence_source` does; otherwise it raises `workspace_access_denied`. It then checks:
  - the product against that shop;
  - the evidence package against the workspace, shop and product;
  - the extension and ruleset against the shop and the active ruleset.

  Answers and authorisation records are therefore owner-only, a second check after the route's.
- **Operator functions (EXECUTE for `service_role` only, since 0068; command-only):** `policy_register_ruleset`, `policy_approve_ruleset`, `policy_activate_ruleset`, `policy_retire_ruleset` and `policy_record_ruleset_review`. **Since 0069 (PR 1, decision D1), `policy_operator` only; `service_role` is refused them.** See "Task 6.5-6 close-out, PR 1".
  - They run only from the rule owner's operator command (Task 6.5-6, not built), never from an app route. No route, service or job calls them, and a boundary test fails if any application source names one.
  - Each recomputes the stored hash and requires the expected one.
  - Approval and activation refuse self-approval.
  - Activation requires the recorded approver, the reviewed commit, a limitations statement, and sources within the content's hard limit. It retires the channel's previously active ruleset in the same transaction.
- **Internal functions (EXECUTE for no application role, `service_role` included):** `policy_owner_shop`, `policy_check_package`, `policy_ruleset_for_operation`, `erase_policy_shop_records` and the two trigger functions.
- **Idempotency:**
  - An extension is stored once per hash.
  - An assessment is stored once per shop and key. Since 0068, a retry or a concurrent request gets the first row's ID and `assessed_at` only when it records the same assessment. Any other request under that key is refused with `policy_assessment_key_conflict`. The exact rule is under "Corrective migration 0068".
  - Answers and revocations take an advisory lock per product and question.

#### Append-only rules and compliance deletion

- **`policy_rulesets`:**
  - content and identity never change;
  - status moves only draft → approved → active → retired, or approved → retired;
  - a recorded approver, reference, approval time, activation time or limitations statement never changes;
  - no row is deleted, and TRUNCATE is refused.
- **`policy_ruleset_reviews`:** no update, delete or truncate.
- **The four shop tables:** no update or truncate. DELETE happens only inside `erase_policy_shop_records`, which:
  - refuses unless a `shop/redact` request for the shop, or a deletion of the workspace bound to it, is open (`policy_erasure_without_compliance_deletion`);
  - then sets Phase 6 Task 4's transaction-local erasure scope, `shop:<key>`, and deletes that shop's rows.

  This is the mechanism Task 4 uses, with no new session variable. Anyone can set the setting, but it opens nothing to a role without DELETE, and no application role has DELETE.
- **`delete_shop_synced_data`** calls it after the shop's evidence packages and before its products.
- **`shop_synced_row_count`** counts the four tables, so `process_workspace_deletion`'s verification covers them. Both functions are otherwise 0066's, unchanged.
- **`supabase/tests/commerce.db.test.mjs`** lists the four shop tables in its deletion guard and seeds one row in each. A new test proves that both global tables survive a shop's deletion unchanged.

#### Interpretations and decisions for review

1. **Operator functions (corrected by 0068).** The specification grants function EXECUTE "only to the service role". It also says activation and freshness review run "only from an operator command used by the rule owner, never from an app route".
   - 0067 granted the five ruleset lifecycle and review functions to no application role, `service_role` included. The independent audit of PR #101 found that this departs from the first sentence. 0068 grants them to `service_role` alone.
   - The second sentence is enforced by the code, not by the grant. No route, service or job calls the five functions, a boundary test fails if any application source names one, and the operator command is Task 6.5-6.
2. **Positive decisions.** "allow requires … a fresh time state" is applied to both positive decisions. This matches the decision procedure: steps 4 to 8 withhold before step 9.
   - "Fresh" means not past the hard limit. `review_due` still allows, as the engine does.
   - `stale` withholds at step 8 with the product's own reason, and the checks accept that.
3. **`not_assessed` in both directions.** The specification allows `not_assessed` only for `unsupported_v1`. The check also requires every `unsupported_v1` row to be `not_assessed`, the V1 behaviour for Google, TikTok and Pinterest. `not_advertising` channels are not recorded.
4. **No foreign key to `products` or `brief_evidence_packages`.** Policy history stays until the shop's own compliance deletion, but:
   - incremental sync deletes a product's mirror row when Shopify deletes the product;
   - a workspace deletion erases that workspace's packages.

   The functions check both when a row is written.
5. **Left to 6.5-4:**
   - the extension's field content beyond its envelope;
   - how `assessment_key` is composed;
   - checking that the package and the extension describe the same product sync.
6. **Left to 6.5-5:**
   - checking an answer's question and version against the active ruleset;
   - setting `valid_until` from the question (P16);
   - Omnitarget-initiated revocation of an authorisation record.
7. **Actor IDs.** `answered_by` and `recorded_by` hold the acting Clerk user ID until the shop's compliance deletion, as `entered_by` (0052), `created_by` (0055) and `reviewed_by` (0058) do. Account deletion (0016) is unchanged.

#### Staging application (2026-12-11)

- **Target:** verified before each operation:
  - the session pooler `aws-0-eu-west-1.pooler.supabase.com`;
  - TLS verified against Supabase's root CA bundle (`evals/brief/net/supabase-root-cas.pem`);
  - pooler user `postgres.eraycbxedmufsdvhtrvk`, the staging project.

  The local configuration names no other project.
- **Before:** 66 applied, latest `0066_brief_evidence_packages`. 0067 was the only pending migration.
- **Applied:** `supabase/migrate.mjs up --only 0067`, from commit `1b281b3` (migration blob `d8b6d6f8`).
- **After:** 67 applied, latest `0067_policy_tables`.
- **Checked read-only** (catalog metadata and the new tables' row counts; no merchant data):
  - six tables, RLS on, no policies;
  - `service_role` has SELECT only, and `anon`, `authenticated` and `PUBLIC` have nothing;
  - no sequence privilege for any of those roles;
  - 19 functions with the expected security-definer setting, `search_path`, owner and EXECUTE grants. At 0067, `service_role` could execute exactly the six runtime functions. Since 0068 it can also execute the five operator functions (see "Corrective migration 0068");
  - 108 constraints and 12 triggers;
  - all four deletion-guard entries are erased and counted, and the erasure runs after the packages and before the products;
  - all six tables are empty.
- **Matches the local database:** every function body, constraint, trigger and grant is the same as in the locally tested database.
- **No rollback or other destructive operation** ran on staging.

#### Verification

All tests ran on a local disposable Postgres 17 database, `127.0.0.1:55433`. The baseline was provisioned, `catalog-0017` matched, and all migrations were applied.
- **Targeted tests:** `TEST_DATABASE_URL=… npx vitest run --config vitest.db.config.mjs supabase/tests/policy.db.test.mjs supabase/tests/commerce.db.test.mjs supabase/tests/evidence-packages.db.test.mjs`: 3 files, 42 tests passed (policy 18 new, commerce 11 including 1 new, evidence packages 13).
- **The deletion path:** the 11 DB test files that exercise it, 135 tests passed.
- **The full DB suite** ran once before the staging application, because 0067 changes the compliance-deletion path: 41 files and 339 tests passed. One release-verification test is skipped by design.
- **Rollback:** `migrate.mjs down`, then `schema-catalog.mjs --compare` against the catalog saved at 0066: identical. That covers tables, columns, constraints, indexes, function bodies and grants, triggers and RLS. The migration was re-applied afterwards.
- **Negative checks:**
  - with 0067 rolled back, 24 of the 29 policy and commerce tests fail;
  - with 0066's `delete_shop_synced_data` restored over 0067, all 6 deletion tests fail.
- **The reviewed `meta/v1.json`** registers locally as a draft (rolled back). The database's recomputed hash equals the engine's, `177f37a1…6144`.
- **Lint and diff:** `npx eslint` on the two test files is clean, and so is `git diff --check`.
- **Skipped:**
  - **the unit suite, the build and the type check:** no TypeScript or application code changed, and CI Verify runs them;
  - **AI evaluations:** no prompt, schema or model behaviour changed;
  - **live integration tests:** none apply.
- **CI on the pushed head** is recorded in the PR.

#### Corrective migration 0068 (independent audit of PR #101, 2026-12-11)

This is a corrective follow-up within Task 6.5-3, not new scope. 0067 is applied to staging, so it is corrected forward and is not edited. The rest of 0067 is unchanged. No policy decision, ruleset, threshold or later task changed.

**Why it was needed.** The independent audit of PR #101 found two defects in 0067:

1. **Operator permissions.** 0067 let no application role execute the five ruleset lifecycle and review functions. The approved specification (Revision 3.2, Permissions) revokes function EXECUTE from `public`, `anon` and `authenticated` and grants it only to the service role.
2. **Assessment idempotency.** 0067 treated a repeated `assessment_key` as a retry when only the product, channel, decision and primary reason agreed. A request with the same key could change the constraints, an input hash, an area or the output and still get the stored row back as if it were the same assessment.

**Number.** Read from the staging ledger before writing: 67 applied, latest `0067_policy_tables`, none pending. The branch's latest migration was also 0067.

**Permissions after 0068** (EXECUTE; verified on the local database and on staging):

| Functions | `service_role` | `anon` | `authenticated` | `PUBLIC` |
|---|---|---|---|---|
| Runtime: `policy_record_evidence_extension`, `policy_record_assessment`, `policy_record_answer`, `policy_revoke_answer`, `policy_record_authorisation`, and the read-only `policy_ruleset_oldest_source_review` | yes (unchanged) | no | no | no |
| Operator: `policy_register_ruleset`, `policy_approve_ruleset`, `policy_activate_ruleset`, `policy_retire_ruleset`, `policy_record_ruleset_review` | **yes (0068)** | no | no | no |
| Internal: `policy_owner_shop`, `policy_check_package`, `policy_ruleset_for_operation`, `erase_policy_shop_records`, `guard_policy_ruleset`, `guard_policy_shop_record` | no | no | no | no |
| Deletion path: `delete_shop_synced_data`, `shop_synced_row_count` (unchanged) | no | no | no | no |

**Operator operations stay command-only.** The grant lets the Task 6.5-6 operator command run as `service_role`. (0069 later moved the grant to `policy_operator`: see "Task 6.5-6 close-out, PR 1".) It doesn't make the functions part of the application:
- no route, service or job calls them;
- `src/platform/boundaries.test.ts` fails if any non-test `.ts` or `.tsx` file under `src/` names one of the five;
- the operator command is Task 6.5-6, which is not authorised and not built.

**Idempotency semantics.** Recording is still insert-or-return-existing on the unique index over the shop and the key. When the key already exists for the shop, the function returns the first row's ID and `assessed_at` only if the request records the same assessment:
- **The same input identity:**
  - the product, channel and channel mode;
  - the seven material input hashes of the service contract: evidence package, policy evidence extension, ruleset, channel registry, taxonomy, answer snapshot and authorisation snapshot;
  - the engine version;
  - the time state (`ruleset_freshness` and `time_state`).
- **The same result:** coverage, areas, requirements, constraints, decision, primary reason, reasons, and the stored `inputs` and `output` documents.
- **One exception, the assessment time.**
  - The service contract keeps the first insert's `assessed_at`.
  - The engine's request and result both carry a top-level `assessed_at`. That member is the only one not compared in `inputs` and `output`, because a concurrent first request computes with its own clock.
  - Everything else the request records is compared, so a retry can't change what is stored.
- **Any difference** raises `policy_assessment_key_conflict`. The stored row stays unchanged.
- **Concurrent identical requests** still produce one row and one ID. The index decides which insert wins, and the other request compares itself against the winning row.
- **Different shops** may hold the same key.
- **Key composition** stays Task 6.5-4's, and 0068 assumes nothing about it.

**Regression tests.**
- **`supabase/tests/policy.db.test.mjs`** now has 23 tests, 18 before. New or changed tests:
  - the permission matrix: runtime and operator functions for `service_role`; internal functions for no role; `anon`, `authenticated` and `PUBLIC` for nothing;
  - "runs the whole ruleset lifecycle as `service_role`": register, approve, review, activate and retire, with the self-approval and hash refusals. The internal helpers and the erasure stay permission-denied for `service_role`, and the browser roles are refused;
  - "records one row per shop and key": concurrent identical requests give one row and one ID, and another shop may hold the same key;
  - "returns the first row's ID and `assessed_at`" to an identical retry, and to one recomputed at another instant;
  - "refuses the same key with different constraints", though the product, channel, decision and primary reason agree;
  - "refuses the same key with a different material input": package and extension, answers, authorisations, registry, engine version, ruleset freshness and time state, answer validity, and the recorded inputs;
  - "refuses the same key with a different result": area evidence, an added area, reasons, requirements, the output's route code and product. An identical withhold retry returns the stored row.
- **Written before 0068 and run against 0067:** 5 of the 23 failed:
  - the permission matrix;
  - the `service_role` lifecycle (permission denied for `policy_register_ruleset`);
  - the constraint, material-input and result tests (each resolved instead of being refused).

  With 0068 applied, all 23 pass.
- **`src/platform/boundaries.test.ts`** has a new test: no application source names an operator function. 31 tests pass. A temporary probe file naming `policy_activate_ruleset` made it fail, and the probe was removed.

**Local rollback and re-apply.** On the disposable Postgres 17 database (`127.0.0.1:55433`), built from the baseline through 0067:
- A catalog was saved at 0067.
- With 0068 applied, `schema-catalog.mjs --compare` against it reported exactly 13 differences:
  - the five operator functions' EXECUTE roles, from none to `service_role` (two lines each);
  - the `policy_record_assessment` body, with grants unchanged (two lines);
  - the migration row.
- **Rollback:** `migrate.mjs down` ran `0068_policy_corrections.down.sql`, and the compare then reported "Schema matches". That covers tables, columns, constraints, indexes, function bodies and grants, triggers and RLS. The down file restores 0067's function text exactly.
- **Re-apply:** `migrate.mjs up` brought the ledger back to 68, latest `0068_policy_corrections`, and the targeted DB tests passed.

**Staging application (2026-12-11).**
- **Target:** verified before each operation, as for 0067: the session pooler, TLS verified, pooler user `postgres.eraycbxedmufsdvhtrvk`.
- **Before:** 67 applied, latest `0067_policy_tables`. 0068 was the only pending migration.
- **Applied:** `supabase/migrate.mjs up --only 0068`, from commit `2d2c180` (migration blob `ca5aa52`).
- **After:** 68 applied, latest `0068_policy_corrections`.
- **Checked read-only** (catalog metadata and the policy tables' row counts; no merchant data):
  - `service_role` can execute exactly the 11 runtime and operator functions;
  - `anon`, `authenticated` and `PUBLIC` can execute none of the 19 functions;
  - the internal and deletion functions are executable by no application role.
- **Matches the local database:** the six tables, their privileges and sequences, all 19 function bodies (by MD5), security-definer settings, `search_path` values and grants, 108 constraints, 12 triggers, the deletion-guard entries and the erasure order. All six tables are empty.
- **The down migration was not run on staging,** and no other destructive operation ran there.

**Verification (0068).**
- **Targeted DB tests** on the local database at 0068: `TEST_DATABASE_URL=… npx vitest run --config vitest.db.config.mjs supabase/tests/policy.db.test.mjs supabase/tests/commerce.db.test.mjs supabase/tests/evidence-packages.db.test.mjs`. 3 files, 47 tests passed (policy 23, commerce 11, evidence packages 13). Commerce and evidence packages cover the compliance-deletion path.
- **Boundary test:** `npx vitest run src/platform/boundaries.test.ts`, 31 tests passed.
- **Lint, types and diff:** `npx eslint` on the two changed test files, `npx tsc --noEmit -p .` and `git diff --check` are clean.
- **Skipped:**
  - **the full DB suite:** 0068 changes five grants and one function body, and leaves the deletion path untouched. The targeted tests cover both corrections, and CI Database runs the full suite;
  - **the full unit suite and the build:** no application code changed, only one unit test file. CI Verify runs both;
  - **AI evaluations and live integration tests:** none apply.
- **CI on `2d2c180`**, the commit with 0068 and its tests (run 48834367782):
  - **Verify:** success, 162 files and 1,691 tests passed;
  - **Database:** success, 344 tests passed and 1 release-verification test skipped by design.

  CI on the final head, which adds only this documentation, is recorded in the PR.

### Task 6.5-4: policy evidence extension and on-demand assessment service (no migration)

- **Branch:** `phase6.5/task4-service-extension`, from `staging` at `71ed724` (the PR #101 merge).
- **No migration.** The service uses 0067/0068's tables and functions as they are. Task 4's package format, the engine, the decision procedure, the ruleset content, the taxonomy and the corpus are unchanged.
- **Nothing calls the service yet.** No route, page or job imports `src/modules/policy/`, and a boundary test keeps it so. The brief-route gate is amendment A1, pending owner approval (see "A1 and A2" below).
- **No ruleset is registered, approved or activated anywhere.** Unit tests hold the committed v1 file as an in-memory fixture. DB tests register derived rulesets for isolated `t_<tag>` channels in a throwaway local database only.

#### Module layout

| File | Role |
|---|---|
| `extension.ts` | The policy module's only mirror reader, and the extension builder: `namedEvidenceFields`, `readExtensionMirror`, `buildPolicyEvidenceExtension`, `extensionMatchesPackage`, `engineEvidence` |
| `repository.ts` | Database operations as service_role: the workspace's shop, the stored packages, the active ruleset and its oldest source review, the answer and authorisation records, and the two record functions. Also the service's only clock |
| `service.ts` | The single on-demand entry point, `assessProductPolicy`, with the ruleset chain, the snapshots, the time state, the key, refusals and recording |
| `ruleset.ts` (changed) | Optional `oldest_source_review_at`: when given, the sources' warning and hard limit are measured from it (see "Freshness") |
| `authorisations.ts` (changed) | `recordStatus` exported, unchanged, for the time state |

#### Service order

0. **Ownership.** The shop bound to the actor's own active workspace (`workspaces.owner_clerk_user_id`, `status = 'active'`, the unreleased `shop_bindings` row), as in `policy_owner_shop`. Then the product's row in that shop. The workspace and actor come from the caller's session, never from the browser. A workspace or product the actor does not own gives `product_not_found`, as in Task 4. The record functions check ownership again.
1. **Registry.** An unknown channel is refused (`policy_channel_unknown`) and nothing is recorded.
2. **`not_advertising`:** no policy decision, nothing recorded.
3. **`unsupported_v1`:** a `not_assessed` row is recorded, with no package, extension, ruleset, answers or authorisations. The engine does not run.
4. **The ruleset chain** (below).
5. **The latest stored package and an extension built now,** which must describe the same product sync. Nothing is rebuilt: a mismatch refuses (see "The specification's one rebuild (E1)" below).
6. **The snapshots, the time state and the key.**
7. **`decide()` (decision.ts, unchanged).** Then the extension is recorded and the assessment recorded (`policy_record_evidence_extension`, then `policy_record_assessment`). The stored row is returned with its first `assessed_at` and its provenance.

No background, bulk or scheduled reassessment exists.

#### The policy evidence extension

- **Envelope:**
  - `schema_version` (`POLICY_EVIDENCE_EXTENSION_VERSION = 1`);
  - the package SHA-256 and the ruleset SHA-256;
  - the taxonomy release and snapshot SHA-256;
  - the shop key;
  - the product's Shopify ID, `synced_at` and `shopify_updated_at`. These are the fields 0067's identity check reads.
- **Product:**
  - title and vendor;
  - category ID, and category name (for messages only);
  - description excerpt and truncation flag;
  - option names;
  - `is_bundle` and `combined_listing_role`;
  - `provenance: "catalogue"` and both timestamps.
- **Variants:** every variant, sorted by ID, with:
  - its identity and title;
  - its selected options as name and value;
  - `requires_components`;
  - both timestamps.
- **Named metafields:** only those the ruleset names. Each carries:
  - the owner type and owner ID;
  - the namespace, key and type;
  - the value excerpt and its truncation flag;
  - `managed_by` (shopify, app or merchant, from the namespace);
  - provenance and both timestamps.
- **Named metaobject fields: refused while the mirror records no field type** (see "Metaobject field types" below). Ruleset validation rejects any ruleset that names one. The builder still handles them, failing closed, if it is ever given one: only for metaobjects a named metafield references, and only the field keys the ruleset names, each confirmed for its type in `metaobject_fields.confirmed`. Each metaobject carries:
  - the referencing metafield (`via`);
  - type, handle, ID and display name, for traceability only;
  - the named field values, each with `type: null`;
  - the named keys the mirror lacks (`absent_fields`);
  - its truncation flag and timestamps.
- **Completeness:** a sorted list of gaps. The gap kinds are:
  - a missing or truncated metafield;
  - a missing metaobject;
  - a type mismatch;
  - truncated fields;
  - an absent named field;
  - a field without a recorded type (`metaobject_field_type_unavailable`).

  A gap is recorded and hashed, and it never clears anything.
- **Canonical form:** Task 4's canonical JSON (keys sorted, NFC, stable order). The same rows give the same text in any order. Stored append-only in `policy_evidence_extensions`, keyed by its SHA-256.
- **Reads:** only `products`, `product_variants`, `metafields` and `metaobjects`, each filtered by shop key and the named product (or its variants, or the referenced metaobject IDs). Rows a read returns outside the request are dropped. Metafields and metaobjects are not read at all when the ruleset names none. The extension never reads sibling titles, bundle components, combined-listing members, aggregates, another table, Shopify or Meta. A boundary test fixes the tables each I/O file may read.
- **Ruleset v1 names no metafield or metaobject.** Its extensions carry the product and variants, with empty metafield and metaobject lists. The naming format, `evidence_requirements[].metafields: [{owner, namespace, key, metaobject?: {type, fields}}]`, is an E2 engineering default. v1 does not use it, and its hash is unchanged.
- **The engine's evidence** takes from the package: the title, description excerpt, product type, tags, the product's `shopify_updated_at`, and each variant's title, options and `updated_at`. It takes from the extension: the category, vendor, truncation flag, option names, each variant's bundle flag, the combined-listing role, and the named metaobject field values that carry a type. None do while types are not mirrored: a value without a type reaches the engine exactly as an absent field does.
- **Consistency (restricted: the specification's rebuild is not implemented).** The package and the extension must agree on:
  - the package SHA-256;
  - the shop and product;
  - the product's `synced_at` and `shopify_updated_at`;
  - the variant set and each variant's timestamps.

  The service reads the latest stored package and the mirror once each. On a mismatch it returns `policy_unavailable` (`evidence_inconsistent`, with the fields that differ) and records nothing. It does not rebuild, and it does not reread the package table: that table changes only when a brief is generated, so rereading it would rebuild nothing. A brief generated after the sync stores a package that matches again.

#### The specification's one rebuild (E1): not possible within Task 6.5-4

The specification says: "If a sync landed in between, the route rebuilds both once. A second mismatch refuses with `policy_unavailable`" (test E1). The rebuild belongs to the brief route, which builds the package itself. The PR #102 independent review (2026-12-12) found that the first implementation only read the package table again, while its test said it rebuilt. The investigation below shows a real rebuild cannot be built with the interfaces and permissions Task 6.5-4 is approved to use.

- **Storage.** Only `commit_brief_generation` (0066) writes `brief_evidence_packages`. It runs after the model call and:
  - locks the workspace's credit account;
  - creates the campaign and charges one credit, or uses up a regeneration attempt;
  - writes the brief version and the request receipt.

  `service_role` has SELECT only on the table. The DB test shows its insert is refused with `permission denied`.
- **Recording.** `policy_record_evidence_extension` and `policy_record_assessment` both call `policy_check_package`, which requires the package to be stored for this workspace, shop and product. A package built only in memory cannot be recorded against.
- **Inputs.** `buildEvidencePackage` needs inputs that belong to the brief request, and the policy module may not read or does not have them:
  - `brief_evidence_source`, including the other products' titles, which Phase 6.5 must not use;
  - the shop's snapshot;
  - the merchant's description;
  - the prompt and routing versions.
- **Every route to a real rebuild is outside Task 6.5-4.** Each needs owner approval:
  - calling `commit_brief_generation`, which would change charging and brief commits;
  - a new storage function, which needs a migration;
  - the brief-route integration (A1).

What the service does instead, and what the tests show:

- `service.test.ts`:
  - after a sync, the package is read once, one extension is built, and the service refuses with nothing recorded;
  - a changed variant set or variant timestamps refuse the same way;
  - the product is assessed again only once a later brief's package matches, and that package is the one recorded.
- `service.db.test.ts` shows the same on Postgres. Neither a package nor an extension is stored on the refusal, and `service_role` cannot insert a package.
- A boundary test keeps the policy module from building, sealing, redrafting or storing a package, and from calling the brief commit.

None of this satisfies E1. Nothing calls the service yet, so no merchant flow is affected. E1 is to be built with A1: see "Unresolved prerequisites for A1" below.

#### Snapshots

- **Answers** come from the product's answer chains. Each question's head decides:
  - an `answer` head is the current answer (`active`);
  - a `revocation` head reports the answer it revoked as `revoked`;
  - superseded answers are not in the snapshot.

  Whether an answer counts is the engine's unchanged `answerSnapshot`. It drops an answer for an unknown question or retired version, a revoked one, one answered after the assessment, an expired one, a validity beyond the question's, a fingerprint mismatch, a malformed or free-text value, or a duplicate. Truncation and `updated_at` are fact keys, so a change to either invalidates the answer. No answer endpoint exists (Task 6.5-5).
- **Authorisations** are the shop's current records (chain heads) that cover the product. Coverage means:
  - an empty product scope: an entity-level record such as the advertiser, a Meta business, an ad account or a Page;
  - or the product's ID or a node on its category's path.

  A revoked head stays, as `revoked`. `campaign` is always null. Nothing is checked with an issuer or with Meta. No state satisfies a requirement: `attested` and `missing` don't, `expired` and `revoked` don't, and `verified` is refused by the table. The status is reported only.
- **`answers_sha256` and `authorisations_sha256`** are the SHA-256 of each snapshot's canonical JSON.

#### Time state, assessment key and idempotency

- **Time state:**
  - the ruleset's freshness status, its warning and hard-limit instants, and the oldest source review it was measured from;
  - each answer's validity (`question_id`, `valid`, `reason`);
  - each covering authorisation's status at the assessment time.

  Freshness uses `freshnessAt` from `decision.ts`, so the time state cannot disagree with the decision.
- **`assessment_key`:** SHA-256 of the canonical JSON of:
  - `key_version` (1);
  - shop key, product ID and channel;
  - the package, extension, ruleset, registry and taxonomy SHA-256;
  - the answer and authorisation snapshot SHA-256;
  - the engine version;
  - the time state.

  One format. For `not_assessed`, everything but the shop, product, channel and registry is null and the time state is empty.
- **Idempotency.** Two times with the same inputs and time state give the same key. 0068 then returns the first row, its ID and its `assessed_at`. A different result under the same key is `policy_assessment_key_conflict`, which the service returns as `policy_unavailable`.
- **History.** Any changed input or time state gives a new key and a new row. Earlier rows are never rewritten.
- **Concurrency.** Concurrent requests give one row and one ID. The DB test runs four requests concurrently.
- **Recomputation.** `recomputeAssessment` recomputes from the stored `inputs` (the engine request, with its original `assessed_at`), the stored time state's oldest source review and the ruleset content the row names. The DB test checks this against the stored `output` after the jsonb round trip.

#### The ruleset chain and freshness

- **File, lock and database must agree.** The database's single active ruleset for the channel must be:
  - at the registry's path;
  - hashed to its recorded SHA-256;
  - named by the lock with the same channel, version, SHA-256, path and commit;
  - equal to the committed file's canonical JSON;
  - pinned to the same taxonomy as the snapshot.

  It must also:
  - name no metaobject field, since field types are not mirrored (see "Metaobject field types");
  - record a source review time;
  - load for guidance: active, and not approved by its author.
- **The lock file is not committed (until 2026-12-26; see "Activation and runtime wiring").** The specification creates `rulesets/activated.json` at activation. The accepted 6.5-1 tests and this document treat its absence as "nothing is activated" while the ruleset is a draft. Task 4 therefore commits no lock. The service's committed governance has an empty lock (`NO_ACTIVATED_RULESETS`), so any active database ruleset is refused as `policy_ruleset_invalid`. Task 6.5-6 commits the lock at activation and loads it in `committedGovernance`. A Verify test checks that every entry of a committed lock hashes to its file.
- **Freshness (P6, FR22).**
  - The sources' warning and hard limit are measured from the database's oldest source review (`policy_ruleset_oldest_source_review`, 0067), using the content's `review_warning_days` (60) and `hard_limit_days` (90).
  - A no-change review restores freshness without changing content.
  - The register's own dates still apply, and the earliest date wins.
- **Refusals.** A refusal records no assessment. It is logged through the structured logger: `warn` for an unknown channel or product, `error` for the rest, with IDs only.

| Condition | Code |
|---|---|
| Channel not in the registry | `policy_channel_unknown` |
| No active ruleset (none, a draft or an approved one) | `policy_ruleset_missing` |
| Lock, file, hash, path, taxonomy, named fields, review time or lifecycle disagree | `policy_ruleset_invalid` |
| A read fails, no stored package, the stored package and the mirror disagree (no rebuild), a key conflict, an invalid registry | `policy_unavailable` |
| Not the actor's workspace, shop or product | `product_not_found` |

#### Stale rulesets and the open precedence decision

- **When the ruleset is past its hard limit:**
  - the assessment is recorded with its stale time state;
  - its restrictions and requirements stay recorded and returned;
  - the decision is never positive (decision step 8);
  - the service returns `ruleset_stale: true` and `stale_code: "policy_ruleset_stale"`;
  - the decision's own `route_code` is unchanged.
- **The ambiguity, unchanged in `decision.ts`.** When a product step (4 to 7) withholds first, `route_code` is `policy_withheld` and `policy_ruleset_stale` is among `decision_reasons`. The ruleset's freshness section says Meta generation "is refused with `policy_ruleset_stale`". Both facts are returned, and the service does not choose between them.
- **The smallest decision needed (for A1):** when the ruleset is stale and a product step also withholds, which code does the brief route return?
  - `policy_ruleset_stale` (staleness first);
  - or `policy_withheld` (the product reason first).

#### A1 and A2: pending owner approval

Not implemented in 6.5-4: no brief-route gate, no charging change, no brief schema change, no route code and no validator change. `decision.ts` is unchanged, and no caller-facing precedence is invented.

**Unresolved prerequisites for A1.** Each needs an owner decision before A1 can be built.

1. **Package persistence before the policy gate.** The current service needs a stored evidence package, but a never-briefed product has none (`policy_unavailable`, `evidence_package_missing`). Task 4 stores a package only in `commit_brief_generation`, after the model call and the credit charge, and the record functions require a stored package (`policy_check_package`). A1 requires a separately approved solution to create and persist the package before assessment, without calling the model or charging credits. The specification's one rebuild on a mismatch (E1) depends on the same solution: the route rebuilds the package and the extension once, then assesses against the rebuilt, stored package.
2. **Stale-rule precedence.** The service returns both the product decision (`route_code`, which is `policy_withheld` when a product step withholds first) and `ruleset_stale` / `stale_code: "policy_ruleset_stale"`. The brief route's final precedence stays deferred until A1 is approved (see above).

- **A2** stays as specified, pending approval.

#### Interpretations and decisions for review

1. **The latest stored package.** The service reads the product's most recent `brief_evidence_packages` row for the workspace and shop (`captured_at` descending, then SHA-256). With none, it returns `policy_unavailable` (`evidence_package_missing`). After a sync newer than the last brief, the package and the mirror disagree, and the service refuses until a newer package is stored (no rebuild: see E1 above). A1 decides how the gate gets a current package.
   **Amended by OT-ONEOFF-01 PR B (approval RA-3, 2026-12-21):** "or the stored package the caller names (`packageSha256`)". It must be this product's, in this workspace and shop, and a SHA-256; otherwise it is missing (`evidence_package_missing`). Callers store such a package with `store_evidence_package` (migration 0070, through `briefs/evidence-package/capture.ts`) and rebuild once on a mismatch (E1). The policy module still never builds, seals or stores a package.
2. **Metaobject field types: the extension fails closed.** See "Metaobject field types" below.
3. **Ownership before the registry.** The product is checked before the channel. An unknown product is `product_not_found` whatever the channel.
4. **Entity-level authorisations.** A record with an empty product scope covers every product of the shop. Its status is reported only.
5. **Answer binding.** `policy_record_answer` checks the answer's package binding when the answer is written, and the rows are append-only. Validity at assessment time is the fingerprint (the specification's invalidation list), not equality with the current package.

#### Metaobject field types

**The schema discrepancy.**
- The specification's field-value contract says the extension captures each named field "as stored in the mirror's `metaobjects.fields` (`key`, `type`, `value`)".
- The mirror does not store types. The ingestion mapper (`mapMetaobject`) stores `metaobjects.fields` as key and value strings only: each value at most 500 characters, 6 KB in all. Field types exist only in `metaobject_definitions.field_definitions`.
- The 6.5-1 note above proposed that the builder take the type from the definition. Task 6.5-4 may read only four mirror tables, and the PR #102 review (2026-12-12) ruled out adding `metaobject_definitions` as a fifth read, or changing ingestion schemas or migrations, without a separately approved design.
- v1's `metaobject_fields.confirmed` records the documented `field_type` of `shopify--size.taxonomy_reference` (`product_taxonomy_value_reference`). That is documentation, not an observation of the mirrored value, so it is never used as the field's type.

**What fails closed:**
- **Ruleset validation.** `namedEvidenceFields` refuses any ruleset that names a metaobject field, even a confirmed key, so the service returns `policy_ruleset_invalid` and records nothing. A Verify test also checks that the committed v1 names no metaobject field and that no rule uses a confirmed one.
- **The builder.** If it is given such a naming, it records each present value with `type: null` and a `metaobject_field_type_unavailable` gap, so the extension is incomplete.
- **The engine's evidence.** `engineEvidence` passes the engine no metaobject value without a type, so a typeless value is identical, as engine input, to an absent field, and can never clear anything. The engine contract (`contract.ts`) is unchanged, and no engine logic reads metaobject fields.
- v1 names no metaobject field, so no v1 decision changes.

**What must be true before a metaobject-dependent rule can be enabled:**
1. A separately approved design records each metaobject field's actual type alongside its value. Either ingestion and the mirror schema change, with their migration and a re-sync, or a read of `metaobject_definitions` is approved as an extension input.
2. The builder records the observed type. A field whose type is not recorded stays a gap.
3. The validation guard is lifted only for fields whose type is recorded.
4. An engine change reads the metaobject values, with a new `POLICY_ENGINE_VERSION`, and its tests prove that a typeless or absent field stays unresolved.
5. The ruleset change naming the field is approved by the product owner like any other ruleset change.

#### Verification

- **Unit tests** (`npx vitest run src/platform/boundaries.test.ts src/modules/policy`): 12 files, 240 tests passed, the corpus included. The new tests:
  - `extension.test.ts`, 14;
  - `service.test.ts`, 43;
  - `ruleset.test.ts`, 4 freshness-from-review cases (15 in the file);
  - `rulesets.test.ts`, 1 lock check (35);
  - `boundaries.test.ts`, 5 I/O-layer checks (36).
- **DB tests** on a throwaway local Postgres 17 (`127.0.0.1:55433`), built from the baseline through 0068 (`provision.mjs --baseline-only`, then `migrate.mjs up` with both database URLs set to the local one):
  - `service.db.test.ts`, 9 tests, alone;
  - with `supabase/tests/policy.db.test.mjs` and `commerce.db.test.mjs`, 43 tests, the files that share the policy tables.
- **Types, lint and diff:** `npx tsc --noEmit -p .`, `npx eslint` on the changed files and `git diff --check` are clean.
- **Skipped:**
  - **the full unit suite, the full DB suite and the build:** no route, shared type, migration or configuration changed. CI Verify and Database run them;
  - **AI evaluations and live tests:** no prompt, model or external integration changed.
- **CI on the final head** is recorded in the PR.

#### PR #102 independent review follow-up (2026-12-12)

The review at `083b9af` raised three matters.

1. **The consistency retry did not rebuild.** It read the package table and the mirror again and called that a rebuild, and its test simulated a newer package appearing on the second read.
   - The service now reads each once and refuses on a mismatch.
   - The comments and this document no longer claim a rebuild.
   - The simulated test is replaced by tests of the restricted behaviour, in unit and DB.
   - A real rebuild is not possible within Task 6.5-4 (see E1 above). It is an A1 prerequisite.
2. **Metaobject field types fail closed.** Ruleset validation refuses any named metaobject field, the builder records the missing type as a gap, and the engine never receives a typeless value (see "Metaobject field types"). No ingestion schema, migration or fifth mirror read was added.
3. **Deferred decisions are preserved.** Package persistence before the gate and stale-rule precedence are recorded as unresolved A1 prerequisites. `decision.ts` is unchanged, and A1 and A2 are not implemented.

Verification of the follow-up:

- **Unit tests:** `npx vitest run src/modules/policy/extension.test.ts src/modules/policy/service.test.ts src/modules/policy/ruleset.test.ts src/modules/policy/rulesets/rulesets.test.ts src/platform/boundaries.test.ts` gave 5 files and 149 tests passed:
  - `extension.test.ts`, 16;
  - `service.test.ts`, 45;
  - `ruleset.test.ts` (freshness), 15;
  - `rulesets.test.ts`, 36;
  - `boundaries.test.ts`, 37.
- **DB tests** on a throwaway local Postgres 17 built from the baseline through 0068:
  - `service.db.test.ts`, 10 tests;
  - with `policy.db.test.mjs` and `commerce.db.test.mjs`, 44.
- **Types, lint and diff:** `npx tsc --noEmit -p .`, `npx eslint` on the changed files and `git diff --check` are clean.
- **Skipped:** the other policy test files (corpus, engine, decision, mutation, properties, taxonomy, harness), because none imports a changed file. Also skipped: the full suites and the build, which CI Verify and Database run on the final head.

### Task 6.5-5: owner endpoints for policy questions, answers and authorisation records (no migration)

- **Branch:** `phase6.5/task5-owner-endpoints`, from `staging` at `96f583e` (the PR #102 merge).
- **No migration, table or direct table write.** Every write goes through one of 0067's security-definer functions: `policy_record_answer`, `policy_revoke_answer` or `policy_record_authorisation`. Each checks the workspace, the actor and the shop itself (`policy_owner_shop`). service_role keeps SELECT only on the answer and authorisation tables. RLS, the append-only triggers and shop scoping are unchanged.
- **Backend only.** No page, dashboard, counter or notification.
- **Nothing reassesses.** An answer or record changes the inputs of the next on-demand assessment, so its key changes. Nothing reassesses in the background, in bulk or across the catalogue, and no route calls `assessProductPolicy`.
- **Fail-closed until 6.5-6.** Questions, answers and new records need the channel's governed active ruleset, by 6.5-4's chain: registry, lock, committed file, database row.
  - With no ruleset registered, as on staging today, they return `policy_ruleset_missing`.
  - With a database row the committed lock does not name, they return `policy_ruleset_invalid`.
  - Revocations need no ruleset: a withdrawal always stands.

#### Module layout

| File | Role |
|---|---|
| `src/modules/policy/owner.ts` (new) | The owner operations: `policyQuestions`, `recordPolicyAnswer`, `revokePolicyAnswer`, `policyAuthorisations`, `recordPolicyAuthorisation`, `revokePolicyAuthorisation`. Also the refusal codes and their HTTP statuses. Server-only, and its clock is `repository.now()` |
| `src/modules/policy/repository.ts` (changed) | `PolicyOwnerRepository`: `authorisationHistory` (with `reference`), `recordAnswer`, `revokeAnswer` and `recordAuthorisation`, which call the three functions. 6.5-4's `PolicyRepository` is unchanged |
| `src/modules/policy/engine.ts` (changed) | `applicableQuestions`: the questions of every requirement the product's category resolves to, or none for a flagged bundle or a combined-listing parent. `evaluatePolicy` is unchanged |
| `src/modules/policy/ruleset.ts` (changed) | Each prepared requirement keeps its question IDs |
| `answers.ts`, `service.ts` (changed) | Exports only, with no behaviour change: `addMonthsUtc`, `wellFormedAnswer`, `heads`, `Refusal`, `consistentEvidence` |
| `src/app/api/policy/` (new) | Five route files and the shared session helper, `_shared/owner-route.ts`. A private folder is not routed |
| `src/platform/boundaries.test.ts` (changed) | The narrowed boundary (see "Security boundaries") |

#### Endpoint contracts

All five routes are owner-only. A refusal is `{ error, code }` with the status below. Rate limits are per user, over 10 minutes.

| Method and path | Input | Success | Rate limit |
|---|---|---|---|
| `GET /api/policy/questions` | Query `product` (Shopify product ID, 1 to 16 digits) and `channel`, each exactly once, and no other parameter | 200: the ruleset version and SHA-256, `evidence_package_sha256`, `category`, `not_asked`, and per question: ID, version, wording, kind, option values and labels, `fact_keys`, `valid_for_months`, `fact_fingerprint`, and the current answer (`status`, values, `answered_at`, `valid_until`, `valid`, `reason`). Since OT-ONEOFF-01 PR C: `other_answers` | 120 |
| `POST /api/policy/answers` | Strict body: `product_id`, `channel`, `question_id`, `question_version`, `answer` (option values), `evidence_package_sha256`, `fact_fingerprint` | 201: `id`, `supersedes`, the values, `valid_until`, and the database's `answered_at`, `valid` and `reason` (null when the read-back fails) | 120 |
| `POST /api/policy/answers/revoke` | Strict body: `product_id`, `question_id` | 201: the revocation's `id` and the answer it `supersedes` | 120, shared with answers |
| `GET /api/policy/authorisations` | None | 200: `satisfies_requirements: false`, and every record of the shop's chains, each with `current`, `superseded_by` and its `status` now | 60 |
| `POST /api/policy/authorisations` | Strict body: `channel`, `record`, `supersedes` (optional record ID) | 201: `id`, `supersedes`, `state`, `status`, `satisfies_requirement: false` | 30 |
| `POST /api/policy/authorisations/revoke` | Strict body: `id` | 201: as above, with `state: "revoked"` | 30, shared with records |

Request bodies are at most 64 KiB of JSON.

**Refusals:**

| Status | Codes |
|---|---|
| 400 | `invalid_request`, `policy_channel_unknown`, `policy_answer_invalid`, `policy_authorisation_invalid` |
| 401, 429 | From the shared authentication and rate limit, before any policy work |
| 404 | `product_not_found`, `policy_question_not_found`, `policy_answer_not_found`, `policy_authorisation_not_found` |
| 409 | `shop_not_connected`, `policy_channel_not_assessed`, `policy_evidence_package_missing`, `policy_evidence_inconsistent`, `policy_evidence_changed`, `policy_question_not_applicable`, `policy_question_version_invalid`, `policy_answer_already_revoked`, `policy_authorisation_mismatch`, `policy_authorisation_already_superseded`, `policy_authorisation_already_revoked`, `policy_authorisation_scope_product_missing` |
| 422 | `policy_authorisation_verified_not_accepted_v1` |
| 503 | `policy_ruleset_missing`, `policy_ruleset_invalid`, `policy_unavailable` |

Messages are client-safe. A validation refusal names the field at fault, and nothing internal is returned. Logs carry operational events only, never what the merchant typed.

#### Security boundaries

1. **Identity from the session.** The route calls `requireUser()`. The workspace is `currentWorkspaceFor(userId)`, whose `current_workspace_for_actor` returns only the user's own workspaces: the cookie only chooses among them.
   - The workspace must be active, with a connected shop. Otherwise the route returns 409 `shop_not_connected`.
   - A lookup failure returns 503 `policy_unavailable`.
2. **Nothing from the browser is authority.** Bodies are strict, and no field names a workspace, shop, owner or actor. `workspace_id`, `shop_id`, `shop_key`, `owner` or `actor_id` in a body is a 400, and the questions endpoint refuses any other query parameter.
3. **Ownership checked twice.**
   - The module reads the shop bound to the actor's own active workspace (`owner_clerk_user_id`, `status = 'active'`, the unreleased binding).
   - Each function checks it again: `workspace_access_denied` is reported as `product_not_found` or `shop_not_connected`.
   - Another shop's product, answer or record looks unknown.
4. **No privileged access in routes.** The service-role client stays in `repository.ts` and `extension.ts`, which are server-only. The boundary test asserts the following:
   - exactly the five routes and the helper import `src/modules/policy/`, and only through `@/modules/policy/owner`;
   - no file outside the module references `assessProductPolicy`;
   - every route calls `await ownerSession(`, and the helper calls `requireUser()` and `currentWorkspaceFor`;
   - no route uses the Supabase client, `.rpc(` or `.from(`;
   - no policy file other than `repository.ts` and `extension.ts` uses the client, the tables or the functions.

   This replaces 6.5-4's "no route imports the module" boundary.
5. **Append-only.** service_role cannot insert, update or delete answer or authorisation rows directly (DB test). Only the functions append.

#### Answers

- **Which questions.** Only those the channel's active ruleset asks about this product: the questions of each requirement its category resolves to. Nothing is asked about a flagged bundle or a combined-listing parent, and `not_asked` gives the reason (`bundle_contents_unverifiable`, `combined_listing_composition_unverifiable`). No bundle question exists.
  **Amended by OT-ONEOFF-01 PR C (approval RA-6, 2026-12-21; AC15):** questions are actionable only. The endpoint computes the current decision with `decide()` from the inputs an assessment would read, and records nothing. Questions are asked only while that decision is withhold and every reason is `unresolved` or `restricted`, and then only those of the areas whose outcome is `unresolved` (`engine.unresolvedAreaQuestions`). Otherwise `questions` is empty and `not_asked` says why: `not_withheld`, the reasons no answer can change (`prohibited`, `not_covered`, `requirement_outstanding`, `policy_ruleset_stale`), or `unresolved_without_questions`. An answer to any other question is refused with 409 `policy_question_not_actionable`, and nothing is written. Revocation is always allowed, and `other_answers` lists the current answers to questions not asked now, so they stay visible and revocable.
- **Structured values only.** An answer is a list of the question's option values (`wellFormedAnswer`: one for a single choice, and `none` alone). No free text is accepted, so free text never determines an outcome.
- **What each answer binds:**
  - the stable `question_id` and its `question_version`, which must equal the active ruleset's (else `policy_question_version_invalid`);
  - the question's declared `fact_keys`;
  - the SHA-256 fact fingerprint, computed on the server over those keys and never taken from the request;
  - the stored package's SHA-256;
  - the authenticated actor (`answered_by`) and the database's `answered_at`.

  The request repeats the package SHA-256 and the fingerprint the owner was shown. If either is no longer current, the answer is refused (409 `policy_evidence_changed`) and the owner reloads.
- **Truncated text.** Every v1 question declares the description excerpt together with its truncation flag and the product's Shopify `updated_at`. The module refuses to record an answer to any question whose keys include the description without both companions (`policy_ruleset_invalid`). Variant facts carry their own `updated_at` in their keys, and v1 declares no metafield fact keys.
- **Validity: 12 months (P16), from the question's `valid_for_months`.** `answered_at` is the database's clock, and 6.5-4's `answers.ts` drops an answer whose `valid_until` exceeds `answered_at` plus the question's months. So `valid_until` is counted from the earliest moment within a 5-minute skew window, including the UTC midnight inside it, because calendar months are not monotonic across a day boundary.
  - The answer is valid for 12 months, less at most 5 minutes.
  - A database clock outside the window fails closed: the answer is reported invalid and asked again.
  - The DB test checks that `valid_until` is within `answered_at + 12 months`, and later than that bound less one day.
- **When an answer stops counting:** its facts change (fingerprint), its version is retired, it expires, it is revoked, or it is superseded. This is 6.5-4's `answers.ts`, unchanged, and the questions response reports each current answer's `valid` and `reason`.
- **Append-only.** Answering again supersedes the question's head (the function serialises it with an advisory lock). Revoking appends a revocation, and a second revocation is `policy_answer_already_revoked`. The DB test shows the chain, answer → answer → revocation, with the first row unchanged.

#### Authorisation records (P13)

- **No path to `verified`.** `verified` is refused first, whatever else is sent (422), by the module and by `policy_record_authorisation`. The table's `no_verified_v1` check refuses it even for the table's owner (DB test). The V1 database restriction is unchanged, no document is accepted as proof, and nothing is checked with Meta or any issuer.
- **An attestation never satisfies a requirement.** Responses carry `satisfies_requirement(s): false`. The record's status (`attested`, `missing`, `revoked`, `expired`) is reported only. The engine and decision procedure are unchanged: in the DB test, the CBD product stays withheld while its requirement moves from `required` to `attested` to `revoked`.
- **States.** The owner records `attested` or `missing`, and revokes through the revoke endpoint only.
- **Typed scope, checked against the channel's active ruleset:**
  - `requirement_type` must be a template of its `external_authorisation` constraints, and `holder_type` must be the one that template attaches to. For v1:

    | Template | Holder type |
    |---|---|
    | `external_product_approval` | `product` |
    | `meta_authorisation_and_certification` | `advertiser_entity` |
    | `meta_authorisation` | `meta_ad_account` |
    | `meta_written_permission_and_regulatory_licence` | `advertiser_entity` |
    | `meta_written_permission` | `meta_business` |
    | `meta_siep_authorisation` | `advertiser_entity` |

  - **Holder types** are the specification's enum. `campaign` is reserved, and no v1 requirement attaches to it. `holder_reference` is the merchant's own string, with no claim of verification. A `product` holder must be one of the shop's product IDs (checked by the function).
  - **Activity scope** uses the table's activity pattern.
  - **Product scope** holds the shop's product IDs (checked by the function) or nodes of the pinned taxonomy (checked by the module).
  - **Jurisdictions** use the ISO 3166 pattern.
  - **Campaign scope** must be absent or null.
  - **Attested records** need an issuer, a holder reference, a reference and a `valid_until` that has not passed. `valid_until` must be after `valid_from`, and the size limits are the table's.
- **Lifecycle, append-only.**
  - A record may supersede a standing record of the same requirement (else `policy_authorisation_mismatch`, or `already_superseded`).
  - A revocation supersedes the record and keeps its requirement, holder, issuer, reference, scope and dates.
  - The list returns every chain in full.
- **Limitation.** If a product the record names, in its scope or as its holder, has left the store, the function refuses the revocation (`policy_product_not_found`, reported as `policy_authorisation_scope_product_missing`, 409). The function checks only the new row's products, so the following still works:
  - a record whose product scope names the product can be superseded by a corrected record that does not;
  - a record whose product holder has left can be replaced only by naming another of the shop's products.

  The impact is on display only, because no record satisfies anything. Changing this needs a function change, which is a migration and outside Task 6.5-5.

#### Dependencies kept open

- **E1, A1 and A2 are unchanged.** Answers bind the latest stored Task 4 package, and 6.5-4's fail-closed reads apply as they are: a missing package is `policy_evidence_package_missing`, and a package that disagrees with the mirror is `policy_evidence_inconsistent`, with no rebuild. A product that has never been briefed has no questions until A1's package persistence exists (see "A1 and A2").
- **Not in Task 6.5-5:**
  - A1 and A2;
  - E1 package persistence or rebuild;
  - stale precedence;
  - Phase 6 Task 6 and the validator;
  - ruleset activation, G2, sampling, labelling and coverage;
  - metaobject type ingestion or schema changes;
  - UI, dashboards, counters and notifications;
  - new channels;
  - Phase 4 and 5 changes.

#### Verification

- **Unit tests.** `npx vitest run src/modules/policy src/app/api/policy src/platform/boundaries.test.ts` gave 14 files and 285 tests passed:
  - `owner.test.ts`, 33;
  - `routes.test.ts`, 5;
  - `boundaries.test.ts`, 38.

  After the last lint fix, `npx vitest run src/platform/boundaries.test.ts src/app/api/policy/routes.test.ts` gave 2 files and 43 tests passed.
- **What the tests cover:**
  - ownership and cross-shop isolation, in the module, the routes and the functions;
  - malformed payloads and browser-supplied identity fields;
  - invalid question versions and fingerprint invalidation;
  - expiry, including the skew and the leap day;
  - revocation and supersession;
  - typed scope validation;
  - the prohibition of `verified`;
  - the fail-closed ruleset and package states;
  - the assessment key changing with each answer and record.
- **DB tests** on a throwaway local Postgres 17 (`127.0.0.1:55433`), built from the baseline through 0068 (`provision.mjs --baseline-only`, then `migrate.mjs up`):
  - `owner.db.test.ts`, 5 tests, through the real functions;
  - `service.db.test.ts`, 10 tests, because the repository and service exports changed.
- **Types, lint, diff and build:**
  - `npx tsc --noEmit -p .`, `npx eslint` on the changed files and `git diff --check` are clean;
  - `pnpm build` with CI's placeholder environment built the five dynamic `/api/policy/*` routes.
- **Skipped:**
  - `supabase/tests/policy.db.test.mjs` and `commerce.db.test.mjs`: no SQL, function or migration changed, and `owner.db.test.ts` exercises the three functions;
  - the full unit and DB suites, which CI Verify and Database run on the final head;
  - AI evaluations and live tests: no prompt, model or external integration changed.
- **No staging database operation.**

### Task 6.5-6: operator command, staging census and sample, coverage report; G2 held (no migration)

Authorised on 2026-12-15, together with the PR #103 merge. In brief:

- **Built.** The rule owner's operator command for the five ruleset lifecycle functions. The read-only staging census and seeded sample. The blind review, reconciliation and acceptance files and their checks. The sample measurement.
- **Staging has no eligible product.** The census found 2 covered products on the two shops and no stored Task 4 evidence package, so the draw selected 0 of 150 products.
- **The corpus passes P15.** No human review was possible, and P22 stays open.
- **G2 is held.** Nothing is registered, approved or activated, and no lock exists.

The numbers are in [the coverage report](phase-6.5-coverage-report.md).

#### Module layout

| File | Role |
|---|---|
| `scripts/ops/policy/staging.ts` | The one database target, and how the commands reach it: target refusal, the verified-TLS session pooler, the database's identity check, and the read-only or the `policy_operator` transaction (`service_role` before PR 1). |
| `scripts/ops/policy/operator-core.ts` | The operator command's rules, pure: the command allowlist, the authority record and its signatures, who may act, preconditions, the single planned call, the corpus gate, the operator's execution challenge, the lock and the grants. |
| `scripts/ops/policy/authority.ts` | The trust root and the OpenSSH signature checks (PR #104 remediation). |
| `scripts/ops/policy/checkout.ts` | The `--execute` checkout guard (PR #104 remediation). |
| `scripts/ops/policy/ruleset.ts` | The command: git reads of the record, its signatures, the trust root and the reviewed file, read-only database reads, the plan, and `--execute`. |
| `scripts/ops/policy/sample-core.ts` | The sample's rules, pure: pools, the seeded draw, review files, label, reconciliation and acceptance checks, measurement and the sample gate. |
| `scripts/ops/policy/sample-report.ts` | The committed sample report, the reviewers' label attestations, and the report's independent validation at activation (PR #104 remediation). |
| `scripts/ops/policy/sample.ts` | `census`, `draw`, `attest`, `measure`, `sign-report` and `report`. |
| `scripts/ops/policy/test-kit.ts` | Test-only: throwaway keys and a synthetic sample, for the tests beside it. |
| `src/modules/policy/engine.ts` | Adds `categoryCoverage`, a category's coverage and engaged areas from the map alone; `evaluatePolicy` is unchanged. |
| `src/modules/policy/corpus/harness.ts` | Exports `classify`, which the sample measurement reuses; no logic change. |
| `architecture/policy-approvals/README.md` | The authority record, the signatures, the trust root and its provisioning. |
| `architecture/policy-approvals/trusted-signers.json` | The trust root: no key yet, so every operation is refused. |
| `architecture/phase-6.5-coverage-report.md` | The coverage and limitations report. |

`.gitignore` adds `/evals/policy/.local/`. `vitest.config.ts` and `vitest.db.config.mjs` run `scripts/ops/policy/**/*.test.ts` in Verify and `*.db.test.ts` in Database.

#### The operator command

Run from a checkout: `node node_modules/.pnpm/node_modules/tsx/dist/cli.mjs --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/ruleset.ts <command> …`. (`pnpm exec tsx` is not found in a clean clone, because `tsx` is not a direct dependency.)

| Command | What it does |
|---|---|
| `status` | Read-only: the rulesets, their reviews, and who may execute the five functions |
| `lock` | Read-only: prints `rulesets/activated.json` for the active rulesets, validated by the service's `prepareLock`; writes nothing |
| `verify` | Read-only: resolves a channel through the assessment service's own `resolveRuleset` (database row, committed lock and committed file) |
| `register`, `approve`, `activate`, `retire`, `review` | Plans one call; makes it only with `--execute` |

**Target.** Credentials come only from the env file the operator names. The operator names the expected project, which must be staging. Every reference in the database and Supabase URLs must be staging, and the production reference is refused by name. The connection uses the session pooler, with TLS verified against the pinned roots. Before any work, the database must identify itself: exactly the two test shops, with 0067, 0068 and, since PR 1, 0069 applied. Nothing prints a credential.

**Who may act (the rule owner and the approval reference).** A database credential only proves that the caller can reach the database. So every operation needs an authority record and the rule owner's signatures, as the PR #104 remediation made them (see [the README](policy-approvals/README.md) and "PR #104 remediation" below):

- **Where it lives.** A JSON file under `architecture/policy-approvals/`, merged into `origin/staging` and still there unchanged on the tip. A merge makes it visible; it authorises nothing.
- **How it is named.** As `<path>@<commit>`, which the database records as the approval reference.
- **The author and rule owner.** It names them exactly as the reviewed file's `approval` block does (`author_is_approver: false`).
- **The rule owner's signature.** An OpenSSH signature over the record's exact bytes, verified under the trust root's `rule_owner` key for that person.
- **The operator.** At `--execute`, the operator signs an execution challenge with the rule owner's key. `--actor` must name the rule owner, but only states intent, and `--confirm` must repeat the content SHA-256.

**Checked before any call:**

- the arguments, against a per-command allowlist;
- the record's schema, its merge, and its operation, channel, version, path, commit and hash;
- the reviewed file at the ruleset commit: merged, the same hash, channel and version, and canonical text that hashes to it;
- self-approval, including a respelled name;
- the row's state for the transition, and its hash, commit, path, author and approver.

Each operation adds its own conditions:

- **Approval** needs the corpus gate (P15), computed entirely at the ruleset commit.
- **Activation** needs the G2 sign-off:
  - the nine gates;
  - the second reviewer, who is the trust root's P22 person and neither the rule owner nor the author;
  - the limitations statement and its hash;
  - G1 approved by the reviewed file's approver, with no unreviewed coverage area;
  - the committed coverage report and sample report, each matching its hash, with the sample report validated from its counts and both reviewers' signatures, and its derived gate passed;
  - the corpus gate, with no corpus over-restriction or excess constraint (the command cannot verify their acceptance);
  - fresh sources.
- **A review** needs a reviewer who is not the approver, the source reviewer's co-signature, and every source once.

`--execute` needs `--signing-key`, a checkout that is exactly `HEAD` (untracked files included; hardened in PR 1), and `HEAD` exactly `origin/staging`, which must equal the remote's `staging` branch now and the tip the authority was read at. The operator signs the execution challenge, the signature is verified, and the command makes the one fixed statement, as `policy_operator` (`service_role` before PR 1), after the identity check, with the checkout and, since PR 1, the grants checked again inside that transaction. A database refusal is reported by its policy code (raised exceptions only), and anything else by SQLSTATE.

**The database keeps its own checks.** 0067 and 0068 are unchanged, and the DB test bypasses the command to show that each check still refuses:

- hash recomputation (`policy_ruleset_hash_mismatch`);
- self-approval;
- approver and commit match;
- transitions;
- `policy_ruleset_not_reviewable`;
- review self-approval and sources;
- `policy_ruleset_stale`;
- immutable content and no deletion;
- EXECUTE for `policy_operator` only since 0069 (for `service_role` only before it). `service_role`, `authenticated` and `anon` get SQLSTATE 42501.

**Never reachable from the application** (`boundaries.test.ts`):

- no file under `src/` imports `scripts/ops`;
- outside migrations and database tests, only `operator-core.ts` names the five functions;
- each operation is one fixed statement, executed only through `withOperatorRole` (`withServiceRole` before PR 1) after the identity check;
- only `--execute` writes;
- the authority is checked before any connection, and the operator authenticated before `withOperatorRole`, with the checkout and the grants checked again inside it (PR #104 remediation, PR 1).

There is no UI, route, page or job. Subagents may not run `scripts/ops` (the guard hook).

**Read-only on staging, 2026-12-15:**

- `status`: no ruleset registered, and the grants are as 0068 sets them: `service_role` may execute the five functions, `anon` and `authenticated` may not, with no grant problem;
- `verify --channel meta`: `missing`;
- `lock`: `activated: []`.

No operation was planned or executed against staging.

#### The staging census and sample

**What is assessed.**
- The draft ruleset is evaluated in memory, for corpus evaluation, as the corpus is. It is not registered.
- A product is assessed only with its own latest stored Task 4 package and a policy evidence extension, built in memory from the mirror, that describes the same product sync. Nothing is rebuilt or invented; E1 stays deferred to A1.
- No owner answers or authorisation records exist on staging (checked), so a product that needs one withholds as `unresolved`.
- The census and draw run in one read-only transaction (`transaction_read_only = on` is asserted) and write nothing to staging.

**The pools** (spec "Staging sample"):
- **A:** a positive decision in a category whose map path engages exactly one high-risk area: tobacco, weapons, drugs, health and wellness, alcohol or hazardous goods. At least 5 per area.
- **B:** other `allow_with_constraints`, at least 5 per primary restricted area.
- **C:** other `allow`, one per vertical, largest first.
- **D:** withheld, in proportion to the primary reason, excluding `not_covered` and the stale step.
- **Order and seed.** A, B, C and D fill in that order; spare slots pass to A, B, C, D; there is one recorded seed. No product is in two pools or selected twice.

**Result.** 2 covered products on staging, 0 assessed (no stored package), 0 eligible in every pool. The draw used seed `p656-2026-12-15-s1` (run `p656-20261215T094734Z`), selected 0 and wrote nothing.

#### Blind review, reconciliation and acceptance (tooling; not used)

- **The draw's files.** `draw` writes three files, only inside `evals/policy/.local/<run>/` and only after `git check-ignore` confirms the path, each with mode 600, never overwriting:
  - `sample.json`, with the engine's results, for measurement only;
  - `review-rule_owner.json`;
  - `review-second_reviewer.json`.
- **What a review file holds.** The product's facts and the ruleset's reference: areas, constraint rules, questions. It has no engine result, pool, group or other reviewer's label, and each reviewer gets their own seeded order. Each label records:
  - the expected decision and primary reason;
  - the expected constraint rules;
  - the reasoning;
  - whether it is ambiguous, with a note.
- **What `measure` requires.**
  - Two completed reviews, by two different reviewers, covering exactly the sample, every label complete, each attested with its reviewer's own key before the reconciliation exists (PR #104 remediation).
  - Disagreements go to a reconciliation file. The command writes the template only after both reviews are complete. Both reviewers' names must match their reviews; each original label stays unchanged beside the reconciled one; every item needs a note.
  - Every over-restriction and excess constraint needs the rule owner's explanation and decision.
  - Nothing is resolved silently, and only an aggregate report leaves the local folder: `omnitarget.policy.sample-report.v2` since the PR #104 remediation, signed by both reviewers.

No review file was written, because the sample was empty.

#### Data handling

- `/evals/policy/.local/` is ignored by git. This was verified with `git check-ignore` before any staging read.
- The folder is empty at closure: no sample, review or label file was created.
- The scratch census check ran outside the repository and has been deleted.
- Only aggregates are committed (the coverage report).
- No regression arose, so no synthetic corpus case was added.

#### Thresholds and G2

- **Corpus (P15):** passed. 682 cases, 0 unsafe, 0% over-restriction overall and in every area, 0% excess, 105 of 105 correctly constrained.
- **Sample:** not measurable, with 0 sampled. No unsafe rate, over-restriction, excess, disagreement or statistical bound can be reported.
- **G2:** gates 1, 3, 4, 5 and 8 are unmet and gate 6 is only partly met; see the coverage report, section 7. G2 is held at the pre-activation state: there is no partial activation, no registration and no lock.

#### What G2 needs from the owner

- **Products the sample can draw.** One of these, each needing its own authorisation:
  1. **A bounded, categorised dev-store sample on omni-dev, with brief generation for those products.** Generating briefs stores Task 4 packages. This was the owner's stated preference on 2026-12-08. It needs Shopify writes to the dev store, and model calls and credits under the Phase 6 Task 2 billing restriction.
  2. **A1 (package persistence before the brief gate).** It removes the need to generate briefs, but still needs categorised products.
  3. **A specification amendment (P15, P26)** to activate V1 on corpus evidence alone and measure staging later. This changes what G2 means.

  Recommended: option 1, with or without option 2.
- **In every case:**
  - the trust root provisioned with the rule owner's and the P22 second reviewer's keys (see the README's "Provisioning the trust root");
  - the rule owner's and the second reviewer's (P22) blind reviews;
  - reconciliation and acceptance;
  - the signed limitations statement;
  - the authority records, each signed with the rule owner's key and merged through a PR before the command runs.

#### Interpretations and decisions for review

1. **Pool A.** "A vertical the ruleset maps to exactly one high-risk area" is read as the product's category path engaging exactly one of the six areas through the map: a rule, a requirement or a grey zone, not a plain exclusion.
   - It is category-only. Product evidence (a bundle, a weak signal) can raise more areas in the assessment without moving a product into A.
   - A category engaging two or more high-risk areas goes to B, C or D. Apparel engages four.
2. **Pool B's "primary restricted area"** is the first restricted area in the ruleset's area order.
3. **Reviewers label the state at sampling time**, with no owner answers: where V1 needs an answer, the expected outcome is withhold `unresolved`.
4. **Every operation needs a record signed by the rule owner, not only activation and freshness review.** Registration, approval and retirement need one too. Approval also needs the corpus gate.
5. **The lock is committed by a PR after activation.** Between activation and that merge, the service refuses the active ruleset (fail closed).
   - That PR also changes `committedGovernance`, which still uses `NO_ACTIVATED_RULESETS`, to import the committed `rulesets/activated.json`.
   - Done on 2026-12-26 for v3 (see "Activation and runtime wiring").
   - This task does not make that change: a build cannot import a lock file that does not exist yet, and committing an empty lock would contradict the 6.5-1 tests, which treat its absence as "nothing activated".
6. **The rule owner's identity** is the name the reviewed file's `approval.approver` gives ("product owner"). As first delivered, the command only compared that name with `--actor` and the record, and could not authenticate a person. **Superseded by the PR #104 remediation:** the rule owner is now authenticated by signature, under the key the trust root assigns to that name.

#### Verification

As first delivered (`ecd8a12`). The remediation's verification is under "PR #104 remediation".

- **Unit tests:**
  - `pnpm exec vitest run scripts/ops/policy/`: 3 files, 45 tests passed (`operator-core.test.ts` 20, `sample-core.test.ts` 16, `staging.test.ts` 9);
  - `pnpm exec vitest run src/modules/policy`: 12 files, 244 passed, because `engine.ts` and `harness.ts` changed. This includes `engine.test.ts` (32), which checks `categoryCoverage` against `evaluatePolicy` on every corpus case;
  - `pnpm exec vitest run src/platform/boundaries.test.ts`: 41 passed.
- **DB test** on a throwaway local Postgres 17 (`127.0.0.1:55434`), built with `provision.mjs --baseline-only` and then `migrate.mjs up` through 0068: `ruleset.db.test.ts`, 4 passed. It covers the full lifecycle through the planned calls, the lock and `resolveRuleset` reaching `ready`, the database's own refusals and the grants.
- **Types and lint:** `npx tsc --noEmit -p .` and `pnpm exec eslint` on the changed files are clean.
- **Staging (read-only only):** `sample.ts census`, `sample.ts draw`, and `ruleset.ts status`, `verify` and `lock`. Every refused target (`--expect-ref` naming production) was refused before connecting. No staging write.
- **Skipped:**
  - the full unit and DB suites, which CI Verify and Database run on the final head;
  - `service.db.test.ts` and `owner.db.test.ts`: the service, repository and owner modules did not change;
  - `pnpm build`: no route, page or Next.js configuration changed; CI runs it;
  - AI evaluations and live tests: no prompt, model or external integration changed.

#### PR #104 remediation: operator authority and G2 evidence

The independent review of PR #104 found four gaps, remediated on the same branch. The mechanism is described in full in [the policy-approvals README](policy-approvals/README.md).

| Finding | What was wrong | What it is now |
|---|---|---|
| **A. Authority** | The record carried the rule owner's name in `signed_by`, and the operator supplied a name with `--actor`. Neither authenticated anyone. | **Record v2** (`omnitarget.policy.ruleset-authority.v2`): `signed_by` is gone, and the record has an `expires_at` at most 30 days after `signed_at`.<br><br>**The rule owner's signature.** An OpenSSH signature over the record's exact committed bytes, in `<record>.sig`, verified under the key the trust root assigns to the named rule owner.<br><br>**The trust root**, `architecture/policy-approvals/trusted-signers.json`, is read from the `origin/staging` tip. The record must still be there unchanged.<br><br>**The operator** signs an execution challenge with the rule owner's key at `--execute`. The challenge binds the call, the record and its SHA-256, the ruleset, the staging head, the database, the time and a fresh nonce.<br><br>**What is not authority:** a merge, a GitHub approval, a name or the credential. |
| **B. G2 evidence** | Activation accepted a sample report whose `gate.passed` was `true`, with only its ruleset hash and reconciliation counts checked. | **Report v2** (`omnitarget.policy.sample-report.v2`): aggregate counts only, signed by both reviewers.<br><br>**The validator** (`sample-report.ts`) recomputes, rather than reads:<br>- the selection, from the eligible counts;<br>- every measure, rate, denominator and bound, from the cells;<br>- every pool's, group's and vertical's results, from the same cross-tab, matched key for key (PR #104 follow-up, below);<br>- the count withheld for another reason, from the cross-tab's primary-reason flag, exactly (PR #104 final remediation, below);<br>- the reconciliation and acceptance accounting;<br>- the gate.<br><br>A report whose gate disagrees with its counts is refused. An empty sample, an empty pool D, or no reviewed positive product fails. |
| **C. P22** | The second reviewer was a name in the record. | **The second reviewer** is the trust root's one `p22_second_reviewer`. Each reviewer attests their own completed blind review with their own key before any reconciliation exists, bound to the run, seed, ruleset, population digest, sample record and their review file's digest. Both sign the final report body.<br><br>**Separation.** The rule owner may hold no other role, so one key cannot sign both reviews. |
| **D. Checkout guard** | `--execute` needed only a clean tracked tree and `HEAD` on `origin/staging`. | **The guard** (`checkout.ts`) needs:<br>- no modified, staged or untracked path;<br>- `HEAD` exactly `origin/staging`;<br>- `origin/staging` equal to the remote branch now (`git ls-remote`);<br>- `HEAD` equal to the tip the authority and trust root were read at.<br><br>**The recheck.** It is checked again inside the `service_role` transaction, against the head the operator signed, immediately before the one call. A failure rolls back. |

**Related weaknesses found by the audit, and fixed within this scope:**

- **G1 and the coverage inventory** are derived from the reviewed file (G1 approved by its approver, and no unreviewed area), not taken from the record's boolean.
- **P22** is derived from the trust root.
- **Corpus over-restriction and excess constraints.** Each needs the rule owner's explained acceptance, and the command cannot verify that. So activation is refused while the corpus has any. It has none today.
- **Files are compared as committed.** The command reads files from git as exact bytes, refusing invalid UTF-8, so the bytes verified are the bytes signed.
- **Evidence paths** refuse `..` and hidden segments.
- **The measurement** refuses a product sampled twice, and an engine decision that its pool cannot hold.

**Unchanged:**

- the staging-only target, verified TLS and the database identity check before `service_role`;
- one fixed statement per operation, with rollback on any failure;
- every database check (0067 and 0068 are untouched);
- the gitignored local folder and its deletion;
- P15 and P26;
- the Meta V1 policy content.

**Outstanding owner action.** The trust root lists no key, so every operation is refused (fail closed). The owner must provision:

- the rule owner's key;
- the P22 second reviewer's key;
- source reviewers' keys, when a freshness review is due.

Each person generates their own key. The owner confirms each fingerprint directly with its holder, and merges the entries through a PR (README, "Provisioning the trust root"). Protecting `architecture/policy-approvals/**` and `scripts/ops/policy/**` with a code owner's required review is recommended, and is the owner's to configure.

**What this does not prevent:**

- the holder of the `service_role` credential calling the functions directly, where only the database's checks apply;
- anyone who can merge into `staging` changing the trust root or the verifier;
- a compromised operator machine.

**Verification:**

- **Unit tests:** `pnpm exec vitest run scripts/ops/policy/ src/platform/boundaries.test.ts`: 7 files, 131 tests passed. By file:
  - `authority.test.ts` 7 and `checkout.test.ts` 6 (both new);
  - `operator-core.test.ts` 34;
  - `sample-core.test.ts` 17;
  - `sample-report.test.ts` 16 (new);
  - `staging.test.ts` 9;
  - `boundaries.test.ts` 42.

  Every signature in these tests is real (`ssh-keygen`), made with throwaway keys generated for the run. The checkout tests use temporary git repositories.
- **DB test** on a throwaway local Postgres 17 (`127.0.0.1:55434`), built with `provision.mjs --baseline-only` and `migrate.mjs up` through 0068, then removed: `ruleset.db.test.ts`, 4 passed. It runs the full lifecycle with signed records and a signed, validated sample report.
- **Types, lint and whitespace:** `npx tsc --noEmit -p .`, `pnpm exec eslint` on the changed files, and `git diff --check` are clean.
- **Skipped:**
  - the full unit and DB suites, which CI runs;
  - `src/modules/policy`: unchanged;
  - `pnpm build`: no route, page or configuration changed;
  - AI evaluations: no prompt or model change.
- **Not touched:** staging (no read and no write), Shopify, model calls, migrations and deployments.
- **Not done:** registration, approval, activation, retirement, review and the lock.

**G2 is not complete.** It stays held.

#### PR #104 follow-up: group and vertical results verifiable

**The gap.** The review of the remediation at `419e87f` found that the report's cells were aggregated by pool. So `by_group` and `by_vertical` were checked only for their sample counts and grand totals. A signed report could move an outcome from one group or vertical to another, keep every total, and still validate.

**What it is now** (schema unchanged, `omnitarget.policy.sample-report.v2`: no v2 report has ever been produced):

- **One cross-tab.** `measurement.cells` holds one cell per pool × group × vertical × expected decision × engine decision × outcome, with a count. A cell names no product, review or label.
- **Derived, not read.** `measuresFromCells` derives, from the cells alone:
  - every pool's, `<pool>:<group>`'s and vertical's sample size, unsafe, over-restriction and excess-constraint counts;
  - the four measures;
  - every rate, denominator and 3/n bound.

  It counts by outcome class, apart from `measureSample`'s count product by product. A test asserts the two agree on four synthetic samples.
- **Matched exactly.** `by_pool`, `by_group` and `by_vertical` must equal the derived results key for key. A missing, extra or different key is refused; matching grand totals are not enough.
- **Bound to the selection.** Each selected group's cells must count exactly the products selected for it.
- **Well-formed.** The cells must be unique and in their one order. A cell must:
  - name a selected group (in pool C, its own vertical);
  - be a possible outcome;
  - hold an engine decision its pool can hold.
- **Unchanged:** the thresholds, the selection checks, reconciliation, acceptance, attestations and signatures. A reviewer's signature never substitutes for consistent counts.

**What a reviewer reads before signing.** `sample.ts sign-report --run <folder> --role <role>` validates the measured body with every check but the two report signatures (`validateReportBody`). It refuses one that fails. It prints:

- the whole aggregate report: every pool, group and vertical, the cross-tab, the measures with rates, denominators, thresholds and bounds, reconciliation, acceptance and the gate derived by the validator;
- the body's SHA-256;
- the role, person and trusted key fingerprints that are to sign.

The reviewer signs only by repeating that SHA-256 as `--confirm`. The command signs the same body that `report` later validates, and refuses a `report-body.json` that differs from the one recomputed from the local files. The display holds aggregate counts only: no product fact, review ID or label.

**The adversarial tests.** Each test alters a synthetic report and re-signs it with both throwaway reviewer keys, so both signatures verify. Each asserts that the refusal names the breakdown, that no signature or attestation problem is reported, and that the derived gate fails. The tests:

- move pool D's over-restriction between its groups, in the published results or in the cells;
- redistribute an unsafe result across groups, and across pools;
- redistribute an excess constraint across verticals, in the published results or in the cells;
- change group and vertical sample sizes with the overall size unchanged, including a consistent rewrite of everything but the cells;
- duplicate, omit, merge, misplace or reorder cells with the grand total unchanged.

**Verification:**

- `pnpm exec vitest run scripts/ops/policy/sample-report.test.ts scripts/ops/policy/sample-core.test.ts`: 41 passed (`sample-report.test.ts` 24, 8 of them new; `sample-core.test.ts` 17).
- `pnpm exec vitest run scripts/ops/policy/operator-core.test.ts`: 34 passed. Activation validates sample reports.
- `npx tsc --noEmit -p .`, `pnpm exec eslint` on the changed files, and `git diff --check` are clean.
- **Not run locally:** `ruleset.db.test.ts`. It needs migrations on a throwaway database, which this follow-up excluded; CI's Database job runs it.

No staging access, migration, Shopify write, model call, key, trust-root entry, ruleset operation or lock. G2 stays held.

#### PR #104 final remediation: withheld for another reason derived

**The gap.** The review of `5622e27` found that `withheld_for_another_reason` was not derivable from the cells. `measureSample` counts correctly withheld products whose reviewers' primary reason differs from the engine's (`expected_primary_reason !== engine.primary_reason`). But the cells did not record that, so the validator checked only that the count did not exceed the correctly withheld total. A signed report could publish another count within that bound and still validate.

**What it is now:**

- **One more dimension.** Each cell carries `primary_reason_mismatch`, a strict boolean.
  - It is `true` only for a correctly withheld product whose reviewers gave another primary reason than the engine's, and `false` for every other product. That includes an over-restriction or a false clearance, whose reasons also differ.
  - `measureSample` computes the predicate once, for both the cell and its own count, so there is one definition.
  - The cell holds neither reason. Correct withholds occur only in pool D, so only pool D cells can be flagged.
- **Derived and matched exactly.** `measuresFromCells` counts the flagged correctly withheld cells, apart from `measureSample`'s count product by product. The published count must equal it exactly; the upper bound is gone. A test asserts the two calculations agree on seven synthetic samples, three of them with mismatches.
- **Well-formed.** The schema refuses a missing flag or one that is not `true` or `false`, so a cell in the `5622e27` format is refused, not read as unflagged. The validator refuses a flag on any other outcome. The flag is the cross-tab's seventh key, last in its order, unflagged first, so a duplicated or reordered cell is refused.
- **Unchanged:** every threshold and G2 criterion, the rates, denominators and 3/n bounds, the pool, group and vertical results, reconciliation, acceptance, signatures and the empty trust root.

**What a reviewer reads before signing.** `sample.ts sign-report` shows:

- the count withheld for another reason, out of the correctly withheld products, by pool D group (on the synthetic test sample: "3 of the 19 correctly withheld (reported; D:prohibited 1 of 7, D:unresolved 2 of 12)");
- each flagged cross-tab line, marked "(for another primary reason)";
- how many cells, groups and verticals hold one product, and how many hold two to four.

It still signs only the body it validated and displayed, by its SHA-256, and refuses a body that publishes another count.

**The adversarial tests.** Each test alters the synthetic report and re-signs it with both throwaway reviewer keys.

- **Only the published count changed.** It was set to values the old upper bound accepted: 0, 1, the true count ±1 and the bound itself (19), on a sample with 0 mismatches and on one with 3. Each is refused with exactly one problem, "withheld for another reason is X; its cells give Y", and no signature or attestation problem.
- **A flag on an over-restriction, a correct clearance or an excess constraint** is refused, including when the published count is raised to match.
- **A missing flag, or one given as `"true"`, `"false"`, `1`, `0` or `null`,** is refused, as is a body whose cells all lack it.
- **A duplicated, folded, invented, deleted or reordered flagged cell** is refused with the grand total unchanged. The folded and invented cases are each refused by the count alone, with every pool, group and vertical total unchanged.
- **Reconciliation:** a flagged product added in a new vertical, moved to another vertical, to the other pool D group, or to pool C is refused by the selection and the pool, group and vertical totals.

**Mutation check.** Each new check was disabled in turn, then restored:

- restoring the old upper bound fails 4 tests;
- dropping the flag check fails 1;
- counting any flagged cell fails 1;
- accepting any flag value fails 1.

**Small counts.** Recorded for owner review in [the policy-approvals README](policy-approvals/README.md#small-counts-what-a-committed-report-can-still-disclose):

- The repository is public, and activation reads the report from git.
- A cell of one discloses that product's reviewed outcome, and now whether its correct withhold was for another reason, to anyone who can link it to a product.
- P26's one-per-vertical pool C makes such cells likely.
- No suppression, rounding or noise keeps every figure exactly derivable, so none is applied.
- No real sample may be drawn or report committed until the owner decides.

**Schema version.** The report stays `omnitarget.policy.sample-report.v2`:

- the schema exists only on this unmerged branch; it is not on `staging` or `main`, and no report file was ever committed in any ref;
- no local run exists;
- the trust root is empty, so no attestation or report signature could ever have verified;
- a body in the `5622e27` format is refused by the strict schema, never misread.

**Verification:**

- `pnpm exec vitest run scripts/ops/policy/sample-report.test.ts scripts/ops/policy/sample-core.test.ts`: 49 passed (`sample-report.test.ts` 31, 7 of them new; `sample-core.test.ts` 18, 1 new).
- `pnpm exec vitest run scripts/ops/policy/operator-core.test.ts`: 34 passed. Activation validates sample reports.
- `npx tsc --noEmit -p .`, `pnpm exec eslint` on the changed files, and `git diff --check` are clean.
- **Not run locally:** `ruleset.db.test.ts`. It needs migrations on a throwaway database, and CI's Database job runs it.

No staging access, database write, migration, Shopify write, model call, real sample, key, trust-root entry, ruleset operation or lock. G2 stays held.

### Task 6.5-6 close-out, PR 1: the `policy_operator` role (migration 0069; decision D1)

The owner approved D1 on 2026-12-16 and authorised this implementation. D1 covers the Permissions and FR26 amendment below, the rollback rules and the TLS path for 0069. Not authorised:
- applying 0069 to staging;
- merging this PR;
- PR 2;
- any ruleset operation;
- signer provisioning;
- G2.

**Why (B-1).** 0068 granted the five ruleset lifecycle functions to `service_role`, the application's runtime role. Every deployed process holding the service-role key could register, approve, activate and retire rulesets and record freshness reviews through the REST API, outside the operator command and its authority checks. A related weakness (B-2): the `--execute` checkout guard trusted `git status`, which local settings can make look clean.

#### The amendment to the specification (D1)

P15, P21, P22, P25 and P26 are untouched.

| Specification location | Revision 3.2 text | Amended text (D1) |
|---|---|---|
| Database and module architecture | "Every write goes through a security-definer function that only the service role can execute." | "Every write goes through a security-definer function. The service role alone executes the runtime functions. The policy operator role alone executes the five ruleset lifecycle functions." |
| Permissions › Functions | "Every write is a security-definer function owned by the migration role, with search_path set to public, pg_temp. EXECUTE is revoked from public, anon and authenticated and granted only to the service role." | "Every write is a security-definer function owned by the migration role, with search_path set to public, pg_temp. EXECUTE is revoked from PUBLIC, anon and authenticated. The runtime functions are granted only to the service role. The five ruleset lifecycle functions (`policy_register_ruleset`, `policy_approve_ruleset`, `policy_activate_ruleset`, `policy_retire_ruleset`, `policy_record_ruleset_review`) are also revoked from the service role, and granted only to `policy_operator`. That role cannot log in and holds no table privilege. Only the migration role can assume it, by an explicit SET ROLE and without inheriting it. No API role (authenticator, anon, authenticated, service_role) is, or can become, a member." |
| Permissions › Activation and freshness review | "These run only from an operator command used by the rule owner, never from an app route. They record the approver and approval reference, and refuse self-approval or a hash mismatch." | "These run only from the operator command used by the rule owner, never from an app route, and only as `policy_operator` inside the command's verified transaction. The application's service-role credential is refused them by permission. They record the approver and approval reference, and refuse self-approval or a hash mismatch. The migration role's credential, which owns the functions, is held only by database administrators and never configured in the application runtime." |
| FR26 acceptance criterion | "Cross-workspace attempts fail on both shops. Only the service role executes functions or reads tables" | "Cross-workspace attempts fail on both shops. Only the service role executes the runtime functions and reads tables. Only `policy_operator` executes the five lifecycle functions, and the service role is refused them by permission." |

#### Migration 0069

`supabase/migrations/0069_policy_operator_role.sql`, with `0069_policy_operator_role.down.sql`. 0067 and 0068 are applied to staging and are not edited. The 0069 header corrects 0067's comment "operator only: no application role may call them".

- **The role.** `policy_operator` is NOLOGIN and NOINHERIT, with no other attribute. It is created, or validated if it already exists. An existing role with unexpected attributes, a membership, a member other than `postgres`, or owned objects stops the migration.
- **Membership.** `grant policy_operator to postgres with inherit false, set true`. On the Supabase model, PostgreSQL 17 also gives `postgres` an automatic ADMIN membership, without SET or INHERIT, because a non-superuser created the role.
- **Grants.** USAGE on `public`. The five functions are revoked from PUBLIC, `anon`, `authenticated` and `service_role`, and EXECUTE is granted to `policy_operator`.
- **Unchanged.** The functions stay owned by `postgres` and SECURITY DEFINER, with their bodies unchanged. The runtime functions keep `service_role`, the freshness read `policy_ruleset_oldest_source_review` included. The internal helpers stay unexecutable by every application role.
- **Self-check.** The migration fails, and so rolls back, unless all of the following hold:
  - each function is security-definer, owned by `postgres` and executable by `policy_operator`;
  - no API role can execute it: `service_role`, `anon`, `authenticated`, and `authenticator` where it exists;
  - its ACL, read with the default ACL when none is stored, holds exactly one entry besides the owner's: `policy_operator`'s EXECUTE without grant option. PUBLIC, any other grantee, any other privilege, a grant option or a missing entry stops it;
  - `policy_operator`'s privilege on `public` is USAGE without grant option, and nothing more;
  - `policy_operator` has no effective CREATE on `public` (`has_schema_privilege`). This catches CREATE held by PUBLIC, which the direct ACL check above can't see;
  - `service_role` keeps the freshness read;
  - `postgres` is the only member, with SET and without INHERIT, and `policy_operator` is a member of nothing;
  - no API role can become it;
  - its only privileges (`pg_shdepend`) are USAGE on `public` and EXECUTE on the five.
- **Residual.** As their owner, `postgres` can still execute or re-grant the five functions. That is the database administrator's boundary.

**Permissions after 0069** (EXECUTE):

| Functions | `policy_operator` | `service_role` | `anon` | `authenticated` | `authenticator` | `PUBLIC` |
|---|---|---|---|---|---|---|
| Runtime (six, the freshness read included) | no | yes | no | no | no | no |
| Operator: the five lifecycle functions | **yes (0069)** | **no (since 0069)** | no | no | no | no |
| Internal (four) and the two trigger functions | no | no | no | no | no | no |

No API role can switch to `policy_operator`, and `policy_operator` reads no table.

#### The operator command

- **`staging.ts`.** `withServiceRole` is replaced by `withOperatorRole`. It runs the identity check, then `set local role policy_operator`, then confirms `current_user` before any work. The switch is SET LOCAL, so it ends with the transaction. `REQUIRED_MIGRATIONS` adds `0069_policy_operator_role`, so the command refuses a database without it.
- **Grant verification** (`operator-core.ts` `grantProblems`, `ruleset.ts` `readGrants`). The exact matrix:
  - `policy_operator` executes each of the five;
  - `service_role`, `anon`, `authenticated`, and `authenticator` where it exists, execute none and can't become `policy_operator`. A SET-only membership counts;
  - each function's ACL, read with the default ACL when none is stored, names no one but its owner and `policy_operator`, with EXECUTE only and no grant option. PUBLIC counts as a grantee;
  - a missing row is a problem, never a pass.

  `operate` checks the grants in the read-only transaction, so wrong grants mean nothing is planned and the operator signs nothing. It checks them again inside the `policy_operator` transaction, with the checkout, immediately before the call. `status` reports the same matrix.
- **The checkout guard** (`checkout.ts`):
  - **C1.** Every git call overrides `core.fsmonitor`, `core.untrackedCache`, `core.checkStat`, `core.trustctime` and `core.ignoreStat`, and runs with `GIT_OPTIONAL_LOCKS=0`, so it never writes the index.
  - **C2.** Every `git ls-files -v` tag must be `H`. Assume-unchanged, skip-worktree and unmerged entries are refused.
  - **C3.** The index entries must be exactly `HEAD`'s tree. Every file in the tree must be a regular file with mode 100644 or 100755: not a symlink, a submodule or a file reached through a symlinked directory. Its bytes, hashed as a git blob in Node, must equal the tree's object, and its executable bit must match.
  - **C4.** `git ls-files --others`, with only `HEAD`'s root `.gitignore` as rules (copied to a private temporary file), must list nothing. `HEAD` may hold no other `.gitignore`.
  - **C5.** The existing checks stay: status clean, and `HEAD` equal to `origin/staging`, equal to the remote tip. The in-transaction check re-runs C2 to C5.

  A working checkout with local tool output hidden by `.git/info/exclude` is refused, so the operator should use a dedicated clean clone.

#### Rolling back reopens B-1

The down script grants the five functions back to `service_role` and drops the role. While it is in force, B-1 is open again, and the operator command fails closed. Rolling back needs:
- the owner's written authorisation, with the reason and a time limit;
- a forward fix, preferred where one can be made in time;
- G2 held, with no ruleset operation during the window;
- the owner's explicit acceptance once any ruleset is active;
- the read-only checks before and after it;
- the re-apply authorised together with it.

These rules are in `supabase/migrations/README.md` ("0069 and the policy operator role"), and the release checklist refers to them. A DB test runs the down script in a transaction it undoes and shows `service_role` reaching a lifecycle function's own checks again.

#### Verification (local; CI runs on the pull request)

- **Unit tests:** `pnpm exec vitest run scripts/ops/policy/checkout.test.ts scripts/ops/policy/staging.test.ts scripts/ops/policy/operator-core.test.ts src/platform/boundaries.test.ts`.
  - The checkout tests build real throwaway repositories for the nine tampering cases:
    1. assume-unchanged;
    2. skip-worktree;
    3. a lying fsmonitor;
    4. a same-size edit with its timestamp restored;
    5. a file hidden by `.git/info/exclude`;
    6. a global excludes file;
    7. a self-ignoring untracked `.gitignore`;
    8. a symlinked tracked file;
    9. a staged `update-index --cacheinfo` change.
  - In cases 1 to 7 and in the committed-symlink variant of case 8, plain `git status` shows nothing, and the guard refuses. A clean checkout passes, and the guard never writes `.git/index`.
- **The CI model.** A disposable `postgres:17`: `provision.mjs --baseline-only`, then `migrate.mjs up` through 0069, then the targeted DB files `policy.db.test.mjs`, `ruleset.db.test.ts`, `owner.db.test.ts`, `service.db.test.ts` and `commerce.db.test.mjs`.
  - They cover the grant matrix, the 42501 refusals, the refused role switches, an emulated `authenticator` switching to `service_role`, the runtime read, the rollback and the tracked verification SQL.
  - With 0069 rolled back, 25 of these 59 tests fail, so they depend on it.
  - **A pre-existing `policy_operator` with one privilege too many** (added after the independent review of PR #106). The test starts from the state before 0069 in a transaction it undoes: the down script, and no ledger row. It creates the role with the expected attributes. Then, in three cases, it gives the role EXECUTE WITH GRANT OPTION on `policy_retire_ruleset`, or CREATE on schema `public`, or nothing of its own while PUBLIC is given CREATE on `public`. It then applies 0069 as `migrate.mjs` does: the file and its ledger row in one transaction. 0069 must abort with the matching refusal, and everything 0069 changes or checks must be as it was:
    - the role, its attributes, its privileges and its memberships;
    - the five ACLs and `service_role`'s EXECUTE on them;
    - schema `public`'s ACL, with the role's direct entries and PUBLIC's;
    - the role's effective CREATE on `public`;
    - the ledger.

    Each case fails against a migration without its check: the first two against 0069 as first reviewed, and the PUBLIC case against `dd8435f`, whose direct ACL check alone let it through.
  - The round trip of `down --only 0069` then `up --only 0069` restores exactly `{postgres=X, service_role=X}`, then 0069's grants again.
- **The Supabase model.** Supabase Postgres 17.11, built as non-superuser `postgres`:
  - the verification SQL passes all 49 checks, `authenticator` included;
  - as `supabase_admin`, `authenticator` → `service_role` is refused all five functions, and neither can switch to `policy_operator`;
  - `postgres` reaches a function's own checks as `policy_operator`, and `policy_operator` reads no table or helper;
  - rollback and re-apply are clean;
  - a pre-existing `policy_operator` with `service_role` as a member, and an extra grantee on a function, each stop the migration, which rolls back;
  - through the real runner, as `postgres`: a pre-existing `policy_operator` holding EXECUTE WITH GRANT OPTION on `policy_retire_ruleset`, or CREATE on `public`, or nothing of its own while PUBLIC holds CREATE on `public`, stops `migrate.mjs up --only 0069`. Everything 0069 changes or checks is as before, the ledger's latest entry stays 0068, and after the test role and grant are removed 0069 applies and passes all 49 checks. The same run passes on the CI model.
- **Open before the staging application, verified by it (2026-12-16):** these behave on staging (PostgreSQL 17.6, through its session pooler) as on the Supabase model:
  - `postgres` has CREATEROLE;
  - PostgreSQL 17 adds its automatic ADMIN membership;
  - `SET LOCAL ROLE policy_operator` works through the pooler;
  - the pinned roots verify the pooler host the apply used.
- **Still not verified:** the direct host `db.<ref>.supabase.co`. It resolves only to IPv6 and is unreachable from the operator's machine, so TLS to it has never been exercised.
- **Deferred (operational hardening, Phase 8 backlog; not part of PR 1).** `scripts/ops/assert-rls-lockdown.mjs` check 5 expects `service_role` to execute every function in `public`. It already fails at 0068 on the internal helpers, which are revoked from `service_role` by design. Since 0069 it also lists the five lifecycle functions. The script is unchanged here. Its review is deferred, and until then, read check 5's failures against the documented exceptions.

#### Staging application of 0069 (2026-12-16)

Under the owner's standing staging authorisation of 2026-12-16 (see the approval record). PR #106 was not yet merged then (it was merged later that day, as `328e50d`), and no ruleset operation ran.

- **Target, verified before each operation:**
  - the local configuration names only the staging project `eraycbxedmufsdvhtrvk`, never the production reference;
  - its database URL is the direct host `db.eraycbxedmufsdvhtrvk.supabase.co`, which resolves only to IPv6 and is unreachable from the operator's machine, so no connection was made there;
  - every connection, the migration's included, used the same project's session pooler `aws-0-eu-west-1.pooler.supabase.com:5432` as pooler user `postgres.eraycbxedmufsdvhtrvk`, as 0067, 0068 and the operator command do. TLS was verified against the pinned roots through the runner's own `migrationClientConfig`;
  - inside each read-only transaction, the database held exactly the two authorised staging test shops.
- **Staging branch:** `staging` was `5385c12` before and after. The migration came from PR #106's reviewed head `237d13d` (migration blob `e41d780`).
- **Before, read-only:** every precondition held:
  - 68 applied, latest `0068_policy_corrections`; `0069_policy_operator_role` the only pending migration;
  - no `policy_operator` role;
  - each of the five functions had exactly `postgres=X/postgres service_role=X/postgres`, owned by `postgres`, SECURITY DEFINER with `search_path=public, pg_temp`;
  - PUBLIC had USAGE but no CREATE on `public`;
  - `postgres` had CREATEROLE and no superuser;
  - no API role was a superuser or had CREATEROLE, and no role was a member of `postgres`;
  - all five policy tables were empty.
- **Applied:** `node supabase/migrate.mjs up --only 0069`, the runner unchanged, given the pooler URI in its environment. The runner's own guidance recommends that URI form. Output: `0069_policy_operator_role ... done`, exit 0. The migration's in-transaction self-check passed.
- **After:** 69 applied, latest `0069_policy_operator_role`, recorded exactly once, nothing pending.
- **Checked read-only:**
  - the tracked verification SQL passed all 49 checks, `authenticator` included;
  - `policy_operator` is NOLOGIN and NOINHERIT. Its only member is `postgres`: SET without INHERIT, plus PostgreSQL 17's automatic ADMIN membership without SET or INHERIT. No API role can become it;
  - each of the five functions now has exactly `postgres=X/postgres policy_operator=X/postgres`, with bodies (by MD5), owner, SECURITY DEFINER and `search_path` unchanged;
  - `service_role`, `anon`, `authenticated`, `authenticator` and PUBLIC can execute none of the five, and `service_role` keeps exactly the six runtime functions;
  - on `public`, the only new entry is `policy_operator=U`, and neither PUBLIC nor `policy_operator` has effective CREATE;
  - the role's only privileges are USAGE on `public` and EXECUTE on the five functions;
  - default privileges, event triggers, every other membership, every other policy function's ACL and body, and the policy tables (all empty) are unchanged.
- **The role switch on staging:** in a read-only transaction, `SET LOCAL ROLE policy_operator` gave `current_user = policy_operator`, and reading the ledger as it was refused (42501). The next transaction ran as `postgres` again.
- **The operator command:** `ruleset.ts status` (read-only) from the PR head reported the staging identity with last migration 0069, no rulesets, and an empty `grantProblems` over all 25 grant rows. The trust root still has no signers.
- **Not run on staging:** the down script, any write outside the migration, the DB tests (they perform lifecycle calls), and any lifecycle function call, refused or not.

### Task 6.5-6 close-out, PR 2: the private sample evidence (no migration; decisions D2 to D4)

Under the owner's G2 close-out authorisation of 2026-12-16. This PR builds and tests the tooling only. It provisions nothing, draws no sample, writes to no store or bucket, holds no credential and changes no threshold, quota, design, gate or validator.

**Why.** The full sample report holds reviewer names, work timestamps, signatures and small counts, and this repository is public. So the report is never committed (D2): it is encrypted on the operator's machine and archived in a private R2 bucket. Only its exact public summary is committed, inside the signed activation record (D4).

| File | What it is |
|---|---|
| `scripts/ops/policy/evidence-envelope.ts` | Client-side envelope encryption (D3): a fresh 256-bit data key and IV per report, AES-256-GCM with the whole header authenticated, and the data key wrapped per recipient with age. Recipients come from the reviewed `architecture/policy-approvals/evidence-recipients.json`, which lists nobody yet, so everything fails closed. A recipient is never an SSH key, so signing and encryption keys stay separate. No identity is read by the code. |
| `scripts/ops/policy/evidence-store.ts` | The archive protocol (design section 3): write journal, create-only writes with the SDK's retries off, reconciliation by write ID, verification after decryption, the lock probe, receipts; `fetch` and `close`. Explicit credential loading from the operator's own env file, never the process environment. A local `--store-dir` stand-in for tests. |
| `scripts/ops/policy/evidence-acceptance.ts` | Stage C's live acceptance checks, run by the owner (412, 409, 403, deletion, bucket configuration, other buckets, other credentials). |
| `scripts/ops/policy/sample-summary.ts` | The exact public summary, `omnitarget.policy.sample-summary.v1` (D4): only from a report that validates, every figure recomputed from the cross-tab, never a report rate copied. |
| `scripts/ops/policy/operator-core.ts`, `ruleset.ts` | Authority record v3. Activation reads the private report's verified local copy (`--sample-report`, inside `evals/policy/.local/`, mode 0600) and checks it against the record. |
| `scripts/ops/policy/sample.ts` | No report content on the console. The report is written to `sample-report.json`, and the subcommands `summary`, `limitations`, `recipients-check`, `recipient-proof`, `archive`, `fetch`, `close`, `evidence-acceptance` and `evidence-probe` are added. |
| `architecture/policy-approvals/README.md`, `scripts/ops/runbooks/policy-evidence.md` | Custody, encryption, recipients, personal data, the archive flow, retention and the key-loss risks; Stage C provisioning and acceptance for the owner. |
| `scripts/ops/policy/sample-report.ts`, `sample-core.ts`, `authority.ts` | Comments, and the reviewers' report view, now say the report is private rather than committed. No logic changes. |

**Authority record v3.** The activation record's `evidence` holds:
- the coverage report, as before;
- the private report's `schema`, the canonical plaintext's `sha256` and `size`, and its `archive` (`store` `r2`, `bucket`, `key` = `sample-reports/<sha256>.envelope.json`, and the envelope's schema, SHA-256 and size);
- `sample_summary`.

Activation refuses:
- a local file whose bytes are not the signed SHA-256 and size;
- a file that is not canonical;
- a report that does not validate in full or whose derived gate fails;
- a summary that differs in anything, compared as canonical JSON.

v2 records are refused. No record of either version exists.

**The archive, in short.**
- An upload that returned success is not evidence. Every success is downloaded, decrypted with the operator's own identity, and checked against the plaintext SHA-256 and size, the canonical form and the full validation.
- A 404 never settles an uncertain write.
- The lock must refuse an overwrite of the identical bytes with `ObjectLockedByBucketPolicy` before a receipt is written.
- `close` re-verifies and re-probes before it removes the run's local files.

**The public summary.** The identity and design constants, then overall, pool-level, cross-pool and statistical figures, exactly the D4 inventory. Never a group, vertical or cell figure, an identifier, the seed, a reviewer's name or time, an attestation or a signature. A report rate the validator accepts within 1e-12 does not reach it: rates are `count/n` and bounds `3/n`, recomputed. `sample.ts limitations` names, without counts, the covered areas and taxonomy verticals with no eligible product, for the signed limitations statement.

**Tests and checks** (all offline; no credential, store, bucket or staging write):

| Check | Result |
|---|---|
| `pnpm exec vitest run scripts/ops/policy src/platform/boundaries.test.ts`: 11 files, the new `evidence-store` (the T1 to T33 failure matrix against a fake R2 and the local store, and the R2 client's own classification and single request per attempt), `evidence-envelope` (with age itself where installed; it is not in CI, where those cases skip), `evidence-acceptance` and `sample-summary` included | 249 passed |
| `TEST_DATABASE_URL=<throwaway local postgres:17, baseline then migrate up> pnpm exec vitest run --config vitest.db.config.mjs scripts/ops/policy/ruleset.db.test.ts`: the lifecycle through activation with a v3 record and the private report's bytes | 5 passed |
| `pnpm exec tsc --noEmit -p scripts/ops/policy/tsconfig.json` | clean |
| `pnpm exec eslint` on every changed file | clean |

**Still open, each gated or the owner's:**
- **Stage C:** Cloudflare provisioning and live acceptance (the runbook).
- **The recipients and trust-root pull requests:** public keys only, each confirmed with its holder.
- **The recovery decision:** spare identities.
- **D7:** confirming that the nominated P22 reviewer is a different individual from the rule owner.
- **Stage D:** the development-store population.
- **The sample, the reviews and the AI pre-review.**
- **The real archive.**
- **The final activation approval.**

### Task 6.5-6 close-out, G2 method amendment G2-AM-1: the fixed cohort (owner and rule owner, 2026-12-22; no migration)

**Method version:** `omnitarget.g2.method.v2-fixed-cohort`. It applies to the G2 sample only. Version 1 is the method as approved in Revision 3.2 and D8 and built in PR #104: a seeded draw over the products that have a stored Task 4 package.

**The amendment, as approved:**

> For the 150 specifically approved products in `omni-dev`, where a stored Task 4 evidence package does not exist, the G2 sample tool may build the package in memory from the existing staging evidence source and freeze it privately. The approved sample population is exactly those 150 products. Existing stored packages must be reused without modification. This G2-only procedure does not use merchant capture.

**What it amends, and only for this sample.** The earlier decisions stay on record as they were made:

| Decision | Before | Under G2-AM-1 |
|---|---|---|
| D8 (2026-12-16) | A development-store sample with generated briefs, and the paid model calls they need | 4 products keep the packages their briefs stored. The other 146 get a package built in memory. No brief, model call or credit |
| Task 6.5-6, the sample's evidence | Stored packages only; nothing is rebuilt | A stored package is reused byte for byte. A missing one is built by Task 4's own builder from Task 4's own evidence source |
| OT-ONEOFF-01 revision 2, section 2.10 | Capture is for the merchant flow only, never for G2 | Unchanged. The withdrawn D13 stays withdrawn: `capture.ts` and migration 0070 are not used by G2, and `boundaries.test.ts` refuses either in `scripts/ops` |

**Not amended:** the ruleset, the engine, the extension, the pools, quotas, order and spare slots, the seed's role, the P15 thresholds, the blind reviews and P22, reconciliation, acceptance, the report's schema and validator, the archive, and every gate after the sample.

**The cohort** is the approved catalogue file, named by the SHA-256 recorded on 2026-12-16 before the owner imported it. The operator gives that hash (`--expect-cohort-sha256`); the command never derives one. The file names products by URL handle, because Shopify assigned their IDs at the import. Each of the 150 handles must be exactly one product of the approved shop, and its title, vendor, type, tags, category, description, options, variants and status must still be the file's.

**The command** is `sample.ts freeze` (`scripts/ops/policy/sample-freeze.ts`; what it shares with `draw` is in `sample-governance.ts`):

- It reads staging in the one read-only transaction and writes only the private run folder.
- **A built package** has economics and assessment recorded as `not_recorded`, never as zeros, and names no prompt or model routing. Its `captured_at` is the latest time recorded in its own inputs, not the time of the run, so unchanged inputs give the same package and SHA-256.
- **All or nothing.** A missing, duplicated, unexpected, changed, truncated, inconsistent, unassessed or excluded product refuses the whole freeze. So does a selection that is not exactly the 150. No product is dropped or substituted. The reasons go to a private file.
- **The write is atomic:** a temporary folder, every file read back, the whole run re-derived from its files (`verifyFrozenRun`), then one rename. `sample.ts verify-freeze` repeats that check offline at any time.
- **The console** gets counts, digests and the folder: never a pool, a decision, the seed or a product.
- `sample.json` keeps its schema and adds `fixed_cohort` (method, cohort hash, shop, origins, versions, provenance, zero spend). `evidence.json` holds every package and extension. `freeze-report.json` holds the pool sizes, the redistribution and what the sample can't measure.

**A measure with no member is `not measurable`,** never zero and never passed. The readable report says so, and the signed limitations statement must disclose the empty pools, what follows from them, the redistribution and the nature of the cohort (`sample.ts limitations` writes the text privately). The pools are not named here, because the reviewers may read this file before they finish.

**What the results mean.** The cohort is a predefined, synthetic catalogue, not a random sample. Its results do not represent real merchants. The report's `3/n` bounds are arithmetic on this cohort's counts and must not be quoted as an estimate of real merchants' error rates.

#### G2 method amendment G2-AM-2: the sample reviews are not signed (owner, 2026-12-22; no migration)

The owner decided that the reviewer identifier is enough to tell the two reviews apart, and that the reviewers need no signing key. It supersedes, for the sample reviews only, the PR #104 remediation that authenticated each review and the report body by signature.

- **Removed:** `sample.ts attest` and `sign-report`, their two signature namespaces, and the trust root's part in the sample. The report is `omnitarget.policy.sample-report.v3`, without signatures. No v2 report was ever produced.
- **Kept:** blind files, two different reviewers, two different files, and complete answers. `sample.ts measure` records both finished files by SHA-256 before it compares them, and refuses one changed afterwards.
- **What it costs:** the evidence shows what each review says, not proof of who made it. The limitations statement must say so (`sample.ts limitations` reminds the operator).
- **Not changed:** the rule owner's signature on ruleset registration, approval and activation, and everything else in G2-AM-1. The frozen run is untouched. The instructions inside the two frozen review files still mention signing; the page tells the reviewers to skip that line.

#### The blind review page (`/g2/review`)

A page for the two reviewers to label the sample, in place of editing JSON by hand. It is a G2 tool, not a merchant screen, and not part of the frontend rebuild. Custody, the two links and the release plan are in `scripts/ops/runbooks/g2-review.md`. It has been on staging since 2026-12-22.

- **Who enters.** Anyone with the link: the page is public, with no login, by the owner's decision of 2026-12-22. `user_id` in the address picks one of two fixed reviewers (`src/modules/g2-review/reviewers.ts`), and anything else is a 404:

  | `user_id` | Reviewer | Role | Name in the finished file |
  |---|---|---|---|
  | `Michael` | The CEO, who is the product owner | `rule_owner` | `product owner`, the approver the ruleset names |
  | `Dante` | The independent second reviewer (P22) | `second_reviewer` | `Dante`, the name the sample tool expects |

- **What that does not prove.** The identifier is self-declared. The page neither authenticates a reviewer nor enforces isolation between the two, and nothing later does (G2-AM-2). A review done under another person's identifier is not that person's review.
- **The one public path** is `/g2/review`, which `src/proxy.ts` lets past Clerk. Every other route asks for a session as before.
- **What the server holds.** No product, answer or progress. There is no API route, server action or table. A reviewer's page names only their own assignment.
- **The file.** It reaches the reviewer privately, never from this page. The reviewer opens the blind file they were given. With its answers emptied, it must be byte for byte the file `freeze` wrote, by SHA-256, so a changed file or the other reviewer's is refused (`contract.ts`). That checks the file, not the person.
- **The answers.** Kept in the reviewer's own browser (IndexedDB, `store.ts`), in a separate record for each identifier, until they download them. The storage is not encrypted, so each reviewer uses their own device or browser profile. Finishing locks them; a correction is a new version beside the first.
- **The format.** Unchanged: `omnitarget.policy.sample-review.v1`. Application code may not import `scripts/ops`, so the page states the format again, and `scripts/ops/policy/review-interface.test.ts` holds the two together.
- **Leaks.** `boundaries.test.ts` refuses a request, log, telemetry call or address change in the page's browser code, and any mention of a pool, the seed or an engine result.

### Task 6.5-6 close-out, Meta ruleset v2 and G2 method amendment G2-AM-3 (owner and rule owner, 2026-12-24; no migration)

**Superseded on 2026-12-25 by the Meta-only baseline (ruleset v3), and dormant.** The file and its corpus stay as they are. G2-AM-3 has no next sample to apply to. The rest of this section is as written on 2026-12-24.

**State:** `rulesets/meta/v2.json` is a draft. `channels.json` has never named v2 (it names v3 since 2026-12-26), so no product decision reads it. It is not registered, approved in the lifecycle or activated.

**Why.** v1 asks its questions by category. Every garment is asked which species it is made of and what its design shows, whatever its listing says. The questions protect against a few products and are put to all of them.

**What v2 changes, as approved:**

| Item | Change | Amends |
|---|---|---|
| V2-1 | Materials (animal, plant, human, antique) are asked about only when there is a reason to ask. When the owner answers that a named fur or ostrich leather is not of a listed species, the answer clears it; v1 held it whatever the answer | P7 |
| V2-2 | Permanent-makeup pigments are 18+. Lash and brow growth treatments are always asked whether they are prescription products. Activewear and supplements with a weight or body-shape claim are asked about it. Named prescription or unsafe ingredients (`changes_from_v1` in the file) hold the product | none |
| V2-3 | The same "reason to ask" for designs, cannabinoids, erotic marketing, slimming, weapon function, permanent skin effects, protein, aerosols, batteries, and prescriptions for weight-loss products. Kitchen knives are culinary by category unless the listing suggests another use | P7, G1-15 |

Every rule keeps v1's outcome, limits, countries and sources. Medicine, live animals, alcohol-free drinks, swords, replica documents, money, housing and job questions are still always asked.

**A reason to ask** (`requirements_when_signalled` on a map entry, `ask_when` on a requirement; `engine.ts` `reasonToAsk`) is any of:

- the product has no description;
- its text has one of the requirement's own `ask_when` words, or a signal word for the area that the matched rule does not expect;
- one of the requirement's questions was answered before, even if that answer has expired, been revoked or no longer matches the product. So editing a listing never clears a product.

Otherwise the requirement is `does_not_apply` and its questions are not asked. An `ask_when` word never contradicts a clearance.

**What the P7 amendment accepts.** v1 read a listing's silence as unknown. v2 reads it as no reason to ask. A restricted material or design is missed when the listing does not mention it: a listing that is not in English, a detail only in the photo, or one after the first 600 characters of the description. Meta's own review is then the only check.

**Skin care (decision 3).** Ordinary skin care, tinted sunscreen and teeth whitening are not 18+: Meta exempts non-permanent cosmetics and dental products (`hw.exempt`, unchanged from v1). The next sample's reviewers are told so.

**G2-AM-3: owner answers in the sample.** For the next G2 sample, the system's questions are answered for each product before the comparison, and the reviewers label the final outcome given those answers. Before, the sample recorded no answers, so any product with an open question was withheld by design. It amends the sample method only: P15's thresholds, the blind reviews, P22 and every later gate stay.

- A change of ruleset needs a new sample in any case. It uses other products: v2 was written after the first sample's products had been seen.
- Not built yet: how the answers are recorded, who gives them, and the reviewers' new instructions. The first run's files are untouched.

**The v2 corpus** (`corpus/meta-v2`, 744 cases):

- v1's 682 cases, on listings that now have a plain description. The 22 that v1 held only for an unanswered question keep an empty description, so they are still asked.
- Those 22 again with the description, now not asked, and 40 cases for what v2 adds.
- One v1 label changed outright (`ani.not_derived:contradictory_evidence:01`, ostrich leather); the case is now real ivory, and ostrich leather is a new cleared case.

The corpus structure, harness, property and mutation tests run for both versions. `ruleset-v2.test.ts` holds v2 to the changes listed above.

**Before v2 can be used:** point `channels.json` and `service.ts` at it, the new sample, then registration, lifecycle approval and activation, each separately approved.

### Task 6.5-6 close-out, Meta-only baseline: ruleset v3 (owner, 2026-12-25; no migration)

**Decision (`META-ONLY-2026-12-25`).** Omnitarget's baseline follows Meta's Advertising Standards and published advertising requirements. It adds no prohibition of its own. This replaces P21, and P22's place in the close-out: the owner approved the policy direction and asked for no further external review, reviewer questionnaire, sample or policy-content approval. Omnitarget-specific hardening is a later phase.

**State.** `rulesets/meta/v3.json`, canonical SHA-256 `31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc`, is active in the staging database since 2026-12-26 and is the version `channels.json` names. The file keeps its `"status": "draft"`, which is part of the signed content; the lifecycle is recorded in the database. See "Activation and runtime wiring".

#### What each result means

The engine's existing results are used; none was renamed or added.

| Meta's position | Result (`decision`, `primary_reason`) | What the merchant is told |
|---|---|---|
| Names the product as one that can't be advertised | `withhold`, `prohibited` | Prohibited, with the rule and source |
| Allows it under targeting or copy conditions | `allow_with_constraints`, `restricted` | Conditionally eligible, with the conditions |
| Allows it with an authorisation, licence or campaign setting | `withhold`, `requirement_outstanding` | Pending, with what is needed. Not prohibited |
| Depends on a fact the listing doesn't give, or Meta's wording is unclear | `withhold`, `unresolved` | Needs information, with the questions. Not prohibited |
| No rule applies in the areas covered | `allow`, `clear` | No product-level blocker detected. Not Meta approval |
| Category not reviewed | `withhold`, `not_covered` | Not assessed. Not prohibited |

Other channels stay `not_assessed`. No message says that Meta has approved anything; `ruleset-v3.test.ts` checks that.

#### P21 reconciliation

| P21 | v1 rule removed | What Meta requires | v3 rules |
|---|---|---|---|
| 1. Financial and insurance | `fin.p21_disallowed` | Prohibits a short named list (for example payday loans). For the rest, separate conditions, each only where Meta states it: see "Financial products" below | `fin.prohibited_products` (prohibited); `fin.credit_cards_loans`, `fin.insurance`, `fin.investment`, `fin.other_services`, `fin.other_credit` (pending); `fin.scope_unclear` (unresolved); `fin.mention_only` (clears) |
| 2. Gambling | `gam.p21_disallowed` | Written permission for online gambling. None for retail prize promotions, free-to-play games, physical venues or a government's own lottery | `gam.withheld` (pending), `gam.no_authorisation_needed` (clears) |
| 3. Cryptocurrency | `cry.p21_non_trading_disallowed` | Written permission for trading and similar services. None for mining hardware, NFTs, storage-only wallets or education | `cry.trading_platform_withheld` (pending), `cry.no_permission_needed` (clears) |
| 4. Political and social issues | `siep.p21_disallowed` | An authorised advertiser and a disclaimer; not available in the EU | `siep.withheld` (pending, the EU excluded), `siep.product_sale` (clears) |
| 5. Housing | `hou.p21_disallowed` | A special ad category on the campaign | `sac.housing` (pending), `sac.housing_scope_unclear` (unresolved), `sac.housing_not_offered` (clears) |
| 6. Employment | `emp.p21_disallowed` | A special ad category on the campaign | `sac.employment` (pending), `sac.employment_not_offered` (clears) |

- Meta prohibits none of the six areas as a whole. So no P21 rule is kept, and nothing in v3 has the basis `v1_restriction`.
- `bod.human_hair_grey` (G1-1) is also removed. The Advertising Standards prohibit human body parts and don't mention hair; under the same words, Meta's Commerce Policies list wigs and hair extensions as allowed. `bod.human_hair_allowed` clears them.
- **The gaming-equipment exclusion (P21-2-EQUIPMENT) lapses with P21.** The result is the same for another reason: Meta's gambling policy doesn't mention physical equipment, so it is unmapped and not assessed (`EQUIPMENT-NOT-ASSESSED`).

#### Financial products (corrected 2026-12-26)

The first draft put 18+ on every financial product. Meta states it for three kinds only. The conditions are now separate, and each names the level it sits on.

| Condition | Level | Applies to | Where |
|---|---|---|---|
| 18+ | Targeting | Credit cards, loans and insurance | Everywhere |
| Identity verification | Advertiser | All financial products and services | Everywhere |
| Regulator's licence | Advertiser | All financial products and services | Where the regulator requires one |
| Verified brokerage or licensed adviser | Advertiser | Investments | Ads targeting the United States |
| Financial special ad category | Campaign | Credit | United States, Canada and the parts of Europe Meta lists |
| Financial special ad category | Campaign | Insurance, investments, banking, payments | United States |

- None of these prohibits a product. Only `fin.prohibited_products` does.
- **Left unresolved** (`REG-financial-scope`): whether buy-now-pay-later, lines of credit, long-term financing and debt relief are loans for the 18+ rule and the ban on loans of 90 days or less, and whether physical bullion sold as an investment is an investment product.
- **Not financial products:** tax and accounting help, loan education, gift cards and store rewards.

#### Audit for Omnitarget restrictions (2026-12-26)

Every rule was read again against Meta's live page. No Omnitarget restriction is left, and only the 11 rules where Meta names a product as prohibited prohibit it. What the audit changed:

- Dating is 18+, which Meta states and the draft had missed.
- The gambling special ad category is no longer asked for: no Meta page says when a campaign needs it. It is recorded as unresolved.
- Special ad categories, the United States investment condition and addiction-treatment certification say which countries they apply to (`applies_in`).
- Property valuation counts as housing, as on Meta's list. Maintenance, cleaning and similar property services stay unresolved (`REG-housing-scope`).

#### What else changed from v1

| Item | Change |
|---|---|
| V3-2 | A term Meta doesn't define holds a product only where Meta's words or examples reach it. Batteries, aerosols, skin repellents and household cleaners are not hazardous goods by category. A listing that mentions one, on clothing or in health and beauty, is asked for its hazard label |
| V3-3 | Questions once put to whole categories are asked only when the listing gives a reason |
| V3-4 | Meta conditions v1 missed: permanent-makeup pigment is 18+; lash and brow growth treatments are asked about prescription status; weight claims on activewear and supplements are 18+; named prescription and unsafe ingredients hold a product |
| V3-5 | A colour, scent or style word (champagne, rosewood, mink) no longer holds makeup; on other products the owner's answer settles it. A replica gun gets a question instead of a permanent hold |
| V3-6 | The result messages, as in the table above |
| V3-7, V3-8 | The corrections of 2026-12-26, above |

**Kept from v1:** every prohibition Meta states, every age and country limit, the authorisation requirements, and every category outside coverage as not assessed. Each rule carries Meta's page, section, exact words, the kind of requirement and the date it was checked, and is listed in [the source register](phase-6.5-meta-source-register.md).

**Limits that are the software's, not Meta's** (`kept_limits` in the file):

- India is excluded for alcohol. Meta allows it with ages that differ by state, and Omnitarget targets whole countries.
- Authorisations, licences and special ad categories can't be verified yet. Those products stay pending even when the merchant has them.
- Question words are English, only the first 600 characters of a description are read, and photos are not read. A restricted material or design that the listing doesn't mention is missed, and Meta's own review is then the only check.

#### Engine change

`ruleset.ts` and `engine.ts` accept one new list on a map entry, `requirements_on_signal`. Such a requirement is asked only when the listing has one of its words, or an unexpected signal word for its area, or when it was answered before. Unlike `requirements_when_signalled`, a missing description is not a reason. It is used where the category itself says the area doesn't apply: a coat is not a loan because its description is empty. Questions about materials, designs and other properties a garment can have are still asked when there is no description.

An authorisation or special ad category may also carry `applies_in`, the countries Meta limits it to. The engine passes it on with the outstanding requirement and decides nothing from it.

The loader refuses such a requirement without words to ask on, without an outcome for its area, or without anything else to settle the area. Area class `conditional` is new, for areas Meta allows under conditions. v1's and v2's results are unchanged, so `POLICY_ENGINE_VERSION` stays 1. Decisions stay deterministic: no model, generated copy or classification is an input.

#### Versions

| Version | Policy | State | SHA-256 |
|---|---|---|---|
| v1 | Meta's rules plus P21 | Draft; never registered; unchanged; no longer named by `channels.json` | `177f37a1…6144` |
| v2 | v1, asking fewer questions (V2-1 to V2-3) | Draft, dormant; unchanged | `4ab4b5ec…3c1f` |
| v3 | Meta's rules only | Active on staging since 2026-12-26; the version `channels.json` and the lock name | `31e3d366…2ddc` |
| v4 | Meta's rules as a restricted list: what is not on it passes | Draft; not named by `channels.json` | `6e4b71a4…cb0c` |

v3 is generated from v1, not from v2. It uses the engine feature merged with v2, and its word lists started from those written for v2. `ruleset-v3.test.ts` pins the v1 and v2 hashes.

#### Corpus

`corpus/meta-v3`: 862 synthetic cases in 17 files, labelled by hand by the author of the rules. Expected and actual results agree in every case: 263 allow, 118 with conditions, 481 withheld. It is a technical regression check, not an independent policy review. Cases that v1 held wrongly are included as synthetic equivalents, because this repository is public. The property and mutation tests run for all three versions. The results by area are in the coverage report.

#### The G2 sample

- **The original result stands, against v1.** Both reviews were completed, their disagreements were settled against Meta's text on the reviewers' instruction, and v1 did not meet P15's thresholds. The files are unchanged and private.
- **v3 was run on the same 150 frozen products** as a fixed-cohort comparison. It is not a new sample, not a G2 result and not a pass. The result for each product is private, and its figures were reported to the owner directly, because this repository is public.
- **What it shows.**
  - v3 withholds far fewer of these products than v1. Every one it withholds that the old labels would have cleared is waiting for an answer from the merchant; none is held by a prohibition.
  - A few results are more lenient than the old labels. Either Meta exempts that kind of product (ordinary, non-permanent cosmetics), or the same age limit already applies under another rule.
  - **Measured strictly against the old labels, v3 would not meet P15's thresholds either.** The open questions count as over-restriction and the more lenient results as unsafe.
- **What it doesn't show.**
  - The labels were given under v1's policy, so some differences are a change of policy and not an error.
  - v3 was written after these products had been seen.
  - No questions were answered in the comparison.
  - The cohort is synthetic and says nothing about real merchants' error rates.

#### Lifecycle without a reviewed sample (owner, 2026-12-26)

The owner ruled out another reviewer, sample or reconciliation, and asked for a proper path that doesn't need them. The operator command now takes two kinds of activation record.

| | Reviewed sample (unchanged; v1, v2 and any other ruleset) | Meta-only (`basis: meta_only_baseline`) |
|---|---|---|
| Content authority | The nine G2 gates | Owner decision `META-ONLY-2026-12-25`, which the ruleset file must record as decided by its approver |
| Second reviewer, sample report, reconciliation, acceptance | Required | Not asked for, and refused if given |
| Meta sources | In the reviewed file | Every rule must quote a listed Meta page, with its section and date. No Omnitarget decision may support a rule, and only a prohibition may prohibit |
| Documents | Coverage report | Source register and coverage report, committed with the record, describing exactly this file |
| Corpus, coverage inventory, freshness | Checked | Checked. The corpus is labelled a technical regression check |
| What the record says about review | Two named reviewers | `independent_policy_review: "none"` |

- **Unchanged for both:** the trust root, the rule owner's signature on each record, the signature at execution, author and approver being different people, the 30-day validity, and `policy_operator` as the only role that can make the call.
- **v1 and v2 can't use the new path.** They don't record the decision.
- **It is not a G2 pass.** The record has no field that could claim one.
- **A fault found on the way:** the command tested a ruleset's corpus against the registry at the same commit, which names v1. Approving v3 would always have failed. The corpus is now tested on a copy of the registry that names the ruleset being approved; the committed registry is not changed.

**Database.** No migration is needed. `policy_activate_ruleset` (0067) never asked for sample evidence: it checks the approved state, author and approver, the commit, the hash, freshness and the limitations statement, and 0069 lets only `policy_operator` call it. `ruleset.db.test.ts` takes a Meta-only ruleset through the whole lifecycle under those functions.

#### Activation and runtime wiring (2026-12-26; no migration)

These are two separate steps. Activation is a state in the database, which only the rule owner's signed command can make. The wiring is code. The service answers for Meta only when both agree.

**Activation: done, on staging only.** PR #117 merged v3 (`fa6e73f`), and PR #118 merged the owner's public key and three signed records (`e241f9a`). The product owner then ran the three commands from a clean clone:

| Operation | At (UTC) | Result |
|---|---|---|
| Register | 2026-12-26 09:50:33 | Database record ID 1, Meta v3, commit `fa6e73f7574a7f94d81ef1df96d690123bf3b225` |
| Approve | 2026-12-26 09:51:02 | Approver: product owner; reference `meta-v3-approve.json@e241f9a…` |
| Activate | 2026-12-26 09:51:29 | Active, SHA-256 `31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc`, limitations recorded |

The principal agent ran none of them. It read the state afterwards with the read-only `status` and `lock` commands: v3 is the only registered ruleset, and the grants on the five functions are exactly 0069's.

**What it doesn't mean.** The signatures are administrative. No independent policy review of v3 took place, and v3 has no G2 sample result; v1's failed sample stays on record against v1. Nothing here is Meta's approval.

**Runtime wiring: done, on staging.** Branch `phase6.5/runtime-v3-lock`, merged as `ab6faf4` (PR #119).

- `rulesets/activated.json` holds exactly what `ruleset.ts lock` printed from the database: v3's version, path, commit and SHA-256.
- `channels.json` names `meta/v3.json`, and its status is `active`. No other channel entry changed. The registry's hash is an input to every assessment key, so it changes; no earlier assessment for Meta exists that this could affect, because the service always refused the channel.
- `service.ts` loads the lock through `prepareLock`, and v3's file next to v1's. v1 stays readable but can't be selected.
- **The fail-closed checks did not change.** The database row, the registry, the lock, the commit and the file's content must all agree, and the sources must be fresh. A v1 row, another commit, an edited file or a wrong hash is refused as `policy_ruleset_invalid`.
- The finished G2 sample's tools (`sample-governance.ts`) read v1 through a copy of the registry that names it, as the tests for v1 and v2 do.
- **Checked before the merge:** `ruleset.ts verify --channel meta`, read-only, with this branch's files against staging's real row, prints `ready`.

**What the wiring opens: nothing.** The service can assess Meta under v3, but no route reaches it. Both API families that could are off by default (see "API exposure" below). Brief generation does not read policy results until PR #113.

**The close-out gate: met on 2026-12-26. Phase 6.5 is closed.**

| Condition | Evidence |
|---|---|
| The wiring is merged into `staging` | PR #119, on the owner's approval, at 11:12:40 UTC as `ab6faf4b4168ff6c0f39b29a6934ec7658f6b6a4` |
| CI on `staging` is green | Run `51939503718` on that commit: Verify (2,493 tests) and Database (535 tests) passed |
| The staging site is deployed | `dpl_7W7uwEn9Mw1qCUkxfof2GLVjaX3s`, ready and serving that commit. Production was not deployed |
| The runtime check answers `ready` | `ruleset.ts verify --channel meta`, read-only, from that commit against the staging database at migration 0069. The lock, the registry, the file, the commit and the active database record agree |

Closing the phase claims no more than this. v3 has no G2 sample result and no independent policy review, and v1's failed sample stays on record.

Turning on either API family, applying 0070 to 0072 and merging PR #113 are separate decisions. They were not part of this gate, and closing the phase authorises none of them.

**Freshness.** The sources are due for review on 2027-02-05, and their hard limit is 2027-03-07. After it the service refuses the channel until the oldest sources (Shopify's and the Graph API changelog, read 2026-12-07) are read again. A freshness review of an active ruleset still needs a second person's signature (`source_reviewer`); a new version with sources read again does not.

#### API exposure: both families stay off (owner, 2026-12-26)

Runtime readiness is not API exposure. The runtime being able to use v3 does not mean a merchant should be able to reach it, so the owner deferred both API families. Each has its own server-side flag (`src/lib/api/feature-gate.ts`), and neither flag opens the other family.

| Family | Flag | Endpoints |
|---|---|---|
| Owner policy | `POLICY_OWNER_API_ENABLED` | `GET /api/policy/questions`, `POST /api/policy/answers`, `POST /api/policy/answers/revoke`, `GET` and `POST /api/policy/authorisations`, `POST /api/policy/authorisations/revoke`, `POST /api/policy/eligibility` (added 2026-12-27) |
| Meta recommendation | `META_RECOMMENDATION_ENABLED` | `POST /api/meta/recommendation` |

- **Off unless the value is exactly `true`.** Unset, empty, `1`, `TRUE` or anything else is off. The owner-policy flag is on for staging only, since 2026-12-27. The recommendation flag is not set. Turning one on is a deployment configuration change.
- **While off,** every endpoint answers a signed-in user 503 `feature_not_enabled`. The check is the first thing a handler does: before its own sign-in check, the rate limit, any database call and any module. A signed-out request never gets that far: the app's proxy sends it to `/login`, as it does for every private page and API. A test fails if a handler is added under `/api/policy` without it.

**The recommendation also checks its own prerequisite.** A product with no usable stored evidence package needs capture, which is migration 0070. Capture comes last, after an economics run and a Phase 5 assessment have been recorded, and Meta interest research may have run. Without 0070 the request would end in a 503 with that work already recorded. So a final 503 never proved that nothing had happened.

- **The check:** `evidenceStoreAvailable` (`evidence-package/repository.ts`) runs after channel readiness and before Phase 4. Anything but a clear yes, including a failed check, gives 503 `recommendation_unavailable`.
- **It is read-only.** It calls 0070's own function over GET, which PostgREST runs in a read-only transaction, for product 0, which the function answers with null before it reads any table. It follows the same path as the real call, so it also catches a function that is applied but not served or not granted.
- **Proved** against a local PostgREST: yes with 0070 applied; no with it missing, not granted, replaced by a function that writes (nothing was written), or with the API down. Asked on staging on 2026-12-26, it answers no, because 0070 is not applied. (0070 was applied to staging on 2026-12-27.)
- **Its limit:** it shows that capture can work when the request starts. If the database fails in the middle of a batch, the stages already finished stay recorded, as before.

**Before the owner endpoints are turned on:**

1. The merchant's screens for questions and answers are built and reviewed. Built on 2026-12-27: see "The merchant's Meta check". Authorisation records got their screen on 2026-12-30 ("Note a permission you hold"): the eligibility answer names each requirement with its type, its holder and its issuers (`permissions`), which recording one needs. A record still never satisfies a requirement, and the screen says so. Since the same day Brief Studio always runs the check, with the product read again from Shopify first, shows what it found, and writes nothing where the check is off or did not finish.
2. The owner approves it, and `POLICY_OWNER_API_ENABLED=true` is set for that deployment. OA-5 allows this on staging only.

The questions and answers need no migration beyond 0069. The merchant's Meta check also needs 0070, to store a product's evidence before its first brief.

**Before the Meta recommendation is turned on:**

1. The owner decides when 0070 may be applied. Decided on 2026-12-27 (OA-6).
2. 0070 is applied to staging. Done on 2026-12-27, with 0070a and 0071.
3. The check above answers yes there.
4. The merchant's screens for it are ready. A product that needs information is finished through the owner endpoints, so those come first or with it.
5. The owner approves it, including the economics runs, assessments and Meta interest research that each request records, and `META_RECOMMENDATION_ENABLED=true` is set for that deployment.

#### The merchant's Meta check (owner decision OA-5, 2026-12-27; no migration of its own)

Before a new brief is written, the brief page asks whether Meta's rules let the product be advertised, and shows the answer in ordinary words. It is a plain panel in the existing page, not a redesign.

- **The endpoint:** `POST /api/policy/eligibility` with `{ product_id }`, for the session's own workspace. It is in the owner family, so it is off with it. While it is off, the page works as it did before.
- **What it does** (`src/modules/meta-gate/eligibility.ts`):
  1. It checks the ruleset first. Expired or unusable rules end the check before any product is read.
  2. It assesses the product through the assessment service. If the product has no stored evidence, or has changed since, it stores the evidence once (0070) and assesses exactly that.
  3. It puts the result into words (`outcome.ts`). The links, questions and options are the active ruleset's own.
- **What it never does:** call a model, write a brief, touch a credit, or say that Meta approved anything. If any part fails, the outcome is "unavailable", never a pass.
- **This is not the gate.** It explains the rules on the page. The brief routes refuse a product only once the gate and migration 0072 are released together: see "The brief gate".

| Outcome | What the merchant can do |
|---|---|
| Allowed | Write the brief. The panel is skipped unless the picture has a warning |
| Allowed with conditions | Read the conditions, and what no computer check covers, then write the brief |
| Needs an answer | Answer the questions; the check runs again straight away |
| Prohibited | Choose another product; correct an answer or the Shopify category if it is wrong |
| Meta's permission required | See what Meta asks for and where to apply; choose another product for now |
| No Shopify category | Set the category in Shopify, sync and try again |
| Category not covered | Correct the category if it is wrong; otherwise choose another product |
| No question would settle it | Told why: a bundle, a combined listing, a word in the listing, an answer that contradicts the listing, or a Meta rule that isn't clear. Each has its own next step |
| Not allowed in the store's country | Choose another product, or correct the store's address if its country is unknown |
| Rules expired | Nothing to fix: the review is ours to do |
| Check unavailable | Try again in a few minutes |

- **Answers:** each is recorded with the person and the database's time. It stops counting when the product's facts or the question change, or after 12 months, and the question is then asked again with the reason. An answer can be withdrawn at any time.
- **Wording rules (RA-5):** a result with a wording rule can now be kept when code checks the rule (five rules) or the merchant is asked to (three rules). `limits.ts` holds this for the recommendation and the check. Checking the brief's wording, and recording the merchant's confirmation, are part of the gate.

#### The brief gate (owner decisions RA-2, RA-5 and RA-7, 2026-12-27; migration 0072)

**Live on staging since 2026-12-27, and nowhere else.** The owner approved the release: 0072 was applied after a verified backup, and PR #135 merged as `70e2fe3` and was deployed at once. No gated brief has been written yet: the first one needs its own approval. Parts of PR #113 were reviewed against today's code and reused; PR #113 is closed without a merge.

**What it does.** No brief, variation or hooks retry reaches a model or a credit unless the product's recorded assessment, of exactly the evidence the brief is written from, allows a Meta ad.

| Step | New brief and variation | Hooks retry |
|---|---|---|
| Before any model call, economics run or debit | The ruleset is ready; the brief's draft package is stored and assessed; the limits can be kept in the shop's own country | The brief records an assessment; the ruleset is ready; the brief's own package passes now, under the same limits |
| While writing | The models are told the wording rules and the minimum age. The text is checked with the brief's other rules, in the one correction it already had | The same |
| After the last model call | The same package is assessed again. A different answer saves nothing | The same |
| When saving | The database makes its own check, under its locks (0071), and refuses a brief without an assessment (0072) | `save_recovered_hooks` makes the same check (0072) |

- **A refusal is final and free:** coded, `charged: false`, nothing saved. The codes and their words are in `src/platform/ai/failures.ts`. No message says that Meta approved or refused anything.
- **A product that synced while its draft was built** is drafted again once for a new brief. A variation is of its original package, so it is refused.
- **Limits** (`meta-gate/constraints.ts`): the minimum age raises the lower end of the audience and never the upper; places outside the limits are taken out of the audience and the location advice, and the models are not told of them. A last check reads the objects that are about to be saved.
- **The record:** each version keeps the assessment's ID, key and decision in columns, and the limits, what they changed and the ruleset in `brief_data.policy`. A trigger stops anyone changing them afterwards.

**Wording rules (RA-5).** Code checks five of the eight, on every text of the ad: disease cures, weight loss from wearing alone, health claims for cannabis, a weapon offered, alcohol shown. "Checked" means only that none of the listed English wording was found. Three turn on meaning or on the picture. For those:

1. The model is told the rule, and the brief records that it was not checked (`brief_data.policy.merchant_checks`).
2. The review step, the brief page, the copied text and the PDF name it.
3. The merchant confirms it before copying, downloading or finishing the brief (`POST /api/campaigns/[id]/acknowledge`). The database records the rules, the person and the time, once. New hooks clear the confirmation.
4. It is always described as the merchant's own check, never as Omnitarget's check or Meta's approval.

**Older briefs (RA-7).**

| Saved brief | Read | Vary | Retry hooks |
|---|---|---|---|
| Before evidence packages were stored | Yes | No: start a new brief | No |
| With a package, before the gate | Yes | Yes: the variation is checked like a new brief | No |
| Since the gate | Yes | Yes | Yes |
| Any, once Shopify has updated the product | Yes | No: start a new brief | No |

The last row covers any update Shopify reports for the product, a stock change included, because the assessment is of the product as it was read.

**The semantic review (PR #126).** That record recommended one more model call that reads the finished ad for meaning; its design (approach C) is on hold. The gate does not need it and adds no model call. The five checks are ordinary code inside the existing correction, and RA-5 gives the three rules of meaning to the merchant. If approach C is approved later, it can suggest an answer to those three; it would not replace the merchant's confirmation or this gate.

**Closed for good:** `/api/store/insights` now answers 410 like `/api/generate-brief`. A search found no caller of either in the app, so `LEGACY_AI_ENDPOINTS_ENABLED` is removed.

**Cost in time.** The gate adds database reads before the first model call (the `eligibility` stage of the timing line) and beside the wait for the records after the last. It has not been measured on staging; the first gated brief's timing line will show it. The merchant's Meta check, which makes the same assessment, gives an idea: on 2026-12-27 its median on staging was 1.3 s to 1.5 s, and 1.7 s when it also stored the product's evidence. That is with the staging functions in Dublin, next to the database in Ireland; from the United States the same checks took 4.2 s and 7.0 s (see "The staging functions' region" in `phase-6-ai-reliability.md`).

**Release order.** 0072 and the application need each other: the application before it cannot save a brief once 0072 is applied, and the one after it cannot save hooks or confirmations without it.

1. The merchant's Meta check is on for staging (`POLICY_OWNER_API_ENABLED`), so that a product that needs an answer can get one. Done on 2026-12-27.
2. The owner approves the exact commit and a window in which nobody makes a brief on staging. CI is green on that commit, and a fresh backup is verified.
3. Apply 0072, then merge at once: the merge deploys staging. In between, an old page could still spend a model call on a brief that cannot be saved. It would not be charged.
4. Check the refusals and holds, which call no model: a prohibited product, one that needs an answer, one without a category, an unsupported platform, the older briefs in the table above, and both retired endpoints. The missing, invalid and expired rulesets are proved by the automated tests only, because making them happen on staging would mean changing the ruleset.
5. Until a gated brief is saved, 0072 can be taken back with its down script and the merge reverted. **The first saved brief is the point of no return:** the down script then refuses, and a fault is fixed forward. That brief is a paid call and needs its own approval.

#### Where hardening could go later

Not built, and no design is approved. The natural place is a second governed file, evaluated after Meta's result in `decision.ts`. It could only add a hold, under its own reason and an Omnitarget label, so that an Omnitarget preference is never shown as Meta's rule. v3 would not change.

### The restricted list: ruleset v4 (owner decision `RESTRICTED-LIST-2026-12-30`; no migration)

**A draft. v3 stays active until the product owner signs v4's three lifecycle steps.** Content SHA-256 `6e4b71a4728e2f2af9ba7d0e38477cc2a9f8c66af4b1389ba5d8b035bc06cb0c`. Figures are in [the coverage report](phase-6.5-coverage-report.md), and the two new rules in [the source register](phase-6.5-meta-source-register.md).

v3 held every category it had no entry for, so a snowboard could not be checked. The owner reversed that: prohibited categories are blocked, categories that are not on the list pass, and a questionnaire settles the rest.

#### What happens to a product

| The product | Result |
|---|---|
| Its category is on the list as prohibited | Blocked, with Meta's rule |
| Its category is known and nothing listed can be in it | Passes, with no question |
| It has no category, or one the pinned taxonomy doesn't know | The general question. If none applies it passes, and the merchant is asked what kind of product it is |
| It is a bundle, or its category is so broad that a listed kind lies below it | The general question |
| A word in the listing points to a listed kind that the category doesn't explain | The general question, or the category's own question |
| Meta restricts it by age or country | The merchant confirms the limit. "No" means it can't proceed |
| Meta needs a permission or licence first | Pending, as in v3 |
| Any question answered "I'm not sure" | Held. Every answer is saved, and the merchant goes on from there later |

The name the merchant types for a missing category is stored and shown. It decides nothing.

#### What an answer to the general question means

These are new policy meanings. **The product owner reviews them before activation.**

| Answer | Result |
|---|---|
| Alcohol | Restricted by age and country |
| Tobacco, nicotine, vaping or smoking item | Prohibited |
| Weapon, ammunition, firework, a knife that isn't for the kitchen, or a weapon part | Prohibited |
| Hunting, shooting or military gear that isn't a weapon | 18+ |
| Toy or costume replica, kitchen knife, or a tool | Passes |
| Medicine that needs a prescription, or a product to stop smoking | Needs Meta's permission |
| Medicine without a prescription, supplements, weight products, permanent cosmetic treatments, contraception | 18+ |
| Permanent skin whitening | Prohibited |
| Hemp with no CBD | Only in the countries Meta allows |
| CBD | Needs Meta's permission |
| Another drug, or equipment for using one | Prohibited |
| Sex toy or erotic product | Prohibited |
| Protected animal or plant, or something made from one | Prohibited |
| Live animal from a business, or offered for adoption | Passes |
| Live animal from a private person | Prohibited |
| Human body part or fluid, other than hair | Prohibited |
| Fuel, pesticide or hazardous chemical (`haz.prohibited`) | Prohibited |
| Historic artefact or relic (`his.prohibited`) | Prohibited |
| Fake, stolen or hacked item, or false papers | Prohibited |
| Signal jammer or descrambler | Prohibited |
| Finance, betting, dating, property, jobs, crypto or addiction treatment | A second question, then v3's rule for that service |
| Political or social-issue message | Needs Meta's permission |

v4 also adds signal words for dating and addiction treatment, and 44 list entries, named in `changes_from_v3` in the file.

#### Partial questions

Some category questions cover only part of a rule: a cannabis question on a face cream says nothing about tretinoin. The file lists them as `partial_requirements`, and their answer doesn't settle another warning word. The general question is then asked.

#### Keeping the list up to date

Run this when Shopify publishes a new taxonomy, and after any change to the list:

```
pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/list-audit.ts --names <categories.en.json.gz>
```

It lists the categories whose name points to one of Meta's rules while the list says nothing about them, and exits with 1 when there is something to decide. It reads files only. On taxonomy 2026-08 nothing is left to decide. Meta's own pages have no version number, so the 60-day review and the 90-day limit on the sources still apply.

#### Activating v4

Three signed steps, as for v3: register, approve, activate. Then `activated.json` and `channels.json` name v4 in a pull request. Answers given under v3 stay on record. An assessment is made again, because its key includes the ruleset.

### OT-ONEOFF-01: changes to the policy modules (standalone item; cross-references only)

OT-ONEOFF-01 (Gateway recommendation and Meta advertising eligibility) is a standalone item, not a Phase 6.5 task. Its design (revision 1, revision 2 and revision 3) is kept privately; the master roadmap tracks it. It changes no policy decision, engine rule, ruleset, key or record function. This section only cross-references what it changes here.

- **PR A** (PR #108, merged into `staging` as `37ede10`): the shared Gateway candidate list. No policy module change.
- **Batch B+C+H** (PR #109, merged into `staging` as `fc1d359`; approvals RA-3 and RA-6, 2026-12-21):
  - **Migration 0070** (`0070_store_evidence_package`): `store_evidence_package`, a security-definer function, EXECUTE for `service_role` only, with `brief_evidence_source`'s scope. It stores a Task 4 package outside `commit_brief_generation`, idempotently by hash; the table's checks still verify the hash and identity. Down drops the function and keeps stored rows. 0070 is applied to staging only after the G2 report is archived, as a separately approved step (OA-6).
  - **Capture** (`src/modules/briefs/evidence-package/capture.ts`): builds the package the brief route would build (no merchant description, no model call, no credit) and stores it through 0070. Nothing called it in this batch; since PR D the Meta recommendation calls it, and the brief gate (PR F) will, each only after the channel-readiness precheck.
  - **Service** (`service.ts`): assesses a named package (6.5-4 interpretation 1, amended above); returns the answer and authorisation row IDs it read (`inputs`), outside the key and the record; `policyChannelReadiness`, a precheck that reads the registry and ruleset chain only and writes nothing; `assessmentRequest`, the request builder the service and the owner endpoints share.
  - **Owner endpoints** (`owner.ts`): actionable-only questions and the refusal of non-actionable answers (6.5-5, amended above).
- **G2 protections** (revision 2, section 2.10): capture is for the merchant flow only and never for G2; no package is written while the Meta ruleset chain is not ready; 0070 waits for the G2 archive; the questionnaire is not used on the G2 shop until the archive.

#### PR D: the Meta recommendation (approvals RA-1, OA-2 and OA-3, 2026-12-21)

Branch `oneoff/ot-oneoff-01-pr-d-meta-recommendation`, from `staging` at `fc1d359`. No migration. Code: `src/app/api/meta/recommendation/route.ts` and `src/modules/meta-recommendation/` (`orchestrator.ts`, which does no I/O of its own; `deps.ts`, server-only, which binds each stage to the session).

- **Endpoint:** `POST /api/meta/recommendation`, body `{ cursor?: string }` and nothing else (strict, at most 8 KiB). The cap counts the body's bytes, before decoding, and invalid UTF-8 is refused. The workspace and shop are the signed-in user's own current ones (`currentWorkspaceFor`). Products come only from that shop's stored snapshot (`shop_insights`). Only on this explicit request: the route exports `POST` alone, and no page, component or job reaches the module.
- **Order of work, per request:**
  1. **Candidates:** PR A's `listGatewayTestCandidates` over the snapshot. Ranking is not reimplemented. A list that is `identity_invalid`, or has a candidate ID beyond the safe-integer range, is refused (`snapshot_ids_unsafe`): Phase 4, Phase 5 and policy take numeric IDs.
  2. **Cursor checks** (below).
  3. **Channel readiness:** `policyChannelReadiness("meta")`. Anything but `ready` (ruleset missing, invalid, unavailable or stale, a channel not assessed, or the check failing) gives 503 `policy_channel_unavailable` with `channel.ready: false`. This happens before any Phase 4, Phase 5, capture or policy work, and no product is shown as prohibited. Since 2026-12-26, evidence capture is then checked too, read-only: anything but available gives 503 `recommendation_unavailable`, also before Phase 4 ("API exposure").
  4. **The next batch of up to 5 candidates, in Gateway order:**
     - **Phase 4:** one recorded economics run for the whole batch (`runAndRecordEconomics`, trigger `portfolio`; OA-2). Phase 4 is unchanged.
     - **Phase 5:** for GO and PILOT only, the full recorded assessment (`assessAndRecordProduct`; OA-3). It researches Meta interests read-only and reuses research within 30 days. Phase 5 is unchanged.
     - **Policy:** for products Phase 5 does not mark `NOT_READY`. The assessment is of the product's latest stored package. When that package is missing or inconsistent, a package is captured now and named, once only (PR B).
- **Several recommendations per batch** (the owner's requirement of 2026-12-21; supersedes Revision 3's first-success early stop): the batch never stops at the first pass.
  - `recommendations` lists every planning candidate of the batch that passed every check, in Gateway order.
  - `products` details every candidate checked.
  - A further request with `next_cursor` checks the next batch. There is no recommendation target and no whole-catalogue run.
- **Review candidates (R3-4):** a `review` candidate, or one with unknown readiness, that passes every check is `recommendable_after_review`, with its `review_reasons`. It is never in `recommendations`.
- **Response 200:**
  - `order_version`;
  - `coverage`: PR A's snapshot coverage, plus `candidates_total`, `held_total` and `checked_through_rank`;
  - `channel` (`{ channel: "meta", ready: true }`);
  - `recommendations` (`[{ product_id, rank }]`);
  - `products`: `[{ product_id, rank, gateway_readiness, review_reasons, stopped_at, economics: { run_id, verdict, reasons }, readiness?: { assessment_id, status, holds_budget, blocking_checks } | null, meta }]`;
  - `held` (`[{ product_id, reasons }]`);
  - `next_cursor`.

  Product IDs are decimal strings. `meta` carries `state`, a `reason` where the state needs one, and the recorded policy result exactly: `assessment_id`, `evidence_package_sha256`, `decision`, `primary_reason`, `decision_reasons` and `constraints`.
- **Meta states:**

  | Policy result | State |
  |---|---|
  | Phase 4 or 5 stopped the product, or it left the mirror before its check (`reason: product_not_in_catalogue`) | `not_checked` |
  | `allow` | `recommendable` |
  | `allow_with_constraints`, every constraint `min_age`, `excluded_countries`, `allowed_countries_only` or one of the eight wording rules (RA-5, since 2026-12-27), a permitted set established to be non-empty, and a known Phase 5 target market inside it (an unknown one is absent evidence) | `recommendable_with_limits` |
  | `allow_with_constraints` otherwise (`reason`: `constraint_unsupported`, `no_permitted_country`, `permitted_geography_unknown` or `target_market_excluded`; R3-5) | `limits_not_supported` |
  | `withhold`, `unresolved` | `needs_information` |
  | `withhold`, `requirement_outstanding` | `requirement_outstanding` |
  | `withhold`, `not_covered` | `not_covered` |
  | `withhold`, `prohibited` | `prohibited` |

  A positive state for a review candidate becomes `recommendable_after_review`.

  **The permitted set must be established, never assumed** (review finding D-1). No authoritative country domain exists: the ruleset schema admits any two capital letters (`ruleset.ts`), the policy files declare no country list, and nothing bounds an exclusion list. So the set is established only from evidence:
  - **With an allowed-only list:** the set is the lists' intersection minus every exclusion. It is finite and computed exactly, and when empty the reason is `no_permitted_country`.
  - **With exclusions only:** a country is known to remain only when the known Phase 5 target market lies outside every exclusion.
  - **Exclusions only and no known target market:** the result fails closed with `permitted_geography_unknown`. The unknown target market is still not treated as excluded.
  - **A known target outside the set:** `target_market_excluded`.
- **Failures:**
  - **Economics run fails:** every product of the batch stops at economics (`verdict: null`, `economics_unavailable`).
  - **Phase 5 fails:** `readiness: null`, `not_checked`, `assessment_unavailable`.
  - **A policy-system failure:** a refusal other than product-not-found, capture failing, the named package missing or inconsistent again, a result that is not an assessment, or the ruleset going stale. The whole request is refused with 503 `policy_channel_unavailable`, and nothing of the batch is returned.
- **Refusals:**

  | Status | Code |
  |---|---|
  | 401 | not signed in |
  | 404 | `shop_not_connected` |
  | 400 | `invalid_request`: a body other than `{ cursor?: string }`, or a malformed, altered or out-of-range cursor |
  | 409 | `cursor_incompatible`: another cursor version, order version or shop; it reveals nothing about that shop |
  | 409 | `snapshot_changed`: the next request starts at rank 1 |
  | 409 | `snapshot_ids_unsafe` |
  | 429 | rate limit |
  | 503 | `policy_channel_unavailable` |
  | 503 | `recommendation_unavailable`: evidence capture (0070) is not available; nothing was run (added 2026-12-26) |
  | 503 | `feature_not_enabled`: the endpoint is off, the default; checked before everything else (added 2026-12-26) |

  Bodies carry no stack trace, policy problem text or other tenant's data.
- **Cursor:** Revision 3's payload, `{ v: 1, order_version, shop_key, snapshot: { computed_at, candidates_sha256 }, next_rank }`. `candidates_sha256` is a SHA-256 over the ordered `[product_id, readiness]` pairs. The server recomputes both from the current snapshot and checks every field before any work.
  - **Addition to R3-7:** the cursor is signed with the cookies' HMAC mechanism (`lib/shopify-oauth.ts`), under its own HKDF subkey of the existing Shopify client secret (no new secret or variable). Unsigned, the browser could set `next_rank` and skip ranks; signed, an altered cursor is a 400.
  - **Secret rotation:** rotating the secret invalidates outstanding cursors, and the merchant starts again.
- **Bounds:** 5 candidates per request (`META_RECOMMENDATION_BATCH_SIZE`) and 10 requests per user per hour (`META_RECOMMENDATION_RATE_LIMIT`). Both are **provisional** owner choices, kept as named constants in `orchestrator.ts`, as the project's other limits are. There is no adaptive limit.
- **Reuse:** no table, cache or other persistence is added, and results and statuses are not stored.
  - **Phase 4:** one economics run per request, never one per product.
  - **Phase 5:** one assessment per GO or PILOT product per request (it is tied to the run). Interest research is reused within 30 days.
  - **Policy:** capture only when the stored package is missing or inconsistent. Policy assessments are idempotent by key.
- **Shared copy prompt:** the copy step's system prompt moved unchanged from the brief route to `src/lib/campaigns/copy-prompt.ts`, so a captured package records the prompt version the brief route sends. `promptVersion` was `sha256:353d2429af415b11` before and after the move.
- **G2 protections:**
  - **Readiness gates capture:** capture happens only after readiness, and readiness needs an activated Meta ruleset. The committed governance has none (no activation lock), and none can exist before G2 closes. So today the endpoint answers 503 before any work, in every environment.
  - **Nothing else changes for G2:** 0070 stays unapplied to staging (OA-6). Nothing here uses the questionnaire, changes sample selection or the review method, alters the draft ruleset, or runs a lifecycle operation.
  - **Fixtures only:** positive results exist only in local fixtures.
- **Boundaries** (`boundaries.test.ts`):
  - Outside the policy module, only `deps.ts` calls `assessProductPolicy`, and the orchestrator reads the service's types only.
  - Only `deps.ts` captures.
  - Only the route reaches the module, and it exports `POST` alone.
- **Deferred:**
  - the brief gate, brief-version policy records and constraint enforcement on briefs (PR F);
  - a separately approved migration to emit mirror product IDs as text (the R3-7 audit finding);
  - re-running Phase 4 and Phase 5 when the same batch is requested again (no reuse mechanism exists; bounded by the rate limit);
  - the UI.
- **Verification (local; CI on the pull request):**
  - `orchestrator.test.ts`: 33 tests, covering owner tests 1 to 10 and 12, and the D-1 permitted-geography cases. The cases draw on the real v1 constraints and the most restrictive exclusion the schema admits. Stages are fixtures, and research runs through memory ports and a counting fetch stub.
  - `route.test.ts`: 8 tests, including test 11 and the byte cap on a multibyte body.
  - `boundaries.test.ts`: 47 tests.
  - The generate route, targeting route and `shopify-oauth` tests: 77.
  - `tsc --noEmit` and `eslint` on the changed files.

#### PR E: the policy-input lock (approval RA-8, 2026-12-22)

A brief rests on a policy assessment, and the assessment on the shop's catalogue, answers and authorisations and on the active Meta ruleset. Migration `0071_policy_input_lock.sql` lets `commit_brief_generation` check that none of them has changed, and stops them changing until it ends. It builds on `0070a_row_lock_order.sql` (PR #111), which gave the functions that write one shop's rows one lock order.

**The lock** is one advisory lock per shop. The commit takes it alone. Every function that writes or erases an input takes it shared, so writers never wait for each other for it.

| Who | Order |
|---|---|
| The commit | credit account; the receipt of a request already saved is returned here; workspace `FOR KEY SHARE`; policy inputs; active Meta ruleset row `FOR SHARE`; then as before |
| Catalogue and metaobject pages, deletions of single records, answers, revocations, authorisations | workspace `FOR SHARE`; policy inputs; their rows |
| A workspace deletion, and a redaction that names no workspace | shop `FOR NO KEY UPDATE`; workspace `FOR UPDATE`; policy inputs; then the erasures |
| An install and a shop update | shop `FOR NO KEY UPDATE` (was `FOR UPDATE`); as before |

- **Reconnect.** The weaker lock on the shop lets the foreign-key checks of a commit or a page through, which used to end in a deadlock. PostgreSQL keeps that lock on a domain change only if no full unique index covers the domain. So the unique constraint on `shops.myshopify_domain` became a unique index with a predicate that is always true. Domains are as unique as before. `policy-input-lock.db.test.mjs` pins the lock mode, the index and the uniqueness on CI's PostgreSQL 17.
- **Timeout.** Each lock wait in the commit ends after 2 s. That is per wait, not in total. The commit then raises `policy_gate_busy` (SQLSTATE 55P03), and the brief route answers 503 with `charged: false` and `Retry-After: 5`. Nothing is written or charged, and the same request can be sent again. Writers have no timeout. A deadlock (40P01) is not reported as busy: it stays an unconfirmed save, which the browser resolves through the receipt.
- **C1 to C6** are in `policy_gate_check`, which runs when the commit is given `p_policy`: the assessment's ID, key and constraints, and the answer and authorisation IDs the service returned. Everything else is compared with what the assessment itself recorded. The first check that fails raises `policy_gate_changed` with its name as the detail, and nothing is written.

  | Check | Refuses when |
  |---|---|
  | C1 assessment | it is not this shop's, this product's, for Meta, and positive, with the same key and constraints |
  | C2 ruleset | the active one is another, or it is past its hard limit |
  | C3 package | the package differs from the assessed one in more than its economics and assessment runs |
  | C4 evidence | the product, a variant, a recorded metafield or a recorded metaobject has changed, or a recorded gap has been filled |
  | C5 answers | the product's answer rows differ, or an answer that counted has expired |
  | C6 authorisations | the shop's authorisation rows differ, or one that counted has expired |

**Known limitation until 0072 is applied with the gate.** No caller sends `p_policy` before that. The commit takes the locks but compares nothing, so a new brief generated before a redaction that names no workspace can still be saved after it, as before 0071. PR F (0072) sends `p_policy` and makes it mandatory.

**Not in PR E, each a separate follow-up:**
- a late catalogue page can bring back a product that was deleted (a defect that predates PR E; page retries stay off until it is fixed);
- retry and resume of a bulk import, and the operator's recovery tool;
- a 5 s timeout for writers, which needs that recovery first;
- mandatory `p_policy` and the generation gate (PR F), and the UI (PR G).

## Approval record

- **2026-12-07:** Revision 3.2 approved, with P21 and P25 as recorded. Task 6.5-1 authorised: research, census, coverage inventory and the G1 deliverables, with one PR into `staging`. Tasks 6.5-2 to 6.5-6 each need separate authorisation.
- **2026-12-08:** The product owner's decisions were recorded in PR #99, within Task 6.5-1:
  - P21 as six Omnitarget V1 disallowed-ad categories;
  - the G1 interpretations;
  - the 14 register entries;
  - the taxonomy pin 2026-08, amending P8.

  Still open at that point: signal-matching behaviour, the review of the P21 mapping, gambling equipment and P22.
- **2026-12-08 (close-out):** The product owner's final G1 decisions were recorded in PR #99, within Task 6.5-1:
  - P21 and all six scopes, with the current P21 mappings and owner questions (G1-14);
  - physical gaming equipment excluded from P21-2 (`P21-2-EQUIPMENT`, G1-16);
  - the signal terms, exclusions and matching order, following the regression corrections (G1-15);
  - the register, the taxonomy pin, the copy constraint, the Luggage & Bags expansion and the approver, as listed under the G1 decisions.

  G1 is complete except P22, which stays open for the 6.5-6 gate. Completing G1 approves no future capability. The ruleset stays a draft, and Task 6.5-2 needs its own authorisation (P24).
- **2026-12-08 (final correction):** Following the independent review, the product owner amended G1-15 (`G1-15-A1`). The gambling signal vocabulary keeps only the six exact P21-2 phrases. "prize promotion", "prize promotions" and standalone "free-to-play" are removed, and nothing broader replaces them. The equipment exclusion, the gambling coverage limitations and P22's open status are unchanged.
- **2026-12-08 (Task 6.5-2):** The product owner authorised Task 6.5-2 under P24: the pinned taxonomy snapshot, the pure engine and decision procedure, the corpus harness, and the property and mutation tests, as one PR into `staging`. No database change, staging data, activation, later-task scope or new policy decision. The PR is not to be merged without separate approval.
- **2026-12-11 (PR #100 review):** The independent review did not approve PR #100 for merge. Its four findings were addressed within Task 6.5-2's scope, with no policy, label or G1 change and no product-policy decision. Merging still needs an independent review and separate product-owner approval.
- **2026-12-11 (PR #100, second review):** The second independent review found one remaining P2 gap: the outcome-preserving proof didn't enumerate multi-select combinations. It was corrected in the mutation test only. No counterexample was found, nothing was reclassified, and no policy content changed. Merging still needs an independent review and separate product-owner approval.
- **2026-12-11 (PR #100, `evaluation.requirement` wording):** The product owner explicitly approved interpretation 3, as amended by finding 1, and the wording of the ruleset's `evaluation.requirement`. `meta/v1.json` now carries that text, and its content hash changed from `2e01f9fa…` to `177f37a1…`. The taxonomy snapshot hash is unchanged. This aligns the wording only: no change to the engine, a rule, an outcome entry, a question, the taxonomy, a corpus label or coverage, and none to P21, G1, G1-15-A1 or the equipment exclusion. Merging still needs an independent review and separate product-owner approval.
- **2026-12-11 (`engine.ts` comment):** The product owner separately approved replacing the stale `engine.ts` header comment. It was done in `18943c3`, comment only, with no change to engine behaviour.
- **2026-12-11 (PR #100 merge; Task 6.5-3):** The product owner authorised merging PR #100 into `staging` after this final documentation correction and green Verify and Database CI on its final head. The product owner also authorised Task 6.5-3 (the six policy tables, functions, permissions, append-only triggers and compliance deletion changes, with one migration applied to staging only), to begin after Task 6.5-2 merges. Tasks 6.5-4, 6.5-5 and 6.5-6 are not authorised. G2 has not taken place.
- **2026-12-11 (PR #101, independent audit):** The independent audit of PR #101 required two corrections within Task 6.5-3:
  - EXECUTE on the five operator functions for `service_role` only, with operator operations kept command-only;
  - an assessment-key conflict whenever a repeated key records a different assessment.

  Both were made forward in migration 0068 and applied to staging. 0067 is unchanged, and no policy decision, scope or later task changed. PR #101 is not merged; merging needs the product owner's final review and separate approval.
- **2026-12-12 (PR #101 review):** The independent review of PR #101 at `2f37b51` resolved both findings, with CI passing. No further code change or migration was made. Carried forward:
  - Task 6.5-6 must implement a genuinely restricted operator-command path, and must not expose ruleset operations through application routes or merchant-facing interfaces;
  - the migration runner's missing TLS certificate verification is a separate infrastructure hardening task.
- **2026-12-12 (PR #101 merge; Task 6.5-4):** The product owner authorised merging PR #101 and implementing Task 6.5-4. PR #101 was merged into `staging` with a merge commit, `71ed724`; post-merge CI was green.

  Task 6.5-4 scope: the extension builder, the on-demand assessment service, the `assessment_key` composition, idempotent recording, freshness, the service contract and refusal codes, as one PR into `staging`, with no migration.

  Not authorised:
  - activating, registering or approving the Meta ruleset;
  - A1 and A2 (pending owner approval);
  - Tasks 6.5-5 and 6.5-6.
- **2026-12-12 (PR #102 review follow-up):** The independent review of PR #102 at `083b9af` required three things: an honest consistency path, metaobject field types that fail closed, and the deferred decisions preserved (see "PR #102 independent review follow-up").
  - The real one-time rebuild (E1) cannot be built within Task 6.5-4's approved interfaces and permissions. It is reported for an owner decision, together with package persistence before the gate (A1).
  - PR #102 stays open and unmerged, for independent review.
- **2026-12-12 (PR #102 review):** The independent review approved PR #102 for merge at `2de63fc`, with this boundary accepted:
  - the service reads the latest stored package and the current mirror evidence;
  - it refuses a missing or inconsistent package with `policy_unavailable`, records nothing on refusal, and builds or stores no package;
  - E1 is deferred to A1 and is not reported complete.
- **2026-12-12 (PR #102 merge; Task 6.5-5):** The product owner authorised merging PR #102 and implementing Task 6.5-5.

  PR #102 was merged into `staging` with a merge commit, `96f583e`, from the approved head `2de63fc`. Post-merge CI run 49031324034 was green (Verify and Database), `main` is unchanged, and no staging database operation was needed.

  Task 6.5-5 scope: owner-only backend endpoints for policy questions, answers and typed authorisation records, as one PR into `staging`, with no migration.

  Not authorised:
  - A1 and A2;
  - E1 package persistence or rebuild;
  - stale precedence;
  - ruleset activation and G2;
  - Phase 6 Task 6;
  - Task 6.5-6.

  The Task 6.5-5 PR is not to be merged without separate owner authorisation.
- **2026-12-15 (PR #103 merge; Task 6.5-6):** The product owner authorised merging PR #103 and implementing Task 6.5-6.

  PR #103 was revalidated before merging: open, base `staging`, head `a2e9f75`, merge state clean, Verify and Database green in run 49502797900. It was merged with a merge commit, `44f699f`, whose tree equals the PR head's. Post-merge CI run 49508179455 was green (Verify and Database). Vercel's build step ignored the commit, `main` is unchanged, and there was no staging database operation.

  Task 6.5-6 scope:
  - a genuinely restricted operator command for the five ruleset lifecycle functions;
  - the read-only staging census and sample, with the reviewed draft as an in-memory input;
  - blind human review by the rule owner and the second reviewer (P22);
  - the corpus and sample thresholds, and the coverage and limitations report;
  - the G2 activation process.

  The authorisation is not a pre-signed approval of results not yet reviewed. The ruleset is not to be activated, and no active lock created, until the human reviews and G2 approval are complete. If a gate is unmet, the task stops at the pre-activation state and reports the blocker.

  Not authorised:
  - A1 and A2;
  - E1;
  - stale precedence;
  - Phase 6 Task 6;
  - metaobject field-type changes;
  - new migrations or tables;
  - UI;
  - Google, TikTok or Pinterest rulesets;
  - production access;
  - the `migrate.mjs` TLS hardening task.

  The Task 6.5-6 PR is not to be merged without separate owner authorisation.

  **Outcome:**
  - The operator command and the sample tooling are built.
  - Staging had 0 eligible products, so the sample was 0 of 150 and no review was possible.
  - The corpus passes P15.
  - G2 is held: nothing was registered, approved or activated, and no lock was committed. The owner's options are under "What G2 needs from the owner".
- **2026-12-15 (PR #104 remediation):** The independent review of PR #104 at `c8b3f47` required four remediations on the same branch, with no new PR:
  - verifiable owner authority for the five operations;
  - strict validation of the committed sample report;
  - an authenticated P22 second reviewer;
  - a strict `--execute` checkout guard.

  They are made as described under "PR #104 remediation", which also lists the related weaknesses the audit found. No key, identity or signature was invented: the trust root is empty, so every operation is refused until the owner provisions the rule owner's and P22's keys.

  Not done:
  - staging access of any kind;
  - Shopify writes and model calls;
  - migrations and deployments;
  - registration, approval, activation, retirement or review of a ruleset;
  - the lock;
  - a change to P15, P26 or any Meta V1 policy decision.

  PR #104 stays open and unmerged; merging needs separate owner authorisation. G2 is held.
- **2026-12-15 (PR #104 follow-up):** The review of the remediation at `419e87f` required group and vertical sample results to be independently verifiable. This was done on the same branch, as described under "PR #104 follow-up". Thresholds, decisions, the empty trust root and G2 held are unchanged. PR #104 stays open and unmerged.
- **2026-12-15 (PR #104 final remediation):** The review of `5622e27` required `withheld_for_another_reason` to be derived from the cells. This was done on the same branch, as described under "PR #104 final remediation". The small-count disclosure is recorded for owner review before any real sample. Thresholds, decisions, the empty trust root and G2 held are unchanged. PR #104 stays open and unmerged.
- **2026-12-16 (D1 and PR 1):** The owner approved D1 (the Permissions and FR26 amendment, the rollback rules and the TLS path for 0069) and authorised the PR 1 implementation: the `policy_operator` role (migration 0069), the operator command's role and grant verification, the checkout hardening, tests and documentation, in one pull request into `staging` that stays open and unmerged. Not authorised:
  - applying 0069 to staging, or any shared or hosted database access;
  - merging PR 1, or starting PR 2;
  - any ruleset lifecycle operation;
  - keys or trust-root changes;
  - G2 or an activation.
- **2026-12-16 (standing staging authorisation; 0069 on staging):** The owner granted standing permission, not limited to this task, to use staging as the testing sandbox. Under it, Claude may:
  - connect to staging and inspect it read-only;
  - run targeted, integration and DB tests and verification scripts against it;
  - apply and verify the migrations the active roadmap task requires;
  - create and clean up staging fixtures and test data;
  - exercise staging workflows within the task's scope.

  The safeguards: positively identify staging by its project and host before any database operation, and stop if that isn't conclusive. Never touch production, its credentials or its data. Keep staging changes to what the active task needs.

  Every other approval gate is unchanged:
  - merging pull requests;
  - production deployments or changes;
  - R2 or other separately gated provisioning;
  - ruleset lifecycle operations;
  - real sample draws, reviewer records, signer keys and the trusted-signers file;
  - G2 activation or close-out decisions;
  - Shopify writes;
  - separately gated paid model or API use;
  - anything else the roadmap designates.

  For staging, this replaces the D1 entry's "applying 0069 to staging, or any shared or hosted database access". The owner then directed the 0069 staging application, recorded in "Staging application of 0069". Merging PR #106 still needs separate approval.

- **2026-12-16 (PR #106 merged):** On the owner's authorisation, PR #106 was merged into `staging` with a merge commit, as `328e50d` from head `171d776`. Post-merge CI run 49689104955 is green. D1 and PR 1 are complete.
- **2026-12-16 (Task 6 G2 close-out):** The owner authorised the complete G2 close-out as one work package, which stops at the final activation approval. Approved:
  - **D2:** the sample evidence in private Cloudflare R2;
  - **D3:** custody and retention:
    - a short-lived, rule-owner-only write credential, revoked after the archive is verified;
    - separate, expiring read credentials for the rule owner, the P22 reviewer and named auditors;
    - bucket administration through the owner's hardware-key account access, with no standing admin token and no emergency administrator;
    - two-year lock-enforced retention, never indefinite;
    - client-side envelope encryption with recipient-specific wrapping and keys kept out of the repository, application, CI, Trigger.dev and Claude's environment, with recovery proved before the first real archive;
    - no second copy, its availability and key-loss risks reported;
  - **D4:** the exact public summary, compared by canonical JSON equality, with per-area P15 results Reported through the signed private report and a limitations statement naming areas and verticals without counts;
  - **D6:** hardware-backed signing keys for two independent people, each holding their own;
  - **D7:** a nominated P22 reviewer, whose appointment needs confirmation that they are a different individual from the rule owner;
  - **D8:** a development-store sample with generated briefs, with the necessary writes to the designated development store and the paid model calls the briefs need, never production stores or data.

  Also authorised:
  - Cloudflare inventory, provisioning and acceptance;
  - development-store preparation;
  - those bounded paid calls.

  The owner added an independent AI technical pre-review of the evidence package before the formal P22 attestation; it does not replace either human review. Still separately gated:
  - registration, approval, freshness review and activation of the ruleset;
  - the activation-lock pull request;
  - loading the lock into the runtime.

  G2 is held.

- **2026-12-16 (PR #107 merged):** PR #107 was merged into `staging` with a merge commit, as `b9a47c8` from head `40b7612`. Post-merge CI run 49704947397 is green. PR 2 is complete. The next close-out stage needs the owner's go-ahead.
- **2026-12-21 (OT-ONEOFF-01 decisions):** The owner and CEO settled PR A's decisions (OA-1, the cycle-group-only fallback, G2 option A with snapshot schemas 9 and 10 mixed, and the same-commit schema 10 strategy); they are recorded in PR #108. The owner stated that **RA-3** and **RA-6** are recorded:
  - **RA-3:** A1 prerequisite 1: storing packages outside `commit_brief_generation` (0070), and assessing an explicitly named package (6.5-4 interpretation 1);
  - **RA-6:** 6.5-5: actionable-only questions, the suppression rules (including while the ruleset is stale), and refusal of non-actionable answers.

  Still separately gated: applying 0070 to staging (OA-6, after the G2 archive); RA-1, RA-2, RA-4 and RA-5 and the OT-ONEOFF-01 PRs they cover; merging any OT-ONEOFF-01 PR; G2, registration and activation.
- **2026-12-21 (OT-ONEOFF-01 PR D):** The owner approved, and authorised PR D under:
  - **RA-1:** statuses come in the recommendation response, with no separate product-status endpoint, and checks are bounded and merchant-triggered;
  - **OA-2:** the existing Phase 4 workflow, with trigger `portfolio`;
  - **OA-3:** the full existing Phase 5 assessment, with read-only interest research for GO and PILOT reused within 30 days;
  - **provisional bounds:** 5 candidates per request and 10 requests per user per hour;
  - **several recommendations per batch:** every passing planning candidate of the batch is returned, which supersedes the first-success early stop.

  **Merges, on the owner's instruction:**
  - PR #108 was merged into `staging` as `37ede10` (head `4098955`; exact-head CI 50769594247 green).
  - PR #109 was merged as `fc1d359`, after `0066` was restored exactly as applied (head `fc0ec08`; exact-head CI 50895973145 green).

  Still separately gated: applying 0070 to staging (OA-6); merging PR D; PR E; G2, registration and activation.
- **2026-12-22 (G2 method amendment G2-AM-1):** The owner, also as rule owner, approved the fixed cohort for the G2 sample (see "G2 method amendment G2-AM-1") and authorised its freeze and the blind review interface. The sample was frozen the same day as run `p656-20261222T103000Z`: 150 products, 4 stored packages and 146 built, read-only and at no cost. Its files are private. It narrowly amends D8, Task 6.5-6's stored-packages-only rule and OT-ONEOFF-01 revision 2 section 2.10; D13 stays withdrawn. The owner had declined the 146 paid briefs D8 needed.

  Still separately gated: both human reviews and attestations; reconciliation and acceptance; signing the report; signing and encryption keys and the trust root; Stage C and the archive; registration, approval, freshness review and activation; the activation lock; applying 0070, 0070a, 0071 and 0072; merging PR #113; deploying the interface. G2 is held.
- **2026-12-22 (G2 reviewer access, PR #114):** The owner replaced the review page's planned Clerk access with a public page, and decided:
  - `/g2/review` needs no login, password or account check. The reviewer identifiers are `Michael` and `Dante`.
  - The CEO is the product owner, and is the rule-owner reviewer `Michael`. `Dante` is the independent P22 reviewer.
  - The frozen run folder stays on the computer it is on. Neither reviewer opens `sample.json`, `evidence.json` or `freeze-report.json` before both reviews are submitted and attested.

  The identifiers are self-declared and prove nobody's identity; each reviewer's attestation, under a key in the trust root, does that later. No key, signer or person was added to the trust root. The author of a ruleset still may not approve it: the ruleset's author is the principal agent and its approver the product owner, and this decision waives nothing. The fixed cohort is unchanged under G2-AM-1. G2 stays held until both reviews and every later gate are complete.
- **2026-12-22 (G2 method amendment G2-AM-2):** The owner decided that the two sample reviews are not signed: the reviewer identifier is enough. See "G2 method amendment G2-AM-2". No key was created, and the trust root is unchanged and empty. It supersedes what the two entries above say about attestation and signing the report.
- **2026-12-22 (OT-ONEOFF-01 PR E):** The owner approved **RA-8** conditionally, with the light reconnect protocol (`n2`), a 2 s commit timeout per lock wait, and no writer timeout.
  - PR #110 (PR D) had been merged into `staging` as `1b7286d`.
  - The row-order prerequisite, PR #111 (`0070a`, 29 functions), was merged into `staging` on the owner's instruction as `c2f142b` (head `7f6a3ce`). Post-merge CI run 51005987473 is green.
  - PR E (`0071`) was authorised to start at once, as described under "PR E: the policy-input lock".

  Still separately gated: merging PR E; applying 0070, 0070a and 0071 to staging; PR F and PR G; G2, registration and activation.
- **2026-12-24 (Meta ruleset v2 and G2-AM-3):** The owner, for the rule owner and the second reviewer, approved the content of ruleset v2 (V2-1, V2-2 and V2-3), Meta's exemption for ordinary skin care and teeth whitening, and answering the system's questions in the next G2 sample. See "Meta ruleset v2 and G2 method amendment G2-AM-3". It amends P7 and G1-15 as described there.

  Still separately gated: merging the pull request; pointing the channel registry at v2; the new sample; registration, lifecycle approval, freshness review and activation. G2 is held.
- **2026-12-25 (Meta-only baseline):** The owner decided that the baseline follows Meta's advertising rules only, without additional Omnitarget prohibitions (`META-ONLY-2026-12-25`; see "Meta-only baseline: ruleset v3"). It replaces P21, P21-2-EQUIPMENT, G1-1 and G1-15-A1, and G1-15 for the signal words v3 changes. It also decided:
  - no further P22 review, policy-owner review, reviewer questionnaire or sample, and none of these as a condition for closing the phase;
  - the first sample's result stays on record, unchanged, against v1;
  - v1 is preserved, v2 stays dormant, and v3 is the new version;
  - Omnitarget-specific hardening is a later phase.

  Still separately gated: merging the pull request; pointing the channel registry at v3; the trust root; registration, lifecycle approval, freshness review and activation; the activation evidence that replaces the sample report; applying 0070 to 0072; merging PR #113.
- **2026-12-26 (Meta-only corrections and lifecycle):** The owner confirmed the direction, asked for the corrections described under "Financial products" and "Audit for Omnitarget restrictions", and decided:
  - no P22, external or policy-owner review of the content will take place, and no replacement for one is to be asked for;
  - a Meta-only ruleset is activated without the reviewed sample, reconciliation or acceptance gates (see "Lifecycle without a reviewed sample");
  - the first sample's result stays unchanged as evidence against v1, and the comparison with v3 is diagnostic only;
  - the signed owner operations for registration, approval and activation stay required.

  It replaces the "activation evidence" item the entry above left open. Still separately gated: merging the pull request; the trust root; registration, approval and activation; the registry change; applying 0070 to 0072; merging PR #113.
- **2026-12-26 (activation and runtime wiring):** The product owner registered, approved and activated ruleset v3 on staging with three signed records, and authorised the runtime wiring: the lock, `channels.json` naming v3, and `service.ts` loading both. See "Activation and runtime wiring".

  Still separately gated: merging the wiring; applying 0070 to 0072; merging PR #113; anything on production.
- **2026-12-26 (API exposure and close-out):** The owner deferred both API families that use the ruleset, each behind its own flag, off by default (see "API exposure"). The owner then approved merging PR #119. The close-out gate was met the same day, and Phase 6.5 is closed.

  Still separately gated: turning on either API family; applying 0070 to 0072, including when (OA-6); merging PR #113; Phase 6 Task 5; anything on production.
- **2026-12-27 (eligibility gate decisions):** The product owner approved RA-2, RA-4, RA-5, RA-7, OA-4, OA-5 and OA-6.
  - **Applied to staging the same day:** 0070, 0070a and 0071, in that order. Before: a verified off-site backup (`20261227T161328Z-gh52135715495-1`), a restore test that matched, green CI on the exact commit, and an up, down and up rehearsal on a local database. After: the catalogue matched the rehearsal with no difference, and no row changed except the three migration records. Saving a brief, a repeated save, a variation and evidence capture were checked in transactions that were rolled back, and a real one-product Shopify sync succeeded.
  - **Built:** the merchant's Meta check, off by default; and the brief gate with 0072, not merged, applied or deployed (see "The brief gate").

  - **Released to staging:** the merchant's Meta check. The owner approved merging PR #134 (`0f14390`) and turning on `POLICY_OWNER_API_ENABLED` for staging only. Eleven test products checked on the live site gave allowed, conditions, prohibited, no category and needs an answer, each as expected. No brief was written, no credit was used, and the recommendation endpoint still answers 503.

  Still separately gated: the first gated brief; the Meta recommendation; anything on production.
- **2026-12-27 (gate release):** The product owner approved the staging release of the gate.
  - **Done:** CI was green on the exact commit, an off-site backup was verified (`20261227T215818Z-gh52177547221-1`), 0072 was applied and its catalogue matched the rehearsal with no difference, PR #135 merged as `70e2fe3`, and the staging site was deployed from it.
  - **Checked on staging:** the refusals and retired endpoints that call no model, and saves in transactions that were rolled back. No brief was written, and no credit or model call was used.
  - **Not checked live:** the refusal of a new brief for a product the rules prohibit, with a credit available. The test shop had none, and the credit check comes first. The automated tests cover it.
  - PR #113 is closed.
