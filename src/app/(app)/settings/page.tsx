import { auth } from "@clerk/nextjs/server";
import { SignOutButton } from "@clerk/nextjs";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ShoppingBag, Database, LogOut, ShieldAlert, Calculator, MessageSquareText } from "lucide-react";
import { getUserIntegration } from "@/lib/db";
import { currentWorkspaceFor, hasConnectedShop } from "@/modules/workspaces/current";
import { exportsForOwner } from "@/modules/compliance/exports-repository";
import { PageContainer } from "@/components/layout/page-container";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { BrandVoiceSettings, CustomerDataRequests, EconomicsSettings, IntegrationCard } from "@/components/settings";
import { SyncButton } from "@/components/SyncButton";
import { DeleteAccountButton } from "@/components/DeleteAccountButton";
import { normalizeStoreLogoUrl } from "@/lib/store-logo-url";
import { storedShopLogo } from "@/modules/insights/repository";
import { economicsInputs } from "@/modules/economics/repository";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { brandVoiceFor } from "@/modules/workspaces/brand-voice";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function SettingsPage() {
  const { userId } = await auth();
  if (!userId) redirect("/login");

  const { clerkClient } = await import("@clerk/nextjs/server");
  const clerk = await clerkClient();
  const user = await clerk.users.getUser(userId);
  const metadata = (user?.publicMetadata || {}) as {
    storeName?: string;
    storeLogoUrl?: string;
  };

  const integration = await getUserIntegration(userId);

  const shopifyConnected = await hasConnectedShop(userId);
  // Customer data requests for the owner of the current workspace (task 9); a failed read hides the card.
  const workspace = await currentWorkspaceFor(userId);
  const dataRequests = workspace ? await exportsForOwner(userId, workspace.workspace_id).catch(() => null) : null;
  const storeDomain =
    integration?.shopify_custom_domain ||
    integration?.shopify_store_url ||
    "your store";

  let storeLogo = normalizeStoreLogoUrl(metadata.storeLogoUrl);
  // The logo the background shop-context sync stored (Phase 3, task 5): the page never fetches it from the storefront.
  if (!storeLogo && workspace?.shop_domain) {
    storeLogo = normalizeStoreLogoUrl(await storedShopLogo(workspace.shop_domain).catch(() => null));
    if (storeLogo) {
      clerk.users
        .updateUserMetadata(userId, {
          publicMetadata: { storeLogoUrl: storeLogo ?? null },
        })
        .catch(() => {});
    }
  }
  const storeName = metadata.storeName || null;
  // Phase 4: the merchant's stored costs and limits, read from the database for the form below.
  const economicsShopKey = workspace?.status === "active" && workspace.shop_domain ? await shopKeyFor(workspace.shop_domain).catch(() => null) : null;
  const economics = economicsShopKey === null ? null : await economicsInputs(economicsShopKey, []).catch(() => null);
  const economicsInitial = economics ? { currency: economics.currency, inputs: economics.inputs.filter((i) => i.product_id === 0) } : null;
  // Phase 6, task 9: how this workspace's ads sound. A failed read hides the card, so saved settings are never replaced by defaults.
  const brandVoice = workspace?.status === "active" ? await brandVoiceFor(workspace.workspace_id).catch(() => null) : null;

  return (
    <PageContainer width="default" className="space-y-7 pb-16">
      <PageHeader
        title="Settings"
        description="Manage your store connection, data sync, and account."
      />

      <div className="space-y-5">
        {/* Shopify integration */}
        <IntegrationCard
          icon={
            shopifyConnected && storeLogo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={storeLogo}
                alt={storeName || storeDomain}
                className="size-6 rounded-md object-contain"
              />
            ) : (
              <ShoppingBag />
            )
          }
          name={storeName || "Shopify store"}
          connected={shopifyConnected}
          description={
            shopifyConnected
              ? undefined
              : "Connect your Shopify store to unlock store intelligence and campaign briefs."
          }
          meta={
            shopifyConnected ? (
              <span className="font-medium">{integration?.shopify_store_url || "Store connected"}</span>
            ) : undefined
          }
          action={
            shopifyConnected ? undefined : (
              <Button asChild>
                <Link href="/onboarding/connect-shopify?from=dashboard">
                  Connect store
                </Link>
              </Button>
            )
          }
        />

        {/* Store intelligence */}
        <IntegrationCard
          icon={<Database />}
          name="Store intelligence"
          accent="success"
          connected={shopifyConnected}
          statusLabel={shopifyConnected ? "Auto-syncing" : "Idle"}
          description="Your store data is automatically synced from Shopify and used to generate targeting recommendations and campaign briefs."
        >
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-surface-subtle px-4 py-3">
            <span className="text-sm text-muted-foreground">
              {shopifyConnected
                ? `Auto-syncing from ${storeDomain}`
                : "Connect a store to begin syncing."}
            </span>
            {shopifyConnected && <SyncButton />}
          </div>
        </IntegrationCard>

        {/* Phase 4: the merchant's costs and advertising limits, used by the economics engine. */}
        {shopifyConnected && (
          <div id="costs" className="scroll-mt-20">
          <IntegrationCard
            icon={<Calculator />}
            name="Costs and advertising limits"
            accent="neutral"
            connected
            statusLabel="Used for every budget"
            description="Optional: you can write briefs and get a starter budget without these. With them, Omnitarget works out whether each product can pay for its advertising. Unknown costs are never treated as zero."
          >
            <EconomicsSettings initial={economicsInitial} />
          </IntegrationCard>
          </div>
        )}

        {/* Phase 6, task 9: em-dashes, words to avoid and the default tone, held to in every new brief. */}
        {brandVoice && (
          <div id="brand-voice" className="scroll-mt-20">
          <IntegrationCard
            icon={<MessageSquareText />}
            name="Brand voice"
            accent="neutral"
            connected
            statusLabel="Used for every brief"
            description="How your ads should sound. New briefs follow these settings."
          >
            <BrandVoiceSettings initial={brandVoice} />
          </IntegrationCard>
          </div>
        )}

        {/* Customer data requests (Shopify privacy) */}
        {dataRequests && <CustomerDataRequests requests={dataRequests} />}

        {/* Account */}
        <IntegrationCard
          icon={<LogOut />}
          name="Account"
          accent="neutral"
          description="Manage your session or sign out of Omni Target."
          action={
            <SignOutButton>
              <Button variant="outline">
                <LogOut className="size-4" />
                Sign out
              </Button>
            </SignOutButton>
          }
        />

        {/* Danger zone */}
        <div className="rounded-2xl border border-danger-100 bg-danger-50/40 p-6">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3.5">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-danger-50 text-danger-600 [&_svg]:size-5">
                <ShieldAlert />
              </span>
              <div>
                <h2 className="text-base font-semibold text-foreground">
                  Delete account
                </h2>
                <p className="mt-1 max-w-md text-sm text-muted-foreground">
                  Permanently delete your account, all campaign briefs, and
                  disconnect your store. This can&apos;t be undone.
                </p>
              </div>
            </div>
            <div className="shrink-0">
              <DeleteAccountButton />
            </div>
          </div>
        </div>
      </div>
    </PageContainer>
  );
}
