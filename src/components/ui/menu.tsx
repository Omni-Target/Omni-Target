"use client";

import * as React from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";

/**
 * A small menu: opens with a press, moves with the arrow keys, Home and End, and closes with Escape, Tab, a choice or a press beside it.
 * Focus goes to the chosen item, or the first, and returns to the button (WAI-ARIA menu button).
 */
const MenuContext = React.createContext<{ close: () => void }>({ close: () => {} });

export interface DropdownMenuProps {
  trigger: React.ReactNode;
  /** The button's name, when what it shows does not say it. */
  label?: string;
  align?: "start" | "end";
  side?: "top" | "bottom";
  /** The button takes the full width it stands in. */
  block?: boolean;
  /** The button is round at its ends, and so is its focus ring. */
  pill?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function DropdownMenu({ trigger, label, align = "end", side = "bottom", block, pill, className, children }: DropdownMenuProps) {
  const [open, setOpen] = React.useState(false);
  const root = React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null);
  const menu = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const items = () => Array.from(menu.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([aria-disabled="true"])') ?? []);
  const close = React.useCallback((back = true) => { setOpen(false); if (back) button.current?.focus(); }, []);

  React.useEffect(() => {
    if (!open) return;
    (items().find((item) => item.getAttribute("aria-checked") === "true") ?? items()[0])?.focus();
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) close(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, close]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (at + 1) % list.length, ArrowUp: (at - 1 + list.length) % list.length, Home: 0, End: list.length - 1 }[event.key];
    if (to !== undefined) { event.preventDefault(); list[to]?.focus(); }
    else if (event.key === "Escape") { event.stopPropagation(); close(); }
    else if (event.key === "Tab") setOpen(false);
  };

  return (
    <div ref={root} className={cn("relative", block ? "flex w-full" : "inline-flex")}>
      <button ref={button} type="button" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label} onClick={() => (open ? close() : setOpen(true))}
        onKeyDown={(e) => { if (e.key === "ArrowDown" && !open) { e.preventDefault(); setOpen(true); } }} className={cn(pill ? "rounded-full" : "rounded-lg", block ? "flex w-full" : "inline-flex")}>
        {trigger}
      </button>
      {open && (
        <div ref={menu} id={id} role="menu" aria-label={label} onKeyDown={onKeyDown}
          className={cn("absolute z-50 min-w-48 animate-fade-in rounded-2xl bg-white p-2 text-ink shadow-high [animation-duration:.15s]", side === "bottom" ? "top-full mt-2" : "bottom-full mb-2", align === "end" ? "right-0" : "left-0", className)}>
          <MenuContext.Provider value={{ close }}>{children}</MenuContext.Provider>
        </div>
      )}
    </div>
  );
}

export interface DropdownMenuItemProps {
  icon?: React.ReactNode;
  destructive?: boolean;
  onSelect?: () => void;
  /** Leads to a page instead of doing something here. */
  href?: string;
  className?: string;
  children?: React.ReactNode;
}

export function DropdownMenuItem({ icon, destructive, onSelect, href, className, children }: DropdownMenuItemProps) {
  const { close } = React.useContext(MenuContext);
  const look = cn("flex h-11 w-full items-center gap-3 rounded-md px-3 text-left type-ll transition-colors hover:bg-fog focus-visible:bg-fog focus-visible:outline-1 focus-visible:-outline-offset-1 [&_svg]:shrink-0", destructive ? "text-stop" : "text-ink [&_svg]:text-slate", className);
  if (href) return <Link href={href} role="menuitem" tabIndex={-1} onClick={() => close()} className={look}>{icon}{children}</Link>;
  return <button type="button" role="menuitem" tabIndex={-1} onClick={() => { close(); onSelect?.(); }} className={look}>{icon}{children}</button>;
}

/** One of several, of which exactly one is chosen. */
export function DropdownMenuChoice({ checked, onSelect, children }: { checked: boolean; onSelect: () => void; children: React.ReactNode }) {
  const { close } = React.useContext(MenuContext);
  return (
    <button type="button" role="menuitemradio" aria-checked={checked} tabIndex={-1} onClick={() => { close(); if (!checked) onSelect(); }}
      className={cn("flex h-11 w-full items-center gap-3 rounded-md px-3 text-left type-ll whitespace-nowrap text-ink transition-colors hover:bg-fog focus-visible:bg-fog focus-visible:outline-1 focus-visible:-outline-offset-1", checked && "bg-mist")}>
      <span className="flex-1">{children}</span><span className="flex size-5 items-center justify-center">{checked && <Icon name="check" size={18} />}</span>
    </button>
  );
}

export function DropdownMenuLabel({ children }: { children: React.ReactNode }) {
  return <div className="px-3 py-1.5 type-ts text-slate">{children}</div>;
}

export function DropdownMenuSeparator() {
  return <div role="separator" className="mx-1 my-1.5 h-px bg-hair" />;
}
