import { cn } from "@/lib/utils";

/** One square for each brief. */
export function Squares({ count, columns, size, colour = "bg-lagoon-600", className }: { count: number; columns: number; size: number; colour?: string; className?: string }) {
  return (
    <div role="img" aria-label={`${count} ${count === 1 ? "credit" : "credits"}`} style={{ gridTemplateColumns: `repeat(${Math.min(columns, count)}, ${size}px)`, gap: Math.max(4, Math.round(size / 4.3)) }} className={cn("grid w-max", className)}>
      {Array.from({ length: count }, (_, i) => <span key={i} style={{ width: size, height: size, borderRadius: Math.max(3, Math.round(size / 4)) }} className={colour} />)}
    </div>
  );
}
