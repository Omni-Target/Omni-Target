import type { Metadata } from "next";
import { FullBriefPage } from "@/components/briefs/full-brief";
import { type BriefPageProps, openBrief } from "@/components/briefs/open-brief";

export const metadata: Metadata = { title: "Full brief" };

/** Everything a saved brief holds, on one page. */
export default async function WholeBriefPage(props: BriefPageProps) {
  return <FullBriefPage first={await openBrief(props)} />;
}
