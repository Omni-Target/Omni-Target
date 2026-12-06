@AGENTS.md

# Working instruction: task-scoped testing and resource discipline

This is a permanent engineering instruction for the Omnitarget repository. Follow it strictly for every task. It takes precedence over any habit of automatically running every test after every task.

## Core principle

Run only the tests, checks, tools and verification procedures that are relevant to the current implementation and its affected dependencies.

Do not run the entire test suite by default after every change.

A test whose outcome cannot reasonably be affected by the current changes does not need to be rerun.

## Required workflow

1. Inspect the current Git diff and identify the exact files, modules, interfaces and behaviours affected.
2. Identify the existing tests that directly cover those changes.
3. Run those targeted tests first.
4. Expand verification only when the change's impact justifies it.
5. If a subsequent edit affects only one area, rerun the affected tests, not every test already passing.
6. Never repeat successful checks without a reason.

## Test selection

- **Unit tests:** run the relevant test files or named test cases with Vitest.
- **Database tests:** run only the affected database tests when changing a database function, migration, constraint, RLS policy or transaction.
- **Migration verification:** use a disposable local database for migration and schema checks. Do not unnecessarily repeat unrelated database tests.
- **AI evaluations:** run relevant Promptfoo or evaluation checks only when prompts, schemas, validators, scoring or model execution behaviour changes.
- **Live integration tests:** run only when the task genuinely requires external integration verification and the appropriate staging approval exists.
- **Build:** run when routes, application integration, framework behaviour, configuration or build-time dependencies are affected.
- **Type checking:** run when changes affect shared types, interfaces, imports, API contracts or application code in a way that warrants it.
- **Lint:** prefer changed files or affected modules when supported.

## When a full suite is justified

Run the full unit or database suite only when:

- the task changes shared infrastructure or has broad cross-module effects;
- core security, tenancy, credits, financial calculations or data-integrity invariants are affected;
- the test runner, test configuration, dependency graph or migration framework changes;
- targeted tests cannot reasonably establish confidence;
- the authorised task explicitly requires a full regression or phase-closure verification.

When a full suite is necessary, explain why before running it.

## Resource discipline beyond testing

Apply the same principle to repository searches, builds, evaluations, database operations, external API calls and other expensive work.

Do not repeatedly scan unchanged files, regenerate unchanged artefacts, reinstall dependencies unnecessarily, or perform duplicate verification.

Do not make live Anthropic calls, incur model costs, publish anything or perform external write operations unless the task authorises them.

## CI must remain intact

Do not weaken, remove or bypass the existing GitHub Verify or Database CI checks to reduce local work.

The broad CI checks remain the independent PR safety net. This instruction governs Claude's local implementation workflow, not the repository's required CI protections.

## Completion report

For every task, report:

- the specific tests and checks executed;
- the exact commands used;
- how many tests passed or failed, where available;
- which broader suites were intentionally skipped and why;
- any remaining verification that genuinely requires a later task or explicit approval.

Do not claim that the full suite passed when only targeted tests were run.
