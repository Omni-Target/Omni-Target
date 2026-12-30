import type { Metadata } from "next";
import { Suspense } from "react";
import { BriefList, BriefListLoading } from "@/components/briefs/brief-list";

export const metadata: Metadata = { title: "Saved briefs" };

export default function BriefsPage() {
  return <Suspense fallback={<BriefListLoading />}><BriefList /></Suspense>;
}
