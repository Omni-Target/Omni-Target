import "server-only";
import { z } from "zod";
import { REVIEWER_ROLES, type Assignment } from "./contract";

/**
 * Who may open the G2 review page. `G2_REVIEW_ACCESS` names exactly two people by Clerk user ID, each with their role, the
 * name the trust root gives them and the SHA-256 of their own review file. Unset, invalid, or naming one person twice, it
 * lets nobody in. A user ID is written there only once its holder has confirmed it: nothing is matched by name or email.
 */
const reviewer = z.strictObject({
  clerk_user_id: z.string().regex(/^user_[A-Za-z0-9]{8,64}$/),
  name: z.string().min(2).max(200).refine((name) => name === name.trim()),
  file_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
const accessSchema = z.strictObject({
  run_id: z.string().regex(/^p656-\d{8}T\d{6}Z$/),
  reviewers: z.strictObject({ rule_owner: reviewer, second_reviewer: reviewer }),
}).refine(({ reviewers: { rule_owner: a, second_reviewer: b } }) =>
  a.clerk_user_id !== b.clerk_user_id && a.name.toLowerCase() !== b.name.toLowerCase() && a.file_sha256 !== b.file_sha256);

/** This user's own assignment, or null. It holds nothing about the other reviewer. */
export function reviewAssignment(userId: string | null | undefined, configured = process.env.G2_REVIEW_ACCESS): Assignment | null {
  if (!userId || !configured) return null;
  let json: unknown;
  try {
    json = JSON.parse(configured);
  } catch {
    json = null;
  }
  const access = accessSchema.safeParse(json);
  if (!access.success) {
    console.error("G2_REVIEW_ACCESS is set but not valid, so the G2 review page is closed to everyone.");
    return null;
  }
  const role = REVIEWER_ROLES.find((r) => access.data.reviewers[r].clerk_user_id === userId);
  if (!role) return null;
  const { name, file_sha256 } = access.data.reviewers[role];
  return { userId, role, reviewer: name, runId: access.data.run_id, fileSha256: file_sha256 };
}
