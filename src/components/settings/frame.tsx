"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { PageContainer } from "@/components/layout/page-container";
import { Icon, type IconName } from "@/components/ui/icon";
import { TextLink } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";

/** The parts of Settings, each with an address of its own (Claude Design, file 07). */
export const PARTS: Array<{ name: string; href: string; icon: IconName }> = [
  { name: "Shop", href: "/settings/shop", icon: "store" },
  { name: "Costs", href: "/settings/costs", icon: "coins" },
  { name: "Advertising limits", href: "/settings/limits", icon: "target" },
  { name: "Brand voice", href: "/settings/voice", icon: "pencil" },
  { name: "Customer data", href: "/settings/customer-data", icon: "shield" },
  { name: "Account", href: "/settings/account", icon: "user" },
];

export function SettingsFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(), first = pathname === "/settings";
  return (
    <PageContainer className="flex flex-col gap-6 @4xl/page:flex-row @4xl/page:items-start @4xl/page:gap-12 @wide/page:gap-16">
      <div className={cn("flex flex-col gap-4 @4xl/page:sticky @4xl/page:top-8 @4xl/page:w-52 @4xl/page:shrink-0 @4xl/page:gap-[1.125rem]", !first && "max-md:-mb-3")}>
        <h1 className={cn("type-title @4xl/page:px-3.5 @4xl/page:type-hl", !first && "max-md:sr-only")}>Settings</h1>
        {!first && <TextLink href="/settings" icon="arrow-left" className="w-max text-slate md:hidden">Settings</TextLink>}
        <nav aria-label="Settings" className="-mx-1 flex gap-2 overflow-x-auto p-1 max-md:hidden @4xl/page:mx-0 @4xl/page:flex-col @4xl/page:gap-0.5 @4xl/page:p-0">
          {PARTS.map((part) => {
            const here = pathname === part.href || (first && part.href === "/settings/shop");
            return (
              <Link key={part.href} href={part.href} aria-current={here ? "page" : undefined} className={cn("flex h-11 shrink-0 items-center gap-3 rounded-full border px-4 text-[0.9375rem] transition-colors @4xl/page:h-[2.875rem] @4xl/page:rounded-xl @4xl/page:border-0 @4xl/page:px-3.5", here ? "border-ink bg-ink font-semibold text-white @4xl/page:bg-fog @4xl/page:text-ink" : "border-hair font-medium text-slate hover:bg-mist hover:text-ink")}>
                <Icon name={part.icon} size={19} className="hidden @4xl/page:block" />{part.name}
              </Link>
            );
          })}
        </nav>
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </PageContainer>
  );
}
