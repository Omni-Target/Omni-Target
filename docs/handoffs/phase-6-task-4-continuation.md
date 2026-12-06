# Phase 6 Task 4 continuation handoff

Written 2026-12-06, at the end of the Task 4 audit-remediation session. Updated the same day with the product owner's evidence-drift decision (section 6). This is a pointer document. The facts live in `architecture/phase-6-ai-reliability.md`: the Task 4 design ("Evidence package (Task 4)") and its results ("Task 4: product identity and the immutable evidence package", including "Audit remediation (2026-12-06)"). If this file and that one disagree, that one wins.

## 1. Context

- **Project:** Omnitarget.
- **Phase:** 6, AI reliability.
- **Task:** 4, product identity and the immutable evidence package.
- **PR:** #96 (https://github.com/Omni-Target/Omni-Target/pull/96), from branch `phase6/task4-evidence-package` into `staging`.
- **GitHub CLI:** use `GH_CONFIG_DIR=~/.config/gh-omnitarget` with `-R Omni-Target/Omni-Target`. The default `gh` account is a different one.

## 2. Git state (verified 2026-12-06)

| Commit | What |
|---|---|
| `57f0924` | The Task 4 implementation, as first audited |
| `b651ea1` | Merges `staging` at `cbf0f19` into the branch: PRs #97 and #98, the testing policy, the subagents and the subagent guard. Without it the guard hook is missing from the branch and every subagent tool call fails closed |
| `6ba1f16` | The audit remediation: the P1 price fix and its tests, and the Phase 6 document updates |
| `f70a714` | This handoff (documentation only) |
| the commit after `f70a714` | Records the product owner's evidence-drift decision in this file and the Phase 6 document (documentation only) |

- **Base:** `staging` at `cbf0f19`.
- **Working tree:** clean after each commit.
- **CI:** passed on `6ba1f16` (run 47699677752) and on `f70a714` (run 47700186552), Verify and Database each time. CI runs the full unit and DB suites.
- **PR state:** open, not merged, with no review comments.

## 3. Already built and accepted (do not redo; do not regress)

- **Immutable evidence packages:** canonical JSON keyed by SHA-256, append-only. They are built from the mirror rows and sealed after the economics and the assessment.
- **Package provenance:** every fact has its source, timestamps, validity and status. Nothing is labelled verified.
- **Campaign linkage:** `campaign_brief_versions.evidence_package_sha256`. `commit_brief_generation` stores the package and links the version in the same transaction as the debit.
- **Variations reuse the original package.** A variation that changes the product is refused.
- **Authenticated server-side product resolution** (`brief_evidence_source`), with workspace and shop isolation. Unknown, other-workspace and other-shop products all answer 404 `product_not_found` before any charge.
- **Browser-supplied product facts are rejected:** the nine removed request fields give 400 `invalid_request`.
- **Provenance and claimability boundaries:** tags, product type and the merchant's notes never support a claim.
- **Discount applicability fails closed:** `unknown` never counts as applying.
- **Compliance deletion** is the only way packages are removed (`erase_brief_evidence_packages`).
- **The model-spend and evaluation safeguards from Tasks 2 and 3** are untouched.

## 4. The independent audit and what happened to each finding

| Finding | Status |
|---|---|
| P1: the product's price came from unavailable variants and fell back to the mirrored price, then the AOV, then 50 | **Fixed in `6ba1f16`** |
| Product-specific evidence drift in package-backed variations | **Investigated. Product owner decided 2026-12-06** (section 6). **Not yet implemented: the next session's work** |
| P2: "Verified Catalog Claims from Shopify Metafields/Metaobjects" (`src/lib/insights-engine.ts:453`, `src/app/api/generate-brief/route.ts:220`) | **Recorded for Task 6** (F12 wording). Unchanged |
| P2: the 0066 down migration deletes stored packages | **Documented:** the schema is reversible, the data is not. A verified backup and restore path are needed before rolling back a database that holds packages |

## 5. Remediation in this session

**Changed in `6ba1f16`:**

| File | Change |
|---|---|
| `src/modules/briefs/evidence-package/build.ts` | `saleablePrices()` is new: `available_for_sale === true` and a positive canonical price. `lowestPrice()` uses it |
| `src/modules/briefs/evidence-package/targeting.ts` | The price is null when unknown. No mirrored, AOV or 50 fallback |
| `src/modules/briefs/evidence-package/prompt.ts` | The copy prompt's price range uses saleable variants only |
| `src/lib/store-data.ts` | New `TargetProduct` type (price `number \| null`). `StoreProduct` is unchanged |
| `src/lib/insights-engine.ts` | Takes `TargetProduct`. The prompt reads `Price: Not recorded` instead of substituting the AOV |
| `src/app/api/campaigns/generate/route.ts` | `productPrice` is omitted when unknown. `product_price` keeps using `lowestPrice()` |
| `package.test.ts` | 9 new tests, 2 updated assertions |
| `route.test.ts` | 2 new tests |
| `architecture/phase-6-ai-reliability.md` | The remediation section, the rollback caveat, the release-checklist note and the approval record |

**Who did what:**
- The `omnitarget-implementer` subagent implemented the approved plan. The principal agent audited its diff and added the copy-prompt range and the shared `saleablePrices()`.
- The `Explore` subagent traced the drift inputs. The principal agent checked the key claims against the code.

**Checks run in this session on the final tree:**

| Command | Result |
|---|---|
| `npx vitest run src/modules/briefs/evidence-package/package.test.ts src/app/api/campaigns/generate/route.test.ts src/app/api/campaigns/generate/targeting/route.test.ts` | 3 files, 98 tests passed |
| `npx vitest run src/platform/boundaries.test.ts` | 26 passed |
| `npx tsc --noEmit -p .` | clean |
| `npx eslint` on the changed files | 0 errors. One existing warning: `buildVerifiedFallbackHooks` unused in `insights-engine.ts` |

**Not run locally, on purpose:**
- the full unit suite and the DB suite (no SQL changed; CI ran both);
- builds, evaluations and live model calls.

The figures in the Task 4 results section from before this session (1,517 unit tests, 320 DB tests, the migration round trip) were reported by the earlier session and were not re-run here.

## 6. Open items

1. **Accepted policy, to implement next: current product metrics with snapshot provenance.** The product owner decided on 2026-12-06. It is not an open question.
   - **Immutable, from the original package:**
     - title and description;
     - the captured advertised price;
     - tags and product type;
     - catalogue claims;
     - the discounts active at capture.
   - **Refreshed from the latest snapshot:**
     - first-time-buyer ratio and repeat rate;
     - acquisition channel;
     - unit cost and the other performance metrics;
     - units, revenue and order velocity;
     - role and test readiness;
     - stock;
     - the store-wide metrics, including the AOV.
   - **Required:**
     1. The copy prompt and the targeting prompt use the same role, from the current snapshot. Today the copy prompt uses `pkg.calculated.gateway`, in `prompt.ts`.
     2. The margin is the package's captured price less the latest unit cost. Today `price_less_unit_cost` comes from the snapshot's first-variant price.
     3. Every version persists the source snapshot's identity and its actual timestamp.
     4. Every version also records its generation time, separately.
     5. Prefer an immutable snapshot reference. If one cannot reproduce the consumed values, use the smallest persistence change that does.
     6. The package is never modified.
   - **Verified constraint for item 5:** `shop_insights` is one row per shop, overwritten on each recompute (`supabase/migrations/0043_shop_insights.sql`). `shop_key` plus `computed_at` identifies a snapshot but cannot reproduce it later.
     - The brief's saved context already holds bounded store evidence (`boundBriefEvidence`, `src/modules/briefs/evidence.ts`). Check whether recording the consumed metrics there is enough before adding schema.
     - Any schema change would amend the unapplied 0066 or add a new migration. Choose with evidence.
   - **The full record** is in the Phase 6 document: "Product-specific evidence drift" and "Decision".
2. **Follow-ups recorded, not Task 4 work:**
   - the "verified" wording (Task 6, F12);
   - the legacy (non-package) routes still fall back to the mirrored price and the AOV;
   - targeting assumes a 60% first-time-buyer ratio when the snapshot lacks the product (`insights-engine.ts:399`);
   - "price less unit cost" comes from the snapshot's first-variant price.
3. **The evaluation run stage** was adapted to the new request in Task 4 but has not been re-run. Re-running it costs money and needs approval.

## 7. Approval boundaries

- **PR #96 is not merged.** Merging needs explicit approval.
- **Migration 0066 is not applied to the staging database.** It has been applied only to disposable local databases. Applying it needs explicit approval. Apply it before or with the code (see the release checklist in the Phase 6 document).
- **Tasks 5 and 6 have not started** and are not authorised.
- Nothing touched `main`, production or production credentials.

## 8. Next action

1. **Implement the accepted policy** (section 6, item 1) on this branch, as Task 4 work:
   - one role per generation, from the current snapshot;
   - the margin from the package's price and the current unit cost;
   - version-level snapshot provenance and generation time;
   - the package left untouched.

   Add focused tests, then update this file and the Phase 6 document.
2. **Then report** what needs separate approval: applying 0066 to staging, and merging PR #96. Do neither without it.
3. **Do not repeat** the price fix, the drift trace, the old audit or the documentation history. Start from this file and the Phase 6 document.
