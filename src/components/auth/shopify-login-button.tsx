"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import { Input } from "@/components/ui/input";
import { linkClass } from "@/components/ui/page-parts";
import { validateShopifyInput } from "@/lib/domain-validation";
import { cn } from "@/lib/utils";
import { findShop } from "./find-shop";

const LAST_SHOP = "omni_last_shopify_store";

/** In through Shopify. The shop's address is asked for once and remembered on this device. */
export function ShopifyLoginButton({ plan, mode = "login" }: { plan?: string | null; mode?: "login" | "signup" }) {
  const [asking, setAsking] = React.useState(false);
  const [address, setAddress] = React.useState("");
  const [known, setKnown] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    try {
      const checked = validateShopifyInput(localStorage.getItem(LAST_SHOP) ?? "");
      if (checked.isValid) setKnown(checked.normalized);
      else localStorage.removeItem(LAST_SHOP);
    } catch { /* private browsing: the address is asked for again */ }
  }, []);

  const go = async (typed: string) => {
    setBusy(true); setError(null);
    const found = await findShop(typed);
    if ("error" in found) { setError(found.error); setAsking(true); setAddress(typed); setBusy(false); return; }
    try { localStorage.setItem(LAST_SHOP, found.shop); } catch { /* it is asked for again next time */ }
    window.location.href = `/api/auth/shopify/connect?shop=${encodeURIComponent(found.shop)}&from=${mode}${plan ? `&plan=${encodeURIComponent(plan)}` : ""}`;
  };

  if (!asking) return (
    <div className="flex flex-col gap-1">
      <Button size="lg" className="w-full" isLoading={busy} onClick={() => (known ? go(known) : setAsking(true))}>
        {!busy && <Icon name="store" size={20} />}{busy ? "Going to Shopify…" : known ? `Continue as ${known.replace(/\.myshopify\.com$/i, "")}` : "Continue with Shopify"}
      </Button>
      {known && !busy && <button type="button" onClick={() => setAsking(true)} className={cn(linkClass, "self-center type-tm text-slate")}>Use a different shop</button>}
    </div>
  );

  return (
    <form onSubmit={(event) => { event.preventDefault(); void go(address); }} className="flex flex-col gap-4 rounded-3xl bg-mist p-5">
      <Field label="Shop address" htmlFor="shop-address" hint="Accepted formats: yourstore.com or store.myshopify.com" error={error ?? undefined}>
        <Input id="shop-address" name="shop" autoFocus autoComplete="url" autoCapitalize="none" spellCheck={false} inputMode="url" disabled={busy} invalid={Boolean(error)} value={address} onChange={(event) => { setAddress(event.target.value); setError(null); }} />
      </Field>
      <Button type="submit" size="lg" className="w-full" isLoading={busy}>{!busy && <Icon name="store" size={20} />}{busy ? "Verifying your store…" : "Continue with Shopify"}</Button>
    </form>
  );
}
