import type { Metadata } from "next";
import { Studio } from "@/components/studio/studio";
import { featureEnabled } from "@/lib/api/feature-gate";

export const metadata: Metadata = { title: "Brief Studio" };

export default function StudioPage() {
  return <Studio meta={featureEnabled("policy_owner_api")} />;
}
