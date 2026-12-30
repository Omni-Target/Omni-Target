"use client";

import * as React from "react";
import { ConnectShop } from "@/components/settings/parts";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page-parts";
import type { CreditPack } from "@/lib/credit-packs";
import { money } from "@/lib/currency";
import { Squares } from "./squares";

export const packName = (pack: CreditPack) => pack.name.replace(/ Pack$/, "");
/** "$2.50": always with cents, so that the packs can be compared. */
export const eachPrice = (pack: CreditPack) => `$${(pack.price_usd / pack.credits).toFixed(2)}`;

/** Confirms the pack, then hands over to Shopify, where the payment itself is confirmed. Shopify is the only way to pay (USD). */
export function PurchaseDialog({ pack, open, onOpenChange, shop }: { pack: CreditPack | null; open: boolean; onOpenChange: (open: boolean) => void; shop: string | null }) {
  const [asking, setAsking] = React.useState(false), [failed, setFailed] = React.useState(false), [leaving, setLeaving] = React.useState<string | null>(null);
  // Back from Shopify with the browser's own button: the page is shown as it was left.
  React.useEffect(() => {
    const back = (event: PageTransitionEvent) => { if (event.persisted) { setLeaving(null); setAsking(false); } };
    window.addEventListener("pageshow", back);
    return () => window.removeEventListener("pageshow", back);
  }, []);
  if (!pack) return null;
  const price = money(pack.price_usd, "USD"), close = () => { if (asking) return; setLeaving(null); setFailed(false); onOpenChange(false); };
  const pay = async () => {
    if (asking) return;
    setAsking(true);
    setFailed(false);
    try {
      const response = await fetch("/api/shopify/billing/create", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ shop, plan: pack.id }) });
      const { confirmationUrl } = (await response.json()) as { confirmationUrl?: string };
      if (!response.ok || !confirmationUrl) throw new Error("no confirmation page");
      setLeaving(confirmationUrl);
      window.location.assign(confirmationUrl);
    } catch { setFailed(true); } finally { setAsking(false); }
  };
  if (!shop) return <Dialog open={open} onOpenChange={close} size="lg" title="Connect your shop first" description="You’ll pay through Shopify, so we need the connection first." footer={<><Button variant="ghost" size="lg" onClick={close}>Cancel</Button><ConnectShop from="pricing" /></>} />;
  if (leaving) return (
    <Dialog open={open} onOpenChange={close} size="lg" hideClose title="Taking you to Shopify" description={`You’ll confirm the ${price} there and come straight back. You won’t be charged before that.`}
      footer={<><Button variant="ghost" onClick={close}>Cancel</Button><Button variant="secondary" asChild><a href={leaving}>Go on</a></Button></>} />
  );
  return (
    <Dialog open={open} onOpenChange={close} size="lg" hideClose title={`Buy ${pack.credits} credits for ${price}?`} description="You’ll confirm the payment in Shopify, and it goes on your Shopify bill once."
      footer={<><Button variant="ghost" disabled={asking} onClick={close}>Cancel</Button><Button isLoading={asking} onClick={() => void pay()}>{!asking && <Icon name="store" size={18} />}Pay with Shopify</Button></>}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 rounded-2xl bg-mist px-[1.125rem] py-4"><Squares count={pack.credits} columns={10} size={18} /><div><p className="type-tl">{packName(pack)}</p><p className="type-bm text-slate">{eachPrice(pack)} for each brief</p></div></div>
        {failed && <Notice tone="stop" icon="caution" role="alert" title="Shopify didn’t open the payment page">You weren’t charged. Try again in a moment.</Notice>}
      </div>
    </Dialog>
  );
}
