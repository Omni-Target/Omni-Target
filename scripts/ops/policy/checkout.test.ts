import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { blobId, checkoutProblems, readCheckout } from "./checkout";

/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation; hardened in PR 1): the checkout --execute needs, against real git
 * repositories made in a temporary folder for this run: a bare "origin" with a staging branch, and clones of it.
 * Nothing touches this repository or its remote.
 */
const root = mkdtempSync(join(tmpdir(), "omnitarget-checkout-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** What a plain `git status` shows, with the checkout's own configuration (no override), as the guard used to read it. */
const plainStatus = (cwd: string, extra: Record<string, string> = {}) =>
  execFileSync("git", ["status", "--porcelain=v1", "--untracked-files=all"], { cwd, env: { ...env, ...extra }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
/** A time well in the past, so the index never treats an entry as racily clean and re-reads it. */
const OLD = new Date("2020-01-01T00:00:00Z");

let n = 0;
/** A fresh origin with one staging commit, and a clone checked out at origin/staging. */
function setup() {
  n += 1;
  const origin = join(root, `origin-${n}.git`);
  const seed = join(root, `seed-${n}`);
  const work = join(root, `work-${n}`);
  git(root, "init", "-q", "--bare", "-b", "staging", origin);
  git(root, "init", "-q", "-b", "staging", seed);
  writeFileSync(join(seed, "README"), "one\n");
  writeFileSync(join(seed, ".gitignore"), ".env.local\nnode_modules/\n");
  git(seed, "add", "README", ".gitignore");
  git(seed, "commit", "-q", "-m", "one");
  git(seed, "remote", "add", "origin", origin);
  git(seed, "push", "-q", "origin", "staging");
  git(root, "clone", "-q", "-b", "staging", origin, work);
  const commit = (dir: string, message: string) => {
    writeFileSync(join(dir, "README"), `${message}\n`);
    git(dir, "commit", "-q", "-am", message);
    return git(dir, "rev-parse", "HEAD");
  };
  return { origin, seed, work, commit };
}
/** A clean clone whose README carries an old timestamp that the index has recorded, as a long-lived checkout would. */
function settled() {
  const repo = setup();
  utimesSync(join(repo.work, "README"), OLD, OLD);
  plainStatus(repo.work);
  expect(plainStatus(repo.work)).toBe("");
  return repo;
}
/** Rewrites README with different bytes of the same length and puts its timestamp back. */
function sameSizeEdit(work: string) {
  writeFileSync(join(work, "README"), "two\n");
  utimesSync(join(work, "README"), OLD, OLD);
}
const problems = (dir: string, signedHead?: string) => checkoutProblems(readCheckout(dir), signedHead);
const exactly = /--execute needs the checkout to be exactly HEAD/;

describe("--execute runs only from a fully clean checkout at exactly the current remote staging tip", () => {
  it("passes only when HEAD is exactly origin/staging, which is exactly the remote's staging, with nothing modified, staged or untracked", () => {
    const { work } = setup();
    const state = readCheckout(work);
    expect(state.head).toMatch(/^[0-9a-f]{40}$/);
    expect(state.head).toBe(state.tracked);
    expect(state.tracked).toBe(state.remote);
    expect(state.integrity).toEqual([]);
    expect(problems(work)).toEqual([]);
    // Files HEAD's own .gitignore ignores (the env file, node_modules) are not the checkout's.
    writeFileSync(join(work, ".env.local"), "SUPABASE_DB_URL=synthetic\n");
    mkdirSync(join(work, "node_modules"));
    writeFileSync(join(work, "node_modules", "x.js"), "x\n");
    expect(problems(work)).toEqual([]);
  });

  it("refuses an untracked file, a modified file and a staged file", () => {
    const { work } = setup();
    writeFileSync(join(work, "untracked.txt"), "x\n");
    expect(problems(work)).toEqual([
      expect.stringMatching(/fully clean checkout: 1 modified, staged or untracked/),
      expect.stringMatching(/1 untracked path\(s\) that HEAD's \.gitignore does not ignore: untracked\.txt/),
    ]);
    rmSync(join(work, "untracked.txt"));
    writeFileSync(join(work, "README"), "edited\n");
    expect(problems(work)).toEqual([expect.stringMatching(/fully clean checkout/), expect.stringMatching(/differ from HEAD by content, mode or type: README \(content\)/)]);
    git(work, "add", "README");
    expect(problems(work)).toEqual([
      expect.stringMatching(/fully clean checkout/),
      expect.stringMatching(/the index differs from HEAD at 1 path\(s\): README/),
      expect.stringMatching(/README \(content\)/),
    ]);
    git(work, "checkout", "-q", "HEAD", "--", "README");
    expect(problems(work)).toEqual([]);
  });

  it("refuses an older ancestor of origin/staging and a branch ahead of it", () => {
    const { work, seed, commit } = setup();
    const old = git(work, "rev-parse", "HEAD");
    commit(seed, "two");
    git(seed, "push", "-q", "origin", "staging");
    git(work, "fetch", "-q", "origin");
    git(work, "checkout", "-q", "--detach", old);
    expect(problems(work)).toEqual([expect.stringMatching(/HEAD is exactly origin\/staging/)]);
    git(work, "checkout", "-q", "--detach", "origin/staging");
    expect(problems(work)).toEqual([]);
    commit(work, "ahead");
    expect(problems(work)).toEqual([expect.stringMatching(/HEAD is exactly origin\/staging/)]);
  });

  it("refuses a stale fetch: the remote's staging moved since origin/staging was fetched", () => {
    const { work, seed, commit } = setup();
    commit(seed, "moved on");
    git(seed, "push", "-q", "origin", "staging");
    expect(problems(work)).toEqual([expect.stringMatching(/origin\/staging is stale/)]);
    git(work, "pull", "-q", "--ff-only", "origin", "staging");
    expect(problems(work)).toEqual([]);
  });

  it("refuses when origin/staging or the remote cannot be read", () => {
    const { work } = setup();
    git(work, "remote", "set-url", "origin", join(root, "missing.git"));
    expect(problems(work)).toEqual([expect.stringMatching(/remote staging branch cannot be read/)]);
    const bare = join(root, `no-remote-${n}`);
    git(root, "init", "-q", "-b", "staging", bare);
    writeFileSync(join(bare, "README"), "x\n");
    git(bare, "add", "README");
    git(bare, "commit", "-q", "-m", "x");
    expect(problems(bare)).toEqual(expect.arrayContaining([expect.stringMatching(/origin\/staging is not available/), expect.stringMatching(/remote staging branch cannot be read/)]));
  });

  it("inside the transaction, refuses a HEAD other than the one the operator signed", () => {
    const { work } = setup();
    const head = readCheckout(work).head as string;
    expect(problems(work, head)).toEqual([]);
    expect(problems(work, "0".repeat(40))).toEqual(["HEAD moved after the operator signed the execution challenge"]);
  });
});

describe("a checkout that git status reports clean is still checked against HEAD itself (PR 1, C1 to C4)", () => {
  it("1. assume-unchanged: refuses the flag and the edit it hides", () => {
    const { work } = settled();
    writeFileSync(join(work, "README"), "edited behind the flag\n");
    git(work, "update-index", "--assume-unchanged", "README");
    expect(plainStatus(work)).toBe("");
    expect(problems(work)).toEqual([
      expect.stringMatching(/1 index entry is flagged so git may not check it \(assume-unchanged, skip-worktree or unmerged\): h README/),
      expect.stringMatching(/README \(content\)/),
    ]);
  });

  it("2. skip-worktree: refuses the flag and the edit it hides", () => {
    const { work } = settled();
    writeFileSync(join(work, "README"), "edited behind the flag\n");
    git(work, "update-index", "--skip-worktree", "README");
    expect(plainStatus(work)).toBe("");
    expect(problems(work)).toEqual([expect.stringMatching(/flagged so git may not check it.*: S README/), expect.stringMatching(/README \(content\)/)]);
  });

  it("3. a lying fsmonitor: overridden, and the content read directly", () => {
    const { work } = settled();
    const hook = join(root, `fsmonitor-${n}.sh`);
    writeFileSync(hook, "#!/bin/sh\n# Always answers: nothing changed since the last token.\nprintf 'lie-token\\0'\n");
    chmodSync(hook, 0o755);
    git(work, "config", "core.fsmonitor", hook);
    git(work, "config", "core.fsmonitorHookVersion", "2");
    git(work, "update-index", "--fsmonitor");
    plainStatus(work);
    plainStatus(work);
    sameSizeEdit(work);
    expect(plainStatus(work)).toBe("");
    const found = problems(work);
    expect(found).toContainEqual(expect.stringMatching(/README \(content\)/));
    expect(found.every((p) => exactly.test(p) || /fully clean checkout/.test(p))).toBe(true);
  });

  it("4. a same-size edit with its timestamp restored, under core.checkStat=minimal and core.trustctime=false", () => {
    const { work } = settled();
    git(work, "config", "core.checkStat", "minimal");
    git(work, "config", "core.trustctime", "false");
    plainStatus(work);
    sameSizeEdit(work);
    expect(plainStatus(work)).toBe("");
    // The override (C1) lets status see it only when the edit's ctime falls in a later second than the index's (git
    // compares whole seconds), so the content check (C3) is what refuses it every time.
    const found = problems(work);
    expect(found).toContainEqual(expect.stringMatching(/README \(content\)/));
    expect(found.every((p) => exactly.test(p) || /fully clean checkout: 1 modified/.test(p))).toBe(true);
  });

  it("5. an untracked file hidden by .git/info/exclude", () => {
    const { work } = settled();
    writeFileSync(join(work, "evil.ts"), "export const evil = 1;\n");
    writeFileSync(join(work, ".git", "info", "exclude"), "evil.ts\n");
    expect(plainStatus(work)).toBe("");
    expect(problems(work)).toEqual([expect.stringMatching(/1 untracked path\(s\) that HEAD's \.gitignore does not ignore: evil\.ts/)]);
  });

  it("6. an untracked file hidden by a global excludes file", () => {
    const { work } = settled();
    const excludes = join(root, `global-excludes-${n}`);
    const globalConfig = join(root, `global-config-${n}`);
    writeFileSync(excludes, "evil.ts\n");
    writeFileSync(globalConfig, `[core]\n\texcludesFile = ${excludes}\n`);
    writeFileSync(join(work, "evil.ts"), "export const evil = 1;\n");
    expect(plainStatus(work, { GIT_CONFIG_GLOBAL: globalConfig })).toBe("");
    // The guard's git reads the same global configuration, so its status is fooled too; the committed-rules check is not.
    vi.stubEnv("GIT_CONFIG_GLOBAL", globalConfig);
    expect(readCheckout(work).porcelain).toBe("");
    expect(problems(work)).toEqual([expect.stringMatching(/1 untracked path\(s\) that HEAD's \.gitignore does not ignore: evil\.ts/)]);
  });

  it("7. a self-ignoring untracked .gitignore", () => {
    const { work } = settled();
    mkdirSync(join(work, "sub"));
    writeFileSync(join(work, "sub", ".gitignore"), "*\n");
    writeFileSync(join(work, "sub", "evil.ts"), "export const evil = 1;\n");
    expect(plainStatus(work)).toBe("");
    expect(problems(work)).toEqual([expect.stringMatching(/2 untracked path\(s\) that HEAD's \.gitignore does not ignore: sub\/\.gitignore, sub\/evil\.ts/)]);
  });

  it("8. a symlinked tracked file: committed as a symlink, or a regular file replaced by one", () => {
    const { work, seed } = setup();
    symlinkSync("README", join(seed, "linked"));
    git(seed, "add", "linked");
    git(seed, "commit", "-q", "-m", "a symlink");
    git(seed, "push", "-q", "origin", "staging");
    git(work, "pull", "-q", "--ff-only", "origin", "staging");
    expect(plainStatus(work)).toBe("");
    expect(problems(work)).toEqual([expect.stringMatching(/linked \(mode 120000 in HEAD: only regular files are allowed\)/)]);

    const other = setup();
    const outside = join(root, `outside-${n}`);
    writeFileSync(outside, readFileSync(join(other.work, "README")));
    rmSync(join(other.work, "README"));
    symlinkSync(outside, join(other.work, "README"));
    expect(problems(other.work)).toContainEqual(expect.stringMatching(/README \(a symlink\)/));
  });

  it("9. a staged change made with update-index --cacheinfo, the file on disk left as HEAD has it", () => {
    const { work } = settled();
    const evil = execFileSync("git", ["hash-object", "-w", "--stdin"], { cwd: work, env, input: "evil\n", encoding: "utf8" }).trim();
    git(work, "update-index", "--cacheinfo", `100644,${evil},README`);
    expect(problems(work)).toContainEqual(expect.stringMatching(/the index differs from HEAD at 1 path\(s\): README/));
    // The file itself still matches HEAD: the index check, not the content check, finds it.
    expect(problems(work).some((p) => /README \(content\)/.test(p))).toBe(false);
  });

  it("never writes the index, even where a plain git status would refresh it", () => {
    const { work } = settled();
    const indexPath = join(work, ".git", "index");
    // A new timestamp with the same content: the stat cache is stale, so git status would rewrite the index.
    const later = new Date("2021-06-01T00:00:00Z");
    utimesSync(join(work, "README"), later, later);
    const before = { bytes: readFileSync(indexPath), mtime: statSync(indexPath).mtimeMs };
    expect(problems(work)).toEqual([]);
    expect(readCheckout(work).integrity).toEqual([]);
    expect(readFileSync(indexPath).equals(before.bytes)).toBe(true);
    expect(statSync(indexPath).mtimeMs).toBe(before.mtime);
    // The control: a plain status, allowed its optional lock, does rewrite it.
    plainStatus(work);
    expect(readFileSync(indexPath).equals(before.bytes)).toBe(false);
  });

  it("computes a git blob id as git does", () => {
    const { work } = setup();
    const expected = git(work, "rev-parse", "HEAD:README");
    expect(blobId(readFileSync(join(work, "README")), 40)).toBe(expected);
    expect(blobId(Buffer.from("one\n"), 64)).toMatch(/^[0-9a-f]{64}$/);
  });
});
