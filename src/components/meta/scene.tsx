import { ProductPicture } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";
import { Gate, type GateState } from "./gate";

/** Every measure follows the scene's own width: 440 units across, as it was drawn (Claude Design, file 04). */
const u = (units: number) => `${(units / 4.4).toFixed(3)}cqw`;

const GROUND: Record<GateState, { ground: string; arch: string; block: string }> = {
  open: { ground: "bg-orange-50", arch: "bg-orange-100", block: "bg-orange" }, conditions: { ground: "bg-orange-50", arch: "bg-orange-100", block: "bg-orange" },
  question: { ground: "bg-caution-soft", arch: "bg-[#fcefc0]", block: "bg-orange" }, closed: { ground: "bg-mist", arch: "bg-white", block: "bg-rest" },
  unavailable: { ground: "bg-lagoon-50", arch: "bg-lagoon-100", block: "bg-lagoon-600" }, unchecked: { ground: "bg-lagoon-50", arch: "bg-lagoon-100", block: "bg-lagoon-600" },
};

/** One product in front of Meta's barrier. The words beside it say the same. */
export function GateScene({ state, name, picture, className, working }: { state: GateState; name: string; picture?: string | null; className?: string; working?: boolean }) {
  const { ground, arch, block } = GROUND[state];
  return (
    <div className={cn("@container relative shrink-0 overflow-hidden rounded-[1.75rem]", ground, className)}>
      <div aria-hidden="true" className={cn("absolute rounded-t-full", arch)} style={{ left: u(8), bottom: u(74), width: u(190), height: `min(${u(351)}, calc(62% - ${u(20)}))` }} />
      <div className="absolute flex flex-col items-center" style={{ left: u(34), bottom: u(74), width: u(138) }}>
        <ProductPicture src={picture} size={320} fluid className="aspect-square w-[92%] rounded-b-none rounded-t-xl bg-white object-cover" />
        <span aria-hidden="true" className={cn("w-full rounded-t-[4px]", block)} style={{ height: u(60) }} />
      </div>
      <div className="absolute" style={{ left: u(190), bottom: u(76), width: u(226) }}><Gate state={state} className={cn("w-full", working && "animate-pulse motion-reduce:animate-none")} /></div>
      <div className="absolute inset-x-0 bottom-0 flex items-center border-t-[3px] border-ink bg-white" style={{ height: u(74), paddingInline: u(34) }}>
        <p className="line-clamp-2 type-tm @lg:type-tl">{name}</p>
      </div>
    </div>
  );
}
