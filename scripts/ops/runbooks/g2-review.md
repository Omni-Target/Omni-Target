# The G2 review page: access, custody and staging release

`/g2/review` is where the two G2 reviewers label the frozen sample: the rule owner, and the independent second reviewer
(P22). It replaces editing a JSON file by hand. It changes nothing in the method: the file it exports is the one
`sample.ts attest`, `measure` and the reconciliation already read.

**State: built and tested, not deployed.** Real access is off until both Clerk user IDs are confirmed. Deploying it,
configuring access and starting either review each need the owner's go-ahead.

## What it does and does not do

- The server decides who may enter, from `G2_REVIEW_ACCESS`. Anyone else gets the ordinary "Page not found".
- It sends a reviewer their own name, role, run ID and the SHA-256 of their own file. It holds no product, and has no
  API route, server action or table.
- The reviewer opens the file they were given privately. The page refuses any file whose products, order, instructions or
  role differ from the one assigned, by SHA-256.
- Products and answers stay in that browser's IndexedDB. They are never sent to a server, log, error report or address.
  On `/g2` error reporting is off, and the Content-Security-Policy lets scripts connect only to the app and to Clerk.
- Finishing records the reviewer's name and the time, and locks the answers. A correction needs a deliberate reopening and
  becomes a new version. Earlier versions stay, with their times and SHA-256.

**What it cannot do.** Browser storage is not encrypted: anyone using the same browser profile on that computer could read
it with developer tools. So each reviewer uses their own computer or profile. Clearing the site's data, or closing a private
window, loses the answers, so reviewers save copies. A download proves nothing about who wrote it: the attestation
signature does.

## Access

`G2_REVIEW_ACCESS` is one JSON value, server-side only:

```json
{
  "run_id": "p656-…",
  "reviewers": {
    "rule_owner": { "clerk_user_id": "user_…", "name": "…", "file_sha256": "…" },
    "second_reviewer": { "clerk_user_id": "user_…", "name": "…", "file_sha256": "…" }
  }
}
```

- `clerk_user_id`: each reviewer signs in once and confirms their own ID with the owner directly. Never take it from a
  matching name or email.
- `name`: exactly the person's name in the trust root (`architecture/policy-approvals/trusted-signers.json`), because
  `attest` compares it.
- `file_sha256`: the blank file's digest, as `sample.ts freeze` printed it.
- Both reviewers are required, and must be two people with two files. Anything else closes the page to everyone.

## Custody of the files

1. The operator sends each reviewer only their own `review-<role>.json`, privately, never through the repository, a chat or
   a shared folder both can open.
2. Nobody who is a reviewer opens `sample.json`, `evidence.json` or `freeze-report.json` before both reviews are attested.
   If the run folder is on a reviewer's computer, the owner decides first whether it moves to someone else.
3. The reviewer returns the finished file privately. The operator compares its SHA-256 with the one the reviewer reads out,
   then puts it in the run folder in place of the blank file of the same name.
4. The reviewer runs `sample.ts attest` with their own key, before seeing anything else. After that, a corrected file is
   refused.

## Staging release plan

Each step needs its own approval, and none has been done.

1. **Merge** the pull request into `staging`. A merge deploys nothing.
2. **Confirm** both Clerk user IDs and trust-root names.
3. **Set** `G2_REVIEW_ACCESS` as a sensitive variable on the Vercel project `omni-target-staging` only. Never set it on the
   production project.
4. **Deploy by hand** from an isolated worktree of `staging` at the merge commit (`deployments.md`), with the Omnitarget
   Vercel account: link the worktree to `omni-target-staging`, then `vercel deploy --prod`. In that project "production" is
   the staging site.
5. **Check** on `https://staging.app.omnitarget.co/g2/review`: signed out goes to sign-in and back; a third account gets
   "Page not found"; the response carries the `/g2` Content-Security-Policy; each reviewer sees their own role and file name.
   Use no real review file for these checks.
6. **Tell** the reviewers they may start.

**What else that deployment brings.** The site was last deployed on 2026-11-22, so step 4 also releases everything merged
into `staging` since. Before it:

- The staging database is at migration 0069. The page needs no migration. The merged Meta recommendation needs 0070, but
  only after its channel-readiness check, which refuses while no Meta ruleset is active. Confirm that refusal on the site.
- The code writes store snapshots at schema 10. The background worker for staging runs locally, and must run the same commit.
- PR #113 is not part of it and must not be deployed.

**To close the page:** remove `G2_REVIEW_ACCESS` and redeploy. Answers already in a reviewer's browser stay there, so ask
for a saved copy first. **To undo the release:** promote the previous deployment of `omni-target-staging`.
