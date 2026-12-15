/**
 * Phase 6.5, task 6.5-6: the rule owner's operator command for the ruleset lifecycle (spec "Activation and freshness
 * review. These run only from an operator command used by the rule owner, never from an app route."). It is the only
 * code that names the five lifecycle functions (src/platform/boundaries.test.ts); no route, page, job, module or
 * browser code can reach it, and subagents may not run scripts/ops (.claude/hooks/subagent-guard.mjs). There is no UI.
 *
 *   pnpm exec tsx --tsconfig scripts/ops/policy/tsconfig.json scripts/ops/policy/ruleset.ts status \
 *     --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk
 *   ... ruleset.ts lock   --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk
 *   ... ruleset.ts verify --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk --channel meta
 *   ... ruleset.ts <register|approve|activate|retire|review> --env-file .env.local --expect-ref eraycbxedmufsdvhtrvk \
 *         --channel meta --version 1 --actor "<rule owner>" \
 *         --record architecture/policy-approvals/<file>.json@<commit> --confirm <content sha256> [--execute]
 *
 * status, lock and verify only read, in one read-only transaction. An operation first plans: it reads the authority
 * record and the reviewed ruleset file from git (both must be merged into origin/staging), evaluates the corpus at the
 * ruleset commit (approval and activation) and the G2 evidence at the record's commit (activation), reads the
 * database row read-only, and prints the single call it would make, or every reason it may not (operator-core.ts).
 * Only with --execute, from a clean checkout whose HEAD is on origin/staging, does it make that one call, as
 * service_role, in its own transaction, after staging.ts has verified the target. The operator fetches origin first.
 * Nothing prints a credential or the ruleset content. lock prints rulesets/activated.json for the rule owner to commit
 * in a PR; until it is committed the assessment service refuses the active ruleset (fail closed).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { evaluateCorpus, type CorpusFile } from "@/modules/policy/corpus/harness";
import { prepareRegistry } from "@/modules/policy/registry";
import type { ActiveRulesetRow, PolicyRepository } from "@/modules/policy/repository";
import { loadRuleset } from "@/modules/policy/ruleset";
import { NO_ACTIVATED_RULESETS, prepareLock, resolveRuleset, type PolicyGovernance } from "@/modules/policy/service";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import {
  APPLICATION_ROLES, CommandRefused, corpusGate, grantProblems, lockContent, OPERATOR_FUNCTIONS, parseCommand, parseRecordRef,
  parseVersion, planOperation, sha256Text, type ActivationEvidence, type ActiveRow, type CorpusGate, type Operation, type PlannedCall,
  type ReviewedRuleset, type RulesetRow,
} from "./operator-core";
import { connectStaging, readEnvFile, stagingTarget, withReadOnly, withServiceRole, type Query } from "./staging";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const POLICY = "src/modules/policy";
const RULESETS = `${POLICY}/rulesets`;
const STAGING = "origin/staging";

// -------------------------------------------------------------------------------------------------------------- git

function git(args: readonly string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
}

/** A file at a commit, or undefined when the commit or the file is not there. */
function gitShow(commit: string, path: string): string | undefined {
  try {
    return git(["show", `${commit}:${path}`]);
  } catch {
    return undefined;
  }
}

/** The commit is on origin/staging: it reached it through a reviewed PR merged on the owner's authorisation. */
function merged(commit: string): boolean {
  try {
    git(["merge-base", "--is-ancestor", commit, STAGING]);
    return true;
  } catch {
    return false;
  }
}

function reviewedRuleset(commit: string, registryPath: string): ReviewedRuleset | null {
  const text = gitShow(commit, `${RULESETS}/${registryPath}`);
  if (text === undefined) return null;
  let content: unknown;
  try {
    content = JSON.parse(text);
  } catch {
    return null;
  }
  const canonical = canonicalJson(content);
  return { path: registryPath, commit, content, canonical, sha256: sha256Hex(canonical) };
}

/** P15 on the reference corpus, entirely at the ruleset commit: the ruleset, its pinned taxonomy, the registry and the cases. */
function corpusAt(ruleset: ReviewedRuleset, channel: string, version: number): CorpusGate {
  const fail = (failure: string): CorpusGate => ({ passed: false, failures: [failure], measured: { cases: 0, unsafe: 0, over_restriction: 0, excess_constraint: 0, worst_area: null } });
  const snapshot = (ruleset.content as { taxonomy?: { snapshot?: unknown } }).taxonomy?.snapshot;
  const taxonomyText = typeof snapshot === "string" ? gitShow(ruleset.commit, snapshot) : undefined;
  const registryText = gitShow(ruleset.commit, `${RULESETS}/channels.json`);
  if (!taxonomyText || !registryText) return fail("the pinned taxonomy or the channel registry is missing at the ruleset commit");
  const taxonomy = prepareTaxonomy(JSON.parse(taxonomyText));
  const registry = prepareRegistry(JSON.parse(registryText));
  const state = loadRuleset({ kind: "loaded", path: ruleset.path, content: ruleset.content, recorded_sha256: ruleset.sha256, lifecycle: "draft", purpose: "corpus_evaluation" }, taxonomy);
  if (state.kind !== "ready") return fail(`the ruleset does not load for corpus evaluation (${state.kind})`);
  const dir = `${POLICY}/corpus/${channel}-v${version}/`;
  let names: string[];
  try {
    names = git(["ls-tree", "--name-only", ruleset.commit, dir]).split("\n").filter((n) => n.endsWith(".json"));
  } catch {
    names = [];
  }
  const files = names.map((path) => ({ name: path.slice(dir.length), content: JSON.parse(gitShow(ruleset.commit, path) ?? "null") as CorpusFile }));
  if (files.length === 0) return fail(`no corpus files at ${dir} in the ruleset commit`);
  return corpusGate(evaluateCorpus(state.ruleset, { registry, ruleset: state }, files));
}

function evidenceAt(commit: string, record: { evidence?: { coverage_report?: { path?: unknown }; sample_report?: { path?: unknown } } }): Omit<ActivationEvidence, "corpus"> {
  const read = (path: unknown) => (typeof path === "string" ? gitShow(commit, path) : undefined);
  const coverage = read(record.evidence?.coverage_report?.path);
  const sample = read(record.evidence?.sample_report?.path);
  let json: unknown = null;
  try {
    json = sample === undefined ? null : JSON.parse(sample);
  } catch {
    json = null;
  }
  return {
    coverage_report: coverage === undefined ? null : { sha256: sha256Text(coverage) },
    sample_report: sample === undefined ? null : { sha256: sha256Text(sample), json },
  };
}

// --------------------------------------------------------------------------------------------------------- database

const iso = (value: unknown) => (value instanceof Date ? value.toISOString() : value === null || value === undefined ? null : new Date(String(value)).toISOString());

/** The row for a channel and version, with its oldest source review; null when it is not registered. */
export async function readRulesetRow(query: Query, channel: string, version: number): Promise<RulesetRow | null> {
  const [row] = await query<Record<string, unknown>>(`select id, channel, version, status, content_sha256, commit_sha, path, author, approver, approval_reference,
      public.policy_ruleset_oldest_source_review(id) as oldest from public.policy_rulesets where channel = $1 and version = $2`, [channel, version]);
  if (!row) return null;
  return {
    id: Number(row.id), channel: String(row.channel), version: Number(row.version), status: row.status as RulesetRow["status"],
    content_sha256: String(row.content_sha256), commit_sha: String(row.commit_sha), path: String(row.path), author: String(row.author),
    approver: row.approver === null ? null : String(row.approver), approval_reference: row.approval_reference === null ? null : String(row.approval_reference),
    oldest_source_review_at: iso(row.oldest),
  };
}

export async function hashTaken(query: Query, sha256: string): Promise<boolean> {
  return (await query<{ taken: boolean }>("select exists (select 1 from public.policy_rulesets where content_sha256 = $1) as taken", [sha256]))[0].taken;
}

export async function readActive(query: Query): Promise<ActiveRow[]> {
  return (await query<ActiveRow>("select channel, version, path, commit_sha, content_sha256 from public.policy_rulesets where status = 'active' order by channel, version"))
    .map((r) => ({ ...r, version: Number(r.version) }));
}

/** Who may execute each of the five functions. */
export async function readGrants(query: Query): Promise<Array<{ fn: string; role: string; execute: boolean }>> {
  return query(`select p.proname as fn, r.role, has_function_privilege(r.role, p.oid, 'execute') as execute
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      cross join unnest($2::text[]) as r(role) where p.proname = any($1::text[]) order by 1, 2`, [OPERATOR_FUNCTIONS, [...APPLICATION_ROLES, "service_role"]]);
}

/** The one planned call; the caller runs it inside a service_role transaction. A refusal names the database's code only. */
export async function executePlan(query: Query, call: PlannedCall): Promise<unknown> {
  try {
    return (await query<{ result: unknown }>(call.sql, [...call.params]))[0]?.result;
  } catch (error) {
    // A function's own refusal is a raised exception (SQLSTATE P0001) whose message starts with its policy code; anything
    // else (permission denied, a check constraint) is reported by SQLSTATE only, never as a policy refusal.
    const e = error as { code?: unknown; message?: unknown };
    const raised = e.code === "P0001" && typeof e.message === "string" ? /^(policy_[a-z_]+)/.exec(e.message)?.[1] : undefined;
    throw new CommandRefused(`refused by the database: ${raised ?? `SQLSTATE ${typeof e.code === "string" ? e.code : "unknown"}`}`);
  }
}

/** A read-only repository for the service's ruleset chain (verify): the active rows and the oldest source review only. */
export function chainRepository(query: Query): PolicyRepository {
  const unused = () => {
    throw new CommandRefused("verify reads only the ruleset chain");
  };
  return {
    now: () => Date.now(),
    activeRulesets: async (channel) => (await query<ActiveRulesetRow>(`select id, channel, version, status, content, content_sha256, commit_sha, path, taxonomy_sha256
      from public.policy_rulesets where channel = $1 and status = 'active'`, [channel])).map((r) => ({ ...r, id: Number(r.id), version: Number(r.version) })),
    oldestSourceReview: async (id) => iso((await query<{ oldest: unknown }>("select public.policy_ruleset_oldest_source_review($1) as oldest", [id]))[0]?.oldest),
    ownedShop: unused, latestPackage: unused, answers: unused, authorisations: unused, recordExtension: unused, recordAssessment: unused,
  };
}

/** The governed files in this checkout, with the committed lock if there is one (otherwise nothing is activated). */
function checkoutGovernance(): PolicyGovernance {
  const read = (path: string): unknown => JSON.parse(readFileSync(join(ROOT, POLICY, path), "utf8"));
  const lockPath = join(ROOT, RULESETS, "activated.json");
  return {
    registry: prepareRegistry(read("rulesets/channels.json")),
    taxonomy: prepareTaxonomy(read("taxonomy/2026-08.json")),
    lock: existsSync(lockPath) ? prepareLock(read("rulesets/activated.json")) : NO_ACTIVATED_RULESETS,
    rulesetFile: (path: string) => (/^[a-z][a-z0-9_]{0,31}\/v[0-9]{1,6}\.json$/.test(path) && existsSync(join(ROOT, RULESETS, path)) ? read(`rulesets/${path}`) : undefined),
  };
}

// ---------------------------------------------------------------------------------------------------------- commands

async function connected<T>(flags: ReadonlyMap<string, string>, work: (client: pg.Client) => Promise<T>): Promise<T> {
  const target = stagingTarget(readEnvFile(resolve(flags.get("--env-file") as string)), flags.get("--expect-ref"));
  const client = await connectStaging(target);
  try {
    return await work(client);
  } finally {
    await client.end().catch(() => {});
  }
}

async function status(flags: ReadonlyMap<string, string>) {
  return connected(flags, (client) => withReadOnly(client, async (query, identity) => {
    const rulesets = (await query<Record<string, unknown>>(`select channel, version, status, content_sha256, commit_sha, path, author, approver, approval_reference,
        registered_at, approved_at, activated_at, retired_at, limitations_statement is not null as limitations_recorded,
        public.policy_ruleset_oldest_source_review(id) as oldest_source_review_at,
        (select count(*) from public.policy_ruleset_reviews v where v.ruleset_id = r.id)::int as reviews
        from public.policy_rulesets r order by channel, version`))
      .map((r) => ({ ...r, registered_at: iso(r.registered_at), approved_at: iso(r.approved_at), activated_at: iso(r.activated_at), retired_at: iso(r.retired_at), oldest_source_review_at: iso(r.oldest_source_review_at) }));
    const grants = await readGrants(query);
    return { identity, rulesets, grants: { rows: grants, problems: grantProblems(grants) } };
  }));
}

async function lock(flags: ReadonlyMap<string, string>) {
  return connected(flags, (client) => withReadOnly(client, async (query, identity) => {
    const content = lockContent(await readActive(query));
    const checked = prepareLock(content);
    if (!checked.ok) throw new CommandRefused(`the generated lock does not validate: ${checked.problems.join("; ")}`);
    return { identity, path: `${RULESETS}/activated.json`, note: "commit this file through a PR; nothing was written", content };
  }));
}

async function verify(flags: ReadonlyMap<string, string>) {
  const channel = flags.get("--channel") as string;
  const governance = checkoutGovernance();
  if (!governance.registry.ok) throw new CommandRefused("the channel registry does not load");
  const entry = governance.registry.registry.lookup(channel);
  if (!entry || entry.mode !== "required" || !entry.ruleset) throw new CommandRefused(`${channel} is not a channel that requires a ruleset`);
  const registryPath = entry.ruleset;
  return connected(flags, (client) => withReadOnly(client, async (query, identity) => {
    const resolved = await resolveRuleset(channel, registryPath, chainRepository(query), governance);
    return { identity, channel, path: registryPath, state: resolved.state.kind, ...(resolved.state.kind === "invalid" ? { problems: resolved.state.problems } : {}) };
  }));
}

async function operate(operation: Operation, flags: ReadonlyMap<string, string>, execute: boolean) {
  const ref = parseRecordRef(flags.get("--record"));
  if ("problem" in ref) throw new CommandRefused(ref.problem);
  try {
    git(["rev-parse", "--verify", "--quiet", `${STAGING}^{commit}`]);
  } catch {
    throw new CommandRefused(`${STAGING} is not available: fetch origin first`);
  }
  const channel = flags.get("--channel");
  const version = parseVersion(flags.get("--version"));
  // No database connection without a merged authority record.
  const recordText = gitShow(ref.commit, ref.path);
  if (recordText === undefined) throw new CommandRefused(`no authority record at ${ref.text}`);
  if (!merged(ref.commit)) throw new CommandRefused("the authority record's commit is not on origin/staging: only a reviewed, merged record authorises an operation");
  let record: unknown;
  try {
    record = JSON.parse(recordText);
  } catch {
    throw new CommandRefused("the authority record is not JSON");
  }
  const named = (record ?? {}) as { ruleset_commit?: unknown; ruleset_path?: unknown };
  const ruleset = typeof named.ruleset_commit === "string" && /^[0-9a-f]{40}$/.test(named.ruleset_commit) && typeof named.ruleset_path === "string"
    ? reviewedRuleset(named.ruleset_commit, named.ruleset_path) : null;
  const corpus = ruleset && channel && version && (operation === "approve" || operation === "activate") ? corpusAt(ruleset, channel, version) : undefined;
  const evidence = operation === "activate" && corpus ? { ...evidenceAt(ref.commit, record as never), corpus } : undefined;

  return connected(flags, async (client) => {
    const read = await withReadOnly(client, async (query, identity) => ({
      identity,
      row: channel && version ? await readRulesetRow(query, channel, version) : null,
      taken: ruleset ? await hashTaken(query, ruleset.sha256) : false,
    }));
    const plan = planOperation({
      operation, actor: flags.get("--actor"), confirm: flags.get("--confirm"), channel, version, ref, record,
      recordMerged: merged(ref.commit), ruleset, rulesetMerged: ruleset ? merged(ruleset.commit) : false,
      row: read.row, hashTaken: read.taken, corpus, evidence, now: new Date(),
    });
    if (!plan.ok) return { refused: true, operation, problems: plan.problems };
    if (!execute) return { dry_run: true, identity: read.identity, would_call: plan.call.summary, corpus: corpus?.measured ?? null, next: "repeat with --execute to make this one call" };

    if (git(["status", "--porcelain", "--untracked-files=no"]).trim() !== "") throw new CommandRefused("--execute needs a clean checkout: commit or discard local changes");
    if (!merged("HEAD")) throw new CommandRefused("--execute runs only from a checkout whose HEAD is on origin/staging");
    const result = await withServiceRole(client, (query) => executePlan(query, plan.call));
    return { executed: true, identity: read.identity, call: plan.call.summary, result };
  });
}

async function main() {
  const parsed = parseCommand(process.argv.slice(2));
  const { command, flags, execute } = parsed;
  const output = command === "status" ? await status(flags)
    : command === "lock" ? await lock(flags)
      : command === "verify" ? await verify(flags)
        : await operate(command as Operation, flags, execute);
  process.stdout.write(`${JSON.stringify(output, null, 1)}\n`);
  if ((output as { refused?: boolean }).refused) process.exitCode = 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    process.stderr.write(`ruleset command refused: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  });
}
