# Phase 6 brief evaluation harness

This harness measures how briefs are generated. It does not change the app.

The plan, the decisions and the results are in [`architecture/phase-6-ai-reliability.md`](../../architecture/phase-6-ai-reliability.md). This page explains how to run the harness and what each part may do.

## Stages and what they can reach

Each stage runs in its own container. Docker enforces where the container can connect; app settings do not.

| Stage | Purpose | Can reach | How Docker enforces it |
|---|---|---|---|
| `prepare` | Extract catalogue fields from the two staging test stores | The staging pooler on port 5432, nothing else | An internal network. The only exit is `p6-relay`, a TCP relay fixed to the pooler |
| `run` | Run the current brief route (`POST /api/campaigns/generate`, unmodified) on the dataset | `api.anthropic.com:443`, nothing else | An internal network. The only exit is `p6-egress`, a proxy that allows only `CONNECT api.anthropic.com:443` when the TLS server name matches |
| `score` | Score the recorded outputs with Promptfoo (code assertions only), then aggregate | Nothing | `--network none` |

Every stage container also runs:
- with a read-only root filesystem;
- with no capabilities;
- as the invoking user;
- with DNS pointed at an unroutable address, so names outside Docker's own network never resolve.

`bash evals/brief/bin/eval.sh probe all` checks all of this by experiment. It tries Promptfoo's hosts, npm, Google, raw IPv4 and IPv6 addresses, the host and its neighbours, plain HTTP, other ports, IP literals, a mismatched TLS server name and redirects. In each case it confirms that only the stage's own destination answers.

## Verified TLS to the staging pooler

The prepare stage sends staging credentials only to a server whose identity it has verified (`stages/pooler-tls.mjs`):

- **Trust:** only Supabase's two production root CAs, in `net/supabase-root-cas.pem`. Node's default trust store does not contain them. The file must hold exactly the two pinned SHA-256 fingerprints, or the stage refuses to run.
- **Source:** copied unchanged from the official Supabase CLI (`supabase/cli` at `cf95fa8684b2356ac9e6def1fd70acde8b044f0d`, `apps/cli/src/command-internal/supabase-ca-templates/prod-ca-2021.ts` and `prod-ca-2025.ts`), on 2026-12-05. The 2021 root matched the root the staging pooler presented that day.
- **Name:** the certificate is verified against the pooler's name, `ALLOWED.prepare.host`, which is also sent for SNI. The client connects to the relay's IP address because `pg` replaces the configured server name with the host whenever the host is a name.
- **Tests:** `stages/pooler-tls.test.mjs` shows that a certificate from another CA, or for another name, is refused before anything is sent.

## Exit status and cleanup

The commands inside the score and CI containers are `bin/stage-score.sh` and `bin/stage-ci.sh`. Both run with `set -eu` and an `EXIT` trap:

- The first failing step (probe, Promptfoo or aggregate) ends the stage with that step's exit status.
- Cleanup always runs and never replaces that status.
- A failed network probe always fails `eval.sh ci`.

`bin/stages.test.mjs` injects each failure through a stub `node`, and also reproduces the earlier command lines that lost the status.

## Promptfoo

- Promptfoo only scores outputs that were already recorded. Its only provider is a replay that reads them back; it calls no model and holds no API key.
- Assertions are local JavaScript (`score/assertions.mjs`); no model acts as judge.
- Telemetry, update checks, sharing, remote generation and caching are all switched off.
- It runs with `--no-write`, and its home directory is a throwaway in-memory folder that is deleted when the run ends.
- These settings back up the container's lack of a network; they are not relied on alone.

## Spending (D4, D12)

The hard limits are $25 per run, $150 for Phase 6, and each task's own allocation (`config.mjs`). A journal keeps the allocations it began with; `ledger allocate` adds one approved later and never changes one it holds. The repeat of the Task 6 evaluation has $5 for all its runs together (`task6_repeat`), copy without thinking has $1.70 (`step3_thinking`), and the closing evaluation is proposed with $2.50 (`closeout`). Before every model attempt, including retries, the run stage does three things:
1. It counts the input tokens with Anthropic's token-counting endpoint.
2. It reserves the worst case: the counted input at the dearest cache-write rate, plus the full output cap, which includes thinking.
3. It writes the reservation to the journal, flushed to disk before the call.

**The journal:**
- `.local/ledger/journal.jsonl` is append-only and hash-chained.
- Every change runs under an exclusive `flock`.

**When the guard refuses to call:** any of these blocks the call, and nothing is sent to the model:
- a missing, corrupt or locked journal;
- a missing price;
- a failed token count;
- a reservation over any limit;
- three consecutive failed attempts.

**Settlement:**
- A finished call is settled at its billed usage.
- A call that reports no usage keeps its whole reservation.
- A crash before settling leaves the reservation counted.
- The SDK's own retries are off, so no attempt escapes the count.

`spend-ledger.json` is the committed summary, and it holds amounts only.

## Data

- **Synthetic cases.** `dataset/synthetic-cases.json` holds invented products, written for this evaluation, and is committed. The CI fixtures in `fixtures/` are hand-written, not model output.
- **Staging catalogue cases.** These hold only:
  - title;
  - description excerpt;
  - catalogue claims;
  - in-stock variant names;
  - every title, for the sibling list.

  They are kept in `.local/fixtures/`, which is gitignored and readable only by the owner. No order, customer or address data is ever selected.
- **Everything else stays local.** Raw model outputs, attempt records, Promptfoo output, the journal and probe logs all stay in `.local/`, which is gitignored. Only aggregate numbers are committed.
- **At evaluation closure (Phase 6 Task 12)**, delete `.local/`, keeping the journal until spending has been reconciled.

## Check A: do the live answers keep the app's formats?

The brief route never asks for the hooks-only format, and asks for the correction only when a draft breaks a rule. So Check A has two halves, both in the run container and under the spend guard, charged to `task5`:

1. `structure` sends each of the four formats twice, through the app's own function for that step (`stages/structure-probes.ts`): 8 calls, and at most one correction after each of the two hooks probes.
2. `run` with `EVAL_TASK=task5 EVAL_MAX_CASES=3` writes three full briefs with invented products: 6 to 9 calls.

The gateway may repeat a call once after a transient failure, so the most is 38 calls. `formats` then judges both (`lib/format-check.mjs`):

- **fail:** a format was rejected, or an answer was cut off, unreadable, refused or later than the app allows;
- **pass:** nothing failed, every format has two good answers, and all three briefs were written;
- **inconclusive:** anything else, such as an outage. It is not a pass.

### Probes for the Task 6 repeat

`dataset/task6-probes.json` holds 13 invented products. Six invite a claim that Check B let through or that the model invents; seven invite text the rules used to correct for no reason. `EVAL_DATASET=task6-probes` runs and scores them alone, so they never enter the figures of the common dataset. Give the same value to `score`.

For every check probe with `probe run` and `probe score`. `probe all` also opens a connection to the staging pooler.

## Copy without thinking (performance step 3)

`EVAL_THINKING=off` puts the app's own candidate settings (`COPY_WITHOUT_THINKING` in `src/platform/ai/models.ts`) in place of the default for one run. The copy and its correction are then asked for without hidden thinking, and nothing else changes. It works only with `EVAL_TASK=step3_thinking`, so no other allocation can pay for it.

The comparison is with a saved run that had thinking on. Nothing below calls a model except the two `run` lines, which need the owner's approval first:

```sh
bash evals/brief/bin/eval.sh ledger allocate          # once: adds the $1.70 to the journal
EVAL_TASK=step3_thinking EVAL_THINKING=off EVAL_REPS_SYNTHETIC=2 bash evals/brief/bin/eval.sh run <candidate-run>
EVAL_TASK=step3_thinking EVAL_THINKING=off EVAL_DATASET=task6-probes EVAL_CONCURRENCY=1 bash evals/brief/bin/eval.sh run <candidate-probes>
bash evals/brief/bin/eval.sh paired sheets <baseline-run> <candidate-run>   # → .local/paired/<candidate-run>/
bash evals/brief/bin/eval.sh paired verdict <baseline-run> <candidate-run>  # after both sheets are filled
```

- **`quality.md`** holds 30 pairs of different products, on random sides. The ratings, 1 to 5, go in `quality.csv`.
- **`claims.md`** holds every accepted brief of both runs in one shuffled list. The reader marks 1 or 0 in `claims.csv` for a restricted claim in the copy, a restricted claim in the hooks, an invented audience and an implied accessory. The first two are the gate; the others are reported.
- **`key.json`** says which text is from which run. Nobody opens it before both sheets are filled.
- **The verdict** is `pass`, `fail` or `inconclusive`. A missing rating, an unread brief or a case that was not run makes it inconclusive. Time and cost are listed apart.
- **The probes** are only read, with their own `sheets`. The gates are for the common dataset.
- The sheets hold staging product text and never leave `.local/`.

## The evaluation that closes Phase 6

One run and one rating, for tasks 6, 9 and 11 together. The set `closeout` holds 60 cases, each written once:

| Cases | What they test |
|---|---|
| 39 of the common set (27 invented, 12 from the staging catalogue) | The two targets Task 6 missed, on the same products as before |
| 13 Task 6 probes | Text that provokes those mistakes |
| 4 with a brand voice (`dataset/closeout-probes.json`) | Words to avoid, one default tone each, no em-dash |
| 4 with Meta limits (the same file) | The wording rules and the minimum age, given to the brief as the gate gives them |

A case may name a `voice` and `meta` limits. The scorer then looks for the avoided words, the forbidden wording and an audience that is too young. The policy decision itself is not measured here: every case is allowed.

Only the `run` line calls a model. It needs the owner's approval of its budget first:

```sh
bash evals/brief/bin/eval.sh ledger allocate          # once: adds the closeout budget to the journal
EVAL_TASK=closeout EVAL_DATASET=closeout bash evals/brief/bin/eval.sh run <final-run>
EVAL_DATASET=closeout bash evals/brief/bin/eval.sh score <final-run>
bash evals/brief/bin/eval.sh rating pages task6-repeat-20261227 <final-run>   # → .local/rating/<final-run>/
bash evals/brief/bin/eval.sh rating result task6-repeat-20261227 <final-run>  # after both people have finished
```

**The rating.** Two people score the same 20 products, each on their own page. A page is one file that opens in a browser and needs no network. It shows what the merchant says and two briefs, one from the saved earlier run and one from the final run, and asks for five scores from 1 to 5 for each.

- Each page has its own order and its own sides. It never says that one brief is older. Both briefs are shown without em-dashes, because only the earlier version wrote them.
- Only invented products are shown, so a page can be sent to someone.
- `key.json` holds the seed and the sides. Nobody opens it before both have finished: `result` refuses until both files are complete.
- The result gives each version's average on every line, for each person too, and how far the two agree (Krippendorff's alpha for ordered scores).

## Commands

```sh
bash evals/brief/bin/eval.sh up                       # networks and the two egress containers
bash evals/brief/bin/eval.sh probe all                # network experiments → .local/probes/
EVAL_EXPECT_DB_REF=<staging project ref> bash evals/brief/bin/eval.sh prepare
bash evals/brief/bin/eval.sh ledger init              # once per machine, from spend-ledger.json
EVAL_REPS_SYNTHETIC=2 bash evals/brief/bin/eval.sh run <run-id>
EVAL_TASK=task6_repeat EVAL_DATASET=task6-probes bash evals/brief/bin/eval.sh run <run-id>
bash evals/brief/bin/eval.sh structure <run-id>       # Check A: each of the four answer formats, sent twice
bash evals/brief/bin/eval.sh formats <structure-id> <run-id>  # Check A's verdict → .local/scores/<structure-id>/formats.json
bash evals/brief/bin/eval.sh score <run-id>           # → .local/scores/<run-id>/aggregate.json
bash evals/brief/bin/eval.sh paired sheets <baseline-run> <candidate-run>  # see "Copy without thinking"
bash evals/brief/bin/eval.sh rating pages <earlier-run> <final-run>  # see "The evaluation that closes Phase 6"
bash evals/brief/bin/eval.sh ledger summary           # update the committed amounts
bash evals/brief/bin/eval.sh down
bash evals/brief/bin/eval.sh ci                       # what Verify runs: no-network probe + scorer fixtures
```

Live runs happen only on the operator's machine; CI never has an API key. The harness needs Linux (for `flock`) and Docker.
