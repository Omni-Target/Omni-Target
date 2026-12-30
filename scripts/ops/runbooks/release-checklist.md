# Production release checklist

Everything the modernisation adds that production needs at the release. Until
then, production is left untouched: these items are configured only when the
release starts. Add to this file whenever implementation introduces something
production will need.

## Decisions that must be settled before release

- **Phase 5 defaults (CEO review).** The production release does not start until the CEO has settled the review
  "Omnitarget Phase 5 defaults: CEO review" (`architecture/phase-5-intelligence.md`, "Rules and defaults" and
  "Phase 5 closure"):
  - each of the 15 rules is approved or changed;
  - the CEO has decided whether briefs saved before Phase 5 keep their labelled AI suggestions;
  - the CEO has decided whether the suggested age range and gender stay AI suggestions.

  Record the outcome in the plan's closure. A changed default is a code change with a new rule version, merged and
  verified on staging before the release.
- **The Meta eligibility gate (product owner, 2026-12-27).** The production release does not start until the gate is
  approved, in place and verified on staging, with a clear way for a merchant to resolve a policy question. The active
  ruleset expires on 7 March 2027. The migrations it needs (0070, 0070a, 0071 and 0072) have been on the staging database since
  2026-12-27. Production gets them at the release.
- **The quality of the generated ads (Phase 6).** Phase 6 closed on 2026-12-29 with this as a known limit: Task 6 is
  QUALITY NOT READY, because its last evaluation missed three targets.
  Merchants see and can use an ad as soon as it is saved, so nobody reads it for them first. The production release does
  not start until the product owner has accepted the checks that stand in for that reading
  (`architecture/phase-6-ai-reliability.md`, D26 and "How Phase 6 closed").
- **How long credits last (product owner, 2026-12-30: look at this again before the release).** The credit packs
  (`src/lib/credit-packs.ts`) and both credit emails (`src/emails/credit-low.tsx`, `src/emails/credit-exhausted.tsx`)
  say that credits are valid for 12 months. Nothing in the code ends them: a bought credit does not expire. Decide which
  is right, then change either the words or the code, so that merchants are told what really happens.
- **Not needed for the release (product owner, 2026-12-27):** the attestation and invitation system (Phase 6, Task 7,
  removed) and supporting documents (Task 8, not built). They add no migration, storage or malware scanner to this
  checklist (`architecture/phase-6-ai-reliability.md`, D15 and D18).

## Environment variables

Staging values come from `.env.local` (and, for the staging deployment, Vercel
Preview scoped to `staging`). Production gets its own value for each, never a
copy of staging's.

| Variable | Introduced | Purpose | Production action |
|---|---|---|---|
| `APP_ENCRYPTION_KEY` | Phase 1 task 4 | AES-256-GCM key for stored Shopify and Meta credentials | Generate a new key (`credential-keys.md`), keep a recovery copy, set as sensitive |
| `APP_ENCRYPTION_KEY_VERSION` | Phase 1 task 4 | Version of the current key | `1` |
| `APP_ENCRYPTION_PREVIOUS_KEYS` | Phase 1 task 4 | Older keys kept for decryption during rotation | Unset at first release |
| `CRON_SECRET` | S1 / Phase 1 task 3 | Authorises the cron routes (`process-deletions`, `reseal-credentials`, …) | Generate; Vercel sends it to scheduled crons |
| `NEXT_PUBLIC_SENTRY_DSN` | S2 | Error reporting | Production DSN of Sentry project `omni-target` |
| `NEXT_PUBLIC_SENTRY_ENVIRONMENT` | S2 | Environment label | `production` (or unset) |
| `SENTRY_AUTH_TOKEN` | S2 | Source-map upload at build | Build-time secret |
| `PAYMENTS_STRIPE_ENABLED` | S2 (SEC-08) | Stripe checkout initiation | Leave unset (off) unless decided otherwise |
| `PAYMENTS_PAYSTACK_ENABLED` | S2 (SEC-08) | Paystack initiation | Leave unset (off) unless decided otherwise |
| `POLICY_OWNER_API_ENABLED` | Phase 6.5 close-out | The `/api/policy` owner endpoints and the brief page's Meta check | Leave unset (off) until the owner approves it for this deployment. OA-5 allows staging only |
| `META_RECOMMENDATION_ENABLED` | Phase 6.5 close-out | `POST /api/meta/recommendation` | Leave unset (off) until migration 0070 and its prerequisites are in place and the owner approves it for production. On for staging only since 2026-12-30 |
| `SHOPIFY_TOKEN_REFRESH_DISABLED` | S1 | Stops token refresh on an environment sharing tokens | Unset in production |
| `SHOPIFY_TEST_BILLING` | S0 (SEC-12) | Allows Shopify test charges to grant credits | Unset in production |
| `CHROMIUM_PACK_URL` | Before the modernisation; found missing on staging in Phase 6 task 12 | Where the server gets Chromium to make a brief's PDF. Without it, "Download PDF" answers 500 and the page opens the print window instead | The address in `.env.example`; its version must match `@sparticuz/chromium-min` in `package.json`. Then download one brief as a PDF |
| `ANTHROPIC_API_KEY` | Before the modernisation; models changed in Phase 6 (D21) | Writes and checks every brief | A production key with access to `claude-sonnet-5-6` and `claude-opus-5-6`. Opus 5.6 needs 30-day data retention on the account. Without either model every brief fails, uncharged |
| `LOG_LEVEL` | Phase 1 task 1 | Structured logger level | Unset (`info`) |
| `REDACTION_SUPPRESSION_KEY` | Phase 2 task 2 | Keys the digests that stop redacted customers and orders from being stored again (migration 0031) | Generate 32 random bytes, base64-encoded, and set it as sensitive in Vercel production and Trigger.dev Production. Keep a recovery copy with the key custodian. Never replace it without keeping the old key: digests made under a lost key can't be matched, and redacted data could return |
| `TRIGGER_SECRET_KEY` | Phase 2 task 3 | Lets the app trigger Trigger.dev tasks. Locally it is the Development key (`tr_dev_…`) in `.env.local` | The Trigger.dev project's Production secret key (`tr_prod_…`), set in Vercel production only |
| `DATABASE_QUOTA_MB` | Phase 1 task 10 | Database quota for capacity alerts (60% / 75%) and the import pre-flight check | The production plan's database size in MB, e.g. `8192` on Pro (`architecture/capacity-measurements.md`) |
| `BRIEF_ARCHIVE_PUBLIC_KEY` | Phase 1 task 9 | Encrypts archived briefs (ops tool only, not the app) | Generate a production key pair with `brief-archive.mjs keygen`; the private key goes to the custodian (`brief-archive.md`) |
| `BRIEF_ARCHIVE_R2_BUCKET`, `BRIEF_ARCHIVE_PREFIX` | Phase 1 task 9 | Where archived briefs go (ops tool only) | The production backup bucket, prefix `brief-archive/<production ref>` |
| `BRIEF_ARCHIVE_R2_ACCESS_KEY_ID`, `BRIEF_ARCHIVE_R2_SECRET_ACCESS_KEY` | Phase 1 task 9 | R2 token for the archive (ops tool only) | A token scoped to that bucket, with read, write and delete |

## Database

- Apply migrations from production's current state through the latest
  (0012 RLS lockdown and 0013 onward, 0018 workspaces, 0019 leases,
  0020 credentials, 0021 credit ledger, and later ones), after a verified
  production backup.
- Run the legacy migration (task 6) as a dry run first, review the report,
  then apply it. It gives each legacy account its own workspace, opens its
  credit balance, records its purchases and attributes its history:
  `DATABASE_URL=… node scripts/ops/legacy-migration.mjs --expect-ref <production ref>`
  (dry run), then the same with `--apply`. Review `credit_opening_reviews`,
  contested or unresolved `legacy_shop_claims`, and `legacy_orphans`.
- Plaintext credential columns are cleared only after a verified backup and
  restore: `--apply --clear-plaintext --backup-verified`.
- Phase 4 (economics) adds migrations 0052–0060. They need no new environment variable and no new schedule.
  - **0057** writes policy version 3 as a **draft** (separate scaling 97.5% and pausing 95% confidence, all three spending limits required, refund maturity at least 60 days). Version 2 stays active until the CEO decides on the scaling confidence; activating version 3 is a later migration that also records the approval. Release with whichever version is then active.
  - **0058** adds attribution reconciliation (`campaign_reconciliation_evidence`, manual reviews) and records every campaign evaluation; **0060** corrects how far Shopify's order data is taken to reach. Under version 3 no campaign is scaled unless Meta's purchase count reconciles with Shopify's orders or a review is recorded. Reconciliation reads the orders sync, so the incremental sync (webhooks) and the daily reconcile must be running in production.
  - **0059** activates version 3 (approved by the CEO on 2026-11-25) and retires version 2. Apply 0052–0060 in order; production then runs version 3.
  - **0052** writes economics policy version 1. **0056** (finalisation) retires it and makes version 2 active with `approval = 'pending'`. Once the CEO decides on the policy (`architecture/phase-4-economics.md`, "Policy defaults" and "Finalisation"), either approve version 2 (`approval`, `approved_by`, `approved_at`) or insert the approved values as version 3 and activate it. Never edit a written version: the database refuses it.
  - **0056** requires `fx_as_of` on every campaign result (existing rows are backfilled with the time they were entered, and the pair from the campaign and shop currencies), adds variant-scoped inputs and the merchant's choice of when Meta counts a purchase (`purchase_event_basis`). Until a merchant sets it, the engine uses the lower break-even. Its `.down.sql` keeps version 2 retired, because recorded runs reference it.
  - After release, production's revenue-tier budget engine (main@ad56bfc) is replaced. Briefs saved earlier keep their stored plan.
  - Merchants must enter their costs and limits in Settings before any budget amount is recommended.
  - Staging holds labelled synthetic economics data for omni-beta (inputs and three ended campaigns entered by `phase4-verification-synthetic`). It never reaches production.
  - Not verified before release: whether Meta deduplicates a merchant pixel's checkout Purchase against Omnitarget's paid-order Purchase for the same order. Advise merchants to send purchases from one source until checked.
- Phase 5 (product intelligence) adds migrations 0061–0064, applied after 0060 in order. They need no new environment variable and no new schedule.
  - **0061** adds product geography evidence and **0062** product channel evidence: read-only functions over the mirror.
  - **0063** adds Meta interest research: `product_interest_research` and `product_interests`, written only through `record_product_interest_research`, and included in shop deletion. Production starts with no research; each product's is made on first use and verified again with Meta after 30 days.
  - **0064** adds recorded product assessments (`product_assessments`, written only through `record_product_assessment`, included in shop deletion). It references 0054's economics runs and 0063's interest research, so apply it after both.
  - **Briefs change at release:**
    - a new brief's locations, channels and Meta interests come from its product's recorded assessment, and the AI no longer suggests any;
    - a product that is not ready to advertise has its budget amounts held;
    - briefs saved before the release keep the AI suggestions they stored, labelled as such.
- Phase 6 (AI reliability) adds five migrations. Apply all migrations in number order, each **before** the code of the release:
  - **0065** adds the record of every model call. Without it, each record fails to save and only a log line says so.
  - **0066** adds the evidence packages. Without it every new brief fails, uncharged. Its down migration deletes the stored packages, so once any exist, roll back only with a verified backup. Afterwards refresh each shop's context, so that discounts carry their scope.
  - **0073** adds the brand voice. Without it every new brief fails, uncharged. Its down migration deletes the saved settings.
  - **0074** allows the final reader's step in the usage log.
  - **0075** widens two checks on `product_assessments` and adds an optional tax rate. Without it, the assessment of a product with unknown costs or an expected loss cannot be saved.
  - The Meta gate's own migrations (0070 to 0072) come between them. See `architecture/phase-6.5-policy.md`. Once a gated brief exists, 0072 cannot be taken back.
- Phase 6.5 (advertising policy): **0069** moves the five ruleset lifecycle functions from `service_role` to the `policy_operator` role (PR 1, decision D1). After it, the application's service-role key can't change a policy ruleset. Production needs all of the following:
  - **Apply 0069 after 0067 and 0068,** with the hardened runner: `node supabase/migrate.mjs up --only 0069` (verified TLS against the pinned roots since PR 0), under the release's own authorisation.
  - **Checks before applying:** the target's identity, the latest migration 0068, no `policy_operator` role, exactly `postgres=X` and `service_role=X` on each of the five functions, and no CREATE for PUBLIC on schema `public` (0069 refuses it). Save a snapshot of the function permissions and role memberships.
  - **Checks after applying:** `supabase/tests/sql/0069_policy_operator_role.verify.sql`, with every row `ok`, `authenticator` included. `service_role` still runs `policy_ruleset_oldest_source_review`.
  - **The `postgres` credential.** The migration role's credential owns the functions and is the only one that can switch to `policy_operator`. It stays with the database administrators, never in Vercel, Trigger.dev or any application environment.
  - **Rollback reopens B-1.** The down script gives the five functions back to `service_role`. Never roll back without the owner's written authorisation and the governance in `supabase/migrations/README.md` ("0069 and the policy operator role"), and once a ruleset is active, only with the owner's explicit acceptance.
  - **The operator command is staging-only today.** `scripts/ops/policy/staging.ts` refuses any other target. Running it against production needs its own authorisation and change.
- Trim existing briefs to bounded evidence (task 9, `brief-archive.md`):
  1. Restore a fresh production backup locally, and prove every brief renders identically once trimmed (`VERIFY_STORED_BRIEFS=1 … pnpm test:db src/modules/briefs`).
  2. Take and verify a new backup.
  3. Run `brief-archive.mjs archive` as a dry run.
  4. Run it with `--apply --backup-verified --identity-file …`.
  5. Run `prune --apply` daily until the archives expire (30 days).

## Platform

- Supabase plan: Pro is the intended production starting plan (ADR 0002, decision 6; measurements in `architecture/capacity-measurements.md`). Approve the upgrade during the release; nothing is upgraded before. Set `DATABASE_QUOTA_MB` to the plan's disk size (`8192` for Pro's included 8 GB).
- **Trigger.dev** (project `proj_owlfjcsbkqwtsyyykwqd`):
  - **Deploy.** Deploy the tasks to the Production environment with `trigger deploy --prod --profile omnitarget`. Pass `--native-build` or `--local-build`, because `@depot/cli`'s install script is disabled in `pnpm-workspace.yaml`.
  - **Environment variables.** Set the production variables in the Trigger.dev Production environment too, since the tasks run there, not on Vercel. The workers need:
    - `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`;
    - `APP_ENCRYPTION_KEY` and `APP_ENCRYPTION_KEY_VERSION`;
    - `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`, for token refresh;
    - `REDACTION_SUPPRESSION_KEY`;
    - `NEXT_PUBLIC_SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_ENVIRONMENT`;
    - the R2 variables (`R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_JSONL_BUCKET_NAME`): bulk staging, and customer data exports (task 9), which are always written;
    - `CLERK_SECRET_KEY` and `RESEND_API_KEY`, to email the workspace owner when a customer data export is ready (task 9).
  - **Schedules.** These tasks declare their own schedules, created on deploy:
    - `summary-maintenance` (Phase 2 task 8): every six hours at minute 20, with a 30-minute start window;
    - `compliance-maintenance` (task 9): hourly at minute 40, with a 10-minute start window.
    - `sync-sweep` (task 10): every 10 minutes, with a 2-minute start window;
    - `import-reconcile` (task 6): every 10 minutes, with a 2-minute start window. Vercel's Hobby plan allows only daily cron jobs, so the 10-minute reconcile runs here; `vercel.json` keeps the Vercel route as a daily backstop (04:45).
    - `sync-reconcile` (task 10): daily at 03:30, with a 30-minute start window. Since Phase 3 it also refreshes catalog definitions and referenced metaobjects, locations and refunds' line items.
    - `insights-refresh` (task 11): every six hours at minute 50, with a 30-minute start window. It rebuilds store snapshots older than six hours.
    - `shop-context-refresh` (Phase 3 task 5): daily at 04:20, with a 30-minute start window. It reads shop details, markets, delivery zones, policies, locales, analytics, discounts, marketing history and the storefront logo for shops whose stored context is over 20 hours old.

    The store snapshot itself is the `shop-insights` task (task 11), on a `small-2x` machine. It is requested after imports, after sync runs that changed orders or products, by `insights-refresh`, and when a merchant refreshes. The dashboard shows no store data for a shop until its first snapshot exists. After the release, run `insights-refresh` once from the dashboard, so every connected shop gets one without waiting six hours.

    The shop context is also read after each import and by `shop-insights` when it is missing or over a day old. After the release, run `shop-context-refresh` once before `insights-refresh`, so every connected shop's snapshot has its context.

    Confirm in the Production dashboard that all seven are attached and that their first runs complete. The Free plan allows 10 schedules.
  - **Incremental sync** (task 10). Shops get GraphQL webhook subscriptions to `${base}/api/shopify/webhook` on install and reconnect, and from the daily reconcile. Since Phase 3 task 1 these include `app/uninstalled` and `shop/update`, and the install-time REST registrations (`orders/paid` and the same two) use the same endpoint rule. `base` is `SHOPIFY_WEBHOOK_BASE_URL`, falling back to `NEXT_PUBLIC_APP_URL`, and must be HTTPS; in production, leave the variable unset so the app URL is used. Set the same values in the Trigger.dev Production environment. Check a shop's subscriptions after the first install, and watch `sync-sweep` for dead events.
  - **Customer data requests** (task 9). Vercel production needs the R2 variables too: the download route and the post-redaction cleanup read the private bucket. Exports live under `compliance-exports/` in `R2_JSONL_BUCKET_NAME`. That bucket must keep no expiry rule shorter than 30 days, and today it has none. Deadline escalations reach Sentry with the tag `job:compliance-deadline`: add an alert rule for it.
  - **Plan.** Choose Hobby or Pro from measured run volume, and get it approved before purchase.
  - **Login profile.** Use the `omnitarget` profile; the machine's default profile belongs to another organisation.
- Capacity snapshots: `/api/cron/capacity` runs daily from `vercel.json` once production deploys; confirm the first snapshot and that Sentry receives its alerts.

- The G2 review page (`/g2/review`, Phase 6.5) is public and has no switch. It is for G2 on the staging site: unless
  the owner decides otherwise, remove `src/app/g2` before the production release (`g2-review.md`).
- Vercel production: production variables above, crons from `vercel.json`, and
  the production domain. Preview builds stay off (`deployments.md`).
- Shopify app: compliance webhook URLs and scopes in `shopify.app.toml` point to
  production.
- Meta app (Phase 5, task 2): every Meta call moves from v19.0 (expired; Meta was answering through its automatic
  upgrade) to **v25.0**, set once in `src/lib/meta-api.ts`. After release, confirm in the Meta app dashboard that
  Facebook Login still grants the requested permissions, send a Conversions API test event from a paid test order,
  and confirm interest search returns results. Recheck Meta's version changelog before each release; when v25.0
  nears its expiry, change the one constant.
- Meta interest research (Phase 5, task 7) is read only: it searches Meta's targeting options and publishes, creates
  and spends nothing.
  - **Token.** It uses the shop's connected Meta token when there is one, and otherwise the app token built from
    `META_APP_ID` and `META_APP_SECRET`. Both are already needed for Meta login. Research runs in the brief routes on
    Vercel (generation, recalculation and saving a brief, task 8), so both must be set in Vercel production, or research
    reports itself unavailable and the brief shows no interest.
  - **Rate limits.** App-token requests count against the app's Graph API rate limit. A product takes at most about a
    dozen requests and is reused for 30 days. Watch for `interest-research` warnings in the first week.
  - **After release.** Research one live product and confirm its interests are recorded with Meta IDs
    (`product_interests`), with the token kind expected.

## Shopify approvals

- **Bulk operations** (Phase 2 task 4). Enable bulk query operations for the production app in the Dev Dashboard under Access requests; access is granted immediately.
  - Access lapses after 31 days without a bulk operation. The daily reconcile keeps it active, so confirm that reconcile is scheduled.
  - Without it, every import fails with `not_enabled`.
  - On the dev store, existing installations' tokens were invalidated after this change. Plan for merchants needing to reconnect.

- **`read_all_orders`: a prerequisite for complete historical ingestion** (task 11, decision 6). Request it in the Partner Dashboard under API access requests, and record the outcome here. Without it:
  - a shop's orders are readable for 60 days only, and Phase 2 imports 60 days and marks the orders domain partial (`orderHistoryWindow`, `src/modules/retention/policy.ts`);
  - the 24-month detailed window and the monthly summaries cover only what was imported.

  Status: **approved by the CEO** (Phase 2 decision 1). In effect on both test installations, the dev store and omni-beta: each grants all 20 scopes, and the full 24-month order window applies. The dev store reaches orders older than 60 days (Phase 2 task 1; verified 2026-11-19).

  At release, confirm Shopify's approval in the Partner Dashboard. Every production installation is checked before its import (`checkShopAccess`, recorded in `shop_access`).
- **Protected customer data, Level 1** (orders and customers), and whichever Level 2 fields are used: confirm the approvals before Phase 2 reads those fields.
- **Compliance webhooks act on mirrored data** from migration 0030:
  - `customers/redact` deletes the customer's row and clears identifying fields on their orders;
  - `customers/data_request` stays open, with a Sentry warning, while data is held.

  The fulfilment path for data requests is a Phase 2 deliverable; until it exists, fulfil manually within 30 days.

## Order retention (task 11, migration 0030)

- **Policy:** 24 months of detailed orders and line items, with permanent monthly product, store and anonymised cohort summaries.
- **Pruning is not implemented and not authorised.** It needs a separate approval and a verified production backup and restore before any job exists.
- **The summaries need a schedule.** `refresh_monthly_aggregates` must run after imports and daily (Phase 2). Without it, `retention_status` reports months beyond the window as unsummarised.
- Backups: production needs its own bucket, backup role, R2 tokens, age keys
  and schedule (`backups.md`).
