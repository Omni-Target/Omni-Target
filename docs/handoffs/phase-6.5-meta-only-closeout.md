# Phase 6.5 handoff: the Meta-only baseline

Written 2026-12-25. This is a pointer document. The facts are in `architecture/phase-6.5-policy.md` ("Meta-only baseline: ruleset v3"); if the two disagree, that one wins.

## Where things stand

| | State |
|---|---|
| Policy direction | Decided by the owner on 2026-12-25: Meta's own advertising rules only (`META-ONLY-2026-12-25`). P21 is replaced |
| Implementation | Done on branch `phase6.5/meta-only-v3`: ruleset v3, one engine addition, corpus, tests, source register |
| Tests and CI | See the pull request |
| G2 | v1 did not meet the thresholds; that result is kept. There is no G2 result for v3, and no further review is planned |
| Ruleset v3 | Draft. Not in `channels.json`, not registered, not approved in the lifecycle, not activated |
| Merchants | See no policy result: with no active ruleset the service refuses the Meta channel |
| Staging database | At migration 0069. Nothing here needs a migration. 0070, 0070a, 0071 and 0072 are not applied |
| PR #113 (the brief gate) | Open, and in conflict with `staging`. Keep it unmerged until the owner approves it. It needs rebasing first |
| Production | Not touched |

## Files

| File | What it is |
|---|---|
| `src/modules/policy/rulesets/meta/v3.json` | The rules. The authority for everything below |
| `architecture/phase-6.5-meta-source-register.md` | Every rule with Meta's page and exact words |
| `src/modules/policy/ruleset-v3.test.ts` | Holds v3 to the decision: traced to Meta, nothing left of P21, v1 and v2 unchanged |
| `src/modules/policy/corpus/meta-v3/` | 853 synthetic cases |
| `architecture/phase-6.5-coverage-report.md` | Coverage, limits and close-out status |
| `architecture/policy-approvals/README.md` | The signed lifecycle steps, and which of them work today |

## Changing a rule

1. Read Meta's current page. Don't use a third-party summary.
2. Edit `v3.json` while it is a draft. Once it is registered, make a new version instead. Update the rule's exact quote and `checked_on`. A question whose text or options change gets a higher `version`.
3. Add or relabel the corpus cases by hand. Never copy the engine's result into a label.
4. Update the source register; a test fails if a rule or link is missing.
5. Run:

```sh
pnpm exec vitest run src/modules/policy/ruleset-v3.test.ts src/modules/policy/corpus src/modules/policy/properties.test.ts src/modules/policy/mutation.test.ts
```

The mutation test's fixed counts change with the rules. Check why before updating them.

## Rules to keep

- Don't add an Omnitarget restriction to this ruleset. Hardening is a later phase, in its own layer.
- Pending, needs information and not assessed are never shown as prohibited, and nothing says that Meta has approved a product.
- Don't edit v1, v2 or their corpora. Don't revive v2.
- The first sample's files are private and frozen. Don't draw, rebuild or publish them. This repository is public.

## Next, each needing the owner's go-ahead

1. Merge the pull request. This also deploys the staging site; nothing visible to merchants changes.
2. Decide what replaces the reviewed sample report as activation evidence. Without that, v3 can't be activated.
3. Point the registry and the service at v3, add the rule owner's key, then register, approve and activate.
4. Then Phase 6 from Task 5.
