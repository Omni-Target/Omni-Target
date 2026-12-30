import type { IconName } from "@/components/ui/icon";

export interface Place {
  label: string;
  /** Under the drawing, where there is little room. */
  short: string;
  href: string;
  icon: IconName;
}

/** The places of the app, in the order of the work (Claude Design, file 00). Settings, credits and the account stand apart. */
export const PLACES: Place[] = [
  { label: "Home", short: "Home", href: "/dashboard", icon: "house" },
  { label: "Products", short: "Products", href: "/products", icon: "package" },
  { label: "Brief Studio", short: "Studio", href: "/campaigns", icon: "pen-line" },
  { label: "Saved briefs", short: "Saved", href: "/briefs", icon: "files" },
];

/** A saved brief lives at /campaigns/[id], and belongs to Saved briefs; the studio itself is /campaigns. */
export function isHere(href: string, pathname: string | null): boolean {
  if (!pathname) return false;
  if (href === "/campaigns") return pathname === "/campaigns";
  if (href === "/briefs") return pathname.startsWith("/briefs") || pathname.startsWith("/campaigns/");
  return pathname === href || pathname.startsWith(`${href}/`);
}

export const inStudio = (pathname: string | null) => pathname === "/campaigns";

/** Whether the side navigation stands open. A cookie, so that the first page from the server already stands right. */
export const NAV_COOKIE = "ot-nav";
