"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "@/components/ui/icon";
import { Logo } from "@/components/shared/logo";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";
import { isHere, placesOf } from "./nav-config";
import { useAccount } from "./use-account";

/** On a phone: the places at the thumb, everything else behind one button at the top (Claude Design, file 02). */
export function PhoneTopBar({ onTour }: { onTour: () => void }) {
  const { credits } = useAccount();
  return (
    <header className="sticky top-0 z-40 flex h-15 shrink-0 items-center justify-between bg-white pl-4 pr-2.5 md:hidden">
      <Link href="/dashboard" aria-label="Omnitarget, Home" className="flex size-11 items-center rounded-md"><Logo size={30} /></Link>
      <div className="flex items-center">
        <Link href="/pricing" aria-label={credits ? `${credits}. Add credits` : "Credits"} className="flex h-11 items-center gap-2 rounded-full px-3 type-ll"><Icon name="coins" size={18} />{credits ?? "Credits"}</Link>
        <AccountMenu variant="phone" onTour={onTour} />
      </div>
    </header>
  );
}

export function PhoneNav({ meta }: { meta: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Omnitarget" className="fixed inset-x-0 bottom-0 z-40 flex bg-ink px-1.5 pb-[env(safe-area-inset-bottom)] md:hidden">
      {placesOf(meta).map((place) => {
        const here = isHere(place.href, pathname);
        return (
          <Link key={place.href} href={place.href} aria-current={here ? "page" : undefined} aria-label={place.label} className={cn("relative flex h-19 flex-1 flex-col items-center justify-center gap-[5px] text-xs font-semibold leading-[0.9375rem] focus-visible:-outline-offset-4", here ? "text-white" : "text-ink-muted")}>
            {here && <span aria-hidden="true" className="absolute left-1/2 top-0 h-1 w-7 -translate-x-1/2 rounded-b-[3px] bg-orange" />}
            <Icon name={place.icon} size={22} />{place.short}
          </Link>
        );
      })}
    </nav>
  );
}
