# Policy ruleset authority records

Every ruleset lifecycle operation needs an authority record in this folder: registration, approval, activation (G2), retirement and freshness review. The operator command is `scripts/ops/policy/ruleset.ts`; its rules are in `scripts/ops/policy/operator-core.ts`. This folder holds no record yet: G2 is held (see `architecture/phase-6.5-coverage-report.md`).

## Why a record, not the credential

The database grants the five lifecycle functions to `service_role` only (migration 0068). A service-role credential proves that the caller can reach the database as that role. It does not prove who the operator is, or what the rule owner approved. So the command acts only on a reviewed record:

- **Committed here and merged into `staging`.** It goes through a pull request, which is merged only on the owner's authorisation. The command checks that the record's commit is on `origin/staging`.
- **Named as `<path>@<commit>`.** For example, `--record architecture/policy-approvals/meta-v1-approve.json@<40-character commit>`.
- **The approval reference.** The database records that same `<path>@<commit>` as the approval reference of an approval or freshness review, so each one traces back to its record.

## Who acts

- The record names the ruleset's `author` and `rule_owner` exactly as the reviewed ruleset file's `approval.author` and `approval.approver` give them. The file must state `author_is_approver: false`.
- The rule owner signs the record (`signed_by`) and runs the command (`--actor`) for every operation.
- The author and the rule owner may not be the same person. The command compares names case-insensitively, ignoring extra spaces, and the database refuses self-approval in its own check.
- A G2 sign-off names a second reviewer (P22: the CEO), who is neither the rule owner nor the author.
- A freshness review names a reviewer other than the rule owner, who approves it.

## The record

JSON, schema `omnitarget.policy.ruleset-authority.v1`. No other field is accepted. Every record has:

| Field | Meaning |
|---|---|
| `schema` | `omnitarget.policy.ruleset-authority.v1` |
| `operation` | `register`, `approve`, `activate`, `retire` or `review` |
| `channel`, `version` | e.g. `meta`, `1` |
| `ruleset_path` | the registry path, e.g. `meta/v1.json` |
| `ruleset_commit` | the 40-character commit at which the ruleset file was reviewed; it must be on `origin/staging` |
| `content_sha256` | the file's canonical SHA-256 at that commit; the operator repeats it as `--confirm` |
| `author`, `rule_owner`, `signed_by` | as above; `signed_by` is the rule owner |
| `signed_at` | ISO 8601, UTC |

Each operation adds fields:

- **`activate`** (the G2 sign-off) adds:
  - `second_reviewer`;
  - `limitations_statement` and its `limitations_statement_sha256`;
  - `gates`: all nine G2 gates, each `true`;
  - `evidence`: the coverage report and the sample report (`evals/policy/` or `architecture/`), each as a path and SHA-256, committed at the record's commit.

  The command checks:
  - the sample report is measured on this ruleset, its gate passed, and every disagreement is reconciled;
  - the reference corpus passes P15 at the ruleset commit;
  - the sources are fresh.
- **`retire`** adds `reason`.
- **`review`** adds:
  - `reviewer`;
  - `outcome` (`no_change` or `changed`);
  - `sources`: every source of the ruleset once, each with exactly `source_id`, `version_label` and `retrieved_at`.

## Running it

- Without `--execute`, an operation only plans. It reads the record and the ruleset file from git, and the ruleset's row read-only. It then prints the single call it would make, or every reason it may not.
- `--execute` makes that one call, as `service_role`, in its own transaction. It runs only after the staging target and the database identity are verified, and only from a clean checkout whose `HEAD` is on `origin/staging`.
- Fetch `origin` first.
- After an activation, `ruleset.ts lock` prints `src/modules/policy/rulesets/activated.json`, to commit through a PR. Until the lock is committed, the assessment service refuses the active ruleset.
