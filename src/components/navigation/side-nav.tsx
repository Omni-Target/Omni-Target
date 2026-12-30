"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useFocusTrap } from "@/components/ui/use-focus-trap";
import { Icon } from "@/components/ui/icon";
import { Logo, Wordmark } from "@/components/shared/logo";
import { cn } from "@/lib/utils";
import { AccountMenu } from "./account-menu";
import { inStudio, isHere, NAV_COOKIE, type Place, placesOf } from "./nav-config";
import { useAccount } from "./use-account";

const remember = (open: boolean) => { document.cookie = `${NAV_COOKIE}=${open ? "open" : "closed"}; Path=/; Max-Age=31536000; SameSite=Lax`; };

const hover = "transition-colors hover:bg-ink-3";
const quiet = "text-ink-muted hover:text-white";

/**
 * The side navigation (Claude Design, file 02): open on a wide screen, closed to a rail when the merchant wants the room, on a tablet,
 * and in the studio. From the rail it opens over the page where there is no room beside it.
 */
export function SideNav({ startOpen, meta, onTour }: { startOpen: boolean; meta: boolean; onTour: () => void }) {
  const pathname = usePathname();
  const studio = inStudio(pathname), places = placesOf(meta);
  const [open, setOpen] = React.useState(startOpen);
  const [over, setOver] = React.useState(false);
  const panel = React.useRef<HTMLDivElement>(null);
  const root = React.useRef<HTMLDivElement>(null);
  useFocusTrap(over, panel);

  // Going somewhere closes the panel that stood over the page.
  const [at, setAt] = React.useState(pathname);
  if (at !== pathname) { setAt(pathname); setOver(false); }

  React.useEffect(() => {
    if (!over) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setOver(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [over]);

  const toggle = (to: boolean) => {
    if (to && (studio || !window.matchMedia("(min-width: 80rem)").matches)) { setOver(true); return; }
    setOpen(to);
    remember(to);
    // The button that was pressed is gone; its counterpart takes the focus.
    requestAnimationFrame(() => root.current?.querySelector<HTMLElement>(`[data-nav="${to ? "open" : "rail"}"] [data-nav-toggle]`)?.focus());
  };

  const wide = open && !studio;
  return (
    <div ref={root} className="contents">
      <Rail className={wide ? "hidden md:flex xl:hidden" : "hidden md:flex"} places={places} pathname={pathname} onOpen={() => toggle(true)} onTour={onTour} />
      {wide && <Open className="sticky top-0 hidden h-dvh xl:flex" places={places} pathname={pathname} onClose={() => toggle(false)} onTour={onTour} />}
      {over && (
        <div className="fixed inset-0 z-90 hidden md:block">
          <div className="absolute inset-0 animate-fade-in bg-ink/45 [animation-duration:.2s]" onClick={() => setOver(false)} />
          <div ref={panel} role="dialog" aria-modal="true" aria-label="Navigation" tabIndex={-1} className="relative h-full w-59 shadow-high outline-none">
            <Open className="flex h-full" places={places} pathname={pathname} onClose={() => setOver(false)} onTour={() => { setOver(false); onTour(); }} />
          </div>
        </div>
      )}
    </div>
  );
}

function Open({ className, places, pathname, onClose, onTour }: { className: string; places: Place[]; pathname: string | null; onClose: () => void; onTour: () => void }) {
  const { credits } = useAccount();
  const row = "flex h-11 items-center gap-3.5 rounded-lg px-3 text-[0.9375rem]";
  const settings = isHere("/settings", pathname);
  return (
    <nav data-nav="open" aria-label="Omnitarget" className={cn("w-59 shrink-0 flex-col justify-between overflow-y-auto bg-ink px-3 pb-3.5 pt-5", className)}>
      <div className="flex flex-col gap-1">
        <div className="mb-5.5 flex items-center justify-between pl-2.5">
          <Link href="/dashboard" aria-label="Omnitarget, Home" className="rounded-md"><Wordmark on="dark" width={138} /></Link>
          <button type="button" data-nav-toggle aria-label="Close the navigation" aria-expanded="true" onClick={onClose} className={cn("flex size-11 items-center justify-center rounded-lg text-ink-muted", hover)}><Icon name="panel" size={20} /></button>
        </div>
        {places.map((place) => {
          const here = isHere(place.href, pathname);
          return (
            <Link key={place.href} href={place.href} aria-current={here ? "page" : undefined} className={cn("relative flex h-12 items-center gap-3.5 rounded-lg px-3 text-[0.9375rem]", here ? "bg-ink-3 font-semibold text-white" : `font-medium ${quiet} ${hover}`)}>
              <Icon name={place.icon} size={20} />{place.label}
              {here && <span aria-hidden="true" className="absolute bottom-[5px] left-3 h-1 w-5 rounded-[2px] bg-orange" />}
            </Link>
          );
        })}
      </div>
      <div className="flex flex-col gap-0.5 pt-6">
        <button type="button" data-tour="help" onClick={onTour} className={cn(row, "font-medium", quiet, hover)}><Icon name="compass" size={20} />Show me around</button>
        <Link href="/pricing" aria-current={isHere("/pricing", pathname) ? "page" : undefined} aria-label={credits ? `${credits}. Add credits` : "Credits"} className={cn(row, "font-medium text-white", hover, isHere("/pricing", pathname) && "bg-ink-3")}>
          <Icon name="coins" size={20} className="text-ink-muted" /><span className="flex-1">{credits ?? "Credits"}</span><span className="type-ls text-ink-muted">Add</span>
        </Link>
        <Link href="/settings" aria-current={settings ? "page" : undefined} className={cn(row, "font-medium", hover, settings ? "bg-ink-3 text-white" : quiet)}><Icon name="settings" size={20} />Settings</Link>
        <div className="mt-2"><AccountMenu variant="open" /></div>
      </div>
    </nav>
  );
}

function Rail({ className, places, pathname, onOpen, onTour }: { className: string; places: Place[]; pathname: string | null; onOpen: () => void; onTour: () => void }) {
  const { credits, creditCount } = useAccount();
  const settings = isHere("/settings", pathname);
  return (
    <nav data-nav="rail" aria-label="Omnitarget" className={cn("sticky top-0 h-dvh w-20 shrink-0 flex-col items-center justify-between overflow-y-auto bg-ink px-2 pb-3 pt-4.5", className)}>
      <div className="flex flex-col items-center gap-1.5">
        <Link href="/dashboard" aria-label="Omnitarget, Home" className="flex size-12 items-center justify-center rounded-xl bg-white"><Logo size={32} /></Link>
        <button type="button" data-nav-toggle aria-label="Open the navigation" aria-expanded="false" onClick={onOpen} className={cn("mb-1 flex h-11 w-16 items-center justify-center rounded-lg text-ink-muted", hover)}><Icon name="panel" size={20} /></button>
        {places.map((place) => {
          const here = isHere(place.href, pathname);
          return (
            <Link key={place.href} href={place.href} aria-current={here ? "page" : undefined} aria-label={place.label} className={cn("relative flex h-15 w-16 flex-col items-center justify-center gap-1 rounded-lg text-xs leading-[0.9375rem]", here ? "bg-ink-3 font-semibold text-white" : `font-medium ${quiet} ${hover}`)}>
              <Icon name={place.icon} size={21} />{place.short}
              {here && <span aria-hidden="true" className="absolute bottom-0 left-5.5 h-1 w-5 rounded-t-[3px] bg-orange" />}
            </Link>
          );
        })}
      </div>
      <div className="flex flex-col items-center gap-0.5 pt-6">
        <button type="button" data-tour="help" aria-label="Show me around" onClick={onTour} className={cn("flex h-11 w-16 items-center justify-center rounded-lg", quiet, hover)}><Icon name="compass" size={21} /></button>
        <Link href="/pricing" aria-label={credits ? `${credits}. Add credits` : "Credits"} aria-current={isHere("/pricing", pathname) ? "page" : undefined} className={cn("flex h-14 w-16 flex-col items-center justify-center gap-[3px] rounded-lg", hover, isHere("/pricing", pathname) && "bg-ink-3")}>
          <Icon name="coins" size={20} className="text-ink-muted" />{creditCount && <span className="type-ls text-white">{creditCount}</span>}
        </Link>
        <Link href="/settings" aria-label="Settings" aria-current={settings ? "page" : undefined} className={cn("flex h-12 w-16 items-center justify-center rounded-lg", hover, settings ? "bg-ink-3 text-white" : quiet)}><Icon name="settings" size={20} /></Link>
        <AccountMenu variant="rail" />
      </div>
    </nav>
  );
}
