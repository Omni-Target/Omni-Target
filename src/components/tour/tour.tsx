"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { cn } from "@/lib/utils";
import { placeCard, type Box, type Spot } from "./place";
import { mayOffer, readTourMemory, rememberTour } from "./tour-memory";
import { TOURS, type TourName, type TourStop } from "./tours";

interface TourState { page: TourName | null; ready: boolean }
interface TourContextValue { register: (name: TourName, ready: boolean) => () => void; start: () => void }
const TourContext = React.createContext<TourContextValue>({ register: () => () => {}, start: () => {} });

/**
 * Offers the page's tour once and plays it on request. `ready`: the page shows what the tour speaks about; there is no offer while a
 * page loads, while an ad is being written, or when something went wrong.
 */
export function usePageTour(name: TourName, ready: boolean) {
  const { register } = React.useContext(TourContext);
  React.useEffect(() => register(name, ready), [name, ready, register]);
}
export const useTourStart = () => React.useContext(TourContext).start;

const PLAY = "ot-tour-play";

export function TourProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = React.useState<TourState>({ page: null, ready: false });
  const [showing, setShowing] = React.useState<{ name: TourName; stops: TourStop[]; at: number } | null>(null);
  const [offering, setOffering] = React.useState<TourName | null>(null);
  const opener = React.useRef<HTMLElement | null>(null);

  const [path, setPath] = React.useState(pathname);
  if (path !== pathname) { setPath(pathname); setShowing(null); setOffering(null); }

  const play = React.useCallback((name: TourName) => {
    // Only the stops whose part is really on the page.
    const stops = TOURS[name].stops.filter((stop) => visible(stop.at));
    setOffering(null);
    if (stops.length) setShowing({ name, stops, at: 0 });
  }, []);

  const register = React.useCallback((name: TourName, ready: boolean) => {
    setState({ page: name, ready });
    return () => { setState((now) => (now.page === name ? { page: null, ready: false } : now)); setShowing(null); setOffering(null); };
  }, []);

  React.useEffect(() => {
    if (!state.page || !state.ready) return;
    const name = state.page;
    let asked = false;
    try { asked = sessionStorage.getItem(PLAY) === "1"; if (asked) sessionStorage.removeItem(PLAY); } catch { /* nothing remembered */ }
    // After the page has settled, so that the offer does not arrive together with the numbers.
    const timer = setTimeout(() => {
      if (asked) play(name);
      else if (mayOffer(readTourMemory(userId), name) && TOURS[name].stops.some((stop) => visible(stop.at))) setOffering(name);
    }, asked ? 150 : 900);
    return () => clearTimeout(timer);
  }, [state, userId, play]);

  const start = React.useCallback(() => {
    opener.current = document.activeElement as HTMLElement | null;
    if (state.page && state.ready) { rememberTour(userId, state.page, false); play(state.page); return; }
    // A page without a tour of its own, or with nothing to show yet: the tour of Home.
    try { sessionStorage.setItem(PLAY, "1"); } catch { /* Home then opens without it */ }
    router.push("/dashboard");
  }, [state, userId, play, router]);

  const end = React.useCallback(() => { setShowing(null); opener.current?.focus?.(); opener.current = null; }, []);
  const refuse = (name: TourName) => { rememberTour(userId, name, true); setOffering(null); };

  const value = React.useMemo(() => ({ register, start }), [register, start]);
  return (
    <TourContext.Provider value={value}>
      {children}
      {offering && !showing && <Offer name={offering} onNo={() => refuse(offering)} onYes={() => { rememberTour(userId, offering, false); play(offering); }} />}
      {showing && <Stop key={showing.at} stop={showing.stops[showing.at]!} at={showing.at} of={showing.stops.length} onBack={showing.at > 0 ? () => setShowing({ ...showing, at: showing.at - 1 }) : null} onNext={() => (showing.at + 1 < showing.stops.length ? setShowing({ ...showing, at: showing.at + 1 }) : end())} onEnd={end} />}
    </TourContext.Provider>
  );
}

const partOf = (name: string) => Array.from(document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`)).find((el) => getComputedStyle(el).visibility !== "hidden" && (el.offsetParent !== null || getComputedStyle(el).position === "fixed")) ?? null;
const visible = (name: string) => partOf(name) !== null;

/** The small corner that points from the card to the part. */
const notchAt = ({ side, at }: NonNullable<Spot["notch"]>): React.CSSProperties => (side === "left" || side === "right" ? { [side]: -7, top: at } : { [side]: -7, left: at });

/** The offer stands by "Show me around", so that people learn where to find it again. */
function Offer({ name, onNo, onYes }: { name: TourName; onNo: () => void; onYes: () => void }) {
  const tour = TOURS[name];
  const titleId = React.useId();
  const [stand, setStand] = React.useState<{ left: number; bottom: number } | null>(null);
  React.useEffect(() => {
    const measure = () => {
      const help = partOf("help")?.getBoundingClientRect();
      setStand(help ? { left: help.right + 18, bottom: Math.max(16, window.innerHeight - help.bottom - 22) } : null);
    };
    measure();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onNo(); };
    window.addEventListener("resize", measure);
    document.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("resize", measure); document.removeEventListener("keydown", onKey); };
  }, [onNo]);
  return (
    <section role="dialog" aria-modal="false" aria-labelledby={titleId} style={stand ?? undefined} className={cn("arrive fixed z-70 flex w-[23.25rem] max-w-[calc(100vw-1rem)] flex-col gap-3.5 rounded-[22px] bg-white pb-4 pl-5 pr-4.5 pt-4.5 shadow-help", !stand && "bottom-[calc(5.375rem+env(safe-area-inset-bottom))] left-2 md:bottom-4")}>
      {stand && <span aria-hidden="true" className="absolute -left-[7px] bottom-[34px] size-3.5 rotate-45 rounded-[3px] bg-white" />}
      <div className="flex items-start gap-3.5">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-lagoon-600 text-white"><Icon name="compass" size={23} /></span>
        <div className="flex flex-1 flex-col gap-0.5"><h2 id={titleId} className="type-hs text-[1.0625rem]">{tour.ask}</h2><p className="type-bm text-slate">{tour.lead}</p></div>
      </div>
      <div className="flex items-center justify-between"><Button variant="ghost" onClick={onNo}>Not now</Button><Button onClick={onYes}>Show me, {tour.stops.length} stops</Button></div>
    </section>
  );
}

/** One stop: a ring round the real thing and a card beside it. The page stays open, scrolls and can be used. */
function Stop({ stop, at, of, onBack, onNext, onEnd }: { stop: TourStop; at: number; of: number; onBack: (() => void) | null; onNext: () => void; onEnd: () => void }) {
  const card = React.useRef<HTMLElement>(null);
  const titleId = React.useId();
  const textId = React.useId();
  const [frame, setFrame] = React.useState<{ ring: Box; spot: Spot | null } | null>(null);

  React.useLayoutEffect(() => {
    const target = partOf(stop.at);
    if (!target) return;
    const quiet = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ block: target.offsetHeight > window.innerHeight * 0.6 ? "start" : "center", behavior: quiet ? "auto" : "smooth" });
    let raf = 0;
    const measure = () => {
      raf = 0;
      const r = target.getBoundingClientRect();
      const phone = window.innerWidth < 768;
      const pad = phone ? 6 : 12;
      const ring = { x: Math.max(6, r.left - pad), y: r.top - pad, w: 0, h: r.height + pad * 2 };
      ring.w = Math.min(window.innerWidth - 6, r.right + pad) - ring.x;
      // Both widths of the navigation are in the page; the one that is shown takes up room.
      const left = Math.max(0, ...Array.from(document.querySelectorAll<HTMLElement>("[data-nav]"), (nav) => nav.getBoundingClientRect()).filter((box) => box.width > 0).map((box) => box.right));
      setFrame({ ring, spot: phone ? null : placeCard(ring, { w: window.innerWidth, h: window.innerHeight }, { w: 330, h: card.current?.offsetHeight ?? 196 }, left) });
    };
    const soon = () => { raf ||= requestAnimationFrame(measure); };
    measure();
    card.current?.focus({ preventScroll: true });
    window.addEventListener("scroll", soon, { passive: true, capture: true });
    window.addEventListener("resize", soon);
    const watch = new ResizeObserver(soon);
    watch.observe(target);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("scroll", soon, { capture: true }); window.removeEventListener("resize", soon); watch.disconnect(); };
  }, [stop.at]);

  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onEnd(); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onEnd]);

  const spot = frame?.spot;
  const last = at === of - 1;
  return (
    <>
      {frame && <div aria-hidden="true" className="pointer-events-none fixed z-65 rounded-[22px] shadow-[0_0_0_3px_#0b7a83,0_0_0_10px_rgba(11,122,131,.16)]" style={{ left: frame.ring.x, top: frame.ring.y, width: frame.ring.w, height: frame.ring.h }} />}
      <section ref={card} role="dialog" aria-modal="false" aria-labelledby={titleId} aria-describedby={textId} tabIndex={-1} style={spot ? { left: spot.left, top: spot.top } : undefined}
        className={cn("arrive fixed z-70 flex flex-col gap-2.5 rounded-[22px] bg-white pb-4 pl-5 pr-4.5 pt-3.5 shadow-help outline-none", spot ? "w-[20.625rem]" : "inset-x-2 bottom-[calc(5.375rem+env(safe-area-inset-bottom))] md:inset-x-auto md:right-4 md:bottom-4 md:w-[20.625rem]")}>
        {spot?.notch && <span aria-hidden="true" className="absolute size-3.5 rotate-45 rounded-[3px] bg-white" style={notchAt(spot.notch)} />}
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span aria-hidden="true" className="flex items-center gap-1">{Array.from({ length: of }, (_, i) => <span key={i} className={cn("h-[5px] rounded-[3px]", i === at ? "w-5.5" : "w-3", i <= at ? "bg-lagoon-600" : "bg-rest")} />)}</span>
            <span className="type-ls text-slate">{at + 1} of {of}</span>
          </div>
          <button type="button" aria-label="Close the tour" onClick={onEnd} className="-my-1 -mr-2 flex size-11 items-center justify-center rounded-full transition-colors hover:bg-fog"><Icon name="x" size={20} /></button>
        </div>
        <div className="flex flex-col gap-1"><h2 id={titleId} className="type-hm">{stop.title}</h2><p id={textId} className="type-bm">{stop.text}</p></div>
        <div className="flex items-center justify-between pt-1">{onBack ? <Button variant="ghost" onClick={onBack}>Back</Button> : <span />}<Button onClick={onNext}>{last ? "Done" : "Next"}</Button></div>
      </section>
    </>
  );
}
