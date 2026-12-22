import "server-only";
import type { Assignment } from "./contract";

/**
 * The two G2 reviewers, as the owner named them on 2026-12-22, and the one blind file each may open. The review page is
 * public: `user_id` in its address picks a reviewer, and anyone can type either name. It is not a sign-in, and nothing here
 * proves who is reviewing: by the owner's decision (G2-AM-2) the link is enough, and reviews are not signed.
 *
 * `reviewer` is the name the finished file carries, which the sample tool compares exactly: for the rule owner, the approver the
 * ruleset names (the CEO is the product owner); for the second reviewer, SECOND_REVIEWER in
 * scripts/ops/policy/sample-governance.ts.
 * The digests are of the blank files the sample tool froze. They are not secret, and say nothing of what is in the files.
 */
export const G2_RUN = "p656-20261222T103000Z";
const REVIEWERS: Readonly<Record<string, Pick<Assignment, "role" | "reviewer" | "fileSha256">>> = Object.freeze({
  Michael: { role: "rule_owner", reviewer: "product owner", fileSha256: "2eeb7f12d3af7bdbd1edb287fa4406cd3c47ec12bd3f6c8b6817cf0e0d735dc6" },
  Dante: { role: "second_reviewer", reviewer: "Dante", fileSha256: "821569b281a364fb0cbdb55c78b4daed668aa1e2af148b47b309bfeca4248aa1" },
});

/** The assignment for exactly one of the two identifiers, or null. It holds nothing about the other reviewer. */
export function reviewAssignment(userId: string | string[] | undefined): Assignment | null {
  if (typeof userId !== "string" || !Object.hasOwn(REVIEWERS, userId)) return null;
  return { userId, runId: G2_RUN, ...REVIEWERS[userId] };
}
