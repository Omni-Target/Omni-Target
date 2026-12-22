import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Workspace } from "@/components/g2-review/workspace";
import { reviewAssignment } from "@/modules/g2-review/reviewers";

export const metadata: Metadata = { title: "Product review | Omni Target", robots: { index: false, follow: false } };

/**
 * The G2 blind review (Phase 6.5, G2), at /g2/review?user_id=<reviewer>. Public, by the owner's decision: there is no
 * sign-in, and the identifier is only the visitor's word. So the server sends the reviewer's assignment and no product:
 * they open the review file they were given, and it stays in their browser. Any other identifier gets not-found.tsx.
 */
export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ user_id?: string | string[] }> }) {
  const assignment = reviewAssignment((await searchParams).user_id);
  if (!assignment) notFound();
  return <Workspace assignment={assignment} />;
}
