# The G2 review page: links, custody and staging release

`/g2/review` is where the two G2 reviewers label the frozen sample: the rule owner, and the independent second reviewer
(P22). It replaces editing a JSON file by hand. The file it exports is the one `sample.ts measure` and the reconciliation
read.

**State: finished with.** The page has been live on staging since 2026-12-22. Both reviews were completed and recorded by
2026-12-24, and the owner has decided that there will be no further review (2026-12-25, `META-ONLY-2026-12-25` in
`architecture/phase-6.5-policy.md`). Send nobody a new file or link. The rest of this page records how the review was run.
The page can be closed whenever the owner says so (see the end).

## The two links

The page is public. It has no login, password or access setting (owner's decision, 2026-12-22).

| Reviewer | Link | Role | Name in the finished file |
|---|---|---|---|
| Michael, the CEO, who is the product owner | `/g2/review?user_id=Michael` | `rule_owner` | `product owner` |
| Dante | `/g2/review?user_id=Dante` | `second_reviewer` (P22) | `Dante` |

- `user_id` must be exactly `Michael` or `Dante`. Anything else, or nothing, gets a 404 that names nobody. No other
  parameter is read.
- **The identifier is self-declared.** Anyone who knows a link can open it. The page does not check who is reviewing, and
  is not an access control between the two reviewers.
- **Nothing proves identity later either.** By the owner's decision (G2-AM-2) the link is enough. Reviewers sign nothing and need
  no key.
- **The name in the file** is the one `sample.ts measure` expects: `product owner` for the rule owner, the approver the
  ruleset names, and `Dante` for the second reviewer. With any other name it refuses the file. The names are in
  `src/modules/g2-review/reviewers.ts` and `scripts/ops/policy/sample-governance.ts`.

## What it does and does not do

- The server sends an identifier, role, run ID and the SHA-256 of one blank file. It holds no product, and has no API route,
  server action or table. `sample.json`, `evidence.json`, `freeze-report.json` and the review files are not on it.
- The reviewer opens the file they were given privately. The page refuses any file whose role, run, products, order or
  instructions differ from the one assigned, by SHA-256. That shows it is the right file, not the right person.
- Products and answers stay in that browser's IndexedDB, in a separate record for each identifier. They are never sent to a
  server, log, error report or address. On `/g2` error reporting is off, and the Content-Security-Policy lets scripts
  connect only to the app and to Clerk, which the app's shared layout loads on every page. This page does not use it.
- Finishing records the name and the time, and locks the answers. A correction needs a deliberate reopening and becomes a
  new version. Earlier versions stay, with their times and SHA-256.

**What it cannot do.** Browser storage is not encrypted. Anyone using the same browser profile can open either link and read
what is stored under it, so **each reviewer uses their own device or browser profile**. Clearing the site's data, or closing a
private window, loses the answers, so reviewers save copies.

## Custody of the files

1. The operator sends each reviewer only their own `review-<role>.json`, privately, never through the repository, a chat or
   a shared folder both can open.
2. **The run folder stays where it is,** `evals/policy/.local/p656-20261222T103000Z/`, by the owner's decision. That computer
   is also used by a reviewer, so neither reviewer opens `sample.json`, `evidence.json` or `freeze-report.json` before both
   reviews are finished and recorded. Until then, check the folder only for existence, permissions and SHA-256.
3. The reviewer returns the finished file privately. If there is any doubt that it arrived unchanged, its SHA-256 is on
   the reviewer's finished page. It goes into the run folder, in place of the blank file of the same name, once both have arrived.
4. The operator runs `sample.ts measure`. It records both files before comparing them. After that, a changed file is refused.

## Staging release plan

This is how the first release was made. **Since 2026-12-22, a merge into `staging` deploys the staging site automatically:** the
Vercel project `omni-target-staging` is connected to the repository. So approving a merge approves a staging deployment, and
step 1 is no longer needed. No migration is applied by a merge.

1. **Deploy by hand** from an isolated worktree of `staging` at the merge commit (`deployments.md`), with the Omnitarget
   Vercel account: link the worktree to `omni-target-staging`, then `vercel deploy --prod`. In that project "production" is
   the staging site. The page needs no variable.
2. **Check** on `https://staging.app.omnitarget.co`, signed out and in a private window: each link opens with no redirect and
   shows its own name, role and file name; `/g2/review` alone is a 404; `/dashboard` still asks for a sign-in; the response
   carries the `/g2` Content-Security-Policy. Use no real review file for these checks.
3. **Tell** the reviewers they may start.

**What else that deployment brings.** The first deployment, `479be35` on 2026-12-22, also released everything merged into
`staging` since 2026-11-22:

- The staging database is at migration 0069. The page needs no migration. The merged Meta recommendation needs 0070, but
  only after its channel-readiness check, which refuses while no Meta ruleset is active. Confirm that refusal on the site.
- The code writes store snapshots at schema 10. The background worker for staging runs locally, and must run the same commit.
- PR #113 is not part of it and must not be deployed.

**To close the page,** remove `src/app/g2` and merge; there is no switch. It needs the owner's go-ahead. Do it before the
production release (`release-checklist.md`). Answers already in a reviewer's browser stay there, so ask for a saved copy first. **To undo
the release:** promote the previous deployment of `omni-target-staging`.
