"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Stopped } from "@/components/ui/page-parts";
import type { Shop } from "@/hooks/useShop";
import type { HomeState } from "@/components/home/home-view";
import { GIVE_PERMISSION } from "./first-look";
import { Refresh } from "./refresh";

export const SavedBriefs = () => <Button size="lg" variant="secondary" asChild><Link href="/briefs">Open saved briefs</Link></Button>;

/** Why a page about the shop has nothing to show, and the one thing to do about it. `what`: what the page is about. */
export function ShopStopped({ state, shop, what }: { state: HomeState; shop: Pick<Shop, "store" | "follow">; what: "numbers" | "products" }) {
  switch (state) {
    case "no-products": return <Stopped icon="package" title="There are no products in your shop yet" text="Add one in Shopify and refresh this page. Then you can write an ad for it."><Refresh big /></Stopped>;
    case "reconnect": return (
      <Stopped icon="plug" title="Shopify needs you to sign in again" text="The connection has ended, so we can’t read your new orders. Your briefs and settings are safe." after="When you reconnect, we’ll ask Shopify for the same read access as before.">
        <Button size="lg" asChild><a href={GIVE_PERMISSION}><Icon name="plug" size={20} />Reconnect the shop</a></Button><SavedBriefs />
      </Stopped>
    );
    case "no-shop": return (
      <Stopped icon="store" title={`Connect your shop to see your ${what}`} text="We read your products and orders from Shopify, and work out which product to advertise first.">
        <Button size="lg" asChild><Link href="/onboarding/connect-shopify?from=dashboard"><Icon name="store" size={20} />Connect your shop</Link></Button><SavedBriefs />
      </Stopped>
    );
    case "first-look": return (
      <Stopped icon="refresh" title="Your products are on their way" text="We’re reading your shop for the first time, and your products come first. You can watch it happen on Home.">
        <Button size="lg" asChild><Link href="/dashboard"><Icon name="house" size={20} />Watch it on Home</Link></Button>
      </Stopped>
    );
    case "not-read": return (
      <Stopped icon="package" title="We couldn’t read your products" text="Your shop is still connected. You can have just this part read again on Home.">
        <Button size="lg" asChild><Link href="/dashboard"><Icon name="house" size={20} />Go to Home</Link></Button><SavedBriefs />
      </Stopped>
    );
    default: return (
      <Stopped icon="refresh" title={`We couldn’t load your ${what}`} text="The problem is on our side. Your shop is still connected and nothing was lost.">
        <Button size="lg" isLoading={shop.store.isFetching} onClick={() => { void shop.store.refetch(); void shop.follow.refetch(); }}>{!shop.store.isFetching && <Icon name="refresh" size={20} />}Try again</Button><SavedBriefs />
      </Stopped>
    );
  }
}
