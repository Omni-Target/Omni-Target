# Policy ruleset authority records

Every ruleset lifecycle operation needs an authority record in this folder, signed by the rule owner: registration, approval, activation (G2), retirement and freshness review. The operator command is `scripts/ops/policy/ruleset.ts`; its rules are in `scripts/ops/policy/operator-core.ts` and the signature checks in `scripts/ops/policy/authority.ts`.

Current state:

- This folder holds no record.
- The trust root, `trusted-signers.json`, lists no key. Every operation is therefore refused until the owner provisions one (see "Provisioning the trust root").
- G2 is held (see `architecture/phase-6.5-coverage-report.md`).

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
- `p22_second_reviewer`: the second sample reviewer (P22, the CEO).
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
| `omnitarget-policy-sample-labels-v1` | a reviewer's label attestation | each sample reviewer, with their own key | in the committed sample report |
| `omnitarget-policy-sample-report-v1` | the sample report body (canonical JSON) | both sample reviewers | in the committed sample report |

## The record

The record is JSON with schema `omnitarget.policy.ruleset-authority.v2`, and no other field is accepted. Version 1 records, which carried a `signed_by` name and no signature, are refused.

Every record has:

| Field | Meaning |
|---|---|
| `schema` | `omnitarget.policy.ruleset-authority.v2` |
| `operation` | `register`, `approve`, `activate`, `retire` or `review` |
| `channel`, `version` | for example `meta`, `1` |
| `ruleset_path` | the registry path, for example `meta/v1.json` |
| `ruleset_commit` | the 40-character commit at which the ruleset file was reviewed; it must be on `origin/staging` |
| `content_sha256` | the file's canonical SHA-256 at that commit; the operator repeats it as `--confirm` |
| `author`, `rule_owner` | exactly as the reviewed file's `approval.author` and `approval.approver` give them; the file must state `author_is_approver: false`, and the two may not be the same person |
| `signed_at`, `expires_at` | ISO 8601, UTC; at most 30 days apart, `signed_at` not in the future |

Each operation adds fields:

- **`activate`** (the G2 sign-off) adds:
  - `second_reviewer`: the trust root's one P22 second reviewer, who is neither the rule owner nor the author;
  - `limitations_statement` and its `limitations_statement_sha256`;
  - `gates`: all nine G2 gates, each `true`;
  - `evidence`: the coverage report and the sample report (`evals/policy/` or `architecture/`), each as a path and SHA-256, committed at the record's commit.
- **`retire`** adds `reason`.
- **`review`** adds:
  - `reviewer`;
  - `outcome` (`no_change` or `changed`);
  - `sources`: every source of the ruleset once, each with exactly `source_id`, `version_label` and `retrieved_at`.

The nine `gates` are the rule owner's signed statement. The command derives every gate it can and refuses on a derived failure, whatever the record states. It derives:

- G1 and the coverage inventory, from the reviewed file: G1 is approved by the file's approver, and no area is left unreviewed;
- P22, from the trust root;
- the corpus result, evaluated at the ruleset commit;
- the sample result (see "G2: the sample report");
- the sources' freshness.

The coverage report is checked by its SHA-256 only.

Corpus over-restrictions and excess constraints: each must be explained and accepted by the rule owner, and the command has no way to verify that acceptance. So activation is refused while the corpus has any. It has none today.

## What prevents replay and substitution

- **Exact bytes.** The rule owner's signature covers the record's exact bytes. Changing any field, or only reformatting the file, invalidates it.
- **Bound to one ruleset and operation.** The record names one operation, channel, version, path, ruleset commit and content hash. The command checks each one against the command line, the reviewed file at that commit, and the database row.
- **Limited and revocable.** A record is valid for at most 30 days. Withdrawing or changing it on `staging` revokes it.
- **One-shot transitions.** The database's transitions refuse a second registration, approval, activation or retirement of the same ruleset.
- **The execution challenge.** The challenge binds the operator, the operation and function, the channel, version, content hash and ruleset commit, the record reference and the record's SHA-256, the staging head, the database reference, the time and a fresh random nonce. Its signature is accepted only within 10 minutes. A signature from an earlier execution cannot be replayed, because each run makes a new nonce.
- **Label attestations.** Each one binds the run, the seed, the ruleset, the digest of the sampled population, the digest of the sample record, the digest of the reviewer's own completed review file, and the label count. It cannot be moved to another run, ruleset or population.

## G2: the sample report

**What is committed:** aggregate counts only (schema `omnitarget.policy.sample-report.v2`):

- the run's identity and digests;
- the P26 design and the P15 thresholds;
- each pool's eligible and selected counts by group;
- the measurement, as one cross-tab of cells: pool × group × vertical × expected decision × engine decision × outcome × primary-reason mismatch, with a count. A cell carries no product, review ID, label or reason value. The mismatch flag is `true` only for a correctly withheld product whose reviewers gave another primary reason than the engine's, and `false` for every other product;
- per-pool, per-group and per-vertical results (sample size, unsafe, over-restriction and excess constraint), and the count withheld for another reason;
- the reconciliation and acceptance counts with their files' digests;
- the two reviewers' attestations and their two signatures over the body.

**What stays local:** in the gitignored `evals/policy/.local/<run id>/`, deleted at closure:

- the sample;
- the product facts and engine outputs;
- each reviewer's labels;
- the reconciliation and the acceptance.

No product, merchant, customer, review ID, individual label or reason value is committed. A small cell can still describe one product's reviewed outcome: see "Small counts" below.

**How the reviewers are authenticated:**

- The rule owner reviews with their `rule_owner` key. The second reviewer reviews with their `p22_second_reviewer` key, and is the trust root's one P22 person.
- Each reviewer completes their own blind review file, then runs `sample.ts attest --role <role> --signing-key <own key>`.
- That command refuses once the reconciliation has begun, and refuses a second attestation of the same review.
- Labels changed after an attestation no longer match its digest, and are refused.
- Both reviewers then sign the final report body, so neither can change a count without breaking the other's signature.
- Each runs `sample.ts sign-report --run <folder> --role <role>` first. It prints the whole aggregate report as validated (every pool, group and vertical, the cross-tab, the measures, rates, denominators and bounds, the count withheld for another reason with its correctly withheld denominator by pool D group, the small counts, reconciliation, acceptance and the derived gate), the body's SHA-256, and the role, person and trusted key that are to sign. It refuses a report that does not validate.
- The reviewer then signs with `--signing-key <own key> --confirm <that SHA-256>`. A different body is refused, and `report` validates the same body.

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
- **Signatures:** both attestations, and both signatures over the body.

A zero-sized sample, an empty pool D, or no reviewed positive product fails the gate.

The validator checks that a report is consistent, not that its cells are true. The cells are the evidence, bound by both reviewers' signatures over the body each has read in full before signing.

### Small counts: what a committed report can still disclose

**Owner review is needed before any real sample is drawn.** This records the limitation; it changes no G2 criterion.

- **Where a report goes.** Activation reads the sample report from git, and this repository is public (checked on 2026-12-15). A committed report is therefore published.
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
- **What the tooling does.** `sample.ts sign-report` prints, before signing, how many cells, groups and verticals hold one product and how many hold two to four.
- **The restriction, until the owner decides:**
  - draw no real sample, and commit or share no real sample report, until the owner decides whether its small counts may be published in this public repository. The options (accept them, keep the evidence private, or change the evidence model) are each a separate, authorised decision; none is made here;
  - never post a real report, or the sign-report display, in pull requests, issues, chat or shared logs.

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
- **After an activation,** `ruleset.ts lock` prints `src/modules/policy/rulesets/activated.json`, to commit through a pull request. Until the lock is committed, the assessment service refuses the active ruleset.

## Provisioning the trust root (outstanding: owner action)

Nothing has been provisioned. The principal agent must not create, supply or change a key, identity or signature: each person makes their own key on their own machine, and the owner confirms each one.

1. **The rule owner** (the person the ruleset names as `approval.approver`: today `product owner`) creates a key, preferably on a security key:
   - `ssh-keygen -t ed25519-sk -O verify-required -C "" -f ~/.ssh/omnitarget-rule-owner`
   - or, without a security key: `ssh-keygen -t ed25519 -C "" -f ~/.ssh/omnitarget-rule-owner`

   The private key never leaves that machine and is never committed.
2. **The P22 second reviewer** (the CEO) does the same with their own key. So does each source reviewer, before a freshness review is needed.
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
