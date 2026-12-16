/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation; hardened in PR 1): the checkout an --execute must run from. Every
 * lifecycle operation that writes runs only from a checkout that is exactly the reviewed staging code:
 *   - no modified, staged or untracked file (ignored files, such as node_modules and the env file, are not the checkout's);
 *   - HEAD is exactly origin/staging, not an older ancestor and not a branch ahead of it;
 *   - origin/staging is exactly the remote's staging branch now (read with git ls-remote, which changes nothing locally),
 *     so a stale fetch cannot pass as the current tip.
 *
 * `git status` alone can be made to look clean while the checkout is not: an assume-unchanged or skip-worktree flag, a
 * lying fsmonitor, a stat-cache setting that misses a same-size edit with its timestamp put back, or an untracked file
 * hidden by .git/info/exclude, a global excludes file or a self-ignoring .gitignore. So the guard does not trust the
 * local git configuration, the index's flags, the stat cache or any ignore rule HEAD does not commit:
 *   C1. every git call overrides the local settings that could hide a change (core.fsmonitor, core.untrackedCache,
 *       core.checkStat, core.trustctime, core.ignoreStat) and runs with GIT_OPTIONAL_LOCKS=0, so it never writes the
 *       index (.git/index);
 *   C2. every index entry must carry the plain tag H in `git ls-files -v`: assume-unchanged (lowercase), skip-worktree
 *       (S/s) and unmerged (M) entries are refused;
 *   C3. the index entries (path, mode, object) must be exactly HEAD's tree, and every file in HEAD's tree must be a
 *       regular file (mode 100644 or 100755; no symlink, submodule or symlinked directory on its path) whose bytes,
 *       hashed here as a git blob, are the tree's object, with the same executable bit. This reads the files themselves,
 *       not the stat cache, fsmonitor or git's filters;
 *   C4. no untracked file outside the rules of HEAD's own root .gitignore (`git ls-files --others` with only those rules,
 *       copied to a private temporary file), and HEAD may hold no other .gitignore, so the rule set is exactly the
 *       committed one: .git/info/exclude, core.excludesFile and untracked .gitignore files do not count;
 *   C5. the status, HEAD and staging-tip checks above.
 * ruleset.ts checks this before the operator signs the execution challenge, and again inside the policy_operator
 * transaction immediately before the one database call (C2 to C5 re-run), which must still see the head the operator
 * signed.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const STAGING_REMOTE = "origin";
export const STAGING_BRANCH = "staging";
const COMMIT = /^[0-9a-f]{40}$/;
/** C1: local settings that could hide a change from git, overridden on every call. */
export const GIT_OVERRIDES = Object.freeze([
  "-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.checkStat=default", "-c", "core.trustctime=true",
  "-c", "core.ignoreStat=false",
]);
const SHOWN = 5;

export interface CheckoutState {
  /** `git status --porcelain --untracked-files=all` (C1 overrides): empty when nothing is modified, staged or untracked. */
  porcelain: string;
  head: string | null;
  /** refs/remotes/origin/staging in this checkout. */
  tracked: string | null;
  /** refs/heads/staging on the remote, read now. */
  remote: string | null;
  /** C2 to C4: every way the checkout differs from HEAD that git status could be made to hide. Empty when there is none. */
  integrity: string[];
}

function run(cwd: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", [...GIT_OVERRIDES, ...args], {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000, maxBuffer: 256 * 1024 * 1024,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
    });
  } catch {
    return null;
  }
}

const commitOrNull = (text: string | null) => {
  const value = text?.trim().split(/\s+/)[0] ?? "";
  return COMMIT.test(value) ? value : null;
};

const records = (text: string) => text.split("\0").filter((record) => record !== "");
const listed = (paths: readonly string[]) => `${paths.slice(0, SHOWN).join(", ")}${paths.length > SHOWN ? `, and ${paths.length - SHOWN} more` : ""}`;

interface TreeEntry {
  mode: string;
  type: string;
  object: string;
}

/** HEAD's tree, every path from the top: `git ls-tree -r -z --full-tree HEAD`. */
function headTree(top: string): Map<string, TreeEntry> | null {
  const text = run(top, ["ls-tree", "-r", "-z", "--full-tree", "HEAD"]);
  if (text === null) return null;
  const tree = new Map<string, TreeEntry>();
  for (const record of records(text)) {
    const match = /^(\d{6}) (\w+) ([0-9a-f]{40}|[0-9a-f]{64})\t([\s\S]+)$/.exec(record);
    if (!match) return null;
    tree.set(match[4], { mode: match[1], type: match[2], object: match[3] });
  }
  return tree;
}

/** C2: index entries whose tag is not the plain H. */
function indexFlagProblems(top: string): string[] {
  const text = run(top, ["ls-files", "-v", "-z"]);
  if (text === null) return ["the index's flags cannot be read"];
  const flagged = records(text).filter((record) => !record.startsWith("H ")).map((record) => `${record.slice(0, record.indexOf(" "))} ${record.slice(record.indexOf(" ") + 1)}`);
  return flagged.length === 0 ? []
    : [`${flagged.length} index entr${flagged.length === 1 ? "y is" : "ies are"} flagged so git may not check ${flagged.length === 1 ? "it" : "them"} (assume-unchanged, skip-worktree or unmerged): ${listed(flagged)}`];
}

/** The git blob id of these bytes, in the repository's object format (SHA-1 for a 40-digit id, SHA-256 for 64). */
export function blobId(bytes: Buffer, objectLength: number): string {
  return createHash(objectLength === 64 ? "sha256" : "sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
}

/** C3: the index against HEAD's tree, and every tracked file's own bytes, mode and type against it. */
function contentProblems(top: string, tree: Map<string, TreeEntry>): string[] {
  const problems: string[] = [];
  const indexText = run(top, ["ls-files", "-s", "-z"]);
  if (indexText === null) return ["the index cannot be read"];
  const index = new Map<string, string>();
  for (const record of records(indexText)) {
    const match = /^(\d{6}) ([0-9a-f]{40}|[0-9a-f]{64}) (\d)\t([\s\S]+)$/.exec(record);
    if (!match) return ["the index cannot be read"];
    index.set(match[3] === "0" ? match[4] : `${match[4]} (stage ${match[3]})`, `${match[1]} ${match[2]}`);
  }
  const indexDiffers = [...new Set([...index.keys(), ...tree.keys()])].filter((path) => {
    const entry = tree.get(path);
    return !entry || index.get(path) !== `${entry.mode} ${entry.object}`;
  }).sort();
  if (indexDiffers.length > 0) problems.push(`the index differs from HEAD at ${indexDiffers.length} path(s): ${listed(indexDiffers)}`);

  let realTop: string;
  try {
    realTop = realpathSync(top);
  } catch {
    return [...problems, "the checkout's top directory cannot be resolved"];
  }
  const differs: string[] = [];
  for (const [path, entry] of [...tree.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (entry.type !== "blob" || (entry.mode !== "100644" && entry.mode !== "100755")) {
      differs.push(`${path} (mode ${entry.mode} in HEAD: only regular files are allowed)`);
      continue;
    }
    const file = join(top, path);
    try {
      const stat = lstatSync(file);
      if (!stat.isFile()) {
        differs.push(`${path} (${stat.isSymbolicLink() ? "a symlink" : "not a regular file"})`);
        continue;
      }
      if (realpathSync(file) !== join(realTop, path)) {
        differs.push(`${path} (reached through a symlinked directory)`);
        continue;
      }
      if (((stat.mode & 0o100) !== 0) !== (entry.mode === "100755")) {
        differs.push(`${path} (executable bit)`);
        continue;
      }
      if (blobId(readFileSync(file), entry.object.length) !== entry.object) differs.push(`${path} (content)`);
    } catch {
      differs.push(`${path} (missing or unreadable)`);
    }
  }
  if (differs.length > 0) problems.push(`${differs.length} tracked path(s) differ from HEAD by content, mode or type: ${listed(differs)}`);
  return problems;
}

/** C4: untracked files under HEAD's own root .gitignore and nothing else. */
function untrackedProblems(top: string, tree: Map<string, TreeEntry>): string[] {
  const nested = [...tree.keys()].filter((path) => path.endsWith("/.gitignore")).sort();
  if (nested.length > 0) return [`HEAD holds a .gitignore other than the root one (${listed(nested)}): the untracked check uses the root rules only, so it refuses`];
  const rules = tree.has(".gitignore") ? run(top, ["show", "HEAD:.gitignore"]) : "";
  if (rules === null) return ["HEAD's .gitignore cannot be read"];
  const dir = mkdtempSync(join(tmpdir(), "omnitarget-ignore-"));
  try {
    const file = join(dir, "committed-gitignore");
    writeFileSync(file, rules, { mode: 0o600 });
    const text = run(top, ["ls-files", "-z", "--others", `--exclude-from=${file}`]);
    if (text === null) return ["the untracked files cannot be listed"];
    const untracked = records(text).sort();
    return untracked.length === 0 ? [] : [`${untracked.length} untracked path(s) that HEAD's .gitignore does not ignore: ${listed(untracked)}`];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** C2 to C4, from the checkout's top directory. */
function integrityProblems(cwd: string): string[] {
  const top = run(cwd, ["rev-parse", "--show-toplevel"])?.replace(/\n$/, "");
  if (!top) return ["the checkout's top directory cannot be read"];
  const tree = headTree(top);
  if (!tree) return ["HEAD's tree cannot be read"];
  return [...indexFlagProblems(top), ...contentProblems(top, tree), ...untrackedProblems(top, tree)];
}

/** Reads the checkout's state. Nothing here writes: no fetch, no index refresh (GIT_OPTIONAL_LOCKS=0). */
export function readCheckout(cwd: string): CheckoutState {
  return {
    porcelain: run(cwd, ["status", "--porcelain=v1", "--untracked-files=all", "--ignore-submodules=none"]) ?? "?? the checkout's status cannot be read",
    head: commitOrNull(run(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])),
    tracked: commitOrNull(run(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/${STAGING_REMOTE}/${STAGING_BRANCH}^{commit}`])),
    remote: commitOrNull(run(cwd, ["ls-remote", "--exit-code", STAGING_REMOTE, `refs/heads/${STAGING_BRANCH}`])),
    integrity: integrityProblems(cwd),
  };
}

/**
 * Why the checkout may not --execute; empty when it may. `signedHead`, inside the transaction, is the head the operator
 * signed: the call runs only if nothing moved since.
 */
export function checkoutProblems(state: CheckoutState, signedHead?: string): string[] {
  const problems: string[] = [];
  if (state.porcelain.trim() !== "") {
    const entries = state.porcelain.split("\n").filter((line) => line.trim() !== "").length;
    problems.push(`--execute needs a fully clean checkout: ${entries} modified, staged or untracked path(s)`);
  }
  problems.push(...state.integrity.map((problem) => `--execute needs the checkout to be exactly HEAD: ${problem}`));
  if (!state.head) problems.push("HEAD is not a commit");
  if (!state.tracked) problems.push(`${STAGING_REMOTE}/${STAGING_BRANCH} is not available: fetch ${STAGING_REMOTE} first`);
  if (!state.remote) problems.push(`the remote ${STAGING_BRANCH} branch cannot be read: refusing to run against an unverified staging tip`);
  if (state.tracked && state.remote && state.tracked !== state.remote) problems.push(`${STAGING_REMOTE}/${STAGING_BRANCH} is stale (${state.tracked.slice(0, 12)}, remote ${state.remote.slice(0, 12)}): fetch ${STAGING_REMOTE} first`);
  if (state.head && state.tracked && state.head !== state.tracked) {
    problems.push(`--execute runs only from a checkout whose HEAD is exactly ${STAGING_REMOTE}/${STAGING_BRANCH} (HEAD ${state.head.slice(0, 12)}, ${STAGING_REMOTE}/${STAGING_BRANCH} ${state.tracked.slice(0, 12)})`);
  }
  if (signedHead !== undefined && state.head !== signedHead) problems.push("HEAD moved after the operator signed the execution challenge");
  return problems;
}
