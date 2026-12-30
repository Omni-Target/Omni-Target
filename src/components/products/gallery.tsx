"use client";

import * as React from "react";
import { Icon } from "@/components/ui/icon";
import { pictureUrl } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";

/**
 * Products as a gallery (owner, 2026-12-30): one stands in the light, the others wait further back on both sides, and the one that is
 * pressed walks into the light. The light itself never moves. The picture speaks; only the product in the light has words.
 */
export interface GalleryItem { id: string; name: string; picture: string | null }
type Tone = "ink" | "mist";

/** Where a product stands, seen from the one in the light: 0 is in it, -1 just left of it, 2 the second to the right. The row is a circle. */
export function placeOf(index: number, at: number, count: number): number {
  const right = (((index - at) % count) + count) % count;
  return right > count / 2 ? right - count : right;
}
/** Two stand on each side at most. Of an even number, the one right opposite stays out of sight, so both sides are alike. */
export const inSight = (place: number, count: number) => Math.abs(place) <= 2 && !(count > 2 && place === count / 2);

const PLACES = [
  { x: "0px", up: "0px", scale: 1, near: 0, far: 0 },
  { x: "calc(var(--w) * 0.84 + var(--gap))", up: "calc(var(--h) * -0.05)", scale: 0.66, near: 0.36, far: 0.8 },
  { x: "calc(var(--w) * 1.4 + var(--gap) * 2)", up: "calc(var(--h) * -0.09)", scale: 0.45, near: 0.7, far: 0.92 },
] as const;

/** The light of the room, behind whatever stands in it: a lamp above, whose beam widens on its way down, and the floor that catches it. */
export function Lamp({ tone = "ink" }: { tone?: Tone }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10 overflow-hidden rounded-[inherit]">
      <span className="absolute inset-x-0 -top-10 bottom-0 mx-auto w-[min(100%,64rem)] blur-3xl"><span className="absolute inset-0 [clip-path:polygon(42%_0,58%_0,92%_100%,8%_100%)]" style={{ background: tone === "ink" ? "linear-gradient(rgb(255 238 220 / 0.34), rgb(255 238 220 / 0.1) 62%, transparent 92%)" : "linear-gradient(#fff, rgb(255 255 255 / 0.6) 60%, transparent 92%)" }} /></span>
    </span>
  );
}
export function Floor({ tone = "ink" }: { tone?: Tone }) {
  return (
    <span aria-hidden="true" className="pointer-events-none absolute inset-0 -z-10">
      <span className="absolute inset-x-0 bottom-0 h-1/5 [mask-image:linear-gradient(90deg,transparent,#000_30%,#000_70%,transparent)]" style={{ background: tone === "ink" ? "linear-gradient(rgb(255 240 224 / 0.1), transparent)" : "linear-gradient(rgb(8 10 18 / 0.05), transparent)" }} />
      <span className="absolute inset-x-0 bottom-0 mx-auto h-[22%] w-[min(86%,46rem)] rounded-[50%] blur-xl" style={{ background: `radial-gradient(closest-side, ${tone === "ink" ? "rgb(255 236 214 / 0.42)" : "#fff"}, transparent)` }} />
    </span>
  );
}

/** How wide a picture is for its height, as soon as it is known, and whether it came at all. */
function usePicture(src: string | null) {
  const [seen, setSeen] = React.useState<{ src: string | null; ratio: number | null; broken: boolean }>({ src, ratio: null, broken: false });
  const now = seen.src === src ? seen : { ratio: null, broken: false };
  const measure = (image: HTMLImageElement | null) => { if (!image?.complete || !image.naturalWidth) return; const ratio = image.naturalWidth / image.naturalHeight; setSeen((before) => (before.src === src && before.ratio === ratio ? before : { src, ratio, broken: false })); };
  return { ratio: now.ratio, missing: !src || now.broken, of: { ref: measure, onLoad: (event: React.SyntheticEvent<HTMLImageElement>) => measure(event.currentTarget), onError: () => setSeen({ src, ratio: null, broken: true }) } };
}
const NoPicture = () => <span className="flex size-full flex-col items-center justify-center gap-2 bg-mist text-slate"><Icon name="package" size={44} strokeWidth={1.5} /><span className="type-bm">No picture yet</span></span>;

/** A picture in its own proportions, as large as its place allows. A shop's cut-outs and photographs both hang on white, so nothing is lost in the dark. */
export function Hung({ src, size, eager, className, children }: { src: string | null; size: number; eager?: boolean; className?: string; children?: React.ReactNode }) {
  const { ratio: own, missing, of } = usePicture(src), ratio = Math.min(1.5, Math.max(0.66, own ?? 1));
  return (
    <span className={cn("relative block w-[min(var(--w),calc(var(--h)*var(--ratio)))] overflow-hidden rounded-2xl bg-white", className)} style={{ "--ratio": ratio, aspectRatio: ratio } as React.CSSProperties}>
      {/* eslint-disable-next-line @next/next/no-img-element -- merchants' pictures come from Shopify's own CDN, already sized */}
      {missing ? <NoPicture /> : <img {...of} src={pictureUrl(src!, size)} alt="" width={size} height={size} draggable={false} loading={eager ? "eager" : "lazy"} decoding="async" className="size-full object-cover" />}
      {children}
    </span>
  );
}

/** A picture on the wall of all products: every one a square, so the wall is calm. One that is nearly square fills it; a tall or a wide one is shown whole. */
export function OnWall({ src, size, className }: { src: string | null; size: number; className?: string }) {
  const { ratio, missing, of } = usePicture(src), fills = ratio !== null && ratio > 0.74 && ratio < 1.35;
  return (
    <span className={cn("block aspect-square w-full overflow-hidden rounded-2xl bg-mist", className)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      {missing ? <NoPicture /> : <img {...of} src={pictureUrl(src!, size)} alt="" width={size} height={size} loading="lazy" decoding="async" className={cn("size-full mix-blend-multiply transition-transform duration-500 ease-out-expo group-hover:scale-[1.035] motion-reduce:transition-none", fills ? "object-cover" : "object-contain")} />}
    </span>
  );
}

interface GalleryProps<T extends GalleryItem> {
  items: readonly T[];
  /** What the row is, for whoever cannot see it. */
  label: string;
  /** The product that stands in the light first. Another one here later walks into it. */
  first?: string | null;
  tone?: Tone;
  size?: "large" | "small";
  /** A product was brought into the light. */
  onLight?: (item: T) => void;
  /** The product in the light was pressed. `openWords` says what that does. */
  onOpen: (item: T) => void;
  openWords: string;
  head?: React.ReactNode;
  className?: string;
  tour?: string;
  /** The words under the product in the light. */
  children: (item: T) => React.ReactNode;
}

export function Gallery<T extends GalleryItem>({ items, label, first, tone = "ink", size = "large", onLight, onOpen, openWords, head, className, tour, children }: GalleryProps<T>) {
  const count = items.length, find = (id: string | null | undefined) => items.findIndex((item) => item.id === id);
  const [lit, setLit] = React.useState<{ id: string | null; from: string | null }>({ id: first ?? null, from: null }), [asked, setAsked] = React.useState(first);
  if (asked !== first) { setAsked(first); if (first && first !== lit.id) setLit({ id: first, from: lit.id }); }
  const at = Math.max(0, find(lit.id)), before = find(lit.from), now = items[at];
  const row = React.useRef<HTMLUListElement>(null), drag = React.useRef<{ x: number; moved: boolean } | null>(null), dragged = React.useRef(false);

  const show = (index: number) => {
    const item = items[((index % count) + count) % count];
    if (item === now) return;
    setLit({ id: item.id, from: now.id });
    onLight?.(item);
  };
  const press = (index: number) => { if (dragged.current) return; if (index === at) onOpen(now); else show(index); };
  const keys = (event: React.KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (!step || count < 2) return;
    event.preventDefault();
    show(at + step);
    row.current?.querySelectorAll<HTMLButtonElement>(":scope > li > button")[(at + step + count) % count]?.focus({ preventScroll: true });
  };
  // The row follows the finger, and goes one product on when it was moved far enough. Up and down stays the page's own.
  const release = (event: React.PointerEvent) => {
    const from = drag.current;
    drag.current = null;
    if (!from?.moved) return;
    const way = event.clientX - from.x;
    row.current?.style.removeProperty("--drag"); row.current?.removeAttribute("data-held");
    if (event.type === "pointerup" && Math.abs(way) > 44) show(at + (way < 0 ? 1 : -1));
    setTimeout(() => { dragged.current = false; }); // after the click that ends the movement
  };
  const follow = {
    onPointerDown: (event: React.PointerEvent) => { if (event.button === 0 && count > 1) drag.current = { x: event.clientX, moved: false }; },
    onPointerMove: (event: React.PointerEvent) => {
      const from = drag.current;
      if (!from) return;
      const way = event.clientX - from.x;
      if (!from.moved && Math.abs(way) < 8) return;
      if (!from.moved) { from.moved = true; dragged.current = true; event.currentTarget.setPointerCapture(event.pointerId); row.current?.setAttribute("data-held", ""); }
      row.current?.style.setProperty("--drag", `${way * 0.8}px`);
    },
    onPointerUp: release, onPointerCancel: release,
  };

  if (!now) return null;
  const dark = tone === "ink", shade = (part: number) => `color-mix(in srgb, var(--color-${tone}) ${part * 100}%, transparent)`;
  const arrow = (step: 1 | -1) => (
    <button type="button" onClick={() => show(at + step)} aria-label={step > 0 ? "Next product" : "Previous product"} className={cn("flex size-12 shrink-0 items-center justify-center rounded-full border transition-colors", dark ? "border-white/25 hover:bg-white/12" : "border-line bg-white hover:border-steel")}><Icon name={step > 0 ? "arrow-right" : "arrow-left"} size={20} /></button>
  );
  return (
    <section data-tour={tour} aria-label={label} className={cn("relative isolate flex min-w-0 flex-col rounded-3xl", dark ? "bg-ink text-white" : "bg-mist", className)}>
      {dark && <Lamp />}
      {head && <div className="relative z-20 px-5 pt-5 md:px-8 md:pt-7">{head}</div>}
      <div className={"@container relative z-10 flex flex-1 flex-col justify-end"}>
        <Floor tone={tone} />
        <div role="group" aria-roledescription="carousel" aria-label={count > 1 ? `${label}. Use the arrow keys for another product` : label} onKeyDown={keys} {...follow}
          className={cn("relative touch-pan-y select-none overflow-x-clip pb-[7%] pt-6 [--gap:0.875rem] @2xl:[--gap:2.5cqw] @2xl:pb-10", size === "large" ? "[--h:calc(var(--w)*1.08)] [--w:min(64cqw,17rem,34svh)] @2xl:[--w:min(clamp(16rem,29cqw,29rem),max(16rem,38svh))]" : "[--h:var(--w)] [--w:min(56cqw,14rem)] @2xl:[--w:min(clamp(13rem,27cqw,22rem),max(13rem,34svh))]")}>
          <ul ref={row} className="group/row relative h-(--h)">
            {items.map((item, i) => {
              const place = placeOf(i, at, count), seen = inSight(place, count), side = Math.sign(place), { x, up, scale, near, far } = PLACES[Math.min(2, Math.abs(place))];
              // Whoever goes round the back of the row comes up out of the dark on the other side, and never crosses the light.
              const round = before >= 0 && Math.abs(place - placeOf(i, before, count)) > count / 2;
              return (
                <li key={item.id} style={{ transform: `translate3d(calc(-50% + ${side} * ${x} + var(--drag, 0px)), ${up}, 0) scale(${scale})`, zIndex: 3 - Math.abs(place) }}
                  className={cn("absolute bottom-0 left-1/2 origin-bottom duration-[650ms] ease-out-expo group-data-held/row:transition-none motion-reduce:transition-none", round ? "animate-[fade-in_.65s_both]" : "transition-[transform,visibility]", !seen && "invisible")}>
                  <button type="button" onClick={() => press(i)} aria-current={place === 0 ? "true" : undefined} aria-label={place === 0 ? `${openWords}: ${item.name}` : `Bring into the light: ${item.name}`}
                    className={cn("group block rounded-2xl outline-offset-4", dark && "focus-visible:outline-white")}>
                    <Hung src={item.picture} size={size === "large" ? 440 : 340} eager={Math.abs(place) < 2} className={cn("transition-shadow duration-[650ms]", place === 0 && (dark ? "shadow-[0_30px_80px_-12px_rgb(255_226_196_/_0.3)]" : "shadow-high"))}>
                      {/* The side that faces the lamp stays lighter. One shade for each side, so a product that passes through the light changes smoothly. */}
                      {([1, -1] as const).map((to) => <span key={to} aria-hidden="true" style={{ opacity: side === to ? 1 : 0, background: `linear-gradient(${to > 0 ? 90 : 270}deg, ${shade(near)}, ${shade(far)})` }} className="absolute -inset-px transition-opacity duration-[650ms] group-hover:opacity-35! group-hover:duration-200 motion-reduce:transition-none" />)}
                    </Hung>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
      <div className="relative z-10 flex items-center justify-center gap-3 px-4 pb-7 md:gap-8 md:px-8 md:pb-9">
        {count > 1 && <span className="max-md:hidden">{arrow(-1)}</span>}
        <div className="flex min-w-0 flex-1 flex-col items-center gap-5 md:max-w-[36rem]">
          {/* Every product's words lie in the same place, and only those of the one in the light show. So the page below stays still. */}
          <div className="grid w-full">{items.map((item) => <div key={item.id} inert={item !== now} aria-hidden={item === now ? undefined : true} data-lit={item === now || undefined} className={cn("col-start-1 row-start-1 flex min-w-0 flex-col items-center gap-4 text-center", item === now ? lit.from && "arrive" : "invisible")}>{children(item)}</div>)}</div>
          {count > 1 && <span className="flex gap-3 md:hidden">{arrow(-1)}{arrow(1)}</span>}
        </div>
        {count > 1 && <span className="max-md:hidden">{arrow(1)}</span>}
      </div>
      <p role="status" className="sr-only">{lit.from ? `${now.name}, ${at + 1} of ${count}` : ""}</p>
    </section>
  );
}

/** The name of the product in the light, and the one thing worth knowing about it. */
export function Lit({ name, children, dark = true }: { name: string; children?: React.ReactNode; dark?: boolean }) {
  return <div className="flex flex-col items-center gap-1.5"><h3 className="line-clamp-2 type-hl @wide/page:text-[2rem] @wide/page:leading-[2.375rem]">{name}</h3>{children && <p className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1 type-bl", dark ? "text-ink-muted" : "text-slate")}>{children}</p>}</div>;
}
/** A quiet way on, beside the button that matters. */
export const litLink = "inline-flex min-h-11 items-center gap-1.5 px-2 type-ll underline decoration-1 underline-offset-[3px] hover:decoration-2";
