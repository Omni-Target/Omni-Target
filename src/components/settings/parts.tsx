"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { Pane } from "@/components/ui/page-parts";
import { dropDraft, keepDraft, readDraft } from "@/lib/drafts";
import { cn } from "@/lib/utils";

/** The pieces the parts of Settings share. */
export const PartTitle = ({ title, lead }: { title: string; lead?: string }) => (
  <div className="flex flex-col gap-1"><h2 className="type-dl max-md:text-[1.625rem] max-md:leading-8">{title}</h2>{lead && <p className="type-bl max-w-[42rem] text-pretty text-slate @wide/page:max-w-[52rem]">{lead}</p>}</div>
);

export const Lines = ({ children }: { children: React.ReactNode }) => <div className="flex flex-col divide-y divide-hair border-y border-hair">{children}</div>;
export const Line = ({ title, text, className, children }: { title: string; text?: React.ReactNode; className?: string; children?: React.ReactNode }) => (
  <div className={cn("flex flex-col gap-3 py-[1.125rem] sm:flex-row sm:items-center sm:justify-between sm:gap-5", className)}>
    <div className="flex min-w-0 flex-col gap-px"><h3 className="type-tl">{title}</h3>{text && <p className="type-bm max-w-[38rem] text-slate [overflow-wrap:anywhere]">{text}</p>}</div>{children && <div className="flex shrink-0 flex-wrap items-center gap-1.5">{children}</div>}
  </div>
);

/** A part with nothing in it, and why. */
export const Empty = ({ icon, title, text, children }: { icon: IconName; title: string; text: string; children?: React.ReactNode }) => (
  <Pane className="items-start gap-4 px-6 py-9 md:px-10 md:py-10">
    <span className="flex size-15 items-center justify-center rounded-[1.125rem] bg-white"><Icon name={icon} size={28} /></span>
    <div className="flex flex-col gap-1.5"><h3 className="type-hl">{title}</h3><p className="type-bl max-w-[34rem] text-slate">{text}</p></div>
    {children && <div className="flex flex-wrap gap-2.5 pt-1">{children}</div>}
  </Pane>
);

export const ConnectShop = ({ from = "dashboard" }: { from?: "dashboard" | "pricing" }) => <Button size="lg" asChild><Link href={`/onboarding/connect-shopify?from=${from}`}><Icon name="plug" size={20} />Connect a shop</Link></Button>;

/** What was saved could not be read, or there is no shop to save it for. The form stays away, so nobody saves an empty one over it. */
export function NotRead({ title, what, why }: { title: string; what: string; why: "failed" | "no-shop" }) {
  const router = useRouter(), [asking, start] = React.useTransition();
  return (
    <div className="flex flex-col gap-6"><PartTitle title={title} />
      {why === "no-shop" ? <Empty icon="store" title="No shop is connected" text={`Connect your Shopify shop first. We keep your ${what} with it.`}><ConnectShop /></Empty>
        : <Empty icon="refresh" title={`We couldn’t load your ${what}`} text="What you saved is safe. The problem is on our side."><Button size="lg" isLoading={asking} onClick={() => start(() => router.refresh())}>{!asking && <Icon name="refresh" size={20} />}Try again</Button></Empty>}
    </div>
  );
}

/** What a form holds before it is saved: it stays while the merchant looks at another part of Settings. */
export function useDraft<T>(key: string, saved: () => T) {
  const [value, setValue] = React.useState<T>(() => readDraft<T>(key) ?? saved());
  const put = (next: T) => { keepDraft(key, next); setValue(next); };
  const settle = (next: T) => { dropDraft(key); setValue(next); };
  return [value, put, settle] as const;
}
