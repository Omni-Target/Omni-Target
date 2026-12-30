import type { BlockState } from "@/modules/ingestion/reading";

/**
 * The machine under Home (Claude Design, files 02 and 06): five blocks on a crankshaft with a flywheel. Pure numbers, no drawing.
 * It turns while work goes on and says nothing about how much is left, because the server does not know.
 */
export type Drawn = "busy" | "unknown" | "done" | "unread" | "permission" | "withheld";

/** A block only gets its tick for "done", the server's own word for a part that is really in. */
export const DRAWN: Record<BlockState, Drawn> = { waiting: "busy", reading: "busy", done: "done", unread: "unread", needs_permission: "permission", withheld: "withheld", unknown: "unknown" };

export interface Geometry {
  /** The stage: its width, the floor's height, the engine room's height. */
  w: number; up: number; room: number;
  /** Blocks: where the first begins, their width, the gap, how far one reaches below the floor line. */
  x0: number; bw: number; g: number; B: number;
  /** Crank radius, rod length, wheel radius, the shaft's height in the room. */
  r: number; L: number; wr: number; cy: number;
  /** Flywheel: its middle and radius; the coupling rod's own small circle. */
  fx: number; R: number; rc: number;
  /** Home's own chart: how tall its tallest block stands. */
  tall: number;
  /** Turning speed, in degrees a second. */
  cr: number;
  /** For the drawing only: scale of the engine, of the wheel, its knob, the dots, the labels, the floor line, the corners. */
  z: number; wz: number; kr: number; ko: number; dz: number; fs: number | null; bl: number; rad: number;
}

export const GEOMETRY = {
  wide: { w: 1500, up: 430, room: 288, x0: 28, bw: 180, g: 16, B: 270, r: 54, L: 140, wr: 66, cy: 204, fx: 1330, R: 264, rc: 32, tall: 262, cr: 96, z: 1.08, wz: 1.08, kr: 28, ko: 26, dz: 14, fs: 20, bl: 968, rad: 28 },
  desk: { w: 1108, up: 404, room: 276, x0: 28, bw: 128, g: 12, B: 252, r: 50, L: 132, wr: 60, cy: 194, fx: 968, R: 242, rc: 30, tall: 197, cr: 96, z: 1, wz: 1, kr: 26, ko: 24, dz: 13, fs: 18, bl: 692, rad: 28 },
  tab: { w: 676, up: 290, room: 184, x0: 20, bw: 80, g: 8, B: 176, r: 33, L: 88, wr: 39, cy: 130, fx: 600, R: 136, rc: 20, tall: 150, cr: 96, z: 0.64, wz: 0.6, kr: 21, ko: 19, dz: 11, fs: 14, bl: 436, rad: 28 },
  phone: { w: 358, up: 204, room: 134, x0: 14, bw: 44, g: 7, B: 134, r: 18, L: 50, wr: 21, cy: 76, fx: 350, R: 86, rc: 10, tall: 120, cr: 96, z: 0.4, wz: 0.42, kr: 17, ko: 16, dz: 8, fs: null, bl: 248, rad: 24 },
  mini: { w: 336, up: 132, room: 104, x0: 14, bw: 36, g: 6, B: 92, r: 14, L: 40, wr: 17, cy: 62, fx: 300, R: 72, rc: 8, tall: 90, cr: 96, z: 0.34, wz: 0.36, kr: 14, ko: 13, dz: 7, fs: null, bl: 204, rad: 28 },
} as const satisfies Record<string, Geometry>;
export type Size = keyof typeof GEOMETRY;

export const BLOCK_COUNT = 5;

/** Which drawing fits a page this wide, and how much to scale it. On a desk the words stand beside the blocks and need the room. */
export function fit(width: number): { size: Exclude<Size, "mini">; scale: number } {
  const size = width >= 1230 ? "wide" : width >= 940 ? "desk" : width >= 560 ? "tab" : "phone";
  const most = { wide: 1.5, desk: 1.1, tab: 1.25, phone: 1.4 }[size];
  return { size, scale: Math.min(most, width / GEOMETRY[size].w) };
}

/** Where the words stand beside the blocks, on the drawings that have room for them: from the left, the top, and how wide. */
export const WORDS: Partial<Record<Size, { x: number; y: number; w: number }>> = { wide: { x: 1056, y: 32, w: 412 }, desk: { x: 772, y: 29, w: 308 } };

/** A block that stands still: the server said how that part ended. */
export const atRest = (state: Drawn) => state !== "busy" && state !== "unknown";

export interface Piston { cx: number; deg: number; px: number; py: number; wy: number }

/** Where everything stands at this turn. `held` is how far each block has come to its resting place, from 0 to 1. */
export function poseAt(G: Geometry, turn: number, states: readonly Drawn[], held: readonly number[]): Piston[] {
  return Array.from({ length: BLOCK_COUNT }, (_, i) => {
    const cx = G.x0 + G.bw / 2 + i * (G.bw + G.g), deg = turn - 90 - 72 * i, a = (deg * Math.PI) / 180;
    const px = cx + G.r * Math.cos(a), py = G.cy + G.r * Math.sin(a);
    const moving = py - Math.sqrt(G.L * G.L - (px - cx) * (px - cx));
    // A part that is in stands at the top; one that did not come stays at the bottom.
    const rest = states[i] === "done" ? G.cy - G.r - G.L : G.cy + G.r - G.L;
    return { cx, deg, px, py, wy: moving + (rest - moving) * held[i] };
  });
}

/** The next block that is still at work, going round; the same one when no other is. */
export function nextAtWork(from: number, states: readonly Drawn[]): number {
  for (let n = 1; n <= BLOCK_COUNT; n += 1) { const i = (from + n) % BLOCK_COUNT; if (states[i] === "busy") return i; }
  return from;
}

/** The first turn, at least 200 degrees on, at which that block stands at the top. */
export function turnWhenUp(block: number, turn: number): number {
  let at = 72 * block;
  while (at <= turn + 200) at += 360;
  return at;
}

/** Heights of Home's chart for these counts, on the scale of the tallest. */
export const chartHeights = (counts: readonly number[], tall: number, least = 6): number[] => {
  const most = Math.max(1, ...counts);
  return counts.map((count) => Math.max(least, Math.round((count / most) * tall)));
};
