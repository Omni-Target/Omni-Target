# Phase 6.5: Meta ruleset v1 coverage and limitations report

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
