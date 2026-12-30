/**
 * Everything about Meta's rules is a shield, and what is in it is the answer (owner, 2026-12-30). The app, the printed brief and the
 * icons draw the same one. The shapes are Lucide's, like the app's other icons, on a field of 24 by 24. A shield is our own check: it
 * never stands for Meta itself, and Meta's mark never carries one of these signs, because that would read as Meta's approval.
 */
export type GateState = "open" | "conditions" | "question" | "closed" | "unchecked" | "unavailable";

export const SHIELD = "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z";
const OFF = "M5 5a1 1 0 0 0-1 1v7c0 5 3.5 7.5 7.67 8.94a1 1 0 0 0 .67.01c2.35-.82 4.48-1.97 5.9-3.71M9.309 3.652A12.252 12.252 0 0 0 11.24 2.28a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1v7a9.784 9.784 0 0 1-.08 1.264";

/** `line` is drawn in `colour`, over a shield filled with `ground`. No answer rests on colour alone: each has its own sign. */
export const SHIELDS: Record<GateState, { line: string; colour: string; ground: string }> = {
  open: { line: `${SHIELD}M9 12l2 2 4-4`, colour: "#1e7b4a", ground: "#e7f4eb" },
  conditions: { line: `${SHIELD}M12 8v4M12 16h.01`, colour: "#775000", ground: "#fff6d9" },
  question: { line: `${SHIELD}M9.1 9a3 3 0 0 1 5.82 1c0 2-3 3-3 3M12 17h.01`, colour: "#0b7a83", ground: "#d8edef" },
  closed: { line: `${SHIELD}M14.5 9.5l-5 5M9.5 9.5l5 5`, colour: "#b3261e", ground: "#fdedeb" },
  unchecked: { line: `${SHIELD}M8 12h.01M12 12h.01M16 12h.01`, colour: "#525665", ground: "#ecebef" },
  unavailable: { line: `${OFF}M2 2l20 20`, colour: "#525665", ground: "#ecebef" },
};
