import { auth } from "@clerk/nextjs/server";
import { isValidShopDomain } from "@/lib/shopify-oauth";
import { reconcileShopBilling, settleShopifyReturn } from "@/modules/credits/shopify-billing";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import type { NoCredits } from "@/lib/billing-return";
import { createLogger } from "@/platform/logger";

const log = createLogger({ module: "billing-callback" });

const CHARGE_ID_RE = /^(?:gid:\/\/shopify\/(?:AppPurchaseOneTime|AppSubscription)\/)?\d+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The merchant's return from Shopify billing. A one-time purchase is credited
 * to the workspace and purchaser recorded in its purchase intent, after the
 * charge is read back from Shopify with the shop's own credential. Neither the
 * URL nor the signed-in session decides who is credited. A return without an
 * intent (Managed Pricing) is reconciled for the signed-in owner of that shop,
 * where only an unambiguous binding period can attribute it.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const chargeId = searchParams.get("charge_id");
  const shop = searchParams.get("shop")?.toLowerCase() ?? null;
  const intentId = searchParams.get("intent");
  const appUrl = process.env.NEXT_PUBLIC_APP_URL;
  const fail = (reason: NoCredits) => Response.redirect(`${appUrl}/pricing?billing=error&reason=${reason}`);
  const success = (credits: number) => Response.redirect(`${appUrl}/pricing?billing=success&credits=${credits}`);

  if (!chargeId || !shop) return fail("unverified");
  if (!isValidShopDomain(shop) || !CHARGE_ID_RE.test(chargeId) || (intentId && !UUID_RE.test(intentId))) {
    return fail("unverified");
  }

  try {
    const isSubscription = chargeId.includes("AppSubscription");
    const result = isSubscription ? { outcome: "no_intent" as const } : await settleShopifyReturn(shop, chargeId, intentId);

    switch (result.outcome) {
      case "granted":
      case "duplicate":
        return success(result.credits ?? 0);
      case "not_creditable":
        if (result.status && ["PENDING", "ACCEPTED"].includes(result.status)) return fail("waiting");
        return fail(result.status && result.status !== "ACTIVE" ? "not_paid" : "test");
      case "legacy_claimed":
        return fail("already_added");
      case "needs_review":
        return fail("review");
      case "no_intent":
        return await reconcileForSignedInOwner(shop, fail, success);
      default:
        log.warn("Billing return refused", { outcome: result.outcome });
        return fail("unverified");
    }
  } catch (error) {
    log.error("Billing return failed", {}, error);
    return fail("unverified");
  }
}

async function reconcileForSignedInOwner(
  shop: string,
  fail: (reason: NoCredits) => Response,
  success: (credits: number) => Response,
): Promise<Response> {
  const { userId } = await auth().catch(() => ({ userId: null as string | null }));
  if (!userId) return fail("other_shop");
  const workspace = await currentWorkspaceFor(userId);
  if (!workspace || workspace.shop_domain !== shop) return fail("other_shop");
  const summary = await reconcileShopBilling(userId, workspace.workspace_id);
  if (summary.grantedCredits > 0) return success(summary.grantedCredits);
  return fail("waiting");
}
