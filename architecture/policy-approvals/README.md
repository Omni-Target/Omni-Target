# Policy ruleset authority records

Every ruleset lifecycle operation needs an authority record in this folder, signed by the rule owner: registration, approval, activation, retirement and freshness review. The operator command is `scripts/ops/policy/ruleset.ts`; its rules are in `scripts/ops/policy/operator-core.ts` and the signature checks in `scripts/ops/policy/authority.ts`.

Current state:

- The trust root, `trusted-signers.json`, lists one key: the product owner's, as `rule_owner` (fingerprint `SHA256:g+chqUqyUxsDkcvd0Lpf0gMPB0bkFlKZJbqL6pL9teQ`). No other person or role has one.
- This folder holds three records for v3: `meta-v3-register.json`, `meta-v3-approve.json` and `meta-v3-activate.json`. A record counts only with the rule owner's signature beside it (`<record>.sig`), and only until its `expires_at`.
- **v3 is active in the staging database.** The product owner registered, approved and activated `meta/v3.json`, the Meta-only ruleset (owner decision `META-ONLY-2026-12-25`), on 2026-12-26 with these three records. No other ruleset is registered.
- `rulesets/activated.json` locks that activation, and `channels.json` names `meta/v3.json`. Both are merged and deployed to the staging site, and `verify` answers `ready`.
- No independent policy review of v3 took place, and v3 has no G2 sample result. The activation record says so.

## Operating v3 (the Meta-only ruleset)

**All six steps are done (2026-12-26).** Step 5 was PR #119, merged as `ab6faf4`. In step 6 the owner approved that merge, and the principal agent ran the read-only check at that commit: `ready`. The steps and commands stay here as the record, and for the next version.

| Operation | Done at (UTC, 2026-12-26) | Record |
|---|---|---|
| Register | 09:50:33 | `meta-v3-register.json` |
| Approve | 09:51:02 | `meta-v3-approve.json` |
| Activate | 09:51:29 | `meta-v3-activate.json` |

- **What is active:** Meta v3, database record ID 1, ruleset commit `fa6e73f7574a7f94d81ef1df96d690123bf3b225`, canonical SHA-256 `31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc`. The records were read at `e241f9afb016412df3c17b8e2e9857768e7856f4`.
- **Activation and runtime wiring are separate.** Activation is a database state, made only by the rule owner's signed command. The wiring is code: the lock, the registry and `service.ts`. The service answers for Meta only when both agree, so between the two it refuses the channel.
- **Neither opens an API.** The owner endpoints and the Meta recommendation are behind their own flags, off by default (`architecture/phase-6.5-policy.md`, "API exposure").
- **`meta/v3.json` still says `"status": "draft"`, on purpose.** That text is part of the content that was hashed and signed. The lifecycle is recorded in the database, not in the file.
- **No review, second reviewer or sample report was needed or made.**

| Step | Who | What |
|---|---|---|
| 1 | Owner | Make an SSH key and send the **public** line only: `ssh-keygen -t ed25519 -f ~/.ssh/omnitarget-rule-owner`. An ordinary key is accepted; a security key is recommended. The private file never leaves the owner's computer |
| 2 | Principal agent | One pull request: the public key in `trusted-signers.json`, and three unsigned records (`meta-v3-register.json`, `meta-v3-approve.json`, `meta-v3-activate.json`) |
| 3 | Owner | Read the three records, sign each with the command below, and add the three `.sig` files to the same pull request, unchanged otherwise. Then have it merged |
| 4 | Owner | From a clean clone at the `staging` tip, with the staging database credential, run `register`, `approve` and `activate` in that order, first without `--execute` and then with it |
| 5 | Principal agent | One pull request: the lock that `ruleset.ts lock` prints as `rulesets/activated.json`, `channels.json` naming `meta/v3.json`, and `service.ts` loading both. Until it is merged the service refuses the Meta channel |
| 6 | Owner | Approve that merge. Then check the deployed `staging` tip with the read-only `verify` command below |

Signing a record (step 3), once for each file:

```sh
ssh-keygen -Y sign -f ~/.ssh/omnitarget-rule-owner -n omnitarget-policy-authority-v1 architecture/policy-approvals/meta-v3-register.json
```

Running an operation (step 4). `<commit>` is the merge commit that holds the records:

```sh
node node_modules/.pnpm/node_modules/tsx/dist/cli.mjs --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/ruleset.ts register \
  --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --channel meta --version 3 --actor "product owner" \
  --record architecture/policy-approvals/meta-v3-register.json@<commit> \
  --confirm 31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc
# read what it would do, then repeat with: --execute --signing-key ~/.ssh/omnitarget-rule-owner
```

Checking the whole chain afterwards (step 6; read-only, needs no signature). It must print `"state": "ready"`:

```sh
node node_modules/.pnpm/node_modules/tsx/dist/cli.mjs --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/ruleset.ts verify \
  --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --channel meta
```

- **Use the `node …/tsx/dist/cli.mjs` form.** `tsx` is not a direct dependency, so `pnpm exec tsx` is not found in a clean clone.
- `ruleset_commit` in the records is the `staging` commit that merged v3. If v3 changes before it is registered, its SHA-256 changes, and so do the records.
- A record is valid for at most 30 days after signing.
- Merging into `staging` also deploys the staging site.
- **These signatures are administrative.** They say that the rule owner ordered the operation. They are not a review of the policy content, and the activation record says so.
- **Don't activate v1 or v2 this way.** They don't record the Meta-only decision, so the command still asks for their reviewed sample.

## What authorises an operation

All of these, checked by the command before it connects to the database (the operator's signature at `--execute`):

1. **The record.**
   - It is committed here and its commit is on `origin/staging`.
   - The current `origin/staging` tip still holds it byte for byte. Removing or changing the file revokes it.
   - It is inside its validity window, at most 30 days.
2. **The rule owner's signature over the record's exact committed bytes.**
   - The signature is `<record>.sig`, committed beside the record in the same commit.
   - It verifies under a key that the trust root assigns to the person the record names as `rule_owner`, in the `rule_owner` role.
3. **For a freshness review, the source reviewer's co-signature as well.**
   - The co-signature is `<record>.reviewer.sig`.
   - It verifies under a key that the trust root assigns to the record's `reviewer`, in the `source_reviewer` role.
4. **At `--execute`, the operator's own signature, made at that moment, over an execution challenge.**
   - The challenge binds this call, this record, the staging head and the database.
   - The signature verifies under the rule owner's key.
   - This authenticates the person running the command as the rule owner.

None of the following is accepted in place of these:

- **A name.** The record's `rule_owner`, or `--actor` on the command line, is compared with the signed record only to catch mistakes; it authenticates nobody.
- **A merged pull request or a GitHub approval.** Merges into `staging` are made from a GitHub account that the principal agent can also use, so neither a merge nor an approval can tell the owner apart from anyone else holding that account. A merge only makes a record visible.
- **A database credential.** The command connects with the migration role's credential and makes its one call as `policy_operator` (migration 0069). The credential proves only that the caller can reach the database. The application's service-role credential can't call the five functions at all: the database refuses it (see "What this does not prevent").

The database's own checks still run underneath every call, and nothing here relaxes them. They cover hash recomputation, self-approval, the approver and commit match, the transitions, freshness and the review sources.

## The trust root: `trusted-signers.json`

The trust root is the only place a key is tied to a person and a role. The command always reads it from the current `origin/staging` tip, never from the working tree.

```json
{
  "schema": "omnitarget.policy.trusted-signers.v1",
  "note": "…",
  "signers": [
    { "person": "product owner", "principal": "rule-owner", "roles": ["rule_owner"], "public_key": "sk-ssh-ed25519@openssh.com AAAA…" }
  ]
}
```

**Roles:**

- `rule_owner`: signs authority records, runs the command, and is the first sample reviewer.
- `p22_second_reviewer`: the second sample reviewer (P22). Nothing needs a key for this role since G2-AM-2: the sample reviews are not signed.
- `source_reviewer`: co-signs freshness reviews.

**Rules the command enforces:**

- No key is listed twice.
- A principal names one person with one set of roles, and a person appears under one principal only.
- At most one person holds `rule_owner`, and at most one holds `p22_second_reviewer`.
- The rule owner holds no other role. So the rule owner's key can never stand in for the second reviewer, or co-sign their own freshness review.
- A person is matched by their exact spelling in the trust root.

**Keys:**

- `public_key` is exactly `<type> <base64>`, with no comment.
- Accepted types are `ssh-ed25519`, and the security-key types `sk-ssh-ed25519@openssh.com` and `sk-ecdsa-sha2-nistp256@openssh.com`. A security key needs a touch for every signature, so a copied file is not enough to sign. Security keys are recommended.
- A person may hold more than one key, for example a spare.

## Signatures

The signatures are OpenSSH signatures: `ssh-keygen -Y sign` and `ssh-keygen -Y verify`, the same format git uses to sign commits with SSH keys.

- **Namespaces.** Each signature carries a namespace, so a signature made for one purpose cannot be reused for another.
- **Candidate keys.** Verification runs `ssh-keygen -Y verify` against the trust root's keys for the required role and person only.
- **No agent.** Verification never consults an SSH agent.

| Namespace | What is signed | By | Where it is kept |
|---|---|---|---|
| `omnitarget-policy-authority-v1` | the record file's exact committed bytes | the rule owner | `<record>.sig`, beside the record |
| `omnitarget-policy-source-review-v1` | the same bytes, for a freshness review | the source reviewer the record names | `<record>.reviewer.sig` |
| `omnitarget-policy-operator-v1` | the execution challenge (canonical JSON) | the rule owner, at `--execute` | not stored; verified before the call |

## The record

The record is JSON with schema `omnitarget.policy.ruleset-authority.v3`, and no other field is accepted. Version 1 records, which carried a `signed_by` name and no signature, are refused. Version 2 records, whose activation named a committed sample report, are refused too: the report is private since PR 2 (see "The private sample evidence").

Every record has:

| Field | Meaning |
|---|---|
| `schema` | `omnitarget.policy.ruleset-authority.v3` |
| `operation` | `register`, `approve`, `activate`, `retire` or `review` |
| `channel`, `version` | for example `meta`, `1` |
| `ruleset_path` | the registry path, for example `meta/v1.json` |
| `ruleset_commit` | the 40-character commit at which the ruleset file was reviewed; it must be on `origin/staging` |
| `content_sha256` | the file's canonical SHA-256 at that commit; the operator repeats it as `--confirm` |
| `author`, `rule_owner` | exactly as the reviewed file's `approval.author` and `approval.approver` give them; the file must state `author_is_approver: false`, and the two may not be the same person |
| `signed_at`, `expires_at` | ISO 8601, UTC; at most 30 days apart, `signed_at` not in the future |

Each operation adds fields:

- **`activate`** has two forms. A record is one or the other: neither accepts the other's fields.
- **`activate` for a Meta-only ruleset** adds:
  - `basis`: `meta_only_baseline`;
  - `decision`: `META-ONLY-2026-12-25`, which the reviewed file must record as decided by its approver;
  - `independent_policy_review`: `none`;
  - `limitations_statement` and its `limitations_statement_sha256`. The coverage report has the text;
  - `evidence`: `source_register` and `coverage_report`, each a path and SHA-256, committed at the record's commit.
- **`activate` on a reviewed sample** (the G2 sign-off) adds:
  - `second_reviewer`: the P22 second reviewer the sample report names, who is neither the rule owner nor the author;
  - `limitations_statement` and its `limitations_statement_sha256`;
  - `gates`: all nine G2 gates, each `true`;
  - `evidence`:
    - `coverage_report`: a path (`evals/policy/` or `architecture/`) and SHA-256, committed at the record's commit;
    - `sample_report`: the private report's `schema` (`omnitarget.policy.sample-report.v3`), the `sha256` and `size` of its canonical plaintext, and its `archive`: `store` (`r2`), `bucket`, `key` (which must be `sample-reports/<sha256>.envelope.json`), `envelope_schema`, `envelope_sha256` and `envelope_size`;
    - `sample_summary`: the report's exact public summary (`omnitarget.policy.sample-summary.v1`).
- **`retire`** adds `reason`.
- **`review`** adds:
  - `reviewer`;
  - `outcome` (`no_change` or `changed`);
  - `sources`: every source of the ruleset once, each with exactly `source_id`, `version_label` and `retrieved_at`.

For a Meta-only activation the command derives everything itself:

- every rule quotes a Meta page the file lists, with its section and check date; none rests on an Omnitarget decision; only a prohibition prohibits;
- the source register names every rule and every page it quotes, and the coverage report names the file's SHA-256;
- the corpus passes at the ruleset commit, with no over-restriction or excess condition. It is a technical regression check by the author of the rules, not an independent review;
- no coverage area is left unreviewed, and the sources are fresh.

For a reviewed sample, the nine `gates` are the rule owner's signed statement. The command derives every gate it can and refuses on a derived failure, whatever the record states. It derives:

- G1 and the coverage inventory, from the reviewed file: G1 is approved by the file's approver, and no area is left unreviewed;
- P22, from the sample report: a complete second review, by someone other than the rule owner and the author;
- the corpus result, evaluated at the ruleset commit;
- the sample result (see "G2: the sample report"), from the private report's verified local copy, given as `--sample-report`. Its bytes must be the SHA-256 and size the record signs, in canonical form; it must validate in full, with a passing derived gate; and the summary computed from it must equal the record's `sample_summary` exactly, as canonical JSON;
- the sources' freshness.

The coverage report is checked by its SHA-256 only.

Corpus over-restrictions and excess constraints: each must be explained and accepted by the rule owner, and the command has no way to verify that acceptance. So activation is refused while the corpus has any. It has none today.

## What prevents replay and substitution

- **Exact bytes.** The rule owner's signature covers the record's exact bytes. Changing any field, or only reformatting the file, invalidates it.
- **Bound to one ruleset and operation.** The record names one operation, channel, version, path, ruleset commit and content hash. The command checks each one against the command line, the reviewed file at that commit, and the database row.
- **Limited and revocable.** A record is valid for at most 30 days. Withdrawing or changing it on `staging` revokes it.
- **One-shot transitions.** The database's transitions refuse a second registration, approval, activation or retirement of the same ruleset.
- **The execution challenge.** The challenge binds the operator, the operation and function, the channel, version, content hash and ruleset commit, the record reference and the record's SHA-256, the staging head, the database reference, the time and a fresh random nonce. Its signature is accepted only within 10 minutes. A signature from an earlier execution cannot be replayed, because each run makes a new nonce.
- **Review records.** Before the two reviews are compared, `sample.ts measure` records each one: the run, the seed, the ruleset, the digests of the sampled population and the sample record, the SHA-256 of the finished review file, and the label count. A review changed after that is refused. The record is not a signature.

## G2: the sample report

This section and "The private sample evidence" apply only to a ruleset activated on a reviewed sample. No sample is planned.

**What the private report holds:** aggregate counts and a record of each review (schema `omnitarget.policy.sample-report.v3`). It is never committed: it is encrypted and archived (see "The private sample evidence"), and only its public summary is committed, inside the activation record. It holds:

- the run's identity and digests;
- the P26 design and the P15 thresholds;
- each pool's eligible and selected counts by group;
- the measurement, as one cross-tab of cells: pool × group × vertical × expected decision × engine decision × outcome × primary-reason mismatch, with a count. A cell carries no product, review ID, label or reason value. The mismatch flag is `true` only for a correctly withheld product whose reviewers gave another primary reason than the engine's, and `false` for every other product;
- per-pool, per-group and per-vertical results (sample size, unsafe, over-restriction and excess constraint), and the count withheld for another reason;
- the reconciliation and acceptance counts with their files' digests;
- the two review records: who, when, and the SHA-256 of each finished file.

**What stays local:** in the gitignored `evals/policy/.local/<run id>/`, removed by `sample.ts close` once the archive is verified:

- the sample;
- the product facts and engine outputs;
- each reviewer's labels;
- the reconciliation and the acceptance.

No product, merchant, customer, review ID, individual label or reason value is in the report. A small cell can still describe one product's reviewed outcome: see "Small counts" below.

**How the reviews are attributed (G2-AM-2, the owner's decision of 2026-12-22):**

- Each review is attributed by the reviewer's own link and the name in their finished file. Reviewers sign nothing and need no key. Nothing here proves who did a review.
- Each finished file replaces the blank one in the run's folder. `sample.ts measure` compares nothing until both are complete, then records both (see "Review records" above).
- `sample.ts report` validates the measured body and writes it to `sample-report.json` (canonical JSON, mode 0600), with a readable copy in `report-view.txt`: every pool, group and vertical, the cross-tab, the measures, rates, denominators and bounds, the small counts, reconciliation, acceptance and the derived gate. It refuses a report that does not validate.
- The rule owner's signature is still needed to register, approve and activate a ruleset. That is a separate step, and an ordinary free SSH key is enough for it.

**What the activation validator recomputes** (`scripts/ops/policy/sample-report.ts`). The report's own `gate` is an outcome to compare, not evidence. The validator recomputes:

- **Identity:** the ruleset the report measured is the one being activated (channel, version and SHA-256).
- **Design:** the design is P26's and the thresholds are P15's.
- **Selection,** from the eligible counts:
  - every pool's selected count, spare slots (passed to A, then B, C and D) and shortfall;
  - unmet minimums, and each group's floor (at least 5 per area in A and B, one per vertical in C, proportional allocation in D);
  - pool A holds only the six high-risk areas, and pool D only prohibited, unresolved and requirement-outstanding withholds (never a not-covered product or a ruleset problem);
  - the excluded counts add up.
- **Measurement,** from the cross-tab:
  - the cells are unique and in their one order; every cell is possible, names a selected group (in pool C, its own vertical), and holds an engine decision its pool can hold;
  - the mismatch flag is a strict boolean, present on every cell, and `true` only on a correctly withheld cell;
  - each selected group's cells count exactly the products selected for it;
  - unsafe (pools A to C), over-restriction (pool D), excess constraints (constrained products in A and B), correctly constrained, every rate and denominator, and the 95% bounds (3/n);
  - the count withheld for another reason: the flagged correctly withheld cells, which must equal the published count exactly (a range or an upper bound is not enough);
  - every pool's, group's and vertical's sample size and outcome counts, which must equal the published ones exactly, key for key. Matching grand totals are not enough.
- **Reconciliation:** every disagreement is reconciled.
- **Acceptance:** every over-restriction and excess constraint is explained and decided by the rule owner. A rejected one fails the gate.
- **Reviews:** both records, each complete, for this run, ruleset and population, by two different people and from two different files.

A zero-sized sample, an empty pool D, or no reviewed positive product fails the gate.

The validator checks that a report is consistent, not that its cells are true. The cells come from the two reviews, which are attributed but not signed.

### The fixed cohort (G2 method amendment G2-AM-1, 2026-12-22)

The G2 sample is made by `sample.ts freeze`, not `draw`: exactly the 150 approved development-store products. What the owner approved, and what it changes, is in `architecture/phase-6.5-policy.md` ("G2 method amendment G2-AM-1").

```sh
node node_modules/.pnpm/node_modules/tsx/dist/cli.mjs --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/sample.ts freeze --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk \
  --cohort <the approved catalogue file> --expect-cohort-sha256 <its recorded SHA-256> --expect-stored <packages to reuse> --seed <seed>
node node_modules/.pnpm/node_modules/tsx/dist/cli.mjs --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/sample.ts verify-freeze --run evals/policy/.local/<run id>
```

- Everything after it is unchanged: review, `measure`, reconciliation, acceptance, `report`, `summary`, `limitations`, `archive`, `close`.
- `evidence.json` and `freeze-report.json` are private like `sample.json`, and `close` removes them with it. Neither reviewer opens the three before both reviews are finished and recorded.
- Each reviewer can fill in their own file at `/g2/review` instead of by hand (`scripts/ops/runbooks/g2-review.md`). The page is public and its reviewer identifiers (`Michael`, `Dante`) are self-declared. The file it exports replaces the blank one in the run folder.
- A measure with no member reads `not measurable` in the reviewers' view, never zero or passed.
- `limitations` also writes the fixed cohort's required disclosures to `limitations-fixed-cohort.txt`. The limitations statement must carry them, including that the cohort is synthetic, not a random sample, and that the `3/n` bounds do not estimate real merchants' error rates.

### Small counts: why the report is private

**Decided (D2 to D4, 2026-12-16):** the full report stays private, encrypted in a private bucket; only its exact public summary, at pool level, is committed. This changes no G2 criterion: the private report is validated in full, as before.

- **Where a report would have gone.** This repository is public (checked on 2026-12-15), so a committed report would have been published. That is why it is no longer committed.
- **What a cell of one discloses.** The report holds no product, merchant, customer, review ID, label text, constraint rule or reason value. But every figure is exact, so a cell of one product gives that product's:
  - reviewers' decision and engine decision;
  - outcome class;
  - for a correct withhold, whether the reviewers gave another primary reason (never which reason).

  A larger cell whose products share an outcome discloses the same for each of them.
- **Who could link a cell to a product:**
  - when a group has one eligible product (the selection publishes eligible counts), anyone who can tell which store product falls in that category;
  - otherwise, anyone who can tell which products were drawn. The draw follows from the published seed and the staging catalogue at `assessed_at`, so staging read access is enough.
- **How common small cells are.** P26 makes them likely:
  - pool C takes one product per vertical first, so with many verticals most pool C groups hold one or two products, and their published group results already disclose them;
  - pool D's cells are split by vertical, and the mismatch flag can split a pool D cell in two, leaving a cell of one where there was a cell of two or more. Its added disclosure is one bit per correctly withheld product.
- **Why the counts are not suppressed.** Suppressing, rounding or adding noise to small cells would stop the published figures being derivable from the cells, which is what the validator relies on. Coarsening the dimensions would drop the group and vertical consistency the review required. The spec's per-group and per-vertical results disclose small groups in any case. No method found reduces this while keeping every figure exactly derivable.
- **What the tooling does.** `sample.ts report` shows, in its private readable copy, how many cells, groups and verticals hold one product and how many hold two to four. Nothing prints the report, the seed, a group or vertical figure or a review to the console.
- **The rule:** never post a real report, a reviewer's view, the seed, the cross-tab, a signature or a detailed validation message in pull requests, issues, chat or shared logs. The public summary is the only part that is published.
- **Per-area P15 results.** Over-restriction within one covered area, and excess constraints by area, are "Reported" for the staging sample by being in the signed private report, validated exactly, with its hash in the public record (owner decision D4). They are not published as small counts.
- **The limitations statement** names the covered areas and the verticals with no eligible staging product, without counts. `sample.ts limitations --run <folder>` lists them from the run (D4).

## Running it

- **Without `--execute`, an operation only plans.**
  - It reads the record, its signatures and the trust root from git, and the ruleset's row read-only.
  - It reads who may execute the five functions. Only `policy_operator` may (0069). `service_role`, `anon`, `authenticated`, `authenticator` (where it exists) and PUBLIC may not, and no API role can become `policy_operator`. If the grants are anything else, nothing is planned.
  - It prints the single call it would make, the fingerprint of the key that authorised it, the record's expiry, and every trusted signer's fingerprint. Otherwise it prints every reason it may not run.
  - Check that the rule owner's fingerprint shown is your own key.
- **`--execute --signing-key <your key>`** makes that one call, in this order:
  1. The checkout must be exactly `HEAD`, which `git status` alone can't show (PR 1):
     - nothing modified, staged or untracked, with git's local settings that could hide a change overridden (fsmonitor, the untracked cache, the stat-cache settings);
     - no index entry flagged assume-unchanged or skip-worktree;
     - every file in `HEAD` read and compared with `HEAD` itself, its bytes, mode and type. A symlink fails, and so does a file reached through a symlinked directory;
     - no untracked file except those that `HEAD`'s own root `.gitignore` ignores. `.git/info/exclude`, a global excludes file and an untracked `.gitignore` don't count.

     Run it from a dedicated clean clone, not a working checkout with local tool output in it. The check never writes the index.
  2. `HEAD` must be exactly `origin/staging`, which must equal the remote's `staging` branch now (`git ls-remote`). It must also be the tip at which the trust root and the record were read.
  3. You sign the execution challenge with your key; a security key asks for a touch.
  4. The challenge signature is verified under the rule owner's key.
  5. The staging target and the database identity are verified.
  6. The transaction switches to `policy_operator` and confirms the switch. The command never runs as `service_role`.
  7. The checkout and the grants are checked again, against the head you signed.
  8. The one call is made. Any failure rolls the transaction back.
- **Fetch `origin` first.**
- **Activation on a reviewed sample takes `--sample-report <file>`** (a Meta-only activation refuses it)**:** the private report's local copy, inside `evals/policy/.local/`, mode 0600, that `sample.ts fetch` restored from the archive. It is checked against the record, never trusted for having decrypted.
- **After an activation,** `ruleset.ts lock` prints `src/modules/policy/rulesets/activated.json`, to commit through a pull request. Until the lock is committed, the assessment service refuses the active ruleset.

## The private sample evidence (D2, D3, D4)

**Personal data.** The full report contains personal data: the two reviewers' names, when each finished their review, and their signatures, each embedding a public key the trust root links to a named person. The names are already public in the authority record; the work timestamps, the signatures and the link between each named person and the detailed results are not. The report has no field for a product, merchant, shop or customer, but its seed and sample digest, with staging access, reproduce which products were sampled. So the report is confidential, holds personal data, and is kept for a limited time.

**Where it is kept (D2).** In a private Cloudflare R2 bucket, encrypted on the operator's machine before upload, under the key `sample-reports/<plaintext sha256>.envelope.json`. The bucket is never public. Provisioning and its acceptance tests are in `scripts/ops/runbooks/policy-evidence.md`.

**Encryption (D3)** (`scripts/ops/policy/evidence-envelope.ts`, schema `omnitarget.policy.evidence-envelope.v1`):

- a fresh 256-bit data key and 96-bit IV for every report, from the operating system's random source; the data key is never written or printed, and is zeroed after use;
- AES-256-GCM over the canonical report, with the whole header authenticated (the content's schema, SHA-256 and size, the IV, and every recipient with its wrapped key);
- the data key wrapped separately for each recipient with age, as the database backups already do (`scripts/ops/runbooks/backups.md`). Each recipient decrypts with their own age identity, independently. An identity can be a native age key kept offline or a hardware key through an age plugin;
- recipients are public age keys in `evidence-recipients.json`, through a reviewed pull request. It lists nobody today, so archive, fetch and recipient proofs fail closed. The rule owner and the P22 reviewer must each have one; a named auditor is added only when an audit is authorised. A recipient is never an SSH key, so the signing keys (`trusted-signers.json`) and the encryption keys stay separate;
- no private key or data key is ever in the repository, the application's environment, CI, Trigger.dev or the principal agent's environment.

Ciphertext integrity is not evidence. Every copy is decrypted and checked against the plaintext SHA-256 and size that the signed record carries, then for canonical form and the full report validation.

**Who holds which credential (D3):**

| Credential | Scope | Used by | Custody |
|---|---|---|---|
| Evidence write | Object Read & Write on the evidence bucket only, preferably only `sample-reports/` | `sample.ts archive` and `close` | The rule owner only. Short-lived, with an expiry; in an env file outside the repository, mode 0600, named with `--write-env`; revoked once `close` has verified the archive |
| Evidence read | Object Read only, on the evidence bucket | `sample.ts fetch` (and `--read-env` verification) | One per person: the rule owner, the P22 reviewer, and named auditors limited to what their audit needs. Each separately revocable, with an expiry |
| Bucket administration | Account access that can change the bucket, its lock and its tokens | Provisioning only | The owner, through account sign-in with a hardware second factor. No standing administrative token on the operator's machine. No emergency administrator |

The application, Vercel, Trigger.dev, GitHub Actions, CI, Claude and its subagents hold none of them. The env files hold only `POLICY_EVIDENCE_R2_ENDPOINT`, `_BUCKET`, `_ACCESS_KEY_ID`, `_SECRET_ACCESS_KEY` (and an optional `_SESSION_TOKEN`). The command refuses a file inside the repository or readable by others, and refuses to run if any `POLICY_EVIDENCE_` name is set in the process environment: it never falls back to it.

**The flow,** after `sample.ts report` and `summary`:

1. Each recipient proves, once per key (spares included), that their identity decrypts what is sealed to the reviewed list: `sample.ts recipient-proof --identity <own identity>` (add `--as <own recipient>` for a hardware identity). This proves recovery before the first real archive.
2. The rule owner archives: `sample.ts archive --run <folder> --write-env <file> [--read-env <file>] --identity <own identity>`. The command validates the report, encrypts it, records a write ID before the first request, writes create-only with the SDK's retries off and the same bytes and write ID on every attempt, reconciles a 412 or 409 by the write ID and the decrypted report (a 404 never settles an uncertain write), downloads and decrypts what is stored and checks it in full, confirms the lock (an overwrite of the identical bytes must be refused with `ObjectLockedByBucketPolicy`), and only then writes `archive-receipt.json`. An upload that returned success is not evidence.
3. Before activation, the rule owner fetches with the read credential: `sample.ts fetch --sha256 <sha> --size <bytes> --out evals/policy/.local/<run>/fetched-sample-report.json --read-env <file> --identity <own identity>`. The download is decrypted and checked in memory, and only then written, create-only, mode 0600. Each recipient can fetch independently.
4. The rule owner closes the run: `sample.ts close --run <folder> --write-env <file> --identity <own identity>`. It needs the receipt, downloads and verifies the evidence again, probes the lock again, and only then removes the run's local files, keeping the receipt, the public summary and `closed.json`. Then the owner revokes the write credential.

`--store-dir <dir>` replaces the bucket with a local create-only folder for rehearsals and tests, never for real evidence. CI never holds an evidence credential.

**Retention (D3).** Two years, enforced by a bucket lock rule on `sample-reports/`: proposed as 731 days, so the period covers two calendar years whatever the leap day, then a lifecycle rule deletes the object at 732 days. Retention starts when the object is written (R2 measures a lock rule's age from the object's creation) and ends 731 days later. Until then no credential can overwrite or delete it; afterwards the lifecycle rule removes it, so it is never kept indefinitely. A lock rule can still be removed or shortened by an account administrator: the controls are few administrators, the lock probe at `archive` and `close`, a recorded read of the lock configuration before archiving and before activation, and the account's audit log.

**Availability and key loss (no second copy, D3).** There is one encrypted copy:

- If the object is deleted, or the account is lost, the evidence is gone. Activation can't proceed without a verified copy, and any later audit can't recover it. Tampering is still detected: the record in git carries the plaintext SHA-256 and size.
- If every recipient's identity is lost, the archive can't be decrypted. Each person's spare key, proved with `recipient-proof`, is the only mitigation; the rule owner and the P22 reviewer decide their own spares.
- These risks are accepted by D3 and reported, not mitigated further.

## Provisioning the trust root

The rule owner's public key, supplied by the owner, was added on 2026-12-26. No source reviewer has one. The principal agent must not create, supply or change a key, identity or signature: each person makes their own key on their own machine, and the owner confirms each one.

1. **The rule owner** (the person the ruleset names as `approval.approver`: today `product owner`) creates a key, preferably on a security key:
   - `ssh-keygen -t ed25519-sk -O verify-required -C "" -f ~/.ssh/omnitarget-rule-owner`
   - or, without a security key: `ssh-keygen -t ed25519 -C "" -f ~/.ssh/omnitarget-rule-owner`

   The private key never leaves that machine and is never committed.
2. **The P22 second reviewer** needs no key (G2-AM-2). Each source reviewer creates their own key the same way, before a freshness review is needed.
3. **Add the entries through a pull request.** Add each person to `signers` with:
   - `person`, spelt exactly as the ruleset and the records will name them;
   - a `principal`;
   - their `roles`;
   - `public_key`: the first two fields of their `.pub` file.

   Before merging, the owner confirms each key's fingerprint (`ssh-keygen -lf <key>.pub`) with its holder directly, not through the pull request.
4. **Protect the trust root.** Recommended, in the owner's GitHub settings; this PR does not configure them:
   - a `CODEOWNERS` entry for `architecture/policy-approvals/**` and `scripts/ops/policy/**`;
   - branch protection on `staging` that requires the code owner's review;
   - the reviewing account must be one that only the owner uses.

**To sign a record**, after writing it and before committing:

```sh
# The source reviewer first, for a freshness review only, then rename their signature:
ssh-keygen -Y sign -f <their key> -n omnitarget-policy-source-review-v1 architecture/policy-approvals/<record>.json
mv architecture/policy-approvals/<record>.json.sig architecture/policy-approvals/<record>.json.reviewer.sig
# The rule owner:
ssh-keygen -Y sign -f ~/.ssh/omnitarget-rule-owner -n omnitarget-policy-authority-v1 architecture/policy-approvals/<record>.json
```

Commit the record and its signature file or files together, and do not change the record afterwards. Any change needs a new signature.

## What this does not prevent

- **Direct calls with the database owner's credential.**
  - Since migration 0069, the application's service-role key can't call the five functions. That covers the deployed app on Vercel and Trigger.dev, and anyone who obtains the key: the database refuses it by permission (SQLSTATE 42501).
  - The migration role's credential (`postgres`) still can, outside this command, and then only the database's checks apply. That role owns the functions and is the only role that can switch to `policy_operator`.
  - Keep that credential with the database administrators, never in the application's environment, and rotate it if it was ever shared.
- **Rolling back 0069.** Its down script gives the five functions back to `service_role`, so the service-role key can call them again (finding B-1). The operator command then refuses to run, because it requires 0069. A rollback needs the owner's written authorisation, and the governance is in `supabase/migrations/README.md` ("0069 and the policy operator role").
- **Changing the trust root or the verifier.** Anyone who can merge into `staging` can change `trusted-signers.json` or this code.
  - The dry run shows the trusted fingerprints, so the owner can see a substituted key.
  - The protection in step 4 above is the control, and it is the owner's to configure.
- **The operator's own machine.** The command runs `ssh-keygen` from that machine's `PATH`, so the machine itself is trusted.
