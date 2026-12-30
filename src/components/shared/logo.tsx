import { cn } from "@/lib/utils";

/**
 * The official Omnitarget files (architecture/brand-assets.md), never redrawn, recoloured or cropped: the colour version on light
 * grounds, the reversed one on ink. Smallest sizes: 120 px for the logo, 16 px for the mark.
 */
export interface LogoProps {
  className?: string;
  /** Width of the mark in pixels. */
  size?: number;
  on?: "light" | "dark";
}

export function Logo({ className, size = 32, on = "light" }: LogoProps) {
  // eslint-disable-next-line @next/next/no-img-element -- an SVG, nothing to optimise
  return <img src={`/brand/logo/omnitarget-mark-${on === "dark" ? "reversed" : "color"}.svg`} alt="" aria-hidden width={size} style={{ height: "auto" }} className={cn("shrink-0 select-none", className)} />;
}

export function Wordmark({ className, width = 148, on = "light" }: { className?: string; width?: number; on?: "light" | "dark" }) {
  // eslint-disable-next-line @next/next/no-img-element -- an SVG, nothing to optimise
  return <img src={`/brand/logo/omnitarget-logo-horizontal-${on === "dark" ? "reversed" : "color"}.svg`} alt="Omni Target" width={width} style={{ height: "auto" }} className={cn("shrink-0 select-none", className)} />;
}
