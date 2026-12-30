"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { PhoneNav, PhoneTopBar } from "@/components/navigation/phone-bars";
import { SideNav } from "@/components/navigation/side-nav";
import { QueryProvider } from "@/components/providers/query-provider";
import { useSavedRun } from "@/components/studio/use-saved-run";
import { ReadingLine } from "@/components/shop-reading/reading-line";
import { TourProvider, useTourStart } from "@/components/tour/tour";
import { ToastProvider } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/** The frame round every signed-in page: the side navigation, the phone's bars, the line about the shop's reading, and the tours. `meta`: whether Meta checks are offered. */
export function AppShell({ userId, navOpen, meta, children }: { userId: string; navOpen: boolean; meta: boolean; children: React.ReactNode }) {
  return (
    <QueryProvider>
      <ToastProvider>
        <TourProvider userId={userId}>
          <Frame userId={userId} navOpen={navOpen} meta={meta}>{children}</Frame>
        </TourProvider>
      </ToastProvider>
    </QueryProvider>
  );
}

function Frame({ userId, navOpen, meta, children }: { userId: string; navOpen: boolean; meta: boolean; children: React.ReactNode }) {
  const onTour = useTourStart();
  const pathname = usePathname();
  useSavedRun();
  // Brief Studio fills the window: its middle scrolls, and nothing round it moves.
  const studio = /^\/campaigns(\/[^/]+\/studio)?\/?$/.test(pathname);
  return (
    <div className="flex min-h-dvh w-full bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-200 focus:rounded-full focus:bg-ink focus:px-5 focus:py-3 focus:type-ll focus:text-white">Go to the page itself</a>
      <SideNav startOpen={navOpen} meta={meta} onTour={onTour} />
      <div className={cn("flex min-w-0 flex-1 flex-col", studio && "desk:h-dvh")}>
        <PhoneTopBar onTour={onTour} />
        <main id="main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col pb-[calc(4.75rem+env(safe-area-inset-bottom))] outline-none md:pb-0">
          <ReadingLine userId={userId} onHome={pathname === "/dashboard"} />
          {children}
        </main>
      </div>
      <PhoneNav meta={meta} />
    </div>
  );
}
