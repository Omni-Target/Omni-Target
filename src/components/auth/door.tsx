import * as React from "react";
import Link from "next/link";
import { Wordmark } from "@/components/shared/logo";
import { linkClass } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";

/**
 * The way in: words on the left, a shop's shelf on the right (Claude Design, file 06, A01 to A07, A40 and A50). The shelf uses the
 * design's own drawn products, because the photographs in the drawings are not ours to publish yet (architecture/brand-assets.md).
 */
export function Door({ title, lead, notice, children }: { title: string; lead?: string; notice?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white lg:flex-row">
      <Shelf className="hidden md:flex lg:hidden" />
      <main className="mx-auto flex w-full max-w-[31.25rem] flex-col gap-4.5 px-5 py-6 md:px-0 md:py-10 lg:mx-0 lg:min-h-dvh lg:w-[44%] lg:max-w-[40rem] lg:px-[clamp(2.5rem,6.7vw,6rem)] lg:py-12">
        <Wordmark className="w-[130px] lg:w-[148px]" />
        <Shelf small className="md:hidden" />
        <div className="flex flex-1 flex-col justify-center gap-5 lg:py-10">
          {notice}
          <div className="flex flex-col gap-1.5 pb-1.5">
            <h1 className="type-dl max-md:text-[1.75rem] max-md:leading-[2.125rem] md:text-[2.25rem] md:leading-[2.625rem]">{title}</h1>
            {lead && <p className="type-bl text-slate">{lead}</p>}
          </div>
          {children}
        </div>
        <p className="type-bs text-slate">We only read your shop, and never change anything in it.</p>
      </main>
      <Shelf className="hidden flex-1 lg:flex" />
    </div>
  );
}

/** "New here? Sign up" */
export function Swap({ ask, href, children }: { ask: string; href: string; children: React.ReactNode }) {
  return <p className="flex flex-wrap items-center justify-center gap-x-1.5 type-bm text-slate">{ask}<Link href={href} className={cn(linkClass, "type-tm")}>{children}</Link></p>;
}

export function OrWithEmail() {
  return <div className="flex items-center gap-3.5 type-bs text-slate"><span className="h-px flex-1 bg-hair" />or with your email<span className="h-px flex-1 bg-hair" /></div>;
}

const GOODS = [
  { height: 268, ground: "bg-orange", art: <><rect x="14" y="10" width="20" height="6" rx="2" fill="#525665" /><rect x="11" y="17" width="26" height="22" rx="5" fill="#B3DCDE" /><rect x="15" y="24" width="18" height="8" rx="1.5" fill="#FFFFFF" /></> },
  { height: 210, ground: "bg-lagoon-600", art: <><path d="M17 18v-3a7 7 0 0 1 14 0v3" fill="none" stroke="#525665" strokeWidth="2.5" /><path d="M11 17h26l2 22H9z" fill="#FFE4CF" /><circle cx="24" cy="28" r="5" fill="#E05A00" /></> },
  { height: 120, ground: "bg-lagoon-600", art: <><path d="M10 14h22v18a6 6 0 0 1-6 6H16a6 6 0 0 1-6-6z" fill="#525665" /><path d="M32 18h3a4 4 0 0 1 4 4v3a4 4 0 0 1-4 4h-3" fill="none" stroke="#525665" strokeWidth="3" /><path d="M10 14h22v5H10z" fill="#6C707E" /></> },
];

function Shelf({ small, className }: { small?: boolean; className?: string }) {
  const scale = small ? 0.42 / 1.25 : 1;
  return (
    <div className={cn("relative flex-col justify-between gap-10 overflow-hidden bg-orange-50", small ? "flex h-[220px] justify-end rounded-3xl" : "px-14 pt-12 lg:pt-16", className)}>
      {!small && (
        <div className="flex max-w-[43rem] flex-col gap-3">
          <p className="type-dl lg:text-[2.75rem] lg:leading-[3.125rem]">See which product brings new people in.</p>
          <p className="max-w-[26.25rem] type-bl">Then we’ll write an ad for it, using the facts in your own shop.</p>
        </div>
      )}
      <div aria-hidden="true" className={cn("flex items-end justify-center", small ? "gap-3.5" : "gap-5.5")}>
        {GOODS.map((good, i) => (
          <div key={i} className="flex flex-col items-center" style={{ width: small ? 88 : 124 }}>
            <svg viewBox="4 4 40 36" width={small ? 76 : 112} height={small ? 68 : 101} className="block">{good.art}</svg>
            <div className={cn("w-full rounded-t-[4px]", good.ground)} style={{ height: Math.round(good.height * scale) }} />
          </div>
        ))}
      </div>
    </div>
  );
}
