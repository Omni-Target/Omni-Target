import { clerkClient } from "@clerk/nextjs/server";

/** Connecting the shop is the whole onboarding (Phase 7); the first look at it happens on Home. Older stored steps after it count as complete. */
export type OnboardingStep = "connect-shopify" | "complete";

/** The user's onboarding step, from Clerk publicMetadata; "connect-shopify" for a new user. */
export async function getOnboardingStep(
  userId: string
): Promise<OnboardingStep> {
  const client = await clerkClient();
  const user = await client.users.getUser(userId);
  const metadata = user.publicMetadata as {
    onboardingStep?: string;
    shopifyStoreUrl?: string;
  };
  const step = metadata?.onboardingStep;
  if (step === "complete" || step === "connect-meta" || step === "audit" || metadata?.shopifyStoreUrl) return "complete";

  // Fallback: check database in case metadata hasn't synced
  try {
    const { getUserIntegration } = await import("@/lib/db");
    const integration = await getUserIntegration(userId);
    if (integration?.shopify_store_url || integration?.shop_domain) {
      const storeUrl =
        integration.shopify_store_url ||
        integration.shop_domain ||
        "connected";
      // Sync to metadata asynchronously so subsequent calls don't need DB check
      Promise.resolve(
        client.users.updateUserMetadata(userId, {
          publicMetadata: {
            shopifyStoreUrl: storeUrl,
            onboardingStep: "complete",
          },
        })
      ).catch(() => {});
      return "complete";
    }
  } catch (dbErr) {
    console.warn("Could not check integration in getOnboardingStep:", dbErr);
  }

  return "connect-shopify";
}
