# Vercel deployments

Development happens on `staging`, locally and against the staging Supabase
project. `main` and production change only at the production release.

| Git branch | Vercel (`omni-target-6gnl`) | Builds? |
|---|---|---|
| `main` | Production | Yes, unchanged until the release |
| `staging`, task and PR branches | Preview | **No** |

## No preview deployments

Preview builds of this project run with production-scoped variables, so none
are built. Two settings enforce this:

- `vercel.json` `ignoreCommand`, versioned with the code:
  `if [ "$VERCEL_ENV" = production ]; then exit 1; else exit 0; fi`
- The project's Ignored Build Step (Project Settings → Git) holds the same
  command, which covers branches whose `vercel.json` predates it.

Exit code 0 means "skip" and 1 means "build". A skipped push appears as a
`CANCELED` deployment that never receives runtime variables. Pull requests are
verified by the GitHub `Verify` and `Database` checks and by local testing.

## Online staging verification

Online checks use the dedicated staging deployment: Vercel project
`omni-target-staging`, on **`staging.app.omnitarget.co`**, with staging-only
variables. Never use an ad-hoc preview of the production project. (An earlier
plan named `app.staging.omnitarget.co`; that host is not used.)

- It is deployed by hand from an isolated worktree of `staging`; it does not
  build on push. The G2 review page has its own release plan (`g2-review.md`).
- Shopify webhooks for staging shops go to
  `https://staging.app.omnitarget.co/api/shopify/webhook`. Locally,
  `SHOPIFY_WEBHOOK_BASE_URL=https://staging.app.omnitarget.co` in `.env.local`
  makes installs, the access check and the daily reconcile keep subscriptions
  there. Production leaves the variable unset (`release-checklist.md`).
- Audit a shop's subscriptions with
  `src/modules/ingestion/webhook-destinations.live.test.ts`.
- The app's compliance webhooks (`customers/data_request`, `customers/redact`,
  `shop/redact`) are app-level, set in `shopify.app.toml`, and always go to
  production. Staging cannot receive them without a separate staging app;
  changing the toml would change production, so it is not done.
- Background jobs for staging run in a hosted worker (owner decision 2026-12-30). The Trigger.dev project has no staging environment and the
  plan cannot add one, so **until the release the staging site uses Trigger.dev's `prod` environment**, and the worker lives there with
  STAGING's values only (staging database, keys and URLs). The local dev worker (`pnpm dev:trigger`) is for work on the tasks themselves.
  - The staging Vercel project's `TRIGGER_SECRET_KEY` is that environment's key.
  - Deploy: `pnpm deploy:trigger:staging`, from an isolated worktree of `staging` with the staging `.env.local`. It uses
    `trigger.staging.config.ts`, which accepts only the `prod` (until the release) and `staging` environments, refuses an env file that does
    not point at the staging database, and syncs only the variables the tasks use (no AI, email or Meta keys).
  - The tasks' schedules run too, so a shop with an import still queued (`requested`) starts it with the first `import-reconcile` run
    (every 10 minutes).
  - **At the release** the environment gets production's own values (database, keys, URLs) and the staging site gets its own worker
    (`release-checklist.md`). Until then nothing production-owned may use this environment.
  - Trigger.dev asks for a card on file before it deploys on the free tier (a verification check, no charge).

## Production

Production configuration (variables, domains, deployment settings) is left
untouched until the release. See `release-checklist.md`.
