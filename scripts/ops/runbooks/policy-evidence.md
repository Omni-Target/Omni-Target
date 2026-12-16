# Private sample evidence: provisioning, acceptance and custody

Phase 6.5, task 6 close-out (Stage C), owner decisions D2, D3 and D5. This sets up the private Cloudflare R2 bucket that
holds the encrypted staging-sample report, proves it behaves as the archive needs, and records the result.

**Who runs it.** The owner, signed in to Cloudflare with a hardware-key second factor. Claude and its subagents never
receive an administrative or evidence credential, and never run these steps. Record outcomes (statuses, names,
dates, expiries), never a credential value.

**What the archive relies on** is in `architecture/policy-approvals/README.md` ("The private sample evidence"). The
commands are `scripts/ops/policy/sample.ts` subcommands, run as
`pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/sample.ts <command> ...`.

## 1. Inventory every R2-capable credential (steps 1 to 3)

Before creating the bucket, list every credential on the account that can reach R2. For each, record its name, kind
(account or user API token, or R2 token), permission (Admin Read & Write, Admin Read only, Object Read & Write, Object
Read only), bucket scope (all buckets, or which), expiry, and where it is configured. Look at least for:

| Credential | Where it is used |
|---|---|
| The application's `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` | `src/modules/ingestion/staging.ts`; Vercel and Trigger.dev environments |
| `BACKUP_R2_*` | `.github/workflows/db-backup.yml`, `scripts/ops/runbooks/backups.md` |
| The brief archive's token | `scripts/ops/runbooks/brief-archive.md` |
| Any `CLOUDFLARE_API_TOKEN` or other account API token with an R2 permission | CI, deploy tooling, local machines |

**A finding** is any credential that has Admin Read & Write (it can edit or remove lock rules), or an object permission
scoped to all buckets (it would reach the new bucket). Rotate such a credential to an object-level token limited to its
own buckets before the evidence bucket holds anything.

**The production boundary.** If a finding can only be fixed by changing production Vercel or Trigger.dev configuration,
or by rotating a production credential, do not change it under this task: record the exact issue, and ask for that
specific production approval.

## 2. Create the bucket (step 4)

- **Name:** `omnitarget-policy-evidence` (proposed).
- **Location:** your choice. With an EU jurisdiction the endpoint is `https://<account id>.eu.r2.cloudflarestorage.com`;
  the command accepts both forms.
- **Private:** leave the `r2.dev` public URL disabled, attach no custom domain, and add no CORS rule. The bucket is never
  public.

## 3. Lock and lifecycle (step 5)

| Rule | Prefix | Setting |
|---|---|---|
| Bucket lock | `sample-reports/` | retain for 731 days (two calendar years whatever the leap day) |
| Bucket lock | `acceptance/locked/` | retain for 1 day (scratch, for the acceptance test in section 5) |
| Lifecycle: delete | `sample-reports/` | after 732 days |
| Lifecycle: delete | `acceptance/` | after 2 days |
| Lifecycle | whole bucket | abort incomplete multipart uploads after 1 day |

Never choose an indefinite lock. **Retention starts** when an object is written: R2 measures a lock rule's age from the
object's creation. **It ends** 731 days later. Until then no credential can overwrite or delete the object; the next
day the lifecycle rule deletes it. A longer overlapping rule cannot shorten protection, since the longest retention
applies. Editing or removing the rule can: only an account administrator can do that (section 7).

## 4. Credentials (steps 6 and 7)

Create R2 tokens (R2, then Manage API tokens), each applied to `omnitarget-policy-evidence` only:

| Token | Permission | Holder | Expiry |
|---|---|---|---|
| Evidence write | Object Read & Write | the rule owner | about 7 days, covering the archive and close; revoke it after `close` |
| Evidence read, rule owner | Object Read only | the rule owner | until after activation, with a margin |
| Evidence read, P22 reviewer | Object Read only | the P22 reviewer | the same |
| Evidence read, an auditor | Object Read only | only when an audit is authorised | the audit's length; limited to what the audit needs |

Each holder keeps their credential in their own env file, outside the repository, mode 0600:

```sh
umask 077
cat > ~/.config/omnitarget/evidence-write.env <<'ENV'
POLICY_EVIDENCE_R2_ENDPOINT=https://<account id>.r2.cloudflarestorage.com
POLICY_EVIDENCE_R2_BUCKET=omnitarget-policy-evidence
POLICY_EVIDENCE_R2_ACCESS_KEY_ID=<access key id>
POLICY_EVIDENCE_R2_SECRET_ACCESS_KEY=<secret access key>
ENV
```

The command reads only these names, refuses a file inside the repository or readable by others, and refuses to run if
any `POLICY_EVIDENCE_` variable is set in the shell's environment. Never put these names in `.env.local`, Vercel,
Trigger.dev or GitHub.

## 5. Acceptance (steps 8 to 14)

**The write and read credentials** (steps 9 to 12, and the required 412, 409 and 403):

```sh
sample.ts evidence-acceptance --write-env ~/.config/omnitarget/evidence-write.env \
  --read-env ~/.config/omnitarget/evidence-read-owner.env --other-buckets <the application's buckets, comma-separated>
```

It writes only scratch objects under `acceptance/`, and prints each check with what it expected and observed:

| Check | Expected |
|---|---|
| `write-create`, then `write-create-again` (the same unlocked key) | 200, then **412** |
| `read-get` | 200, the bytes written |
| `read-create`, `read-overwrite` | **403** |
| `write-locked-create`, then `write-locked-overwrite` | 200, then **409 `ObjectLockedByBucketPolicy`** |
| `write-locked-delete` | refused, and the object still there |
| `write-unlocked-delete` | recorded only: whether Object Read & Write can delete (step 12) |
| `write-bucket-config`, `read-bucket-config` (DeleteBucketCors) | **403** (step 11) |
| `write-other-bucket:<bucket>` | **403** for each application bucket; a 404 means the write token can read it (step 10) |

It exits non-zero if any check fails. Run it once more with the P22 reviewer's read env file in place of the rule
owner's, so each read token is shown to be refused writes.

**Every other credential on the evidence bucket** (step 8, D5). For each credential from section 1 that you can test
without crossing the production boundary, write a temporary env file in the same four names holding it, then:

```sh
sample.ts evidence-probe --probe-env <that file> --bucket omnitarget-policy-evidence
shred -u <that file>
```

Every read and write must be 403. For a credential whose only copy is production's, check its bucket scope in the
dashboard instead, and record that you did.

**The lock configuration** (step 13). In the dashboard, open the bucket's settings and record the lock rules and
lifecycle rules exactly as shown (prefixes and periods).

**Audit-log coverage** (step 14). Change the scratch rule on `acceptance/locked/` (for example from 1 day to 2, then
back), then open the account's audit log and record whether both changes appear, with time, actor and action. If they
don't, record that a lock change is not visible in the audit log: it is then a residual risk.

## 6. Recipients and recovery (D3, before the first real archive)

Each person who may decrypt (the rule owner, the P22 reviewer, later a named auditor) makes their own age identity on
their own machine, for example `age-keygen -o ~/.config/omnitarget/evidence.agekey && chmod 600 ~/.config/omnitarget/evidence.agekey`,
or a hardware identity through an age plugin. Nobody makes or holds another person's identity, and none is ever an
SSH signing key.

1. Each person sends their **public** recipient (`age-keygen -y <identity>`, or the plugin's `age1...` line). The owner
   confirms each one with its holder directly.
2. The recipients go into `architecture/policy-approvals/evidence-recipients.json` through a reviewed pull request,
   with the names exactly as the ruleset's approval block and the trust root's P22 entry give them.
3. Once merged, each person proves each of their keys, spares included:
   `sample.ts recipient-proof --identity <identity>` (with `--as <own recipient>` for a hardware identity).
4. `sample.ts recipients-check` shows who can decrypt, by role.

**Open owner decision: recovery.** If every identity of both the rule owner and the P22 reviewer is lost, the archive
can never be decrypted, and D3 allows no second copy. The tooling supports one or more spare identities per person (for
example a hardware key plus an offline native key). Whether each person keeps a spare, and where, is the owner's and
each holder's decision. It must be made, and each key proved, before the first real archive.

## 7. Record the result (step 15)

Send the principal agent, for the repository record (no credential value):

- the inventory table from section 1, with each finding and what was done;
- the bucket's name, location and the lock and lifecycle rules as the dashboard shows them;
- each token's name, permission, scope, holder and expiry;
- the `evidence-acceptance` and `evidence-probe` outputs;
- the audit-log observation;
- the residual risks below, as accepted or not.

**Residual risks.**

- An account administrator can remove or shorten a lock rule; R2 documents no compliance mode. Controls: few
  administrators, no standing administrative token, the lock probe at every `archive` and `close`, a recorded read of the
  lock configuration before archiving and before activation, and the audit log.
- One copy only (D3). Deleting the object or losing the account loses the evidence; tampering is still detected through
  the signed SHA-256 and size in git.
- Losing every recipient's identity makes the archive unreadable (section 6).

## 8. After the archive

After `sample.ts close` has verified the archive and removed the run's local files, revoke the evidence write token and
record the date. Read tokens lapse at their expiry; renew one only for a named, authorised reason.
