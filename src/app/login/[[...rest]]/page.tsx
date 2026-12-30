import type { Metadata } from "next";
import { cookies } from "next/headers";
import { SignIn } from "@clerk/nextjs";
import { authAppearance, Door, OrWithEmail, ShopifyLoginButton, Swap } from "@/components/auth";
import { Notice } from "@/components/ui/page-parts";
import { PENDING_INSTALL_COOKIE, readPendingInstall } from "@/lib/shopify-oauth";
import { safeInternalPath } from "@/lib/safe-redirect";

export const metadata: Metadata = { title: "Log in" };

/** After signing in or up, Shopify's OAuth runs again for the shop that waits, bound to the new session. */
const RESUME_SHOPIFY_INSTALL_URL = "/api/auth/shopify/connect?resume=1";

interface LoginPageProps {
  params: Promise<{ rest?: string[] }>;
  searchParams: Promise<{ error?: string; detail?: string; plan?: string; reason?: string; next?: string }>;
}

export default async function LoginPage({ params, searchParams }: LoginPageProps) {
  const [{ rest }, { error, detail, plan, reason, next }] = await Promise.all([params, searchParams]);
  const waiting = readPendingInstall((await cookies()).get(PENDING_INSTALL_COOKIE)?.value);
  const chosenPlan = plan?.toLowerCase() || waiting?.plan || null;
  const then = next ? safeInternalPath(next) : chosenPlan ? `/dashboard?plan=${encodeURIComponent(chosenPlan)}` : "/dashboard";
  const toBrief = /^\/campaigns\/[^/?]+/.test(then);
  const firstStep = !rest?.length;

  return (
    <Door
      title={toBrief ? "Log in to open this brief" : "Welcome back"}
      lead={toBrief ? "You were signed out. We’ll take you straight back to it." : undefined}
      notice={error ? (
        <Notice tone="caution" role="alert" title="Shopify didn’t finish the login">{detail || "Please try again. Nothing in your shop was changed."}</Notice>
      ) : waiting ? (
        <Notice icon="store" title={`One more step to connect ${waiting.shop}`}>
          {reason === "multiple_accounts" ? "This shop belongs to more than one Omnitarget account. Log in to the one you want to use, and we’ll go on from there." : "Log in or create an account, and we’ll add this shop to it."}
        </Notice>
      ) : undefined}
    >
      {!waiting && firstStep && <><ShopifyLoginButton plan={chosenPlan} mode="login" /><OrWithEmail /></>}
      <SignIn
        routing="path"
        path="/login"
        fallbackRedirectUrl={then}
        forceRedirectUrl={waiting ? RESUME_SHOPIFY_INSTALL_URL : undefined}
        signUpForceRedirectUrl={waiting ? RESUME_SHOPIFY_INSTALL_URL : undefined}
        appearance={authAppearance}
      />
      <Swap ask="New here?" href={chosenPlan ? `/signup?plan=${encodeURIComponent(chosenPlan)}` : "/signup"}>Sign up</Swap>
    </Door>
  );
}
