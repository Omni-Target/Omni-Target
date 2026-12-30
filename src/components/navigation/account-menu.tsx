"use client";

import * as React from "react";
import { useClerk } from "@clerk/nextjs";
import { DropdownMenu, DropdownMenuItem } from "@/components/ui/menu";
import { Icon } from "@/components/ui/icon";
import { ShopPicture } from "./shop-picture";
import { useAccount } from "./use-account";

/** The shop, its settings and credits, and the way out. `tour`: only where "Show me around" has no place of its own. */
export function AccountMenu({ variant, onTour }: { variant: "open" | "rail" | "phone" | "plain"; onTour?: () => void }) {
  const { signOut } = useClerk();
  const { name, detail, picture, hasStore } = useAccount();
  const label = `Account menu, ${name}`;
  const trigger = variant === "open"
    ? <span className="flex h-14 w-full items-center gap-3 rounded-lg px-2 text-left transition-colors hover:bg-ink-3">
        <ShopPicture src={picture} name={name} size={32} />
        <span className="flex min-w-0 flex-1 flex-col"><span className="truncate type-tm text-white">{name}</span>{hasStore && <span className="type-bs text-ink-muted">Your store</span>}</span>
        <Icon name="chevron-right" size={16} className="text-ink-muted" />
      </span>
    : <span className={variant === "rail" ? "flex h-13 w-16 items-center justify-center rounded-lg transition-colors hover:bg-ink-3" : "flex size-12 items-center justify-center rounded-full transition-colors hover:bg-fog"}><ShopPicture src={picture} name={name} size={variant === "rail" ? 34 : 32} /></span>;
  return (
    <DropdownMenu trigger={trigger} label={label} block={variant === "open"} side={variant === "phone" || variant === "plain" ? "bottom" : "top"} align={variant === "phone" || variant === "plain" ? "end" : "start"} className="w-66">
      <div className="flex items-center gap-3 px-3 pb-3 pt-2.5">
        <ShopPicture src={picture} name={name} size={40} />
        <div className="min-w-0"><p className="truncate type-tl">{name}</p><p className="truncate type-bs text-slate">{detail}</p></div>
      </div>
      <div className="mx-1 mb-1.5 h-px bg-hair" />
      {variant !== "plain" && <>
        <DropdownMenuItem href="/settings" icon={<Icon name="settings" size={18} />}>Settings</DropdownMenuItem>
        <DropdownMenuItem href="/pricing" icon={<Icon name="coins" size={18} />}>Credits</DropdownMenuItem>
        {onTour && <DropdownMenuItem onSelect={onTour} icon={<Icon name="compass" size={18} />}>Show me around</DropdownMenuItem>}
      </>}
      <DropdownMenuItem onSelect={() => signOut({ redirectUrl: "/login" })} icon={<Icon name="log-out" size={18} />}>Sign out</DropdownMenuItem>
    </DropdownMenu>
  );
}
