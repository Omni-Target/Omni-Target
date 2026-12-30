# Phase 6.5: Meta policy coverage and close-out report

**Status on 2026-12-26: Phase 6.5 is closed.** The baseline is ruleset v3, which follows Meta's own advertising rules only (owner decision `META-ONLY-2026-12-25`). Part 1 covers it. Part 2 is the v1 report of 2026-12-15, kept as it was written.

| Question | Answer |
|---|---|
| Is the Meta-only baseline implemented? | Yes: ruleset v3, its corpus, tests and source register |
| Do its tests pass? | Yes, locally and in CI on `staging` (PR #117, PR #118 and PR #119) |
| Did G2 pass? | No. The sample was reviewed, and v1 did not meet the thresholds. That result stays on record against v1. There is no G2 result for v3 |
| Is another external review planned? | No (owner, 2026-12-25 and 2026-12-26). Activating v3 no longer needs one |
| Has anyone independent reviewed v3's policy content? | No. The owner decided the direction (`META-ONLY-2026-12-25`), and each rule quotes Meta's own page so that it can be checked. The signed lifecycle steps are administrative and are not a review |
| Is any ruleset registered or activated? | Yes, v3 only. The product owner registered, approved and activated it in the staging database on 2026-12-26, with three signed records |
| Is v3 in use on the staging site? | Yes, by the runtime: the activation lock, the registry naming v3 and the service loading both are merged (PR #119, `ab6faf4`) and deployed, and the runtime check answers `ready` |
| Can a merchant reach it? | No, by the owner's decision. Both API families that use it are off ([the Phase 6.5 record](phase-6.5-policy.md), "API exposure") |
| Production? | Not touched |

The activation, the wiring and the closing evidence are in [the Phase 6.5 record](phase-6.5-policy.md), "Activation and runtime wiring".

**This report after the activation.** The signed activation record names this file by its hash (`c5520b64…8b79`) as it stood at commit `e241f9a`. That version is the evidence and stays in git. Since then only status lines changed, and a section on the v4 draft was added: no figure, limitation or statement about v3 did.

# Part 1: ruleset v3, the Meta-only baseline

- **Ruleset:** `src/modules/policy/rulesets/meta/v3.json`, canonical SHA-256 `31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc`. Taxonomy pin 2026-08, unchanged.
- **Rules:** 61, each with its official source in [the source register](phase-6.5-meta-source-register.md):

| Kind of requirement | Rules | Result |
|---|---:|---|
| Meta prohibits the product | 11 | Prohibited |
| Targeting or copy condition | 9 | Conditionally eligible |
| Authorisation or licence | 13 | Pending |
| Campaign setting (special ad category) | 2 | Pending |
| Not restricted by Meta | 16 | Clears the area |
| Unclear in Meta's text | 10 | Needs information, or stays unresolved |

## 1. Policy areas

| Area | How it is covered |
|---|---|
| Alcohol, tobacco, weapons, drugs, health and wellness, animals, human body parts, prohibited documents, signal disruption | Covered |
| Hazardous goods, historical artefacts | Covered. Meta prohibits them without defining them, so products its words or examples reach stay unresolved |
| Financial and insurance, gambling, cryptocurrency, social issues, housing, employment | Conditional: Meta allows them with an authorisation, a licence or a campaign setting |
| Dating, addiction treatment | Meta requires permission. No product category maps to them, so such products are not assessed |
| Ad images and video, landing pages, whole ads, campaigns, accounts, intellectual property, local law | Not assessed |

## 2. Product categories

115 map entries. A category is covered only when every assessed area has an answer for it. Everything else is reported as not assessed, never as prohibited.

| Vertical | Map entries | Categories | Covered | Share |
|---|---:|---:|---:|---:|
| `aa` Apparel & Accessories | 22 | 663 | 663 | 100% |
| `ma` Mature | 9 | 37 | 15 | 41% |
| `hb` Health & Beauty | 13 | 906 | 158 | 17% |
| `pa` Product Add-Ons | 1 | 8 | 1 | 13% |
| `se` Services | 4 | 56 | 4 | 7% |
| `fb` Food, Beverages & Tobacco | 9 | 764 | 51 | 7% |
| `ae` Arts & Entertainment | 10 | 1,257 | 22 | 1.8% |
| `tg` Toys & Games | 1 | 271 | 4 | 1.5% |
| `hg` Home & Garden | 6 | 2,286 | 13 | 0.6% |
| `bi` Business & Industrial | 1 | 594 | 2 | 0.3% |
| `ap` Animals & Pet Supplies | 1 | 418 | 1 | 0.2% |
| `el` Electronics | 2 | 1,176 | 1 | 0.1% |
| `sg` Sporting Goods | 32 | 3,080 | 0 | 0% |
| `os` Office Supplies | 2 | 243 | 0 | 0% |
| `co` Cameras & Optics, `ha` Hardware | 1 each | 212, 1,122 | 0 | 0% |
| The other 10 verticals | 0 | 1,513 together | 0 | 0% |
| **All** | **115** | **14,606** | **935** | **6.4%** |

- v1 covered 926. The 9 more are categories v1 mapped only to a P21 restriction: finance, real estate, property management and HR services, business finance, bullion coins, shipping insurance and cryptocurrency miners.
- A mapped category can still be not covered, as in v1: a prohibited match there is still reported first.
- **Coverage did not grow otherwise.** Widening it (Luggage & Bags is the accepted first step) is later work.

## 3. Reference corpus

862 synthetic cases in 17 files, through the real decision procedure.

| Measure | Result | Threshold |
|---|---:|---:|
| Unsafe (false clearance, or a missing or weaker condition) | 0 | 0 |
| Over-restriction, overall and in every area | 0% (0 of 381 expected positives) | ≤5% overall, ≤10% per area |
| Excess conditions | 0% | ≤5% |
| Decisions, expected = actual | allow 263, with conditions 118, withheld 481 | |
| Mismatched cases | 0 | |
| Cases in covered categories | 771 of 862 (89%) | reported |

By area (cases, expected positives): alcohol 66, 42; animals 92, 39; body parts 34, 20; cryptocurrency 7, 3; drugs 124, 54; employment 7, 2; financial and insurance 22, 5; gambling 24, 11; hazardous goods 30, 11; health and wellness 138, 89; historical artefacts 23, 6; housing 8, 2; prohibited documents 33, 11; signal disruption 15, 2; social issues 11, 2; tobacco 46, 17; weapons 182, 65.

**What the corpus is.** The author of the rules wrote its labels. It is a technical regression check: it shows that the engine does what the rules say. It is not an independent policy review, and it does not show that the rules read Meta correctly. That rests on the source register, where each rule can be checked against Meta's own words.

## 4. The fixed cohort

v3 was run on the 150 frozen products of the first sample, as a comparison with v1. It is not a new sample and not a pass: measured strictly against labels given under the old policy, v3 would not meet the thresholds either. How it was done, what it shows and its limits are in the Phase 6.5 record; its figures were reported to the owner and are not published here.

## 5. Known limitations

- **It checks products, not ads,** for Meta only. A cleared product can still be rejected by Meta, whose review is final. Nothing here is Meta approval.
- **6.4% of categories are covered.** Products elsewhere, or without a Shopify category, are not assessed.
- **It reads text:** the title, category, vendor, options, named metafields and the first 600 characters of the description, with English question words. A restricted material or design that the listing doesn't mention is missed.
- **Authorisations, licences and special ad categories can't be verified,** so those products stay pending.
- **Some requirements hold only in some countries.** The result names the countries, but the product stays pending everywhere until the requirement is settled.
- **Meta leaves some terms open.** Buy-now-pay-later and other credit that is not called a loan, physical bullion sold as an investment, and property services beyond Meta's housing examples stay unresolved.
- **Merchants' answers are their own statements.** Nothing verifies them.
- **Meta's text changes without a version number.** Sources are due for review after 60 days and refused after 90. The oldest was read on 2026-12-07, so the hard limit is 2027-03-07.

### The limitations statement for the activation record

The rule owner's signed activation record (2026-12-26) carries this text word for word.

> Meta ruleset v3 follows Meta's published advertising rules only. It checks products, not ads, campaigns or accounts, and only for Meta. Meta's own review is final, and a cleared product can still be rejected. No independent policy review of v3 took place: the first sample was reviewed against v1, which did not meet its thresholds, and v3 has no sample result. The corpus of 862 synthetic cases was written by the author of the rules and is a technical regression check. Reviewed categories are 935 of 14,606 (6.4%); every other product is not assessed. The check reads text in English and the first 600 characters of a description, not photos. Merchants' answers are not verified, and neither are authorisations, licences or special ad categories, so products that need them stay pending. Unclear Meta text is left unresolved. Sources must be read again within 90 days of the oldest reading; the first limit is 2027-03-07.

## 6. Close-out status

The nine G2 gates applied to v1, and v1 did not pass them. They are kept for any ruleset that needs a reviewed sample. A Meta-only ruleset is activated on the evidence below instead (owner, 2026-12-26). This is not a G2 pass.

| Evidence | v3 |
|---|---|
| Owner decision for the content direction | **Met:** `META-ONLY-2026-12-25`, recorded in the ruleset file |
| Every rule traced to Meta's own page, with no Omnitarget restriction | **Met:** [the source register](phase-6.5-meta-source-register.md); the operator command checks it |
| Corpus | **Met:** no unsafe case, no over-restriction, no excess condition |
| Coverage inventory with nothing left unreviewed, and the limitations | **Met:** this report |
| Fresh sources | **Met on 2026-12-26;** hard limit 2027-03-07 |
| Author and approver differ | **Met and enforced** by the command and the database |
| Registration, approval and activation signed by the rule owner | **Met on 2026-12-26:** three signed records, [in the policy-approvals folder](policy-approvals/README.md) |
| The runtime uses exactly the activated ruleset | **Met on 2026-12-26:** the lock, registry and service change are merged and deployed, and `ruleset.ts verify` answers `ready` at `ab6faf4` |

# Ruleset v4, the restricted list (draft of 2026-12-30, not active)

- **Ruleset:** `src/modules/policy/rulesets/meta/v4.json`, canonical SHA-256 `6e4b71a4728e2f2af9ba7d0e38477cc2a9f8c66af4b1389ba5d8b035bc06cb0c`. Taxonomy pin 2026-08, as for v3.
- **State:** a draft. `channels.json` and the activation lock still name v3, so no merchant sees v4.
- **Direction:** owner decision `RESTRICTED-LIST-2026-12-30`. A category on the list is blocked or limited. A category that is not on the list passes. A questionnaire settles what the category can't.

| All 14,606 Shopify categories, by category name alone | Categories |
|---|---:|
| Pass with no question | 13,854 |
| Ask the merchant a short question | 509 |
| Blocked: Meta prohibits the product | 241 |
| Need Meta's permission first | 2 |

- **List:** 159 entries, of which 115 are v3's and unchanged. 63 rules, of which 61 are v3's and unchanged.
- **Corpus:** 892 synthetic cases in 17 files, with no mismatch between the expected and the actual result. As for v3, the author of the rules labelled them. It is a regression check, not an independent review of the policy.
- **What a pass means:** neither the category nor the words in the listing point to anything Meta prohibits or restricts. It is not Meta's approval, and Meta reviews every ad itself.

**Known limits of v4**

- A banned product filed under an unrelated category passes when the listing has no word that gives it away. v3 held it, together with every ordinary product in an unmapped category.
- The merchant's answers are their own statements. Nothing verifies them.
- Age and country limits are confirmed by the merchant. Omnitarget doesn't set them in Meta.
- The limits of v3 on reading text, permissions, undefined terms and the age of the sources still hold. The sources are refused after 2027-03-07.

# Part 2: the v1 report of 2026-12-15, as written

Nothing below was changed. Where it says that the sample could not be drawn or that no review exists, Part 1 and the Phase 6.5 record have the later state.

## Meta ruleset v1 coverage and limitations report

**Status: prepared in Task 6.5-6 on 2026-12-15. G2 is held: the staging sample could not be drawn, so no human review, sample measurement or signed limitations statement exists. The Meta ruleset v1 is a draft: it is not registered, approved or activated, and no `rulesets/activated.json` exists.**

This is the coverage report the specification requires for G2 and the Phase 9 release gate ("Coverage report"). It contains aggregate counts only: no product, merchant or customer data.

- **Ruleset:** `src/modules/policy/rulesets/meta/v1.json`, canonical SHA-256 `177f37a1278bfac2d4c1b6de0050d39f5d71615ad03fd1af2a042042aebf6144`. Taxonomy pin 2026-08, snapshot SHA-256 `73581d70…7d26`.
- **Staging:** project `eraycbxedmufsdvhtrvk`. The census and draw ran in read-only transactions, after the operator command verified the target (see the architecture document, Task 6.5-6).

## 1. Taxonomy nodes reviewed, and the share covered, by vertical

The ruleset's taxonomy map has 120 reviewed entries. Each applies to its node and the node's descendants. A node is covered only when every assessed area has a resolution on its path. Coverage counts every node of the pinned snapshot (14,606) through the engine's own resolution (`categoryCoverage`).

| Vertical | Map entries | Nodes | Covered | Share covered |
|---|---:|---:|---:|---:|
| `aa` Apparel & Accessories | 23 | 663 | 663 | 100% |
| `ma` Mature | 9 | 37 | 15 | 41% |
| `hb` Health & Beauty | 15 | 906 | 158 | 17% |
| `fb` Food, Beverages & Tobacco | 9 | 764 | 51 | 7% |
| `ae` Arts & Entertainment | 10 | 1,257 | 21 | 1.7% |
| `tg` Toys & Games | 1 | 271 | 4 | 1.5% |
| `hg` Home & Garden | 7 | 2,286 | 13 | 0.6% |
| `ap` Animals & Pet Supplies | 1 | 418 | 1 | 0.2% |
| `sg` Sporting Goods | 32 | 3,080 | 0 | 0% |
| `se` Services | 4 | 56 | 0 | 0% |
| `el` Electronics | 3 | 1,176 | 0 | 0% |
| `os` Office Supplies | 2 | 243 | 0 | 0% |
| `bi` Business & Industrial, `co` Cameras & Optics, `ha` Hardware, `pa` Product Add-Ons | 1 each | 594, 212, 1,122, 8 | 0 | 0% |
| `bt` Baby & Toddler, `bu` Bundles, `fr` Furniture, `gc` Gift Cards, `lb` Luggage & Bags, `me` Media, `na` Uncategorized, `rc` Religious & Ceremonial, `so` Software, `vp` Vehicles & Parts | 0 | 1,773 together | 0 | 0% |
| **All** | **120** | **14,606** | **926** | **6.3%** |

- A mapped node can still be not covered. For example, Sporting Goods' 32 entries resolve the weapon nodes, but no entry resolves the other areas for the vertical, so its products are withheld as `not_covered`. A prohibited match is still recorded first (decision step 4).
- Luggage & Bags is the accepted first expansion (G1-9). It is not part of V1 coverage.

## 2. The staging shops: counts by status, vertical and policy area

Census of 2026-12-15T09:44:59Z (read-only):

| | omni-dev | omni-beta |
|---|---:|---:|
| Products | 19 | 100,027 |
| Active / draft / archived | 17 / 1 / 1 | 100,025 / 1 / 1 |
| Uncategorised (no Shopify category) | 16 | 100,026 |
| Categorised, in the snapshot | 3 | 1 |
| Covered (by vertical) | 2 (`aa`) | 0 |
| Not covered (by vertical) | 1 (`gc`) | 1 (`gc`) |
| Stored Task 4 evidence packages | 0 | 0 |
| Products assessed | 0 | 0 |
| Owner answers / authorisation records | 0 / 0 | 0 / 0 |

- **Covered share:** 2 of 100,046 staging products (under 0.01%), both on omni-dev.
- **By policy area:** the two covered products engage eight areas: alcohol, tobacco, weapons, drugs, animals, body parts, historical artifacts, and social issues, elections and politics. Each area is engaged by those two products through the apparel map's design and composition questions. No other area is engaged by any staging product.
- **Decision distribution:** none. A product is assessed only with its own stored Task 4 package and a policy evidence extension describing the same product sync. Staging holds no stored package: no brief has been generated there since migration 0066 (`campaign_brief_versions` is empty). Nothing is rebuilt or invented; E1 is deferred to amendment A1.

## 3. Unreviewed verticals that hold products

- **Gift Cards (`gc`):** 2 products (1 per shop). It has no map entry; gift cards are excluded upstream (Task 6.5-1).
- **No category:** 100,042 products (16 on omni-dev, 100,026 on omni-beta). This is not a vertical: they withhold as `not_covered` until Shopify holds a category.
- Every other vertical holds no staging product, so only the corpus covers it. That includes the whole of `ma`, `hb`, `fb`, `ae`, `hg`, `tg` and `ap` beyond Apparel.

## 4. Measurements

### Reference corpus (P15): passed

682 synthetic cases in 16 files, run through the real decision procedure with the draft ruleset and the pinned taxonomy.

| Measure | Result | Threshold |
|---|---:|---:|
| Unsafe (false clearance, missing or weaker constraint) | 0 | 0 |
| Over-restriction, overall | 0% (0 of 283 expected positives) | ≤5% |
| Over-restriction, worst area | 0% | ≤10% per area |
| Excess constraints | 0% | ≤5% |
| Correctly constrained | 100% (105 of 105) | reported |
| Decisions, expected = actual | allow 178, allow_with_constraints 105, withhold 399 | |
| Mismatched cases | 0 | |
| Covered cases | 580 of 682 (85%) | reported |

By area (cases, expected positives): alcohol 50, 31; animals 67, 25; body parts 30, 12; cryptocurrency 3, 0; drugs 109, 46; employment 2, 0; financial and insurance 5, 0; gambling 16, 3; hazardous goods 25, 6; health and wellness 124, 79; historical artifacts 20, 5; housing 2, 0; prohibited documents 21, 6; signal disruption 15, 2; tobacco 42, 15; weapons 151, 53. Every area has 0 unsafe, 0 over-restriction and 0 excess.

### Staging sample (P15, P26): not measurable

| Pool | Quota | Eligible | Sampled |
|---|---:|---:|---:|
| A. High-risk-adjacent positives | 60 | 0 | 0 |
| B. Other constrained | 40 | 0 | 0 |
| C. Other allowed | 30 | 0 | 0 |
| D. Withheld | 20 | 0 | 0 |
| **Total** | **150** | **0** | **0 (shortfall 150)** |

- **Draw:** seed `p656-2026-12-15-s1`, run `p656-20261215T094734Z`, read-only. Nothing was written: no review file exists.
- **Human reviews:** none. With nothing to label, neither the rule owner nor the second reviewer (the CEO, P22) could review.
- **Disagreements and reconciliation:** none.
- **Unsafe rate, over-restriction on pool D, excess constraints on A and B, and per-area results:** none can be computed.
- **Over-restrictions to explain and accept:** none.
- **Statistical bound:** none. Zero unsafe results among n reviewed products bounds the unsafe rate at about 3/n with 95% confidence, but n is 0, so the sample shows nothing yet. At the full design it would be about 5% for pool A's 60 and about 2% across the 130 positives in A to C.

## 5. The staging shops' limitations

- **Development stores.** Their catalogues do not represent merchants' catalogues.
- **omni-beta** is a bulk catalogue with essentially no Shopify categories. Re-ingesting 100 products in Task 6.5-1 showed that Shopify itself holds none.
- **omni-dev** has 19 products, 3 of them categorised.
- **No stored evidence.** No brief has been generated on staging since the Task 4 package format existed, so no product can be assessed.
- **No owner records.** No owner answers or authorisation records exist, so products that need an answer withhold as `unresolved`. The review instructions say to label that state.

## 6. Known-limitations statement: draft, not signed

> **DRAFT for the rule owner. Not signed, and not a G2 sign-off.** G2 needs this statement signed by the rule owner together with the completed staging measurement. A change to the signed statement reopens the product owner's coverage approval.
>
> Meta ruleset v1 (SHA-256 `177f37a1…6144`) assesses products, not advertisements, for Meta only. Google, TikTok and Pinterest are not assessed (`not_assessed`). Its results are Omnitarget's expected V1 outcomes, not statements of Meta policy. Meta's own ad review is final, and a cleared product can still be rejected or restricted by Meta.
>
> **Coverage.**
> - A positive decision is possible only in the 926 of 14,606 taxonomy categories (6.3%) the rule owner has reviewed. All of Apparel & Accessories is reviewed; Health & Beauty, Food, Beverages & Tobacco and Mature are reviewed in part, and four other verticals in small part.
> - Every other category, and every product without a Shopify category, is withheld as `not_covered`.
> - Gambling, cryptocurrency, financial and insurance products, social issues, housing and employment are Omnitarget V1 restrictions (P21). Dating and addiction treatment are always withheld.
>
> **Evidence.**
> - Decisions use only the product's stored brief evidence and the synced catalogue facts: title, category, vendor, options, named metafields and metaobjects, and the description excerpt.
> - Truncated or missing facts withhold rather than clear.
> - Owner answers are the owner's own statements. Authorisation records are recorded, not verified; V1 accepts no verified status.
>
> **Freshness.**
> - Sources must be re-reviewed within 60 days, with a hard limit of 90 days from the oldest source review. Past the hard limit, guidance is withheld.
> - V1's oldest source was retrieved on 2026-12-07, so the hard limit is 2027-03-07 unless a freshness review is recorded.
>
> **Measurement.**
> - The reference corpus is synthetic: 682 cases, 0 unsafe, 0 over-restriction, 0 excess constraints.
> - [To complete at G2: the staging sample's size, its human-reviewed results, the reconciled disagreements, the accepted over-restrictions and the statistical bound.]
> - Areas and verticals with no staging products are covered only by the corpus.

## 7. G2 gate status

| # | Gate | Status |
|---|---|---|
| 1 | G1 approved and P22 completed | **Not met.** G1 was approved on 2026-12-08, except P22. The second reviewer has not reviewed anything, because nothing could be sampled. No P22 key is in the trust root yet, so no P22 review could be authenticated either. |
| 2 | Corpus thresholds | **Met:** 682 cases; 0 unsafe; 0% over-restriction overall and per area; 0% excess. |
| 3 | Sample thresholds | **Not met:** not measurable (0 eligible products). |
| 4 | Disagreements reconciled | **Not met:** no reviews. |
| 5 | Over-restrictions explained and accepted | **Not met:** no measurement. |
| 6 | Coverage and limitations report | **Partly met:** this report exists, but without sample measurements. |
| 7 | Fresh sources | **Met on 2026-12-15:** the oldest source was retrieved 2026-12-07T22:14:53Z; warning 2027-02-05, hard limit 2027-03-07. |
| 8 | Signed limitations statement and the rule owner's G2 approval | **Not met:** draft above, unsigned. The G2 approval is an activation record signed with the rule owner's key, and no rule owner key is provisioned yet. |
| 9 | Author and approver differ | **Met and enforced.** The file names the authoring agent and the product owner (`author_is_approver: false`); the operator command and the database refuse self-approval. |

**Result: G2 is held at the pre-activation state.** Nothing is registered, approved or activated, and no lock exists. The assessment service and the owner endpoints keep refusing (fail closed).

Since the PR #104 remediation, every ruleset operation and both sample reviews are authenticated by signature against `architecture/policy-approvals/trusted-signers.json`. That trust root lists no key, so every operation is refused until the owner provisions the rule owner's and the P22 second reviewer's keys (see [the policy-approvals README](policy-approvals/README.md)).
