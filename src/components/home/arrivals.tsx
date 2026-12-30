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

  const [reconnected, transferred, payment, chargeId] = [params.get("shopify") === "reconnected", params.get("transfer") === "verified", params.get("payment"), params.get("charge_id")];
  const asked = params.get("plan")?.toLowerCase() ?? "";
  const [pack] = React.useState<CreditPack | null>(() => (PLANS.includes(asked) ? getPackById(asked) ?? null : null));
  const [buying, setBuying] = React.useState(pack !== null);

  React.useEffect(() => {
    const first = (what: string) => (once.current.has(what) ? false : Boolean(once.current.add(what)));
    const clean = () => window.history.replaceState({}, "", "/dashboard");

    // Shopify's own billing page leads here with a charge: our callback checks it, adds the credits and goes on to Credits.
    if (chargeId) {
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
    if (transferred && first("transfer")) {
      clean();
      toast({ variant: "success", title: "Shopify confirmed that you run this shop", description: "The account it’s connected to now has to agree before it moves here." });
    }
    if (payment === "success" && first("payment")) {
      clean();
      void queryClient.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
      toast({ variant: "success", title: "Your payment went through", description: "Your credits are on your account." });
    }
    if (pack && first("plan")) {
      document.cookie = "selected_plan=; Path=/; Max-Age=0";
      clean();
    }
  }, [chargeId, reconnected, transferred, payment, params, shop, pack, forceSync, queryClient, toast]);

  return pack ? <PurchaseDialog pack={pack} open={buying} onOpenChange={setBuying} shop={shop} /> : null;
}
