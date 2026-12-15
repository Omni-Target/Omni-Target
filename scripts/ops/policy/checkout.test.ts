import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { checkoutProblems, readCheckout } from "./checkout";

/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the checkout --execute needs, against real git repositories made in a
 * temporary folder for this run: a bare "origin" with a staging branch, and clones of it. Nothing touches this
 * repository or its remote.
 */
const root = mkdtempSync(join(tmpdir(), "omnitarget-checkout-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const env = { ...process.env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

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
const problems = (dir: string, signedHead?: string) => checkoutProblems(readCheckout(dir), signedHead);

describe("--execute runs only from a fully clean checkout at exactly the current remote staging tip", () => {
  it("passes only when HEAD is exactly origin/staging, which is exactly the remote's staging, with nothing modified, staged or untracked", () => {
    const { work } = setup();
    const state = readCheckout(work);
    expect(state.head).toMatch(/^[0-9a-f]{40}$/);
    expect(state.head).toBe(state.tracked);
    expect(state.tracked).toBe(state.remote);
    expect(problems(work)).toEqual([]);
    // Ignored files (the env file, node_modules) are not the checkout's.
    writeFileSync(join(work, ".env.local"), "SUPABASE_DB_URL=synthetic\n");
    expect(problems(work)).toEqual([]);
  });

  it("refuses an untracked file, a modified file and a staged file", () => {
    const { work } = setup();
    writeFileSync(join(work, "untracked.txt"), "x\n");
    expect(problems(work)).toEqual([expect.stringMatching(/fully clean checkout: 1 modified, staged or untracked/)]);
    rmSync(join(work, "untracked.txt"));
    writeFileSync(join(work, "README"), "edited\n");
    expect(problems(work)).toEqual([expect.stringMatching(/fully clean checkout/)]);
    git(work, "add", "README");
    expect(problems(work)).toEqual([expect.stringMatching(/fully clean checkout/)]);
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
