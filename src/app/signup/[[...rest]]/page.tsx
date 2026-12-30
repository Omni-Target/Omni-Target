import type { Metadata } from "next";
import { cookies } from "next/headers";
import { SignUp } from "@clerk/nextjs";
import { authAppearance, Door, OrWithEmail, ShopifyLoginButton, Swap } from "@/components/auth";
import { Notice } from "@/components/ui/page-parts";
import { getPackById } from "@/lib/credit-packs";
import { PENDING_INSTALL_COOKIE, readPendingInstall } from "@/lib/shopify-oauth";

export const metadata: Metadata = { title: "Sign up" };

/** After signing up or in, Shopify's OAuth runs again for the shop that waits, bound to the new session. */
const RESUME_SHOPIFY_INSTALL_URL = "/api/auth/shopify/connect?resume=1";

interface SignupPageProps {
  params: Promise<{ rest?: string[] }>;
  searchParams: Promise<{ plan?: string; error?: string; detail?: string }>;
}

export default async function SignupPage({ params, searchParams }: SignupPageProps) {
  const [{ rest }, { plan, error, detail }] = await Promise.all([params, searchParams]);
  const waiting = readPendingInstall((await cookies()).get(PENDING_INSTALL_COOKIE)?.value);
  const chosenPlan = plan?.toLowerCase() || waiting?.plan || null;
  const pack = chosenPlan && chosenPlan !== "free" ? getPackById(chosenPlan) : undefined;
  const firstStep = !rest?.length;

  return (
    <Door
      title="Start with your shop"
      lead="The first brief is on us."
      notice={error ? (
        <Notice tone="caution" role="alert" title={error === "store_not_found" ? "We couldn’t find this shop" : "We couldn’t connect your shop"}>{detail || "Please check the address and try again. Nothing in your shop was changed."}</Notice>
      ) : waiting ? (
        <Notice icon="store" title={`One more step to connect ${waiting.shop}`}>Create an account or log in, and we’ll add this shop to it.</Notice>
      ) : pack ? (
        <Notice icon="coins" title={`You chose the ${pack.name}`}>It holds {pack.credits} briefs. You’ll confirm the payment in Shopify once your shop is connected.</Notice>
      ) : undefined}
    >
      {!waiting && firstStep && <><ShopifyLoginButton plan={chosenPlan} mode="signup" /><OrWithEmail /></>}
      <SignUp
        routing="path"
        path="/signup"
        fallbackRedirectUrl={chosenPlan ? `/onboarding?plan=${encodeURIComponent(chosenPlan)}` : "/onboarding"}
        forceRedirectUrl={waiting ? RESUME_SHOPIFY_INSTALL_URL : undefined}
        signInForceRedirectUrl={waiting ? RESUME_SHOPIFY_INSTALL_URL : undefined}
        appearance={authAppearance}
      />
      <Swap ask="Already have an account?" href={chosenPlan ? `/login?plan=${encodeURIComponent(chosenPlan)}` : "/login"}>Log in</Swap>
    </Door>
  );
}
