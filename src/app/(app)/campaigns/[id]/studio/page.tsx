import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { briefFromRows } from "@/components/briefs/brief-model";
import { Studio } from "@/components/studio/studio";
import { featureEnabled } from "@/lib/api/feature-gate";
import { getBriefVersions, getCampaign, tenantFor } from "@/modules/campaigns/repository";

export const metadata: Metadata = { title: "Brief Studio" };

/** A saved brief, open in the studio. It comes from the database, scoped to its owner, so it is the same after a reload. */
export default async function SavedBriefStudioPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { userId } = await auth();
  const tenant = userId ? await tenantFor(userId) : null;
  const campaign = tenant ? await getCampaign(tenant, id) : null;
  if (!tenant || !campaign) notFound();
  return <Studio meta={featureEnabled("policy_owner_api")} brief={briefFromRows(campaign, await getBriefVersions(tenant, id))} />;
}
