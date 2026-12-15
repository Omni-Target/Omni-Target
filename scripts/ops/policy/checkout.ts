/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the checkout an --execute must run from. Every lifecycle operation that
 * writes runs only from a checkout that is exactly the reviewed staging code:
 *   - no modified, staged or untracked file (ignored files, such as node_modules and the env file, are not the checkout's);
 *   - HEAD is exactly origin/staging, not an older ancestor and not a branch ahead of it;
 *   - origin/staging is exactly the remote's staging branch now (read with git ls-remote, which changes nothing locally),
 *     so a stale fetch cannot pass as the current tip.
 * ruleset.ts checks this before the operator signs the execution challenge, and again inside the service_role
 * transaction immediately before the one database call, which must still see the head the operator signed.
 */
import { execFileSync } from "node:child_process";

export const STAGING_REMOTE = "origin";
export const STAGING_BRANCH = "staging";
const COMMIT = /^[0-9a-f]{40}$/;

export interface CheckoutState {
  /** `git status --porcelain --untracked-files=all`: empty when nothing is modified, staged or untracked. */
  porcelain: string;
  head: string | null;
  /** refs/remotes/origin/staging in this checkout. */
  tracked: string | null;
  /** refs/heads/staging on the remote, read now. */
  remote: string | null;
}

function run(cwd: string, args: readonly string[]): string | null {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60_000 });
  } catch {
    return null;
  }
}

const commitOrNull = (text: string | null) => {
  const value = text?.trim().split(/\s+/)[0] ?? "";
  return COMMIT.test(value) ? value : null;
};

/** Reads the checkout's state. The remote read changes nothing locally (no fetch). */
export function readCheckout(cwd: string): CheckoutState {
  return {
    porcelain: run(cwd, ["status", "--porcelain=v1", "--untracked-files=all"]) ?? "?? the checkout's status cannot be read",
    head: commitOrNull(run(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"])),
    tracked: commitOrNull(run(cwd, ["rev-parse", "--verify", "--quiet", `refs/remotes/${STAGING_REMOTE}/${STAGING_BRANCH}^{commit}`])),
    remote: commitOrNull(run(cwd, ["ls-remote", "--exit-code", STAGING_REMOTE, `refs/heads/${STAGING_BRANCH}`])),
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
