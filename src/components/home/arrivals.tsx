"use client";

import * as React from "react";
import { useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { PurchaseDialog } from "@/components/pricing/purchase-dialog";
import { useToast } from "@/components/ui/toast";
import { CREDITS_QUERY_KEY, useCredits } from "@/hooks/useCredits";
import { useForceSyncStoreData } from "@/hooks/useStoreData";
import { STORE_IMPORT_QUERY_KEY } from "@/hooks/useStoreImport";
import { type CreditPack, getPackById } from "@/lib/credit-packs";

const PLANS = ["starter", "growth", "scale"];

/** What Home is told in its address by Shopify and by the payment pages: handled once, then taken out of the address. */
export function Arrivals() {
  const params = useSearchParams();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const forceSync = useForceSyncStoreData();
  const { shop } = useCredits();
  const once = React.useRef(new Set<string>());

  const [reconnected, payment, billing, chargeId] = [params.get("shopify") === "reconnected", params.get("payment"), params.get("billing"), params.get("charge_id")];
  const asked = params.get("plan")?.toLowerCase() ?? "";
  const [pack] = React.useState<CreditPack | null>(() => (!billing && PLANS.includes(asked) ? getPackById(asked) ?? null : null));
  const [buying, setBuying] = React.useState(pack !== null);

  React.useEffect(() => {
    const first = (what: string) => (once.current.has(what) ? false : Boolean(once.current.add(what)));
    const clean = () => window.history.replaceState({}, "", "/dashboard");

    // Shopify's own billing page leads here with a charge: our callback checks it and adds the credits.
    if (chargeId && !billing) {
      const from = params.get("shop") || shop;
      if (from && first("charge")) window.location.assign(`/api/shopify/billing/callback?charge_id=${encodeURIComponent(chargeId)}&shop=${encodeURIComponent(from)}`);
      return;
    }
    if (reconnected && first("reconnected")) {
      clean();
      void queryClient.invalidateQueries({ queryKey: STORE_IMPORT_QUERY_KEY });
      forceSync()
        .then(() => toast({ variant: "success", title: "Your shop is connected again" }))
        .catch(() => toast({ variant: "danger", title: "Your shop is connected, but we couldn’t get new numbers", description: "Press Refresh to try once more." }));
    }
    if (payment === "success" && first("payment")) {
      clean();
      void queryClient.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
      toast({ variant: "success", title: "Your payment went through", description: "Your credits are on your account." });
    }
    if (billing === "success" && first("billing")) {
      clean();
      void queryClient.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
      const credits = Number(params.get("credits"));
      toast({ variant: "success", title: credits > 0 ? `${credits} ${credits === 1 ? "credit is" : "credits are"} on your account` : "Your credits are on your account", description: "Shopify confirmed the payment." });
    }
    if (billing === "error" && first("billing")) {
      clean();
      toast({ variant: "danger", title: "We couldn’t confirm your purchase", description: params.get("message") || "If you were charged, write to us and we’ll put it right." });
    }
    if (pack && first("plan")) {
      document.cookie = "selected_plan=; Path=/; Max-Age=0";
      clean();
    }
  }, [chargeId, billing, reconnected, payment, params, shop, pack, forceSync, queryClient, toast]);

  return pack ? <PurchaseDialog pack={pack} open={buying} onOpenChange={setBuying} shop={shop} currency="USD" /> : null;
}
