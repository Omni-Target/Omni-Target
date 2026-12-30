import { cn } from "@/lib/utils";

const initials = (name: string) => name.split(/[\s&-]+/).filter(Boolean).slice(0, 2).map((word) => word[0]!.toUpperCase()).join("") || "?";

/** The shop's own picture in a circle, or its initials on orange. */
export function ShopPicture({ src, name, size = 36, className }: { src?: string | null; name: string; size?: number; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- the shop's own logo, from its own address
  if (src) return <img src={src} alt="" width={size} height={size} style={{ width: size, height: size }} className={cn("shrink-0 rounded-full bg-white object-cover", className)} />;
  return <span aria-hidden="true" style={{ width: size, height: size }} className={cn("flex shrink-0 items-center justify-center rounded-full bg-orange type-ls text-ink", className)}>{initials(name)}</span>;
}
