# Phase 5 continuation handoff

Written 2026-11-30 at `staging` = `db61806`, to start a new session at **Phase 5, Task 7 (Meta interest research)**. This is a pointer document: the facts live in the canonical documents below, which win over anything here if they disagree.

## 1. Read first (canonical documents and their authority)

| Document | Authority |
|---|---|
| `architecture/phase-5-intelligence.md` | **Phase 5 plan and results.** Design, order of authority, rules and defaults, task table, acceptance criteria, and each completed task's results |
| `architecture/phase-4-economics.md` | **The economics engine: the financial authority.** Policy versions (v3 active and approved), verdicts, budgets, campaign rules, attribution reconciliation, Phase 4 closure and its open validation items |
| `architecture/phase-3-data-model.md` | Shopify data corrections: catalogue fields, inventory, returns, data-quality flags (`src/modules/quality`), order attribution (0051) |
| `architecture/phase-2-ingestion.md` | Ingestion: bulk import, incremental sync, webhooks, Trigger.dev tasks |
| `architecture/phase-1-data-model.md` | Data model, tenancy, conventions |
| `architecture/decisions/0001-one-shop-one-workspace.md`, `0002-postgres-primary-r2-object-storage.md` | Accepted ADRs: one Shopify shop per workspace; Postgres for commerce data, R2 for objects |
| `architecture/capacity-measurements.md`, `retention-evaluation.md`, `storage-optimisation.md` | Capacity and retention evidence (pruning is **not** authorised) |
| `scripts/ops/runbooks/release-checklist.md` | **Everything production needs at release:** environment variables, migrations, Meta and Shopify steps, approvals. Add every new production requirement here |
| `scripts/ops/runbooks/*.md` | Operations: backups, deployments, credential keys, webhook rollout, brief archive |
| `AGENTS.md` / `CLAUDE.md` | This Next.js version differs from training data: read `node_modules/next/dist/docs/` before writing route or page code |

`PRE_SPEND_INTELLIGENCE_IMPLEMENTATION_HANDOFF.md` (repository root) predates the overhaul. It is not authoritative for Phase 5.

## 2. Architecture and binding decisions (summary; see the documents above)

- **Platform:** Next.js 16 on Vercel; Supabase Postgres (PostgREST RPC, service role only, RLS on every table); Trigger.dev for long-running and scheduled work; R2 for objects; Sentry; Clerk.
- **Modules:**
  - `src/modules/*` holds the domain modules;
  - SQL functions hold set-based evidence;
  - pure, versioned TypeScript rules decide;
  - every recommendation is recorded with its inputs and recomputes exactly.
- **Boundaries enforced by tests** (`src/platform/boundaries.test.ts`):
  - only `src/modules/economics` computes economics; other modules must not import its engine files, even for types;
  - the economics module never calls a language model;
  - the AI never produces a figure, location, interest or channel decision.
- **Order of authority (Phase 5):**
  1. The Phase 4 verdict stands.
  2. Phase 5 may only add `TARGET_MARKET_NOT_SERVICED` (blocks GO or PILOT) or a `NOT_READY` hold.
  3. It never changes `DO_NOT_LAUNCH`, `BLOCKED` or `INSUFFICIENT_DATA`.
- **Labels:** every Phase 5 output is labelled verified, inferred or unknown, and unknown evidence never blocks.

## 3. Phases completed

- **Phases S0–S2, 1, 2 and 3:** accepted. Security containment, canonical data model, ingestion, data corrections.
- **Phase 4 (economics): complete 2026-11-25.**
  - Policy **version 3** was approved by the CEO and activated by migration 0059: scale at 97.5% one-sided confidence, pause at 95%, test, daily and monthly limits all required, refund maturity of at least 60 days.
  - The attribution-reconciliation safeguard (0058, 0060) gates every scale-up.
  - PRs #69–#81; migrations 0052–0060.
  - Reports are private artifacts owned by the operator: the completion report and the CEO decision record.

## 4. Phase 5 so far (all merged into `staging`; Verify and Database CI green)

| Task | What | PR | Commit on `staging` | Migration |
|---|---|---|---|---|
| 1 | Audit and plan | #82 | `9dc0746` | none |
| 2 | One Meta API version, **v25.0**, in `src/lib/meta-api.ts` | #83 | `532a05e` | none |
| 3 | Market serviceability → `targetMarketServiced` (`src/modules/intelligence/serviceability.ts`); shop context now stores Shopify's `DeliveryProfile.default` as `default_profile` | #84 | `a0be10c` | none |
| 4 | Product geography with labelled scope (`geography.ts`) | #85 | `c55bd18` | 0061 |
| 5 | Channel fit from recorded order journeys (`channels.ts`) | #86 | `ef33d61` | 0062 |
| 6 | Product readiness under the economics verdict (`readiness.ts`) | #87 | `db61806` | none |

- **Migrations:** 0001–0062 are applied to the staging database. `main` is untouched (`ad56bfc`).
- **Code:** `src/modules/intelligence/` holds the pure rules, their tests, `repository.ts` (the RPC calls), and `geography.live.test.ts` (live geography and channels).

## 5. Task 7: Meta interest research (next)

**Scope:**
- **New module** `src/modules/intelligence/interests.ts`, with its tests.
- **Seeds** from the product's own evidence: Shopify category path, product type, title nouns and specification metafields.
  - Remove the "Online shopping" seed and the fashion-only rules of `src/lib/meta-interest-resolver.ts`.
  - AI-proposed terms, if used later, are hypotheses only.
- **Verification** of every interest through Marketing API **v25.0**, built from `META_GRAPH_BASE`: `search?type=adinterest` and `adinterestsuggestion`.
  - Interest search is read-only. Nothing is published, created or spent.
  - Record which token was used (the merchant's connected Meta token from `src/modules/credentials/meta.ts`, or the app token).
- **Stored per interest:** Meta's ID, name, path, topic, audience-size bounds, disambiguation, the seed that found it, the API version and the time verified. Terms not found are recorded as not found.
- **Storage:** migration **0063**, the next free number. The plan's task table says 0064 and 0065 because it predates tasks 3 and 6 needing none.
  - It needs service-role-only functions and RLS.
  - It must be included in shop deletion and the row count (`delete_shop_synced_data`, `shop_synced_row_count`), and added to the shop-keyed table guard in `supabase/tests/commerce.db.test.mjs`.
  - It needs a tested `.down.sql`.
- **Reuse:** research older than 30 days is re-verified before it is shown.
- **Relevance guards:**
  - audience lower bound of at least 200,000;
  - topic or commercial disambiguation;
  - gender only from the product's own evidence;
  - price tier only when price data exists, never assumed premium.
- **Framing:** interests are presented as Advantage+ audience suggestions, never as limits on delivery. Meta consolidated interests in Marketing API v24.0 (October 2025).
- **Reproducibility:** recomputation uses the stored API answers and never calls Meta.
- **Out of scope:** switching briefs and the existing callers of `resolveVerifiedMetaInterests` (`src/lib/insights-engine.ts`, `src/app/api/campaigns/generate/route.ts`, `src/app/api/generate-brief/route.ts`) is Task 8. So is any campaign creation or publishing.

**Acceptance:**
- every interest returned carries a Meta ID, the API version and its verification time;
- no unverified term appears as an interest, and no "Online shopping" default;
- results older than 30 days are re-verified;
- storage is isolated per shop, service-role only, and covered by shop deletion;
- unit, database and mocked-API tests pass;
- a live interest search on staging has its result recorded in the plan's Task 7 results. If no Meta token is available on staging, say so, and do not claim verification;
- Verify and Database CI are green.

## 6. Tasks 8 and 9

- **Task 8, integration.** Depends on tasks 3–7.
  - One recorded product assessment: serviceability, geography, channels, readiness and interests, with its rule versions, inputs and the economics run it used. Migration after 0063.
  - Briefs, PDF, plain text and planner render it. This replaces AI-written locations and interests (the prompt at `src/lib/insights-engine.ts:181-189` asks the AI for international cities).
  - The `NOT_READY` hold applies to displayed amounts.
  - AI boundary tests are extended.
  - Readiness's live check runs here.
- **Task 9, verification.** Depends on Task 8.
  - Live checks on omni-beta and the dev store.
  - A before-and-after comparison.
  - A completion report.
  - The Phase 5 rules and defaults table goes to the CEO for review.

## 7. Outstanding decisions, known issues, release requirements

- **Phase 5 defaults** (geography, channel and interest thresholds) are proposed and await CEO review at completion.
- **Phase 5 limits:**
  - which products a custom shipping profile holds is not read, so such countries are unknown;
  - market-level product availability is not read;
  - both test stores' orders were created through the API and carry no visit journeys, so channel fit is unknown there;
  - the dev store's orders have no shipping address.
- **Phase 4 validation still owed** (`phase-4-economics.md`, "Phase 4 closure"):
  - Meta deduplication between a merchant pixel and Omnitarget's Conversions API on a real account;
  - Meta's modelled conversions staying at or below 10%;
  - real cash-on-delivery data;
  - real campaign behaviour against the threshold study;
  - a campaign results and review screen (Phase 7);
  - the Meta results import (`ads_read` approval).
- **Open from Phase 3:**
  - the dev store's production `orders/paid` webhook subscription;
  - legacy snapshot cleanup steps 2–4;
  - the optional fulfilment-order scopes.
- **Not authorised:**
  - order pruning;
  - Supabase or Trigger.dev plan upgrades during development;
  - Meta campaign publishing or any advertising spend;
  - changing `shopify.app.toml` scopes without approval.
- **Release:** everything is listed in `scripts/ops/runbooks/release-checklist.md`, including:
  - migrations 0052–0062 and the policy v3 activation;
  - the post-release Meta API v25.0 checks.

## 8. Development rules

- **Branches:**
  - all work stays on `staging`, and every PR targets `staging`;
  - **never** touch `main`, production databases, production credentials, Vercel configuration or deployments;
  - no Vercel preview deployments.
- **Merging:**
  - one PR per task;
  - merge only when Verify and Database CI are green, and check they ran on the PR's head commit;
  - then fast-forward with `git merge-base --is-ancestor origin/staging <head>` and `git push origin <head>:staging`;
  - never force-push: merge `origin/staging` into a stale branch instead;
  - commit with the project's commit identity, as in `git log`.
- **Testing:**
  - unit: `node_modules/.bin/vitest run`;
  - lint: `node_modules/.bin/eslint src`;
  - type check: `node_modules/.bin/tsc --noEmit -p .`;
  - database: provision a fresh local database with `supabase/provision.mjs --baseline-only`, then `supabase/migrate.mjs up`, then `vitest run --config vitest.db.config.mjs`.
    - Long-lived local databases accumulate rows that can trip `imports.db.test`.
    - `migrate.mjs` prefers `SUPABASE_DB_URL` from `.env.local` (staging), so always set it explicitly for local runs.
  - live, against staging, read-mostly: `node --env-file=.env.local node_modules/vitest/vitest.mjs run --config vitest.live.config.mjs <file>`, with `LIVE_SHOP_DOMAIN` set to `omni-beta.myshopify.com` or `omni-dev-zyvisrxh.myshopify.com`. Live tests refuse anything but the staging project.
- **Staging migrations:**
  - apply with `supabase/migrate.mjs up --only NNNN` through the staging session pooler, retrying on timeouts, and confirm with `migrate status`;
  - credentials come only from `.env.local`; never print them.
- **Data and repository:**
  - this repository is public: no secrets, credentials or personal data in commits;
  - CLI account configuration lives in the operator's local notes, not here;
  - labelled synthetic test data only on the test stores.
- **New production requirements:** record each one in the release checklist.
