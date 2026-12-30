"use client";

import * as React from "react";
import { Icon } from "@/components/ui/icon";
import { linkClass } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";
import { Engine, type Landed } from "./engine";
import { type Drawn, fit, nextAtWork, WORDS } from "./engine-math";
import type { EngineJob } from "./jobs";

export interface EnginePageProps {
  /** The page's own name, for a screen reader: the walking words are not read out. */
  title: string;
  over: React.ReactNode;
  jobs: readonly EngineJob[];
  states: readonly Drawn[];
  /** Words that take the place of the walking ones: something ended, or nothing can be seen. */
  words?: (job: number) => readonly [string, string] | null;
  idle: React.ReactNode;
  /** The idle words matter more than the status, so on a small screen they come first. */
  idleFirst?: boolean;
  /** What a pressed block says; its job when nothing else is given. */
  held?: (block: number) => { title: string; text: string; more?: React.ReactNode } | null;
  say: (block: number) => string;
  status: { tone: "calm" | "slow"; text: string };
  /** Read out when it changes: what is in. */
  spoken?: string;
  landing?: readonly Landed[] | null;
}

const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/** Home while its numbers are on their way (Claude Design, file 02 H06 and H21, file 06 A30 to A53). */
export function EnginePage({ title, over, jobs, states, words, idle, idleFirst, held: heldWords, say, status, spoken, landing = null }: EnginePageProps) {
  const [job, setJob] = React.useState(() => (states[0] === "busy" ? 0 : nextAtWork(0, states)));
  const [held, setHeld] = React.useState<number | null>(null);
  const [width, setWidth] = React.useState<number | null>(null);
  const place = React.useRef<HTMLDivElement>(null);

  useIsomorphicLayoutEffect(() => {
    const element = place.current!, measure = () => setWidth(element.clientWidth);
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);

  const drawing = width === null ? null : fit(width);
  const beside = drawing ? WORDS[drawing.size] : undefined, desk = Boolean(beside);
  const speaking = held !== null && states[held] === "busy" ? held : job;
  const [first, second] = words?.(speaking) ?? jobs[speaking].lines;
  const pressed = held === null ? null : heldWords?.(held) ?? { title: jobs[held].name, text: jobs[held].what };

  const panel = (
    <div className={cn("flex flex-col", desk && "absolute", landing && "invisible")} style={beside ? { left: beside.x * drawing!.scale, top: beside.y * drawing!.scale, width: beside.w * drawing!.scale } : undefined}>
      {pressed ? (
        <div key={held} className="arrive flex flex-col items-start gap-2">
          <h2 className="type-hm md:type-hl">{pressed.title}</h2>
          <p className="type-bl text-slate">{pressed.text}</p>
          {pressed.more}
          <button type="button" onClick={() => setHeld(null)} className={linkClass}>Show all five again</button>
        </div>
      ) : idle}
    </div>
  );
  const line = (
    <p role="status" className={cn("flex items-start gap-2.5 type-bm", status.tone === "calm" && "text-slate", landing && "invisible")}>
      <Icon name={status.tone === "calm" ? "circle-check" : "clock"} size={20} className={status.tone === "calm" ? "text-lagoon-600" : undefined} />
      <span className="flex-1">{status.text}</span>
    </p>
  );

  return (
    <div className="flex flex-col gap-4.5 animate-[fade-in_.3s_.2s_both]">
      <h1 className="sr-only">{title}</h1>
      <p aria-live="polite" className="sr-only">{spoken}</p>
      <div className={cn("flex flex-col gap-1.5", landing && "invisible")}>
        <div className="flex min-h-6 items-center gap-2 type-tm text-slate">{over}</div>
        <div key={first} aria-hidden="true" className="min-h-34 type-dl max-md:text-[1.75rem] max-md:leading-[2.125rem] md:min-h-23">
          <span className="lift"><span>{first}</span></span><span className="lift lift-2"><span className="text-slate">{second}</span></span>
        </div>
      </div>
      <div ref={place} className="relative w-full" style={drawing ? undefined : { minHeight: 338 }}>
        {drawing && <Engine key={drawing.size} size={drawing.size} scale={drawing.scale} jobs={jobs} states={states} job={job} onJob={setJob} held={held} onHold={setHeld} say={say} landing={landing} />}
        {desk && panel}
      </div>
      {drawing && !desk && idleFirst && panel}
      {line}
      {!desk && !idleFirst && <div className="min-h-64 pt-1">{drawing && panel}</div>}
    </div>
  );
}

