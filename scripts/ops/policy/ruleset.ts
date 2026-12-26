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
 *         --record architecture/policy-approvals/<file>.json@<commit> --confirm <content sha256> \
 *         [--execute --signing-key <the rule owner's key>]
 *   (activation on a reviewed sample also takes --sample-report evals/policy/.local/<run id>/fetched-sample-report.json:
 *   the private report's verified local copy, written by sample.ts fetch; the record signs its plaintext SHA-256 and size
 *   and its summary. A Meta-only activation has no sample report and refuses the flag)
 *
 * status, lock and verify only read, in one read-only transaction. An operation first checks its authority from git
 * alone (operator-core.ts checkAuthority): the record and its signatures at the record's commit, the record unchanged on
 * the current origin/staging tip, and the trust root on that tip (authority.ts); without it the command does not
 * connect. It then evaluates the corpus at the ruleset commit (approval and activation) and reads the activation evidence
 * at the record's commit (Meta-only: the source register and the coverage report; a reviewed sample: the coverage report,
 * and the private sample report's local copy), reads the database row read-only, and prints the single call it would
 * make, or every reason it may not. Only with --execute, and only from a fully clean checkout whose HEAD is exactly the remote staging
 * tip (checkout.ts), does it ask the operator to sign an execution challenge with the rule owner's key (ssh-keygen: the
 * passphrase or the security key's touch), verify that signature under the trust root, and then make that one call as
 * policy_operator (migration 0069) in its own transaction, after staging.ts has verified the target, re-checking the
 * checkout and the grants immediately before the call. The grants must be exactly 0069's (operator-core.ts
 * grantProblems): the plan is refused otherwise, before the operator signs anything. The operator fetches origin first.
 * Nothing prints a credential or the ruleset content. lock prints rulesets/activated.json for the rule owner to commit
 * in a PR; until it is committed the assessment service refuses the active ruleset (fail closed).
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import { evaluateCorpus, registryAt, type CorpusFile } from "@/modules/policy/corpus/harness";
import { prepareRegistry } from "@/modules/policy/registry";
import type { ActiveRulesetRow, PolicyRepository } from "@/modules/policy/repository";
import { loadRuleset } from "@/modules/policy/ruleset";
import { NO_ACTIVATED_RULESETS, prepareLock, resolveRuleset, type PolicyGovernance } from "@/modules/policy/service";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import { NAMESPACES, parseTrustRoot, sshKeygenSign, sshKeygenVerifier, TRUST_ROOT_PATH, trustSummary } from "./authority";
import { checkoutProblems, readCheckout } from "./checkout";
import {
  authenticateOperator, checkAuthority, CommandRefused, corpusGate, CORPUS_STATEMENT, GRANT_ROLES, grantProblems, isMetaOnlyActivation, lockContent, OPERATOR_FUNCTIONS,
  OPERATOR_ROLE, operatorStatement, operatorStatementText, parseCommand, parseRecordRef, parseVersion, planOperation, PUBLIC_GRANTEE, SAMPLE_REPORT_FLAG,
  sampleReportFlagProblem, sha256Text, SIGNING_KEY_FLAG, signaturePaths, trustedSigners,
  type AclEntry, type ActivationEvidence, type ActiveRow, type AuthorityInput, type CorpusGate, type GrantRow, type Grants, type MetaOnlyActivation, type MetaOnlyEvidence,
  type Operation, type PlannedCall, type ReviewedRuleset, type RulesetRow, type SampleActivation,
} from "./operator-core";
import { MAX_PLAINTEXT_BYTES } from "./evidence-envelope";
import { connectStaging, readEnvFile, stagingTarget, withOperatorRole, withReadOnly, type Query } from "./staging";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const POLICY = "src/modules/policy";
const RULESETS = `${POLICY}/rulesets`;
const STAGING = "origin/staging";

// -------------------------------------------------------------------------------------------------------------- git

function git(args: readonly string[]): string {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
}

/**
 * A file at a commit, exactly as committed, or undefined when the commit or the file is not there. Its bytes must be
 * valid UTF-8, so the text hashed and verified is byte for byte what was committed and signed.
 */
function gitShow(commit: string, path: string): string | undefined {
  let bytes: Buffer;
  try {
    bytes = execFileSync("git", ["show", `${commit}:${path}`], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] });
  } catch {
    return undefined;
  }
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) throw new CommandRefused(`${path} at ${commit.slice(0, 12)} is not valid UTF-8`);
  return text;
}

/** The commit is on origin/staging: it reached it through a merged PR. That makes it visible; it authorises nothing. */
function merged(commit: string): boolean {
  try {
    git(["merge-base", "--is-ancestor", commit, STAGING]);
    return true;
  } catch {
    return false;
  }
}

/** The origin/staging commit, or a refusal. */
function stagingTip(): string {
  try {
    return git(["rev-parse", "--verify", "--quiet", `${STAGING}^{commit}`]).trim();
  } catch {
    throw new CommandRefused(`${STAGING} is not available: fetch origin first`);
  }
}

/** The trust root on the staging tip, parsed JSON (undefined when absent; parseTrustRoot refuses that). */
function trustRootAt(commit: string): unknown {
  const text = gitShow(commit, TRUST_ROOT_PATH);
  if (text === undefined) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return { invalid: "the trust root is not JSON" };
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

/**
 * P15 on the reference corpus, entirely at the ruleset commit: the ruleset, its pinned taxonomy, the registry and the
 * cases. The registry there may still name the version in use, so this version is evaluated on a copy that names it
 * (registryAt): a ruleset is approved and activated before the registry changes.
 */
function corpusAt(ruleset: ReviewedRuleset, channel: string, version: number): CorpusGate {
  const fail = (failure: string): CorpusGate => ({
    passed: false, failures: [failure],
    measured: { cases: 0, unsafe: 0, over_restriction: 0, excess_constraint: 0, over_restriction_cases: 0, excess_constraint_cases: 0, worst_area: null },
  });
  const snapshot = (ruleset.content as { taxonomy?: { snapshot?: unknown } }).taxonomy?.snapshot;
  const taxonomyText = typeof snapshot === "string" ? gitShow(ruleset.commit, snapshot) : undefined;
  const registryText = gitShow(ruleset.commit, `${RULESETS}/channels.json`);
  if (!taxonomyText || !registryText) return fail("the pinned taxonomy or the channel registry is missing at the ruleset commit");
  const taxonomy = prepareTaxonomy(JSON.parse(taxonomyText));
  const registry = registryAt(JSON.parse(registryText), version, channel);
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

/**
 * The private sample report's local copy (--sample-report): a regular file, not a link, inside the gitignored
 * evals/policy/.local/, readable by its owner only, at most MAX_PLAINTEXT_BYTES. Its bytes are checked against the signed
 * record by planOperation (sampleReportProblems); nothing of it is printed.
 */
function localSampleReport(path: string): Buffer {
  const local = join(ROOT, "evals/policy/.local");
  let real: string;
  try {
    real = realpathSync(resolve(path));
  } catch {
    throw new CommandRefused(`${SAMPLE_REPORT_FLAG}: no such file`);
  }
  const rel = existsSync(local) ? relative(realpathSync(local), real) : "..";
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) throw new CommandRefused(`${SAMPLE_REPORT_FLAG} must be a file inside evals/policy/.local/ (sample.ts fetch writes it there)`);
  const stat = lstatSync(real);
  if (!stat.isFile()) throw new CommandRefused(`${SAMPLE_REPORT_FLAG} is not a regular file`);
  if ((stat.mode & 0o077) !== 0) throw new CommandRefused(`${SAMPLE_REPORT_FLAG} can be read by others: it must be mode 0600`);
  if (stat.size === 0 || stat.size > MAX_PLAINTEXT_BYTES) throw new CommandRefused(`${SAMPLE_REPORT_FLAG} is not 1 to ${MAX_PLAINTEXT_BYTES} bytes`);
  return readFileSync(real);
}

/** The coverage report at the record's commit (not the tip, not the working tree), and the sample report's local copy. */
function sampleEvidence(commit: string, record: SampleActivation, sampleReport: Buffer): Omit<ActivationEvidence, "corpus"> {
  const coverage = gitShow(commit, record.evidence.coverage_report.path);
  return {
    coverage_report: coverage === undefined ? null : { sha256: sha256Text(coverage) },
    sample_report: { bytes: sampleReport },
  };
}

/** A Meta-only activation's two documents, exactly as committed at the record's commit. */
function metaOnlyDocuments(commit: string, record: MetaOnlyActivation): Omit<MetaOnlyEvidence, "corpus"> {
  return {
    source_register: gitShow(commit, record.evidence.source_register.path) ?? null,
    coverage_report: gitShow(commit, record.evidence.coverage_report.path) ?? null,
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

/**
 * Who may execute each of the five functions, and who can become policy_operator, for every role in GRANT_ROLES (a role
 * the database lacks is reported as absent, never skipped); and every ACL entry on them other than the owner's, with
 * PUBLIC named. Catalog reads only, so it runs in the read-only transaction and as policy_operator alike.
 */
export async function readGrants(query: Query): Promise<Grants> {
  const roles = await query<GrantRow>(`select p.proname as fn, r.name as role, x.oid is not null as exists,
        coalesce(has_function_privilege(x.oid, p.oid, 'execute'), false) as execute,
        coalesce(x.oid <> op.oid and pg_has_role(x.oid, op.oid, 'member'), false) as becomes_operator
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      cross join unnest($2::text[]) as r(name)
      left join pg_roles x on x.rolname = r.name
      left join pg_roles op on op.rolname = $3
      where p.proname = any($1::text[]) order by 1, 2`, [OPERATOR_FUNCTIONS, GRANT_ROLES, OPERATOR_ROLE]);
  const acl = await query<AclEntry>(`select p.proname as fn, case when a.grantee = 0 then $2 else pg_get_userbyid(a.grantee) end as grantee,
        a.privilege_type as privilege, a.is_grantable as grantable
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace and n.nspname = 'public'
      cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
      where p.proname = any($1::text[]) and a.grantee <> p.proowner order by 1, 2, 3`, [OPERATOR_FUNCTIONS, PUBLIC_GRANTEE]);
  return { roles, acl };
}

/** The one planned call; the caller runs it inside the policy_operator transaction. A refusal names the database's code only. */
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
    const trust = parseTrustRoot(trustRootAt(stagingTip()));
    return {
      identity, rulesets, grants: { ...grants, problems: grantProblems(grants) },
      trust_root: trust.ok ? { path: TRUST_ROOT_PATH, signers: trustSummary(trust.root) } : { path: TRUST_ROOT_PATH, problems: trust.problems },
    };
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
  const tip = stagingTip();
  const channel = flags.get("--channel");
  const version = parseVersion(flags.get("--version"));
  const signatures = signaturePaths(ref.path);
  const authorityInput: AuthorityInput = {
    operation, ref,
    recordText: gitShow(ref.commit, ref.path),
    recordTextAtTip: gitShow(tip, ref.path),
    recordMerged: merged(ref.commit),
    signatures: { owner: gitShow(ref.commit, signatures.owner), reviewer: gitShow(ref.commit, signatures.reviewer) },
    trustRoot: trustRootAt(tip),
    verify: sshKeygenVerifier,
    now: new Date(),
  };
  // No database connection without the rule owner's verified authority for this exact record.
  const authority = checkAuthority(authorityInput);
  if (!authority.ok) return { refused: true, operation, problems: authority.problems };
  const record = authority.record;
  const ruleset = reviewedRuleset(record.ruleset_commit, record.ruleset_path);
  const corpus = ruleset && channel && version && (operation === "approve" || operation === "activate") ? corpusAt(ruleset, channel, version) : undefined;
  const flagProblem = sampleReportFlagProblem(record, flags.has(SAMPLE_REPORT_FLAG));
  if (flagProblem) throw new CommandRefused(flagProblem);
  const metaOnly = isMetaOnlyActivation(record);
  const metaOnlyEvidence = metaOnly && corpus ? { ...metaOnlyDocuments(ref.commit, record), corpus } : undefined;
  const evidence = !metaOnly && record.operation === "activate" && corpus ? { ...sampleEvidence(ref.commit, record, localSampleReport(flags.get(SAMPLE_REPORT_FLAG) as string)), corpus } : undefined;

  return connected(flags, async (client) => {
    const read = await withReadOnly(client, async (query, identity) => ({
      identity,
      row: channel && version ? await readRulesetRow(query, channel, version) : null,
      taken: ruleset ? await hashTaken(query, ruleset.sha256) : false,
      grants: grantProblems(await readGrants(query)),
    }));
    const plan = planOperation({
      ...authorityInput, actor: flags.get("--actor"), confirm: flags.get("--confirm"), channel, version,
      ruleset, rulesetMerged: ruleset ? merged(ruleset.commit) : false, row: read.row, hashTaken: read.taken, corpus, evidence, metaOnlyEvidence, now: new Date(),
    });
    // Not 0069's grants: nothing is planned, and the operator signs nothing.
    const grantIssues = read.grants.map((problem) => `grants: ${problem}`);
    if (!plan.ok || grantIssues.length > 0) return { refused: true, operation, problems: [...(plan.ok ? [] : plan.problems), ...grantIssues] };
    if (!execute) {
      return {
        dry_run: true, identity: read.identity, would_call: plan.call.summary, corpus: corpus ? { ...corpus.measured, what_it_is: CORPUS_STATEMENT } : null, trusted_signers: trustedSigners(plan.trust),
        next: `repeat with --execute ${SIGNING_KEY_FLAG} <the rule owner's key> to sign the execution challenge and make this one call`,
      };
    }

    // --execute: the exact staging checkout; then the operator's own signature over this execution, made now with the
    // rule owner's key; then the one call, with the checkout checked again immediately before it.
    const checkout = readCheckout(ROOT);
    const blocked = checkoutProblems(checkout);
    // The trust root and the record were read at `tip`: the head executed (and signed) must be that same commit.
    if (checkout.head !== tip) blocked.push(`${STAGING} moved after the authority and the trust root were read at ${tip.slice(0, 12)}: run the command again`);
    if (blocked.length > 0) return { refused: true, operation, problems: blocked };
    const statement = operatorStatement({
      call: plan.call, record: plan.record, ref, recordText: authorityInput.recordText as string, stagingHead: checkout.head as string,
      databaseRef: read.identity.ref, issuedAt: new Date(), nonce: randomBytes(16).toString("hex"),
    });
    process.stderr.write(`Signing this execution with the key at ${SIGNING_KEY_FLAG} (namespace ${NAMESPACES.operator}):\n${JSON.stringify(statement, null, 1)}\n`);
    let signature: string | undefined;
    try {
      signature = sshKeygenSign(resolve(flags.get(SIGNING_KEY_FLAG) as string), NAMESPACES.operator, operatorStatementText(statement), { interactive: true });
    } catch {
      signature = undefined;
    }
    const operator = authenticateOperator({ trust: plan.trust, record: plan.record, statement, signature, verify: sshKeygenVerifier, now: new Date() });
    if (!operator.ok) return { refused: true, operation, problems: operator.problems };
    const result = await withOperatorRole(client, async (query) => {
      const problems = [...checkoutProblems(readCheckout(ROOT), statement.staging_head), ...grantProblems(await readGrants(query)).map((p) => `grants: ${p}`)];
      if (problems.length > 0) throw new CommandRefused(`refused before the call: ${problems.join("; ")}`);
      return executePlan(query, plan.call);
    });
    return { executed: true, identity: read.identity, call: plan.call.summary, operator: { person: operator.signer.person, key: operator.signer.fingerprint }, result };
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
