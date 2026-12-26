# Phase 6.5 handoff: the Meta-only baseline

Written 2026-12-25, updated 2026-12-26. This is a pointer document. The facts are in `architecture/phase-6.5-policy.md` ("Meta-only baseline: ruleset v3"); if the two disagree, that one wins.

## Where things stand

| | State |
|---|---|
| Policy direction | Decided by the owner on 2026-12-25: Meta's own advertising rules only (`META-ONLY-2026-12-25`). P21 is replaced |
| Implementation | Merged (PR #117, `fa6e73f`): ruleset v3 with the corrections of 2026-12-26, corpus, tests, source register, and an activation path that needs no reviewed sample |
| Signed records | Merged (PR #118, `e241f9a`): the owner's public key and three signed records |
| G2 | v1 did not meet the thresholds; that result is kept. There is no G2 result for v3, and no independent policy review of it. No review of any kind is to be asked for (owner, 2026-12-26) |
| Activation (database) | **Done.** The owner registered, approved and activated v3 on staging on 2026-12-26, 09:50 to 09:51 UTC. Record ID 1, commit `fa6e73f`, SHA-256 `31e3d366…2ddc` |
| Runtime wiring (code) | Branch `phase6.5/runtime-v3-lock`: `activated.json`, `channels.json` naming v3, `service.ts` loading both. **Not in effect until it is merged and deployed** |
| Merchants | No screen shows a policy result. Until the wiring is deployed, the service refuses the Meta channel. After it, the existing endpoints answer (see "What the wiring opens") |
| Staging database | At migration 0069. Nothing here needs a migration. 0070, 0070a, 0071 and 0072 are not applied |
| PR #113 (the brief gate) | Open. Keep it unmerged until the owner approves it. Its state is in the pull request |
| Production | Not touched |

## What the wiring opens

No page calls these endpoints yet, but a signed-in user can.

- **`/api/policy/*`** (questions, answers, authorisation records) answers for Meta under v3.
- **`POST /api/meta/recommendation`** passes its channel check. If a product then reaches the policy check with no usable stored evidence package, capture needs migration 0070, which is not applied to staging. The request ends in the same 503 `policy_channel_unavailable` as today, but only after recording an economics run and a Phase 5 assessment, which can include Meta interest research.
- **Brief generation is not gated.** That is PR #113.

## Files

| File | What it is |
|---|---|
| `src/modules/policy/rulesets/meta/v3.json` | The rules. The authority for everything below. Its `"status": "draft"` is part of the signed content; the lifecycle is in the database |
| `src/modules/policy/rulesets/activated.json` | The lock: exactly what `ruleset.ts lock` printed after the activation |
| `architecture/phase-6.5-meta-source-register.md` | Every rule with Meta's page and exact words |
| `src/modules/policy/ruleset-v3.test.ts` | Holds v3 to the decision: traced to Meta, nothing left of P21, v1 and v2 unchanged |
| `src/modules/policy/corpus/meta-v3/` | 862 synthetic cases |
| `architecture/phase-6.5-coverage-report.md` | Coverage, limits and close-out status |
| `architecture/policy-approvals/README.md` | The signed lifecycle steps for v3, what was run, and the exact commands |

## Changing a rule

1. Read Meta's current page. Don't use a third-party summary.
2. **Never edit `v3.json`: it is active, and any change makes the service refuse the channel.** Make a new version. Update the rule's exact quote and `checked_on`. A question whose text or options change gets a higher `version`.
3. Add or relabel the corpus cases by hand. Never copy the engine's result into a label.
4. Update the source register; a test fails if a rule or link is missing.
5. Run:

```sh
pnpm exec vitest run src/modules/policy/ruleset-v3.test.ts src/modules/policy/corpus src/modules/policy/properties.test.ts src/modules/policy/mutation.test.ts
```

The mutation test's fixed counts change with the rules. Check why before updating them.

6. The new version then needs its own signed records, the three operations, and a new lock and registry change, as v3 did.

## Rules to keep

- Don't add an Omnitarget restriction to this ruleset. Hardening is a later phase, in its own layer.
- Pending, needs information and not assessed are never shown as prohibited, and nothing says that Meta has approved a product.
- Don't edit v1, v2, v3 or their corpora, the lock, or the signed records. Don't revive v2.
- The first sample's files are private and frozen. Don't draw, rebuild or publish them. This repository is public.

## Next, each needing the owner's go-ahead

1. **The remaining close-out gate:** merge the runtime wiring (`phase6.5/runtime-v3-lock`). This also deploys the staging site. Phase 6.5 closes when CI on `staging` is green, the site is deployed, and `ruleset.ts verify --channel meta` prints `ready` at the new `staging` tip.
2. PR #113 (the brief gate), on its own approval.
3. Then Phase 6 from Task 5.

The commands are in `architecture/policy-approvals/README.md`, "Operating v3".

**By 2027-02-05** the sources are due for review, and from 2027-03-07 the service refuses the channel. A freshness review of v3 needs a second person's signature; a new version with sources read again does not.

**Owner decision still open:** applying migration 0070 was tied to archiving the G2 report (OA-6), and no such report will exist. The owner has to say when 0070 to 0072 may be applied.
