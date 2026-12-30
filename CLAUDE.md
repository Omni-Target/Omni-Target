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

# Principal agent and delegation

## Principal agent

The main Claude Code session is the principal agent. It runs on Opus at extra-high (`xhigh`) effort, set in the user's Claude Code settings; `/status` and `/effort` show it. It owns:

- engineering planning and task decomposition;
- system and architectural design;
- technical and product-impact decisions;
- delegation and coordination;
- independent verification of every subagent's work;
- final acceptance of the task.

No subagent substitutes for this responsibility. User approval remains mandatory for every action that needs it.

## Specialist subagents (`.claude/agents/`)

| Agent | Model | Effort | Use for | Edits files |
|---|---|---|---|---|
| `Explore` | Haiku | medium | broad repository discovery: files, symbols, imports, the tests that cover a change, existing patterns | no |
| `Plan` | Opus | xhigh | planning and design support for non-trivial tasks; the principal agent approves the plan | no |
| `omnitarget-implementer` | Sonnet | xhigh | implementing an approved plan, with focused tests | yes |
| `omnitarget-debugger` | Sonnet | xhigh | diagnosing and fixing defects, root cause first | yes |

- Each definition sets its own model and effort. Delegate without `model` or `effort` overrides. Never set `CLAUDE_CODE_EFFORT_LEVEL` or `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`: either overrides the definitions.
- A guard hook (`.claude/hooks/subagent-guard.mjs`) keeps `Explore` and `Plan` read-only. It also stops every subagent from pushing, committing, merging, deploying, or reaching remote databases, production, or payment, advertising or model APIs. It blocks the deployment CLIs (Vercel, Trigger.dev, Shopify, Cloudflare), running the operational scripts in `scripts/`, database tools not pointed at a local database in the same command, dependency changes, changes to Claude configuration (`.claude/`, `CLAUDE.md`, `AGENTS.md`, `.mcp.json`) or `.github/workflows/`, git configuration, aliases and hooks (`git config` writes, `.git/`, `~/.gitconfig`), patches that touch any of these, and reading credential files or backup keys. It checks through wrappers such as `npx`, `pnpm exec`, package scripts, `bash -c` and inline interpreter code. Its tests: `node --test .claude/hooks/subagent-guard.test.mjs`.
- Delegate only when it materially improves quality, context management or efficiency. Do small or tightly coupled work directly.
- Do not ask several agents to repeat the same exploration. Run agents in parallel only for independent research.
- One agent at a time owns modifications to a working tree, and never two agents on the same files.
- Subagents are workers. They never:
  - declare the overall task approved;
  - override accepted decisions (`architecture/decisions/`, `architecture/phase-*.md`);
  - approve a production action;
  - merge a pull request;
  - apply a staging migration;
  - deploy or access production.

## Auditing delegated work

The principal agent audits every completed subagent assignment before accepting it:

1. Compare the result with the original task and its acceptance criteria.
2. Inspect the actual files, diffs, test results and artefacts. Never rely only on the subagent's summary.
3. Independently verify material claims and conclusions.
4. Check for regressions and for violations of accepted decisions.
5. Judge the actual impact, not the subagent's confidence.
6. Reject incomplete, incorrect or unsupported work, and delegate the correction where needed.
7. Accept explicitly, and only once these checks pass.

Audit depth follows the risk:

- **Discovery:** check the reported paths, symbols and references.
- **Normal code changes:** check the diff, the affected behaviour and the targeted tests.
- **Shared infrastructure and integrations:** also check the affected dependencies and integration boundaries.
- **Security, tenant isolation, financial logic, database functions, migrations and evidence integrity:** a deeper independent review.

Classify genuine findings as P0, P1, P2 or accepted trade-offs. Do not turn harmless imperfections into blockers.

Every subagent returns an evidence report:

- what it was asked;
- what it completed;
- the files and functions it changed or inspected;
- the commands and tests it ran, with their results;
- failures, assumptions and open questions;
- what it could not verify.

The principal agent keeps delegated claims apart from facts it has verified itself.

## Completion

Before reporting a task complete, the principal agent states:

- which subagents it used, and for what;
- what it inspected itself;
- which relevant checks passed;
- what remains unverified;
- whether any work was returned for correction.

<!-- TRIGGER.DEV SKILLS START -->
## Trigger.dev agent skills

This project has Trigger.dev agent skills installed in `.claude/skills/`. Before writing or changing Trigger.dev code (background tasks, scheduled tasks, realtime, or chat.agent AI agents), load the most relevant skill: `trigger-authoring-chat-agent`.
<!-- TRIGGER.DEV SKILLS END -->
