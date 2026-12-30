"use client";

import { Icon } from "@/components/ui/icon";
import type { useFreshProduct } from "@/hooks/useFreshProduct";
import { cn } from "@/lib/utils";

/** Whether what is on the page has been read from Shopify just now: shown while it is read, so nobody wonders whether a change was seen. `quiet`: only while it is read, or when it could not be, for a page that has its own button to check again. */
export function Freshness({ fresh, quiet }: { fresh: ReturnType<typeof useFreshProduct>; quiet?: boolean }) {
  if (quiet && !fresh.reading && !fresh.failed) return null;
  const [icon, colour, words] = fresh.reading ? ["refresh", "text-slate", "Looking for changes in Shopify"] as const : fresh.failed ? ["caution", "text-caution", "We couldn’t reach Shopify, so this is from earlier"] as const : fresh.read ? ["circle-check", "text-pass", "Up to date with Shopify"] as const : [null, "", ""] as const;
  return <div className="flex min-h-11 items-center gap-2 pb-1 type-bm text-slate" role="status">{icon && <><Icon name={icon} size={18} className={cn(colour, fresh.reading && "animate-spin motion-reduce:animate-none")} />{words}{!fresh.reading && <button type="button" onClick={fresh.again} className="ml-1 min-h-11 type-ll text-ink underline decoration-1 underline-offset-[3px]">{fresh.failed ? "Try again" : "Check again"}</button>}</>}</div>;
}
