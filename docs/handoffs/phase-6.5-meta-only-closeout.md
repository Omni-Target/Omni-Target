# Phase 6.5 handoff: the Meta-only baseline

**Phase 6.5 is closed (2026-12-26).**

Written 2026-12-25, updated 2026-12-26. This is a pointer document. The facts are in `architecture/phase-6.5-policy.md` ("Meta-only baseline: ruleset v3"); if the two disagree, that one wins.

## Where things stand

| | State |
|---|---|
| Policy direction | Decided by the owner on 2026-12-25: Meta's own advertising rules only (`META-ONLY-2026-12-25`). P21 is replaced |
| Implementation | Merged (PR #117, `fa6e73f`): ruleset v3 with the corrections of 2026-12-26, corpus, tests, source register, and an activation path that needs no reviewed sample |
| Signed records | Merged (PR #118, `e241f9a`): the owner's public key and three signed records |
| G2 | v1 did not meet the thresholds; that result is kept. There is no G2 result for v3, and no independent policy review of it. No review of any kind is to be asked for (owner, 2026-12-26) |
| Activation (database) | **Done.** The owner registered, approved and activated v3 on staging on 2026-12-26, 09:50 to 09:51 UTC. Record ID 1, commit `fa6e73f`, SHA-256 `31e3d366…2ddc` |
| Runtime wiring (code) | **Done.** Merged (PR #119, `ab6faf4`) and deployed to the staging site: `activated.json`, `channels.json` naming v3, `service.ts` loading both. `ruleset.ts verify --channel meta` answers `ready` at that commit |
| API exposure | **Off, on purpose.** Both API families are behind flags that no environment sets (see "The APIs stay off") |
| Merchants | Nothing changes for them. No screen shows a policy result, and the policy endpoints are off |
| Staging database | At migration 0069. Nothing here needs a migration. 0070, 0070a, 0071 and 0072 are not applied |
| PR #113 (the brief gate) | Open. Keep it unmerged until the owner approves it. It has conflicted with `staging` since PR #119, and now conflicts in eleven files (checked on 2026-12-27 against `00c0819`), so it needs updating and a new CI run first |
| Production | Not touched |

## The APIs stay off

The runtime being ready to use v3 is not the same as offering it. The owner deferred both API families on 2026-12-26. Merging the wiring opened neither.

| | Owner policy: the six `/api/policy` endpoints | Meta recommendation: `POST /api/meta/recommendation` |
|---|---|---|
| Flag, off unless exactly `true` | `POLICY_OWNER_API_ENABLED` | `META_RECOMMENDATION_ENABLED` |
| While off | A signed-in user gets 503 `feature_not_enabled`, before the rate limit, the database or any module. A signed-out one is sent to `/login`, as everywhere | The same |
| Deferred because | The merchant's screens are not built | It needs migration 0070, and without it would record work and then fail |
| Before turning it on | 1. Screens built and reviewed. 2. The owner approves, and the flag is set | 1. The owner decides when 0070 may be applied (OA-6). 2. 0070 applied. 3. The capture check answers yes. 4. Screens ready, with the owner endpoints on first or together. 5. The owner approves, and the flag is set |

Even when it is on, the recommendation checks, read-only, that evidence capture works before it runs or records anything, and refuses with 503 `recommendation_unavailable` if not. Details: `architecture/phase-6.5-policy.md`, "API exposure".

**Brief generation is not gated by policy.** That is PR #113.

## Files

| File | What it is |
|---|---|
| `src/modules/policy/rulesets/meta/v3.json` | The rules. The authority for everything below. Its `"status": "draft"` is part of the signed content; the lifecycle is in the database |
| `src/modules/policy/rulesets/activated.json` | The lock: exactly what `ruleset.ts lock` printed after the activation |
| `src/lib/api/feature-gate.ts` | The two API flags |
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

Phase 6 Task 5 is complete: PR #121 was merged into `staging` on 2026-12-26 (`6a43de2`).

## Next, each needing the owner's go-ahead

- **PR #113** (the brief gate), brought up to date first.
- **Turning on either API family,** once its conditions above are met.

The commands are in `architecture/policy-approvals/README.md`, "Operating v3".

**By 2027-02-05** the sources are due for review, and from 2027-03-07 the service refuses the channel. A freshness review of v3 needs a second person's signature; a new version with sources read again does not.

**Owner decision still open:** applying migration 0070 was tied to archiving the G2 report (OA-6), and no such report will exist. The owner has to say when 0070 to 0072 may be applied. The Meta recommendation waits for 0070.
