# Database migrations

Versioned, ordered SQL migrations applied by [`supabase/migrate.mjs`](../migrate.mjs)
— a small migrate-mongo-style runner for Postgres/Supabase.

## Fresh databases

An empty database (CI, or a local throwaway Postgres) is built from the schema baseline at migration 0017 plus every later migration:

```bash
DATABASE_URL=postgresql://... node supabase/provision.mjs
```

See [`supabase/baseline/README.md`](../baseline/README.md). Existing databases, including staging, keep using `pnpm migrate`.

A connection passed in the environment always takes precedence. `.env.local` is read only when none is set.

## Setup (one-time)

The Supabase **service-role key cannot run DDL**, so the runner connects to
Postgres directly. Add a connection string to `.env.local`:

```
SUPABASE_DB_URL=postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres
```

Get it from the Supabase dashboard → **Project Settings → Database → Connection
string**. Use the **Session pooler** (port `5432`, IPv4-friendly) or the
**Direct connection** — **not** the transaction pooler on port `6543`, which
doesn't support the migration transactions. `DATABASE_URL` / `POSTGRES_URL` are
also accepted.

## Connections and TLS

**Local databases** (host `localhost` or `127.0.0.1`: development, CI and
`provision.mjs` throwaways) work as before. There is no TLS, and the connection
string goes to `pg` exactly as written.

**Any other host gets verified TLS, or no connection at all**
([`supabase/migrate-connection.mjs`](../migrate-connection.mjs)):

- The server's certificate must chain to the pinned Supabase root CAs in
  [`evals/brief/net/supabase-root-cas.pem`](../../evals/brief/net/supabase-root-cas.pem)
  and nothing else, not the system trust store. The bundle's fingerprints are
  checked when it loads (`evals/brief/stages/pooler-tls.mjs`).
- The certificate must match the host name in the connection string, which is
  also sent for SNI.
- If either check fails, or the server offers no TLS, the run stops before the
  user name or password is sent.

The dashboard connection string above needs no change. You may add
`?sslmode=verify-full`: it asks for exactly what is enforced.

These are refused before connecting, with a message and exit code 1:

| Refused | Why, and what to do |
|---|---|
| Any other `sslmode` (`disable`, `allow`, `prefer`, `require`, `verify-ca`, `no-verify`) | It asks for weaker checks. Remove it. |
| Any other query parameter, including `sslrootcert`, `sslcert`, `sslkey`, `ssl`, `uselibpqcompat`, `sslnegotiation`, `host`, `port`, `user`, `password`, `options` and `application_name` | `pg` would let it replace the enforced settings. Remove it. |
| An IP address as the host (IPv4, IPv6, or a loopback address other than `127.0.0.1`) | The certificate is verified against a name. Use the DNS host name. |
| Anything other than a `postgres://` or `postgresql://` URL with a host (key=value strings, Unix socket paths) | Use the URL form. |

Local or remote is decided from the parsed host, never from the text. So
`user:pass@localhost:5432@db.example.com`, or a `?host=` parameter, is treated
as remote.

The trusted roots change only by changing the pinned bundle and its
fingerprints, through review. No setting or environment variable replaces them,
and `PGSSLMODE` and `NODE_TLS_REJECT_UNAUTHORIZED` have no effect on these
connections.

This covers `migrate.mjs` (`pnpm migrate*`) only. `provision.mjs` and
`schema-catalog.mjs` still connect to a hosted database without certificate
verification, until they are hardened separately.

## Commands

```bash
pnpm migrate              # apply all pending migrations
pnpm migrate --only 0013  # apply exactly one pending migration (id or NNNN prefix)
pnpm migrate:status       # show applied / pending
pnpm migrate:down         # roll back the last applied migration
pnpm migrate:down --only 0012   # roll back one specific applied migration
pnpm migrate:create "add widgets table"   # scaffold the next NNNN_*.sql file
```

## How it works

- Migrations are `NNNN_name.sql` files, applied in filename order.
  A letter after the number (`0070a`) places a migration between two numbers when
  the next one is already reserved.
- Applied migrations are tracked in `public.schema_migrations` (created
  automatically), so each runs **exactly once** — re-running `pnpm migrate` is
  safe.
- Each migration runs inside its **own transaction**: on error it is rolled back
  and the run stops, leaving the database consistent.
- Migrations should still be written idempotently (`create table if not
  exists`, `create or replace function`) so a manual partial apply can be
  reconciled cleanly.

## Rollbacks

`pnpm migrate:down` runs an optional companion file `NNNN_name.down.sql` for the
most recently applied migration, then removes its tracking row. If no `.down.sql`
exists, it refuses rather than guessing. Write down scripts only where a safe
reversal exists (dropping tables in production loses data).

> Note: statements that cannot run inside a transaction (e.g.
> `CREATE INDEX CONCURRENTLY`) need their own dedicated migration handling and
> are not supported by the default transactional runner.

## Client-role lockdown (0012) — rules for every later migration

`0012_rls_lockdown.sql` enables RLS on every table in `public`, revokes all
privileges from the client roles `anon` and `authenticated`, and removes the
default privileges that would re-grant them on new objects. The application
only uses the service-role key, which bypasses RLS. When writing new
migrations:

- New tables get no client-role access automatically; keep it that way. Enable
  RLS explicitly anyway (`alter table … enable row level security`) so the
  intent is visible in review.
- New functions no longer receive `EXECUTE` through `PUBLIC`. Grant it to
  `service_role` explicitly (as 0009/0010 do) — default privileges cover
  functions created by the migration role, but explicit grants keep reviews
  honest.
- Never grant anything to `anon`/`authenticated`. The single exception is
  `public.keepalive_ping()` (temporary, until nightly backups replace the
  keep-alive workflow).
- From 0018, tables whose rules matter (workspaces, bindings, lifecycle and
  compliance records) give `service_role` `SELECT` only. Changes go through
  `security definer` functions with `set search_path = public, pg_temp`,
  granted to `service_role`; internal helpers are revoked from it too, since
  default privileges would otherwise grant them. Test new functions as
  `service_role` (see `supabase/tests/workspaces.db.test.mjs`).
- The one exception to "granted to `service_role`" (0069): the five ruleset
  lifecycle functions are granted to `policy_operator` only, and
  `service_role` is refused them. Never grant them to `service_role` or any
  other API role again. See "0069 and the policy operator role" below.

Verify any environment (read-only, exits non-zero on a violation):

```bash
node scripts/ops/assert-rls-lockdown.mjs --env-file .env.local
```

Known stale, review deferred (operational hardening, Phase 8 backlog): its check 5
expects `service_role` to execute every function in `public`. The internal helpers
(revoked from `service_role` by design) already fail it, and since 0069 so do the
five lifecycle functions. Read check 5's failures against those documented
exceptions until the script is reviewed.

### Applying 0012 to an environment (production needs separate approval)

1. **Keep-alive first.** Scheduled workflows run from `main`. The old
   keep-alive pinged a table with the anon key, which 0012 denies, so merge the
   updated `.github/workflows/supabase-keepalive.yml` to `main` and confirm the
   `SUPABASE_ANON_KEY` (or `NEXT_PUBLIC_SUPABASE_ANON_KEY`) repository secret
   exists *before* applying 0012. The new workflow works both before 0012
   (table-ping fallback) and after it (`keepalive_ping`).
2. Run the assert script (expected: violations listed), then
   `pnpm migrate --only 0012`, then the assert script again (expected: PASS).
3. Smoke-test the app: it uses only the service-role key, so behaviour must be
   unchanged.
4. Rollback: `pnpm migrate:down --only 0012` restores the recorded client-role
   grants (RLS stays enabled; see the down script).

0012 is independent of every other migration: `--only` lets it be applied or
rolled back on its own, in either order relative to later migrations.

**Limitation (verified on the Supabase local stack, Postgres 17):** on
Supabase, `public` also carries default privileges owned by the platform
superuser `supabase_admin`, which grant everything to `anon`/`authenticated`
on objects *that role* creates. The migration role (`postgres`) is not a member
of `supabase_admin`, so no migration can revoke them; 0012 removes only the
ones the migration role controls. The assert script reports the platform-owned
defaults as a WARN and still FAILS on any actual object that lacks RLS or has
client-role grants — run it after every schema change made outside these
migrations.

## 0069 and the policy operator role (Phase 6.5, PR 1; decision D1)

0068 let `service_role`, the application's runtime role, execute the five ruleset lifecycle functions:
`policy_register_ruleset`, `policy_approve_ruleset`, `policy_activate_ruleset`, `policy_retire_ruleset` and
`policy_record_ruleset_review`. Anything holding the service-role key could therefore change the policy rulesets
through the REST API, outside the operator command (finding B-1). 0069 moves them to `policy_operator`:

- **The role.** `policy_operator` can't log in and inherits nothing. It holds only USAGE on `public` and EXECUTE on the
  five functions, so it reads no table and calls no other function.
- **Who can become it.** Only the migration role (`postgres`) can switch to it, by an explicit `SET ROLE`. Its
  membership has SET and not INHERIT, so `postgres` gets nothing from the role without the switch. No API role can
  switch to it: `authenticator`, `anon`, `authenticated` or `service_role`.
- **What doesn't change.** The functions stay owned by `postgres` and stay `security definer`, with their bodies
  unchanged. `service_role` keeps every runtime function, including the service's freshness read
  `policy_ruleset_oldest_source_review`.
- **The operator command.** `scripts/ops/policy/ruleset.ts` connects as `postgres` and runs
  `set local role policy_operator` for its one call. It refuses to plan or call unless the grants are exactly 0069's.
- **Refusing a wrong state.** The migration fails, and so rolls back, if `policy_operator` already exists with
  unexpected attributes, members, memberships or owned objects. Once its grants are made, it also fails unless each of
  the five functions' ACLs (read with the default ACL when none is stored) holds, besides the owner's entry, exactly
  `policy_operator`'s EXECUTE without grant option: PUBLIC, any other grantee or privilege, a grant option or a
  missing entry stops it. And it fails unless the role's privilege on `public` is USAGE without grant option, since a
  pre-existing role's extra privilege would survive the grants. It also fails if the role has effective CREATE on
  `public` (`has_schema_privilege`), which CREATE held by PUBLIC would give it with no entry of its own.
  `supabase/tests/policy.db.test.mjs` shows each of these refusals rolls the whole migration back.

**Verifying.** `supabase/tests/sql/0069_policy_operator_role.verify.sql` is one read-only SELECT, and every row must
have `ok = true`. A role the database lacks is skipped: CI has no `authenticator`. CI runs it in
`supabase/tests/policy.db.test.mjs`. On a local database:

```bash
psql "<local database url>" -v ON_ERROR_STOP=1 -f supabase/tests/sql/0069_policy_operator_role.verify.sql
```

**The Supabase-model check (manual, local only, never a shared database).** CI's plain Postgres runs migrations as a
superuser and has no `authenticator`. Two things exist only on the Supabase image: PostgreSQL 17's automatic ADMIN
membership for a non-superuser creator, and the supautils reserved roles. To check them:

1. Start `public.ecr.aws/supabase/postgres:17.11.0.004` locally, and give `postgres` a throwaway password as
   `supabase_admin`.
2. As non-superuser `postgres`, apply `supabase/baseline/0017_schema.sql` without its
   `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin` lines, which only `supabase_admin` may run. Then run
   `node supabase/migrate.mjs up`.
3. Run the verification SQL as `postgres`. Expect 49 rows, all `ok`.
4. As `supabase_admin`, confirm the session path:
   - `SET SESSION AUTHORIZATION authenticator; SET ROLE service_role;` can't call any of the five functions, and
     `SET ROLE policy_operator` is refused from `authenticator` and from `service_role`;
   - `SET SESSION AUTHORIZATION postgres; SET LOCAL ROLE policy_operator;` reaches a function's own checks.

**Applying to staging.** Since 2026-12-16, the owner's standing staging authorisation covers applying a migration
the active roadmap task requires. It never covers production, and it is never part of CI. 0069 was applied to
staging on 2026-12-16: see `architecture/phase-6.5-policy.md`, "Staging application of 0069".
- Use the hardened runner (verified TLS since PR 0): `node supabase/migrate.mjs up --only 0069`. Staging's direct
  host `db.<ref>.supabase.co` resolves only to IPv6. From a machine without IPv6, give the runner the same project's
  Session pooler URI in `SUPABASE_DB_URL` (user `postgres.<ref>`), as its own guidance shows.
- **Before:** confirm the staging identity, never the production reference. Confirm that the latest migration is 0068,
  that `policy_operator` doesn't exist, and that each of the five functions has exactly `postgres=X` and
  `service_role=X`. Confirm that PUBLIC holds no CREATE on schema `public`: 0069 refuses that state. Save a snapshot of the function permissions and role memberships.
- **After:** run the verification SQL (every row `ok`, `authenticator` included) and check the membership. Confirm
  that `service_role` still runs the freshness read.
- The operator command refuses any database without 0069.

**Rolling 0069 back reopens B-1.** `0069_policy_operator_role.down.sql` grants the five functions back to
`service_role` and drops `policy_operator`.
- While it is in force, anything holding the service-role key can register, approve, activate and retire rulesets and
  record freshness reviews through the REST API, outside the operator command. That means the deployed application on
  Vercel and Trigger.dev, or anyone who obtains the key.
- The operator command fails closed meanwhile.
- `supabase/tests/policy.db.test.mjs` runs the down script in a transaction it undoes, and shows `service_role`
  reaching a lifecycle function's own checks again.

Never run it against staging or production unless all of the following hold:

1. The owner has authorised it in writing, with the reason and a time limit. An agent or CI never decides it.
2. No forward fix can be made in time. A later migration that keeps `service_role` revoked is preferred.
3. G2 stays held, and no ruleset operation runs during the window.
4. No ruleset is active, unless the owner explicitly accepts reopening B-1 on a live ruleset.
5. The re-apply, or the forward fix, is authorised together with the rollback.

**Read-only checks before a rollback:**
- the target's identity;
- 0069 is applied, and no later migration refers to `policy_operator`;
- the role's dependencies (`pg_shdepend`) are only EXECUTE on the five functions and USAGE on `public`;
- `postgres` is its only member, and no operator run is in progress;
- no ruleset is active, unless accepted as above.

Save a snapshot of the lifecycle tables (row counts and the latest rows per channel) and of the function permissions.

**After a rollback:**
- Confirm that each function has exactly `postgres=X` and `service_role=X` and that the role is gone.
- Log when the exposure began.
- At the re-apply, compare the lifecycle tables with the snapshot. Any lifecycle row written during the window is an
  incident.
