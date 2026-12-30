import { auth } from "@clerk/nextjs/server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AppShell } from "@/components/layout/app-shell";
import { NAV_COOKIE } from "@/components/navigation/nav-config";
import { StoreCacheOwner } from "@/components/providers/session-cache-guard";
import { featureEnabled } from "@/lib/api/feature-gate";

export default async function AppGroupLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Defense-in-depth: `proxy.ts` already redirects unauthenticated requests, but
  // the Next.js docs warn proxy matchers can silently miss routes/Server
  // Functions, so the protected segment verifies the session itself too.
  const { userId } = await auth();
  if (!userId) {
    redirect("/login");
  }

  const navOpen = (await cookies()).get(NAV_COOKIE)?.value !== "closed";
  return (
    <StoreCacheOwner userId={userId}>
      <AppShell userId={userId} navOpen={navOpen} meta={featureEnabled("policy_owner_api") || featureEnabled("meta_recommendation")}>{children}</AppShell>
    </StoreCacheOwner>
  );
}
