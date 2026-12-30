import type { Metadata } from "next";
import { type BriefPageProps, openBrief } from "@/components/briefs/open-brief";
import { SavedBrief } from "@/components/briefs/saved-brief";

export const metadata: Metadata = { title: "Saved brief" };

/** The lasting home of a brief. It comes from the database, so it is the same after a reload and from the list. */
export default async function SavedBriefPage(props: BriefPageProps) {
  return <SavedBrief first={await openBrief(props)} />;
}
