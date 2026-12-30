import * as React from "react";
import { Wordmark } from "@/components/shared/logo";
import { Icon, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/utils";

/** The bar over the pages between signing in and Home: the logo, and who is signed in. */
export function PlainPage({ account, children }: { account?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-white">
      <header className="flex min-h-18 flex-wrap items-center justify-between gap-x-6 gap-y-1 px-5 py-3 lg:min-h-22 lg:px-12"><Wordmark className="w-[130px] lg:w-[148px]" />{account}</header>
      <main className="flex flex-1 flex-col">{children}</main>
    </div>
  );
}

const GROUND = { mist: "bg-mist text-ink", lagoon: "bg-lagoon-100 text-lagoon-800", caution: "bg-caution-soft text-caution", pass: "bg-pass-soft text-pass" };

/** A page that says one thing and offers what can be done about it (Claude Design, file 06, A20 to A24). */
export function OneThing({ icon, tone = "mist", title, children, actions, role }: { icon: IconName; tone?: keyof typeof GROUND; title: string; children: React.ReactNode; actions?: React.ReactNode; role?: "status" | "alert" }) {
  return (
    <div role={role} className="mx-auto flex w-full max-w-[35rem] flex-col items-center gap-4 px-5 pb-16 pt-16 text-center lg:pt-40">
      <span className={cn("flex size-20 items-center justify-center rounded-[26px]", GROUND[tone])}><Icon name={icon} size={36} /></span>
      <h1 className="type-dl max-md:text-[1.75rem] max-md:leading-[2.125rem] md:text-[2.25rem] md:leading-[2.625rem]">{title}</h1>
      <p className="max-w-[28.75rem] type-bl text-slate">{children}</p>
      {actions && <div className="flex flex-wrap justify-center gap-2 pt-2">{actions}</div>}
    </div>
  );
}
