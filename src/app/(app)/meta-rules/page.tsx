import type { Metadata } from "next";
import { Suspense } from "react";
import { PageContainer } from "@/components/layout/page-container";
import { MetaRules, MetaRulesLoading } from "@/components/meta/meta-rules";
import { featureEnabled } from "@/lib/api/feature-gate";

export const metadata: Metadata = { title: "Meta rules" };

export default function MetaRulesPage() {
  return <Suspense fallback={<PageContainer className="flex flex-col gap-7"><MetaRulesLoading /></PageContainer>}><MetaRules one={featureEnabled("policy_owner_api")} shop={featureEnabled("meta_recommendation")} /></Suspense>;
}
