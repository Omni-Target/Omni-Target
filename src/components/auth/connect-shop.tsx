"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useClerk, useUser } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Icon, type IconName } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { linkClass, Pane } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";
import { findShop } from "./find-shop";
import { OneThing, PlainPage } from "./one-thing";

const READS: Array<[IconName, string, string]> = [
  ["package", "Products", "Names, prices and stock, so your ads get the facts right."],
  ["repeat", "Orders", "What people buy first, and who comes back."],
  ["store", "Shop settings", "Country, currency and refund policy, so we can tell if you’re ready."],
];

/** Connecting a shop, and what to do when Shopify sent the merchant back without one (Claude Design, file 06, A10 to A12, A22 to A24, A51). */
export function ConnectShop() {
  const { user, isLoaded } = useUser();
  const { signOut } = useClerk();
  const router = useRouter();
  const search = useSearchParams();
  const from = search.get("from");
  const onPurpose = from === "dashboard" || from === "pricing";
  const connected = Boolean((user?.publicMetadata as { shopifyStoreUrl?: string } | undefined)?.shopifyStoreUrl);
  const finished = isLoaded && connected && !onPurpose;

  const [address, setAddress] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notFound, setNotFound] = React.useState(false);
  const [asking, setAsking] = React.useState(false);
  const cameBack = asking ? null : search.get("error");

  React.useEffect(() => { if (finished) router.replace("/dashboard"); }, [finished, router]);

  const connect = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true); setError(null); setNotFound(false);
    const found = await findShop(address);
    if ("error" in found) { setError(found.error); setNotFound(Boolean(found.notFound)); setBusy(false); return; }
    const plan = search.get("plan") || decodeURIComponent(document.cookie.match(/(?:^|;\s*)selected_plan=([^;]+)/)?.[1] ?? "");
    window.location.href = `/api/auth/shopify/connect?shop=${encodeURIComponent(found.shop)}${from ? `&from=${encodeURIComponent(from)}` : ""}${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`;
  };
  // A shop that is already connected is asked for by Omnitarget itself; a new one has to be typed again.
  const askAgain = connected ? <Button asChild><a href={`/api/auth/shopify/connect?from=${from ?? "dashboard"}`}><Icon name="store" size={18} />Ask Shopify again</a></Button> : <Button onClick={() => setAsking(true)}><Icon name="store" size={18} />Ask Shopify again</Button>;

  const account = (
    <p className="flex min-w-0 items-center gap-2 type-bm text-slate">
      {onPurpose && <Link href="/dashboard" className={cn(linkClass, "mr-2 type-tm")}><Icon name="arrow-left" size={17} />Back to Home</Link>}
      <span className="hidden truncate sm:inline">{user?.primaryEmailAddress?.emailAddress}</span>
      <button type="button" onClick={() => signOut({ redirectUrl: "/login" })} className={cn(linkClass, "type-tm")}>Sign out</button>
    </p>
  );

  if (finished) return (
    <PlainPage account={account}>
      <OneThing icon="circle-check" tone="pass" title="Your Shopify shop is already connected" actions={<Button asChild><Link href="/dashboard"><Icon name="house" size={18} />Go to Home</Link></Button>}>There is nothing left to do here.</OneThing>
    </PlainPage>
  );
  if (cameBack === "missing") return (
    <PlainPage account={account}>
      <OneThing role="alert" icon="key" title="Shopify didn’t give us permission" actions={<>{askAgain}<Button variant="secondary" onClick={() => setAsking(true)}>See what we read</Button></>}>Without it we can’t read your products and orders. You can give it now, or later from Settings.</OneThing>
    </PlainPage>
  );
  if (cameBack) return (
    <PlainPage account={account}>
      <OneThing role="alert" icon="plug" tone="caution" title="The connection didn’t work" actions={<Button onClick={() => setAsking(true)}><Icon name="refresh" size={18} />Try again</Button>}>{search.get("detail") || "Nothing in your shop was changed. Please try once more."}</OneThing>
    </PlainPage>
  );

  return (
    <PlainPage account={account}>
      <div className="mx-auto flex w-full max-w-[66rem] flex-col gap-8 px-5 pb-10 pt-4 md:max-lg:max-w-[35rem] lg:flex-row lg:gap-24 lg:pt-18">
        <form onSubmit={connect} className="flex min-w-0 flex-1 flex-col gap-5">
          <div className="flex flex-col gap-1.5 pb-1.5">
            <h1 className="type-dl max-md:text-[1.75rem] max-md:leading-[2.125rem] md:text-[2.25rem] md:leading-[2.625rem]">Connect your shop</h1>
            <p className="type-bl text-slate">You’ll go to Shopify to say yes, then come straight back here.</p>
          </div>
          <Field label="Shop address" htmlFor="shop-address" hint="Accepted formats: yourstore.com or store.myshopify.com" error={error ?? undefined}>
            <Input id="shop-address" name="shop" autoComplete="url" autoCapitalize="none" spellCheck={false} inputMode="url" value={address} disabled={busy} invalid={Boolean(error)} onChange={(event) => { setAddress(event.target.value); setError(null); setNotFound(false); }} />
          </Field>
          <Button type="submit" size="lg" className="w-full" isLoading={busy}>{!busy && <Icon name="plug" size={20} />}{busy ? "Verifying your store…" : "Connect store"}</Button>
          {notFound && <p className="type-bm text-slate">You’ll find it in Shopify under Settings, then Domains.</p>}
        </form>
        <Pane className="gap-2 self-start lg:w-[30rem] lg:shrink-0 lg:p-8">
          <h2 className="type-hm">What we read, and why</h2>
          <ul className="flex flex-col divide-y divide-hair">
            {READS.map(([icon, name, why]) => (
              <li key={name} className="flex items-start gap-4.5 py-4.5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-lagoon-100 text-lagoon-800"><Icon name={icon} size={22} /></span>
                <span className="flex flex-col gap-0.5"><span className="type-tl">{name}</span><span className="type-bl text-slate">{why}</span></span>
              </li>
            ))}
          </ul>
          <p className="flex items-center gap-3 border-t border-hair pt-4 type-tm"><Icon name="lock" size={20} />We only read your shop, and never change anything in it.</p>
        </Pane>
      </div>
    </PlainPage>
  );
}
