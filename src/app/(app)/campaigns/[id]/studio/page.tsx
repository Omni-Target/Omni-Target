import type { Metadata } from "next";
import { type BriefPageProps, openBrief } from "@/components/briefs/open-brief";
import { Studio } from "@/components/studio/studio";

export const metadata: Metadata = { title: "Brief Studio" };

/** A saved brief, open in the studio. */
export default async function SavedBriefStudioPage(props: BriefPageProps) {
  return <Studio brief={await openBrief(props)} />;
}
