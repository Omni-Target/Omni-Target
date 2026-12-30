import { Hung } from "@/components/products/gallery";
import { cn } from "@/lib/utils";
import { type GateState, Shield } from "./shield";

const GROUND: Record<GateState, string> = { open: "bg-pass-soft", conditions: "bg-caution-soft", question: "bg-lagoon-50", closed: "bg-stop-soft", unchecked: "bg-mist", unavailable: "bg-mist" };

/** The product that is checked, and on it the shield with the answer. Everything is as large as the room allows. The words beside it say the same. */
export function CheckedProduct({ state, name, picture, className, working }: { state: GateState; name: string; picture?: string | null; className?: string; working?: boolean }) {
  return (
    <div className={cn("relative isolate shrink-0 overflow-hidden rounded-[1.75rem] [container-type:size]", GROUND[state], className)}>
      <div className="relative flex h-full flex-col items-center justify-center gap-[7cqmin] px-6 [--h:58cqh] [--w:60cqw]">
        <div className="relative">
          <Hung src={picture || null} size={480} eager className="shadow-high" />
          <span className={cn("absolute -bottom-[5cqmin] -right-[7cqmin] flex size-[clamp(4rem,24cqmin,9rem)] items-center justify-center rounded-full bg-white shadow-high", working && "animate-pulse motion-reduce:animate-none")}><Shield state={state} className="size-[62%] [stroke-width:1.5]" /></span>
        </div>
        <p className="line-clamp-2 max-w-full text-center type-tl">{name}</p>
      </div>
    </div>
  );
}
