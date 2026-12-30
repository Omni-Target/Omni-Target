import { notFound } from "next/navigation";
import { auth } from "@clerk/nextjs/server";
import { getBriefVersions, getCampaign, tenantFor } from "@/modules/campaigns/repository";
import { type Brief, briefFromRows, openAt } from "./brief-model";

export interface BriefPageProps { params: Promise<{ id: string }>; searchParams: Promise<{ version?: string | string[] }> }

/** The saved brief a page is about, from the database and only for its owner, open at the version the address names. Server only. */
export async function openBrief({ params, searchParams }: BriefPageProps): Promise<Brief> {
  const { id } = await params, { version } = await searchParams, { userId } = await auth();
  const tenant = userId ? await tenantFor(userId) : null, campaign = tenant ? await getCampaign(tenant, id) : null;
  if (!tenant || !campaign) notFound();
  return openAt(briefFromRows(campaign, await getBriefVersions(tenant, id)), version);
}
