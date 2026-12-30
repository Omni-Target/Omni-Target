"use client";

import Link from "next/link";
import { dayWords, type Snapshot } from "@/components/home/home-view";
import { useAccount } from "@/components/navigation/use-account";
import { GIVE_PERMISSION, useNow } from "@/components/shop-reading/first-look";
import { Refresh } from "@/components/shop-reading/refresh";
import { sinceWords } from "@/components/shop-reading/words";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Bone, Chip, linkClass, Pane } from "@/components/ui/page-parts";
import { useShop } from "@/hooks/useShop";
import { confirmedParts } from "@/lib/store-confirmed";
import { cn } from "@/lib/utils";
import { ConnectShop, Empty, Line, Lines, PartTitle } from "./parts";

/** The connected shop, how fresh its numbers are and what is read from it (Claude Design, file 07 S01 to S04). */
export function ShopPart({ domain }: { domain: string | null }) {
  const { store, follow, data, state, snapshot } = useShop(), account = useAccount(), now = useNow();
  if (!domain || state === "no-shop") return (
    <div className="flex flex-col gap-6"><PartTitle title="Your shop" /><Empty icon="store" title="No shop is connected" text="Connect your Shopify shop to see your products and write briefs from them."><ConnectShop /></Empty></div>
  );
  const ended = state === "reconnect", since = sinceWords(data?.snapshotAt, now), going = follow.going, busy = Boolean(data?.refreshing);
  return (
    <div className="flex flex-col gap-6">
      <PartTitle title="Your shop" />
      <Pane tone={ended ? "caution" : "mist"}>
        <div className="flex flex-wrap items-center gap-x-[1.125rem] gap-y-3">
          <span className={cn("flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[1.125rem] bg-white", ended && "text-caution")}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the shop's own logo, from Shopify's CDN */}
            {account.picture && !ended ? <img src={account.picture} alt="" className="size-full object-contain p-1.5" /> : <Icon name={ended ? "plug" : "store"} size={26} />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-px"><h3 className="type-hm">{account.hasStore ? account.name : domain}</h3><p className="type-bm text-slate [overflow-wrap:anywhere]">{domain}</p></div>
          {ended ? <p className="type-ll text-caution max-sm:w-full">Not connected</p> : <p className="flex items-center gap-1.5 type-ll text-pass max-sm:w-full"><Icon name="circle-check" size={18} />Connected</p>}
        </div>
        {ended && <div className="flex flex-col gap-4 border-t border-caution-mark/40 pt-[1.125rem] sm:flex-row sm:items-center sm:justify-between"><p className="type-bl max-w-[34rem]">Shopify needs you to sign in again. Your briefs, costs and brand voice are safe.</p><Button asChild><a href={GIVE_PERMISSION}><Icon name="plug" size={18} />Reconnect the shop</a></Button></div>}
      </Pane>
      <Lines>
        <Line title="Last update" text={ended ? "We can’t read newer orders until you reconnect." : going ? "We’re reading your shop now. You can follow it on Home." : busy ? `We’re working out new numbers.${since ? ` Until that’s done, you’ll see the ones from ${since}.` : ""}`
          : since ? `${since[0]!.toUpperCase()}${since.slice(1)}.${store.isError ? " We couldn’t check for newer numbers just now." : " We work your numbers out again whenever they’re more than an hour old."}` : store.isError ? "We couldn’t check when your numbers were updated." : state === "wait" ? "Checking…" : "We haven’t worked out your numbers yet."}>
          {!ended && (going ? <Link href="/dashboard" className={linkClass}>Go to Home</Link> : <Refresh busy={busy}>Refresh now</Refresh>)}
        </Line>
        <Line title="What we read" text="We read your products, orders, customers and shop settings, and never change anything."><Chip>Products</Chip><Chip>Orders</Chip><Chip>Customers</Chip><Chip>Shop settings</Chip></Line>
        {!ended && (state === "wait" ? <Line title="Orders we can see"><Bone className="h-5 w-40" /></Line> : <Orders snapshot={snapshot} coming={state === "first-look" || state === "arriving"} limited={Boolean(data?.needsReauthForOrders)} />)}
      </Lines>
    </div>
  );
}

function Orders({ snapshot, coming, limited }: { snapshot: Snapshot | null; coming: boolean; limited: boolean }) {
  const read = snapshot ? confirmedParts(snapshot).orders : false, count = read ? snapshot!.orders.order_count ?? null : null, first = read ? dayWords(snapshot!.orders.oldest_order_date) : null;
  const text = count === null ? (coming ? "Your orders are still on their way." : "We couldn’t read your orders.") : count === 0 ? "Your shop has no orders yet." : `${count.toLocaleString("en")} ${count === 1 ? "order" : "orders"}${first ? `, the first from ${first}` : ""}.`;
  return (
    <Line title="Orders we can see" text={limited ? `${text} Shopify only shows us recent orders until you allow the older ones.` : text}>
      {limited ? <Button variant="secondary" asChild><a href={GIVE_PERMISSION}><Icon name="key" size={18} />Allow all orders</a></Button>
        : count ? <p className="flex items-center gap-1.5 type-tm"><Icon name="check" size={18} className="text-pass" />All of them</p> : count === null && !coming ? <Link href="/dashboard" className={linkClass}>Try again on Home</Link> : null}
    </Line>
  );
}
