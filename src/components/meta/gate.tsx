import { cn } from "@/lib/utils";

/** The barrier, drawn large (Claude Design, file 04). It stands beside words that say the same, so it is decoration. */
export type GateState = "open" | "conditions" | "question" | "closed" | "unchecked" | "unavailable";

const INK = "#080A12", NOTE = "#FFF6D9";
const Arm = ({ x, y }: { x: number; y: number }) => <><path d={`M46 96L${x} ${y}`} stroke={INK} strokeWidth="15" strokeLinecap="round" /><path d={`M46 96L${x} ${y}`} stroke="#FFFFFF" strokeWidth="8" strokeDasharray="20 22" strokeDashoffset="-26" /></>;
const Dashes = ({ d }: { d: string }) => <path d={d} stroke={INK} strokeWidth="4" strokeDasharray="3 10" strokeLinecap="round" />;

const ARMS: Record<GateState, React.ReactNode> = {
  open: <Arm x={196} y={12} />,
  conditions: <><Arm x={248} y={58} /><path d="M186 74v26" stroke={INK} strokeWidth="3" /><rect x="160" y="100" width="52" height="38" rx="6" fill={NOTE} stroke={INK} strokeWidth="3" /><path d="M172 114h28M172 124h18" stroke={INK} strokeWidth="3" strokeLinecap="round" /></>,
  question: <><Arm x={248} y={58} /><circle cx="186" cy="124" r="25" fill={NOTE} stroke={INK} strokeWidth="3" /><path d="M178 117a8 8 0 1 1 11 7.5c-2.5 1-3 2.5-3 5M186 137v.2" stroke={INK} strokeWidth="4" strokeLinecap="round" /></>,
  closed: <><Arm x={262} y={96} /><path d="M262 104v88" stroke={INK} strokeWidth="6" strokeLinecap="round" /></>,
  unchecked: <Dashes d="M46 96L262 96" />,
  unavailable: <><Arm x={110} y={78} /><Dashes d="M134 71L250 38" /></>,
};

export function Gate({ state, className }: { state: GateState; className?: string }) {
  return (
    <svg viewBox="0 0 290 200" fill="none" aria-hidden="true" className={cn("block shrink-0 overflow-visible", className)}>
      {ARMS[state]}<path d="M46 96V196" stroke={INK} strokeWidth="12" /><path d="M26 196h40" stroke={INK} strokeWidth="8" strokeLinecap="round" /><circle cx="46" cy="96" r="15" fill={INK} /><circle cx="46" cy="96" r="5" fill="#FFFFFF" />
    </svg>
  );
}
