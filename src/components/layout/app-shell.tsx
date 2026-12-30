"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { PhoneNav, PhoneTopBar } from "@/components/navigation/phone-bars";
import { SideNav } from "@/components/navigation/side-nav";
import { QueryProvider } from "@/components/providers/query-provider";
import { ReadingLine } from "@/components/shop-reading/reading-line";
import { TourProvider, useTourStart } from "@/components/tour/tour";
import { ToastProvider } from "@/components/ui/toast";

/** The frame round every signed-in page: the side navigation, the phone's bars, the line about the shop's reading, and the tours. */
export function AppShell({ userId, navOpen, children }: { userId: string; navOpen: boolean; children: React.ReactNode }) {
  return (
    <QueryProvider>
      <ToastProvider>
        <TourProvider userId={userId}>
          <Frame userId={userId} navOpen={navOpen}>{children}</Frame>
        </TourProvider>
      </ToastProvider>
    </QueryProvider>
  );
}

function Frame({ userId, navOpen, children }: { userId: string; navOpen: boolean; children: React.ReactNode }) {
  const onTour = useTourStart();
  const pathname = usePathname();
  return (
    <div className="flex min-h-dvh w-full bg-white">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-200 focus:rounded-full focus:bg-ink focus:px-5 focus:py-3 focus:type-ll focus:text-white">Go to the page itself</a>
      <SideNav startOpen={navOpen} onTour={onTour} />
      <div className="flex min-w-0 flex-1 flex-col">
        <PhoneTopBar onTour={onTour} />
        <main id="main" tabIndex={-1} className="flex min-w-0 flex-1 flex-col pb-[calc(4.75rem+env(safe-area-inset-bottom))] outline-none md:pb-0">
          <ReadingLine userId={userId} onHome={pathname === "/dashboard"} />
          {children}
        </main>
      </div>
      <PhoneNav />
    </div>
  );
}
