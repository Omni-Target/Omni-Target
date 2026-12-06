# Phase 6 Task 4 continuation handoff

Written 2026-12-06, at the end of the Task 4 audit-remediation session. Updated the same day with the product owner's evidence-drift decision, and again after that decision was implemented (sections 2, 4, 5 and 6). This is a pointer document. The facts live in `architecture/phase-6-ai-reliability.md`:
- the Task 4 design: "Evidence package (Task 4)";
- its results: "Task 4: product identity and the immutable evidence package";
- in those results, "Audit remediation (2026-12-06)", its "Decision", and "Implementation of the decision (2026-12-06)".

If this file and that one disagree, that one wins.

## 1. Context

- **Project:** Omnitarget.
- **Phase:** 6, AI reliability.
- **Task:** 4, product identity and the immutable evidence package.
- **PR:** #96 (https://github.com/Omni-Target/Omni-Target/pull/96), from branch `phase6/task4-evidence-package` into `staging`.
- **GitHub CLI:** use `GH_CONFIG_DIR=~/.config/gh-omnitarget` with `-R Omni-Target/Omni-Target`. The default `gh` account is a different one.

## 2. Git state

| Commit | What |
|---|---|
| `57f0924` | The Task 4 implementation, as first audited |
| `b651ea1` | Merges `staging` at `cbf0f19` into the branch: PRs #97 and #98, the testing policy, the subagents and the subagent guard. Without it the guard hook is missing from the branch and every subagent tool call fails closed |
| `6ba1f16` | The audit remediation: the P1 price fix and its tests, and the Phase 6 document updates |
| `f70a714` | This handoff (documentation only) |
| `ec9b70b` | Records the product owner's evidence-drift decision (documentation only) |
| the commit after `ec9b70b` | Implements the decision: current performance figures with snapshot provenance, its tests, and the Phase 6 document and this handoff |

- **Base:** `staging` at `cbf0f19`.
- **Working tree:** clean after each commit.
- **CI:** passed on `6ba1f16`, `f70a714` and `ec9b70b` (Verify and Database each time). CI runs the full unit and DB suites. For the implementation commit's CI result, check the PR's checks.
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
- **The product's price** is the lowest saleable variant price, or unknown (the `6ba1f16` fix).
- **Current performance figures with snapshot provenance** (the decision, implemented; section 5).
- **The model-spend and evaluation safeguards from Tasks 2 and 3** are untouched.

## 4. The independent audit and what happened to each finding

| Finding | Status |
|---|---|
| P1: the product's price came from unavailable variants and fell back to the mirrored price, then the AOV, then 50 | **Fixed in `6ba1f16`** |
| Product-specific evidence drift in package-backed variations | **Decided 2026-12-06 and implemented** in the commit after `ec9b70b` (section 5) |
| P2: "Verified Catalog Claims from Shopify Metafields/Metaobjects" (`src/lib/insights-engine.ts:453`, `src/app/api/generate-brief/route.ts:220`) | **Recorded for Task 6** (F12 wording). Unchanged |
| P2: the 0066 down migration deletes stored packages | **Documented:** the schema is reversible, the data is not. A verified backup and restore path are needed before rolling back a database that holds packages |

## 5. The decision, as implemented

The full record is in the Phase 6 document, "Implementation of the decision (2026-12-06)".

**What it does:**
- **The package's catalogue facts stay as captured:** title, description, price, tags, product type, claims and discounts.
- **Performance figures are the current snapshot's:** role and test readiness, units, revenue, velocity, buyer mix, repeat rate, channel, unit cost, stock, average order value, locations and channel mix.
- **One role:** the copy prompt and the targeting prompt both use the product decision's role, else the gateway classification, from the same snapshot. The copy prompt no longer reads `pkg.calculated`.
- **The margin** is the package's lowest saleable price less the current unit cost. It is null, with a reason, when either is unknown or the currencies differ. The targeting prompt and the brief's saved `storeInsights` (the page's break-even ceiling) both use it.
- **Provenance:** each new version saves `brief_data.performanceMetrics`, holding:
  - the snapshot's `shop_key`, `computed_at`, `as_of` and `schema_version`;
  - the product and store figures consumed;
  - the role, new-launch status and margin given to the prompts;
  - whether targeting was generated or reused.

  The generation time stays `brief_data.generatedAt`.
- **No schema change:** `shop_insights` is overwritten, so the version records the figures themselves. 0066 is unchanged.
- **The package is never modified.** Refreshed figures are never written into it.
- **Legacy variations** record only the snapshot reference.

**Changed files:**

| File | Change |
|---|---|
| `src/modules/briefs/evidence-package/performance-metrics.ts` | New. The record, `productRole()`, `priceLessUnitCost()` |
| `src/modules/briefs/evidence-package/build.ts` | `num`, `snapshotTopLocations()` and `snapshotTopChannel()` exported, without changing behaviour (package output and hashes unchanged) |
| `src/modules/briefs/evidence-package/prompt.ts` | `copyPromptInputFromPackage` takes the record |
| `src/modules/briefs/evidence-package/targeting.ts` | The target product's margin |
| `src/app/api/campaigns/generate/route.ts` | Builds the record once, passes it to the copy prompt, saves it, `isNewLaunch` from it, `storeInsights` from the targeting inputs |
| `package.test.ts` | 11 new tests; existing prompt tests pass the record |
| `route.test.ts` | 4 new tests, 1 extended; the snapshot and its stored time are replaceable per test |
| `boundaries.test.ts` | 1 new test |
| `architecture/phase-6-ai-reliability.md`, this file | Updated in place |

**Who did what:**
- **The principal agent:**
  - did the discovery and the design;
  - audited the diff and the tests;
  - fixed one formatting slip in `route.test.ts`;
  - ran the checks below;
  - wrote both documents.
- **The `omnitarget-implementer` subagent** implemented the approved plan.
  - Its report that 9 of the new tests fail on the previous code was not re-run by the principal agent.
- **No `Explore` or `omnitarget-debugger` was used.** The discovery was narrow, and nothing failed.

**Checks on the final tree, run once by the principal agent:**

| Command | Result |
|---|---|
| `npx vitest run src/modules/briefs/evidence-package/package.test.ts src/app/api/campaigns/generate/route.test.ts src/app/api/campaigns/generate/targeting/route.test.ts src/platform/boundaries.test.ts` | 4 files, 140 tests passed (124 before) |
| `npx tsc --noEmit -p .` | clean |
| `npx eslint` on the eight changed files | no errors, no warnings |

**Not run locally, on purpose:**
- the full unit suite and the DB suite: no SQL, shared infrastructure or test configuration changed, and CI runs both;
- the build, evaluations and live model calls.

## 6. Open items

1. **Follow-ups recorded, not Task 4 work:**
   - the "verified" wording (Task 6, F12);
   - the legacy (non-package) routes still fall back to the mirrored price and the AOV, and use the snapshot's own margin;
   - targeting assumes a 60% first-time-buyer ratio when the snapshot lacks the product (`insights-engine.ts:401`);
   - the brief page says "No unit cost is recorded" when the margin is unknown only because no variant is saleable;
   - nothing in the brief view reads `performanceMetrics` yet: that is frontend work, which comes after the logic phases.
2. **The evaluation run stage** was adapted to the new request in Task 4 but has not been re-run. Re-running it costs money and needs approval.

## 7. Approval boundaries

- **PR #96 is not merged.** Merging needs explicit approval.
- **Migration 0066 is not applied to the staging database.** It has been applied only to disposable local databases. Applying it needs explicit approval. Apply it before or with the code (see the release checklist in the Phase 6 document).
- **Tasks 5 and 6 have not started** and are not authorised.
- Nothing touched `main`, production or production credentials.

## 8. Next action

1. **Separate approvals, in this order:**
   1. Apply 0066 to the staging database.
   2. Then merge PR #96.

   Do neither without explicit approval.
2. **Do not repeat** the price fix, the drift trace, the decision's implementation, the old audit or the documentation history. Start from this file and the Phase 6 document.
