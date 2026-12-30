"use client";

import { useEffect } from "react";
import { useUser } from "@clerk/nextjs";
import { useCredits } from "@/hooks/useCredits";
import { normalizeStoreLogoUrl } from "@/lib/store-logo-url";

/** Accounts whose logo was asked for since the page was loaded: the navigation shows the account in several places at once. */
const asked = new Set<string>();

/** Who is signed in, for the navigation: the shop's name and picture, and the credits. */
export function useAccount() {
  const { user } = useUser();
  const metadata = (user?.publicMetadata || {}) as { storeName?: string; storeLogoUrl?: string; shopifyStoreUrl?: string };
  const logo = normalizeStoreLogoUrl(metadata.storeLogoUrl);

  // Asks once for the shop's logo, for shops connected before it was looked up.
  useEffect(() => {
    if (!user?.id || logo || asked.has(user.id)) return;
    const key = `store-logo-sync-v2:${user.id}`;
    if (sessionStorage.getItem(key)) return;
    asked.add(user.id);
    fetch("/api/user/sync-store-logo", { method: "POST" })
      .then((response) => { if (!response.ok) throw new Error("Logo sync failed"); return response.json() as Promise<{ logoUrl: string | null }>; })
      .then(({ logoUrl }) => { sessionStorage.setItem(key, "done"); if (logoUrl) return user.reload(); })
      .catch(() => { /* asked again when the page is next loaded */ });
  }, [user, logo]);

  const email = user?.primaryEmailAddress?.emailAddress ?? "";
  const { credits, isUnlimited } = useCredits();
  return {
    userId: user?.id ?? null,
    name: metadata.storeName || user?.fullName || email.split("@")[0] || "Your account",
    detail: metadata.shopifyStoreUrl?.replace(/^https?:\/\//, "") || email,
    hasStore: Boolean(metadata.shopifyStoreUrl),
    picture: logo || (user?.hasImage ? user.imageUrl : null),
    /** Null: not known. Never shown as zero. */
    credits: isUnlimited ? "Unlimited" : credits === null ? null : `${credits} ${credits === 1 ? "credit" : "credits"}`,
    creditCount: isUnlimited ? "∞" : credits === null ? null : String(credits),
    isUnlimited,
  };
}
