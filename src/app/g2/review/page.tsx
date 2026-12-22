import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { Workspace } from "@/components/g2-review/workspace";
import { reviewAssignment } from "@/modules/g2-review/access";

export const metadata: Metadata = { title: "Product review | Omni Target", robots: { index: false, follow: false } };

/**
 * The G2 blind review (Phase 6.5, G2). Only the two people G2_REVIEW_ACCESS names get past this line; anyone else sees the
 * same page as for an address that does not exist. The server sends a reviewer their own assignment and no product: they
 * open the review file they were given, and it stays in their browser.
 */
export default async function ReviewPage() {
  const { userId } = await auth();
  const assignment = reviewAssignment(userId);
  if (!assignment) notFound();
  return <Workspace assignment={assignment} />;
}
