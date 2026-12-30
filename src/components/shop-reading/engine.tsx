"use client";

import * as React from "react";
import { ProductPicture } from "@/components/ui/page-parts";
import { Icon, iconLines, type IconName } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { atRest, BLOCK_COUNT, chartHeights, type Drawn, GEOMETRY, type Geometry, nextAtWork, poseAt, type Size, turnWhenUp } from "./engine-math";

export interface Job { name: string; icon: IconName }
/** One block of Home's chart, for the moment the numbers arrive. */
export interface Landed { count: number; picture: string | null }

export interface EngineProps {
  size: Size;
  scale?: number;
  jobs: readonly Job[];
  states: readonly Drawn[];
  /** The block the words are about. */
  job: number;
  onJob: (job: number) => void;
  held: number | null;
  onHold: (block: number | null) => void;
  /** What a screen reader hears for a block. */
  say: (block: number) => string;
  /** The numbers are here: the floor sinks and the blocks land on the real chart. */
  landing?: readonly Landed[] | null;
}

const C = { ink: "#080a12", ink2: "#171a27", line: "#34363d", l800: "#06474d", l600: "#0b7a83", l400: "#3fa7ae", l200: "#b3dcde", white: "#ffffff" };
const DROPS = 26;
const DROP_COLOURS = [C.l600, C.l400, C.l200, C.l600];
const round = (value: number) => Math.round(value * 10) / 10;
const polar = (degrees: number, radius: number) => `${round(radius * Math.cos((degrees * Math.PI) / 180))} ${round(radius * Math.sin((degrees * Math.PI) / 180))}`;
/** Never faster than a person can read; without motion the words change on their own time. */
const READ_MS = 2_600, STILL_READ_MS = 5_200;

/** Everything that moves. It lives outside React: sixty times a second it writes to the drawing itself. */
class Run {
  turn: number; speed = 0; held: number[]; next: number; since: number; last: number; due = 0; column = 0;
  glow = [0, 0, 0, 0, 0]; tops: number[] = []; drops: Array<{ c: number; x: number; y: number; v: number; w: number } | null>;
  drag: { x: number; y: number; angle: number; at: number; far: number } | null = null;
  landedAt: number | null = null; from: number[] = []; heights: number[] = [];
  readonly parts: Record<"block" | "flash" | "sink" | "wheel" | "rod" | "pin" | "crank" | "drop", Array<HTMLElement & SVGElement>>;
  readonly coupling: SVGElement; readonly fly: SVGElement;

  constructor(readonly root: HTMLElement, readonly G: Geometry, start: number, public states: readonly Drawn[], public job: number, readonly quiet: boolean, readonly onJob: (job: number) => void) {
    const all = (name: string) => [...root.querySelectorAll<HTMLElement & SVGElement>(`[data-${name}]`)];
    this.parts = { block: all("block"), flash: all("flash"), sink: all("sink"), wheel: all("wheel"), rod: all("rod"), pin: all("pin"), crank: all("crank"), drop: all("drop") };
    this.coupling = root.querySelector<SVGElement>("[data-coupling]")!; this.fly = root.querySelector<SVGElement>("[data-fly]")!;
    this.turn = start; this.held = states.map((state) => (atRest(state) ? 1 : 0)); this.drops = this.parts.drop.map(() => null);
    this.last = this.since = performance.now(); this.next = turnWhenUp(nextAtWork(job, states), start);
  }

  update(states: readonly Drawn[], job: number) {
    states.forEach((state, i) => { if (state === "done" && this.states[i] !== "done") this.glow[i] = 1; });
    this.states = states;
    if (job !== this.job) { this.job = job; this.since = this.last; this.next = turnWhenUp(nextAtWork(job, states), this.turn); }
    // The words are about work that goes on: when this block's part has ended, they move on.
    if (states[job] !== "busy") { const next = nextAtWork(job, states); if (next !== job) this.onJob(next); }
  }
  land(counts: readonly number[]) {
    if (this.landedAt !== null) return;
    this.from = this.tops.length ? this.tops : poseAt(this.G, this.turn, this.states, this.held).map((p) => this.G.up + p.wy - this.G.B);
    this.heights = chartHeights(counts, this.G.tall); this.landedAt = performance.now();
  }
  push(by: number) { this.speed = Math.max(-1000, Math.min(1000, this.speed + by)); }

  tick(now: number) {
    const dt = Math.max(0, Math.min(0.05, (now - this.last) / 1000)); this.last = now;
    const busy = this.states.includes("busy");
    if (this.landedAt !== null) this.speed *= Math.exp(-dt / 0.14);
    else if (!this.drag) this.speed += ((this.quiet || !busy ? 0 : this.G.cr) - this.speed) * (1 - Math.exp(-dt / 0.9));
    if (!this.drag) this.turn += this.speed * dt;
    if (this.landedAt === null) this.walk(now);
    this.draw(dt, now);
  }
  /** The next words come when the next block reaches the top. */
  private walk(now: number) {
    const next = nextAtWork(this.job, this.states), waited = now - this.since;
    if (next === this.job || this.states[next] !== "busy") return;
    if (this.next - this.turn > 800) this.next = turnWhenUp(next, this.turn);
    if (this.quiet ? waited < STILL_READ_MS : this.turn < this.next) return;
    if (!this.quiet && waited < READ_MS) { this.next += 360; return; }
    this.since = now; this.job = next; this.next = turnWhenUp(nextAtWork(next, this.states), this.turn); this.onJob(next);
  }
  private draw(dt: number, now: number) {
    const { G, parts } = this, landing = this.landedAt !== null;
    const f = landing ? Math.min(1, (now - this.landedAt!) / 640) : 0, eased = 1 - (1 - f) ** 4;
    this.held = this.held.map((value, i) => { const to = atRest(this.states[i]) ? 1 : 0; const near = this.quiet ? to : to + (value - to) * Math.exp(-dt / 0.16); return Math.abs(to - near) < 0.001 ? to : near; });
    const pose = poseAt(G, this.turn, this.states, this.held);
    const tops = pose.map((p, i) => { const y = G.up + p.wy - G.B; return landing ? this.from[i] + (G.up - this.heights[i] - this.from[i]) * eased : y; });
    pose.forEach((p, i) => {
      parts.block[i].style.transform = `translateY(${tops[i].toFixed(2)}px)`;
      parts.sink[i].setAttribute("height", Math.max(0, p.wy + 18 * G.z).toFixed(1));
      parts.wheel[i].setAttribute("transform", `translate(${p.cx} ${G.cy}) rotate(${(p.deg % 360).toFixed(2)})`);
      parts.rod[i].setAttribute("d", `M${p.cx} ${p.wy.toFixed(2)}L${p.px.toFixed(2)} ${p.py.toFixed(2)}`);
      for (const part of [parts.rod[i], parts.pin[i], parts.crank[i]]) part.setAttribute("opacity", (1 - this.held[i]).toFixed(2));
      parts.pin[i].setAttribute("cy", p.wy.toFixed(2)); parts.crank[i].setAttribute("cx", p.px.toFixed(2)); parts.crank[i].setAttribute("cy", p.py.toFixed(2));
      this.glow[i] *= Math.exp(-dt / 0.16); parts.flash[i].style.opacity = (landing ? 0 : this.glow[i] * 0.75).toFixed(3);
    });
    const c = ((this.turn - 90) * Math.PI) / 180;
    this.coupling.setAttribute("transform", `translate(${(G.rc * Math.cos(c)).toFixed(2)} ${(G.rc * Math.sin(c)).toFixed(2)})`);
    this.fly.setAttribute("transform", `translate(${G.fx} ${G.cy}) rotate(${(this.turn % 360).toFixed(2)})`);
    this.tops = tops; this.rain(dt, pose, landing, f);
  }
  /** Small dots fall into the blocks that are at work; the faster the wheel turns, the more of them. */
  private rain(dt: number, pose: ReturnType<typeof poseAt>, landing: boolean, f: number) {
    const { G } = this, drawn = this.parts.drop;
    this.due -= dt * (0.3 + Math.abs(this.speed) / 96);
    if (!landing && !this.quiet && this.due < 0 && this.states.includes("busy")) {
      const free = this.drops.indexOf(null);
      if (free >= 0) {
        this.column = (this.column + 1 + Math.floor(Math.random() * 3)) % BLOCK_COUNT;
        while (this.states[this.column] !== "busy") this.column = (this.column + 1) % BLOCK_COUNT;
        this.drops[free] = { c: this.column, x: pose[this.column].cx - G.dz / 2 + (Math.random() - 0.5) * (G.bw - G.dz * 2.4), y: -G.dz, v: G.up * 0.22, w: G.dz };
      }
      this.due = 0.24;
    }
    this.drops.forEach((drop, n) => {
      if (!drop) { drawn[n].style.opacity = "0"; return; }
      drop.v += G.up * 1.5 * dt; drop.y += drop.v * dt;
      if (drop.y + drop.w * 0.6 >= this.tops[drop.c]) { this.drops[n] = null; this.glow[drop.c] = 1; drawn[n].style.opacity = "0"; return; }
      drawn[n].style.opacity = landing ? Math.max(0, 1 - f * 1.6).toFixed(2) : "1";
      drawn[n].style.transform = `translate(${drop.x.toFixed(1)}px, ${drop.y.toFixed(1)}px)`;
    });
  }
}

export function Engine({ size, scale = 1, jobs, states, job, onJob, held, onHold, say, landing = null }: EngineProps) {
  const G: Geometry = GEOMETRY[size], small = G.fs === null;
  const root = React.useRef<HTMLDivElement>(null);
  const run = React.useRef<Run | null>(null);
  // Where the drawing starts. React only ever draws this first moment; from then on the run moves the parts.
  const [first] = React.useState(() => { const turn = 72 * job; return { turn, pose: poseAt(G, turn, states, states.map((state) => (atRest(state) ? 1 : 0))) }; });
  const report = React.useRef(onJob);
  React.useEffect(() => { report.current = onJob; }, [onJob]);

  React.useEffect(() => {
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const engine = new Run(root.current!, G, first.turn, states, job, quiet, (next) => report.current(next));
    run.current = engine;
    let frame = requestAnimationFrame(function loop(now) { frame = requestAnimationFrame(loop); engine.tick(now); });
    return () => { cancelAnimationFrame(frame); run.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one run for each drawing; later states reach it through update()
  }, [G]);
  React.useEffect(() => { run.current?.update(states, job); }, [states, job]);
  React.useEffect(() => { if (landing) run.current?.land(landing.map((block) => block.count)); }, [landing]);

  const spin = {
    onPointerDown: (event: React.PointerEvent<SVGGElement>) => {
      const engine = run.current; if (!engine) return;
      event.preventDefault(); event.currentTarget.setPointerCapture(event.pointerId);
      const box = root.current!.getBoundingClientRect(), s = box.width / G.w, x = box.left + G.fx * s, y = box.top + (G.up + G.cy) * s;
      engine.drag = { x, y, angle: Math.atan2(event.clientY - y, event.clientX - x), at: performance.now(), far: 0 };
    },
    onPointerMove: (event: React.PointerEvent<SVGGElement>) => {
      const engine = run.current, drag = engine?.drag; if (!engine || !drag) return;
      const angle = Math.atan2(event.clientY - drag.y, event.clientX - drag.x), now = performance.now(), dt = Math.max(8, now - drag.at) / 1000;
      const by = ((((angle - drag.angle) * 180) / Math.PI + 540) % 360) - 180;
      engine.turn += by; engine.speed = engine.speed * 0.6 + (by / dt) * 0.4; drag.far += Math.abs(by); drag.angle = angle; drag.at = now;
    },
    onPointerUp: () => letGo(run.current),
    onPointerCancel: () => letGo(run.current),
    onKeyDown: (event: React.KeyboardEvent) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); run.current?.push(420); } },
  };

  const landed = landing !== null;
  const over = held !== null && states[held] === "busy" ? held : job;
  const rise = Math.round(G.R - G.cy + 30);
  // On a wide page Home's chart stands lower than the engine's floor, always 568 px under the headline: the blocks come down to it.
  const drop = landed && size === "wide" ? Math.max(0, Math.round(568 - G.up * scale)) : 0;

  return (
    <div className="relative shrink-0 overflow-hidden bg-mist" style={{ width: G.w * scale, height: (G.up + G.room) * scale, borderRadius: G.rad * Math.min(1, scale) }}>
      <div ref={root} className={cn("absolute left-0 top-0 origin-top-left", landed && "transition-transform duration-650 ease-[cubic-bezier(.65,0,.2,1)] motion-reduce:transition-none")} style={{ width: G.w, height: G.up + G.room, transform: scale === 1 && !drop ? undefined : `translateY(${drop}px) scale(${scale})` }}>
        <div className="absolute left-0 top-0 overflow-hidden" style={{ width: G.w, height: G.up }}>
          {Array.from({ length: DROPS }, (_, i) => <span key={i} data-drop={i} aria-hidden="true" className="absolute left-0 top-0 rounded-full opacity-0" style={{ width: G.dz, height: G.dz, background: DROP_COLOURS[i % 4] }} />)}
          {jobs.map((one, i) => {
            const state = states[i], lit = !landed && state === "busy" && over === i;
            return (
              <button key={one.name} type="button" data-block={i} aria-pressed={held === i} aria-label={say(i)} disabled={landed} onClick={() => onHold(held === i ? null : i)}
                className={cn("absolute top-0 box-border flex flex-col items-center border-2 transition-[background-color,border-color,color] duration-300 hover:brightness-107 focus-visible:-outline-offset-4",
                  small ? "rounded-t-[5px]" : "rounded-t-[6px]", landed ? cn("border-transparent", i ? "bg-lagoon-600 text-white" : "bg-orange text-ink") : LOOK[state], lit && "bg-lagoon-600 text-white", held === i && "shadow-focus")}
                style={{ left: first.pose[i].cx - G.bw / 2, width: G.bw, height: G.B + 90, transform: `translateY(${round(G.up + first.pose[i].wy - G.B)}px)` }}>
                <span data-flash={i} aria-hidden="true" className="absolute -inset-x-0.5 -top-0.5 rounded-t-[6px] bg-white opacity-0" style={{ height: small ? 4 : 6 }} />
                {landed ? <span className="arrive pt-2 type-fm">{landing[i] && chartHeights(landing.map((l) => l.count), G.tall)[i] > 34 ? landing[i].count.toLocaleString("en") : ""}</span>
                  : <Face state={state} job={one} G={G} />}
              </button>
            );
          })}
          {landing?.map((block, i) => {
            const picture = small ? 36 : Math.round(G.bw * 0.72);
            return <span key={i} aria-hidden="true" className="land absolute" style={{ left: first.pose[i].cx - picture / 2, top: G.up - chartHeights(landing.map((l) => l.count), G.tall)[i] - picture - 6, animationDelay: `${0.2 + i * 0.06}s` }}><ProductPicture src={block.picture} size={picture} /></span>;
          })}
        </div>
        <div aria-hidden="true" className="absolute h-0.5 bg-ink" style={{ left: G.x0, top: G.up, width: G.bl }} />
        <div className="absolute left-0 transition-transform duration-650 ease-[cubic-bezier(.65,0,.2,1)] motion-reduce:transition-none" style={{ top: G.up, width: G.w, height: G.room, transform: landed ? `translateY(${G.room + 90}px)` : undefined }}>
          <div className="absolute inset-0 bg-ink" />
          <svg width={G.w} height={rise + G.room} viewBox={`0 ${-rise} ${G.w} ${rise + G.room}`} fill="none" className="pointer-events-none absolute left-0" style={{ top: -rise }}>
            {first.pose.map((p, i) => (
              <g key={i}>
                <path d={`M${round(p.cx - G.bw / 2 + 3 * G.z)} 0V${round(G.cy - G.wr - 8 * G.z)}M${round(p.cx + G.bw / 2 - 3 * G.z)} 0V${round(G.cy - G.wr - 8 * G.z)}`} stroke={C.line} strokeWidth={3 * G.z + 0.6} />
                <rect data-sink={i} x={round(p.cx - G.bw / 2 + 10 * G.z)} y={-4} width={round(G.bw - 20 * G.z)} height={round(Math.max(0, p.wy + 18 * G.z))} rx={10 * G.z} fill={C.l800} />
              </g>
            ))}
            <Flywheel G={G} turn={first.turn} {...spin} />
            {first.pose.map((p, i) => {
              const lit = !landed && states[i] === "busy" && over === i;
              return (
                <g key={i}>
                  <circle cx={p.cx} cy={G.cy} r={G.wr} fill={lit ? C.l400 : C.line} className="transition-[fill] duration-300" />
                  <g data-wheel={i} transform={`translate(${p.cx} ${G.cy}) rotate(${round(p.deg)})`}>
                    <circle r={round(G.wr - 7 * G.z)} fill={C.ink2} />
                    <path d={`M${round(-G.wr * 0.42)} ${round(-G.wr * 0.72)}A${round(G.wr * 0.84)} ${round(G.wr * 0.84)} 0 0 0 ${round(-G.wr * 0.42)} ${round(G.wr * 0.72)}Z`} fill={lit ? C.l400 : C.l800} className="transition-[fill] duration-300" />
                    <circle r={round(G.wr * 0.2)} fill={C.line} />
                  </g>
                </g>
              );
            })}
            <g data-coupling transform={`translate(${polar(first.turn - 90, G.rc)})`}>
              <path d={`M${first.pose[0].cx} ${G.cy}H${G.fx}`} stroke={C.l400} strokeWidth={9 * G.z} strokeLinecap="round" />
              {[...first.pose.map((p) => p.cx), G.fx].map((x) => <circle key={x} cx={x} cy={G.cy} r={7.5 * G.z} fill={C.ink} stroke={C.l400} strokeWidth={3 * G.z} />)}
            </g>
            {first.pose.map((p, i) => (
              <g key={i}>
                <path data-rod={i} opacity={atRest(states[i]) ? 0 : 1} d={`M${round(p.cx)} ${round(p.wy)}L${round(p.px)} ${round(p.py)}`} stroke={C.white} strokeWidth={11 * G.z} strokeLinecap="round" />
                <circle data-pin={i} opacity={atRest(states[i]) ? 0 : 1} cx={round(p.cx)} cy={round(p.wy)} r={5 * G.z} fill={C.ink} />
                <circle data-crank={i} opacity={atRest(states[i]) ? 0 : 1} cx={round(p.px)} cy={round(p.py)} r={5 * G.z} fill={C.ink} />
              </g>
            ))}
          </svg>
        </div>
      </div>
    </div>
  );
}

function letGo(engine: Run | null) {
  const drag = engine?.drag; if (!engine || !drag) return;
  engine.drag = null;
  if (drag.far < 3) { engine.speed = Math.max(engine.speed, 0); engine.push(420); } else { if (performance.now() - drag.at > 90) engine.speed = 0; engine.push(0); }
}

const LOOK: Record<Drawn, string> = {
  busy: "border-transparent bg-lagoon-200 text-lagoon-800",
  unknown: "border-transparent bg-rest text-ink",
  done: "border-transparent bg-lagoon-800 text-white",
  unread: "border-dashed border-caution bg-caution-soft text-caution",
  permission: "border-dashed border-ink bg-white text-ink",
  withheld: "border-transparent bg-rest text-ink",
};

/** The mark of a part's state: only a part that is in has a tick. */
export function Mark({ state, size }: { state: Drawn; size: number }) {
  if (state === "unknown" || state === "withheld") return <Icon name={state === "unknown" ? "question" : "lock"} size={size} />;
  const icon = state === "done" ? "check" : state === "unread" ? "caution" : "key";
  return (
    <span className={cn("flex shrink-0 items-center justify-center", state === "done" ? "rounded-full bg-white text-lagoon-800" : state === "unread" ? "bg-caution-mark text-ink" : "rounded-full border-2 border-ink bg-white text-ink")} style={{ width: size, height: size, borderRadius: state === "unread" ? Math.round(size * 0.3) : undefined }}>
      <Icon name={icon} size={Math.round(size * (state === "done" ? 0.68 : 0.6))} strokeWidth={state === "done" ? 3 : undefined} />
    </span>
  );
}

function Face({ state, job, G }: { state: Drawn; job: Job; G: Geometry }) {
  const small = G.fs === null;
  if (state === "busy") return small ? <span className="pt-3"><Icon name={job.icon} size={21} /></span> : <span className="pt-3.5 type-hs" style={{ fontSize: G.fs! }}>{job.name}</span>;
  return (
    <span className={cn("arrive flex flex-col items-center", small ? "pt-2" : "gap-1.5 pt-3")}>
      <Mark state={state} size={small ? (G.bw < 40 ? 22 : 26) : 30} />
      {!small && <span className="type-hs" style={{ fontSize: G.fs! }}>{job.name}</span>}
    </span>
  );
}

function Flywheel({ G, turn, ...spin }: { G: Geometry; turn: number } & React.SVGAttributes<SVGGElement>) {
  const { R, wz: z, kr } = G, hub = 44 * z, rim = 30 * z;
  return (
    <g className="spin" tabIndex={0} role="button" aria-label="Give the big wheel a spin" {...spin}>
      <circle className="halo" cx={G.fx} cy={G.cy} r={R + 5} stroke={C.white} strokeWidth={3} />
      <g data-fly transform={`translate(${G.fx} ${G.cy}) rotate(${turn % 360})`}>
        <circle r={R} fill="transparent" />
        {Array.from({ length: 6 }, (_, i) => <path key={i} d={`M${polar(i * 60 - 13, hub)}L${polar(i * 60 - 2.6, R - rim + 2)}L${polar(i * 60 + 2.6, R - rim + 2)}L${polar(i * 60 + 13, hub)}Z`} fill={C.l800} />)}
        <circle r={round(R - rim / 2)} stroke={C.l600} strokeWidth={rim} />
        <circle r={round(R - rim - 6 * z)} stroke={C.l400} strokeWidth={2 * z} />
        {Array.from({ length: 48 }, (_, i) => <path key={i} d={`M${polar(i * 7.5, R - rim + 8 * z)}L${polar(i * 7.5, R - 8 * z)}`} stroke={C.l200} strokeWidth={2 * z} opacity={i % 4 ? 0.32 : 0.85} />)}
        <circle r={hub} fill={C.l600} /><circle r={hub * 0.72} stroke={C.l200} strokeWidth={2 * z} />
        <g transform={`translate(${polar(-128, R - G.ko)})`}>
          <g className="knob">
            <circle r={kr} fill={C.white} stroke={C.ink} strokeWidth={3} />
            <g transform={`translate(${round(-kr * 0.55)} ${round(-kr * 0.55)}) scale(${round(((kr * 1.1) / 24) * 100) / 100})`} stroke={C.ink} strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">{iconLines("refresh")}</g>
          </g>
        </g>
      </g>
    </g>
  );
}

/** The same blocks standing still, for a page where nothing is being read any more. */
export function FiveBlocks({ jobs, states, say }: { jobs: readonly Job[]; states: readonly Drawn[]; say: string }) {
  const heights: Record<Drawn, number> = { busy: 0.72, unknown: 0.72, done: 1, unread: 0.54, permission: 0.54, withheld: 0.72 };
  return (
    <div role="img" aria-label={say} className="flex w-full max-w-[28.75rem] shrink-0 flex-col @wide/page:max-w-[38rem]">
      <div className="flex h-42 items-end gap-2 border-b-2 border-ink sm:gap-2.5">
        {states.map((state, i) => <span key={i} className={cn("flex min-w-0 flex-1 justify-center rounded-t-[6px] border-2 border-b-0 pt-3", LOOK[state])} style={{ height: `${heights[state] * 100}%` }}>{state === "busy" ? <Icon name={jobs[i].icon} size={26} /> : <Mark state={state} size={28} />}</span>)}
      </div>
      <div className="flex gap-2 pt-2 sm:gap-2.5">{jobs.map((job, i) => <span key={job.name} className={cn("min-w-0 flex-1 text-center type-ts max-sm:text-[0.6875rem]", states[i] === "unread" && "text-caution")}>{job.name}</span>)}</div>
    </div>
  );
}
