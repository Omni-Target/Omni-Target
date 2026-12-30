import { type GateState, SHIELD, SHIELDS } from "@/lib/shield";
import { cn } from "@/lib/utils";

export type { GateState };

/** The answer to "do Meta's rules allow it?", at any size. The words beside it say the same, so it is decoration. */
export function Shield({ state, className }: { state: GateState; className?: string }) {
  const { line, colour, ground } = SHIELDS[state];
  return (
    <svg viewBox="0 0 24 24" fill="none" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" data-state={state} className={cn("block shrink-0", className)}>
      <path d={SHIELD} fill={ground} /><path d={line} stroke={colour} />
    </svg>
  );
}
