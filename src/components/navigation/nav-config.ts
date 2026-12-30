import type { IconName } from "@/components/ui/icon";

export interface Place {
  label: string;
  /** Under the drawing, where there is little room. */
  short: string;
  href: string;
  icon: IconName;
  /** Only there when this deployment offers checks against Meta's rules. */
  meta?: true;
}

/** The places of the app, in the order of the work (Claude Design, file 00). Settings, credits and the account stand apart. */
const PLACES: Place[] = [
  { label: "Home", short: "Home", href: "/dashboard", icon: "house" },
  { label: "Products", short: "Products", href: "/products", icon: "package" },
  { label: "Meta rules", short: "Rules", href: "/meta-rules", icon: "shield", meta: true },
  { label: "Brief Studio", short: "Studio", href: "/campaigns", icon: "pen-line" },
  { label: "Saved briefs", short: "Saved", href: "/briefs", icon: "files" },
];

export const placesOf = (meta: boolean): Place[] => (meta ? PLACES : PLACES.filter((place) => !place.meta));

/** The studio: a new brief at /campaigns, and a saved one that is being worked on at /campaigns/[id]/studio. */
export const inStudio = (pathname: string | null) => pathname === "/campaigns" || /^\/campaigns\/[^/]+\/studio\/?$/.test(pathname ?? "");

/** A saved brief is read at /campaigns/[id], and belongs to Saved briefs. */
export function isHere(href: string, pathname: string | null): boolean {
  if (!pathname) return false;
  if (href === "/campaigns") return inStudio(pathname);
  if (href === "/briefs") return pathname.startsWith("/briefs") || (pathname.startsWith("/campaigns/") && !inStudio(pathname));
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Whether the side navigation stands open. A cookie, so that the first page from the server already stands right. */
export const NAV_COOKIE = "ot-nav";
