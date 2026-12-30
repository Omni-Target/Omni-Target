"use client";

import * as React from "react";
import { Glyph, Icon, type IconName } from "@/components/ui/icon";
import { roleWords } from "@/components/products/product-view";
import { ProductPicture } from "@/components/ui/page-parts";
import { money } from "@/lib/currency";
import type { StoreProduct } from "@/lib/store-data";
import { cn } from "@/lib/utils";
import type { Look, Part } from "./answers";

/** What stands round the work in the studio (Claude Design, file 01): the bar, the sentence, the next step, and the room for the rest. */

export interface Status { icon: IconName; text: string; look?: "busy" | "good" | "ask" | "stop" }
const STATUS = { busy: "bg-orange-50 text-orange-text", good: "bg-pass-soft text-pass", ask: "bg-caution-soft text-caution", stop: "bg-fog text-ink" } as const;

export function StudioBar({ picture, name, product, currency, status, onProduct, onClose }: { picture: string | null; name: string | null; product: StoreProduct | null; currency?: string; status?: Status | null; onProduct?: () => void; onClose: () => void }) {
  const role = product ? roleWords(product) : null;
  const inside = <><span className="flex min-w-0 flex-col text-left"><span className="type-bs text-slate">Product</span><span className="truncate type-hs @min-[100rem]/page:type-hm">{name ?? "None chosen yet"}</span></span>{onProduct && <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-fog"><Icon name="chevron-down" size={16} /></span>}</>;
  return (
    <header className="hidden h-21 shrink-0 items-center gap-5 border-b border-hair px-6 md:flex @min-[100rem]/page:gap-8 @min-[100rem]/page:px-10">
      <span className="relative shrink-0 pb-1.5"><ProductPicture src={picture} size={52} className="bg-white object-contain" />{name && <span aria-hidden="true" className="absolute -inset-x-1.5 bottom-0 h-1.5 bg-orange" />}</span>
      {onProduct ? <button type="button" onClick={onProduct} aria-label={name ? `Product: ${name}. Choose another` : "Choose a product"} className="-mx-2 flex min-w-0 items-center gap-3 rounded-xl px-2 py-1.5 transition-colors hover:bg-mist">{inside}</button> : <div className="flex min-w-0 items-center gap-3">{inside}</div>}
      {role && <span className="hidden shrink-0 items-center gap-2 border-l border-hair pl-5 type-tm text-lagoon-600 @5xl/page:flex @min-[100rem]/page:pl-8"><Glyph name={role.glyph} size={26} />{role.name}</span>}
      {product && product.price > 0 && currency && <span className="hidden shrink-0 border-l border-hair pl-5 type-tm @5xl/page:block @min-[100rem]/page:pl-8">{money(product.price, currency)}</span>}
      <span className="flex-1" />
      {status && <span role="status" className={cn("flex h-9 shrink-0 items-center gap-1.5 rounded-full pl-2.5 pr-3.5 type-ls", STATUS[status.look ?? "stop"])}><Icon name={status.icon} size={16} />{status.text}</span>}
      <button type="button" onClick={onClose} className="flex h-11 shrink-0 items-center gap-2 rounded-full border border-hair px-4 type-ll transition-colors hover:bg-mist"><span className="max-@4xl/page:sr-only">Close the studio</span><Icon name="x" size={18} /></button>
    </header>
  );
}

const LOOKS: Record<Look, string> = {
  active: "rounded-lg bg-orange-100 px-1.5 shadow-[inset_0_-4px_0_#ff6a00]", chosen: "border-b-[3px] border-ink hover:bg-mist", suggested: "border-b-[3px] border-dashed border-lagoon-600 text-lagoon-600 hover:bg-lagoon-50",
  open: "border-b-[3px] border-dotted border-steel text-steel hover:bg-mist",
};
/** The ad, asked for in one sentence. Every underlined word is an answer that can be changed. */
export function Sentence({ said, only, small, onPart }: { said: Record<Part, { look: Look; words: string }>; /** The answers that can still be changed: all of them, when nothing is said. */ only?: readonly Part[]; small?: boolean; onPart?: (part: Part) => void }) {
  const word = (part: Part, ask: string) => {
    const { look, words } = said[part];
    if (!onPart || (only && !only.includes(part))) return <span>{words}</span>;
    // A real button would not break over two lines, and a long product name has to.
    return <span role="button" tabIndex={0} aria-label={`${ask}: ${words}${look === "suggested" ? ", our suggestion" : ""}. Change`} onClick={() => onPart(part)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onPart(part); } }} className={cn("cursor-pointer rounded-sm [box-decoration-break:clone] transition-colors", LOOKS[look])}>{words}</span>;
  };
  return (
    <p data-tour="sentence" className={cn("text-pretty font-display font-semibold tracking-[-0.026em]", small ? "text-[1.25rem] leading-8 @min-[100rem]/page:text-[1.5rem] @min-[100rem]/page:leading-[2.375rem]" : "text-[1.75rem] leading-[2.625rem] md:text-[1.375rem] md:leading-[2.125rem] @min-[74rem]/page:text-[1.75rem] @min-[74rem]/page:leading-[2.625rem] @min-[100rem]/page:text-[2.125rem] @min-[100rem]/page:leading-[3.125rem]")}>
      Write an ad for {word("product", "Product")} to {word("goal", "Goal")} in {word("voice", "Voice")} with {word("media", "Picture")}.
    </p>
  );
}

const clock = (from: number, now: number) => { const seconds = Math.max(0, Math.floor((now - from) / 1000)); return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`; };
/** How long it has been going on. Counted, never guessed: nobody knows how long is left. */
export function Clock({ from }: { from: number }) {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1_000); return () => clearInterval(timer); }, []);
  return <span aria-label="Time so far" role="timer" aria-live="off" className="type-fm tabular-nums">{clock(from, now)}</span>;
}

/** What happens now, and the one thing to do about it. */
export function Next({ icon, colour, title, text, time, children }: { icon?: IconName; colour?: string; title?: string; text?: React.ReactNode; time?: number; children?: React.ReactNode }) {
  return (
    <section aria-label="What to do next" className="flex flex-col gap-3 border-t border-hair pt-5 max-@min-[74rem]/page:border-t-0 max-@min-[74rem]/page:pt-0">
      {title && <div aria-live="polite" className="flex items-start gap-2.5">{icon && <Icon name={icon} size={22} className={cn("mt-0.5 shrink-0", colour)} />}<h2 className="flex-1 type-hm @min-[100rem]/page:text-[1.5rem] @min-[100rem]/page:leading-[1.875rem]">{title}</h2>{time !== undefined && <Clock from={time} />}</div>}
      {title && text && <p className="type-bm text-slate @min-[100rem]/page:text-[0.9375rem] @min-[100rem]/page:leading-[1.4375rem]">{text}</p>}
      {children}
      {!title && text && <p className="type-bm text-slate @min-[100rem]/page:text-[0.9375rem] @min-[100rem]/page:leading-[1.4375rem]">{text}</p>}
    </section>
  );
}

export interface FrameProps {
  bar: React.ReactNode;
  /** The sentence, and what to do next. Beside each other over the stage on a tablet, and in the column on a desktop. */
  sentence: React.ReactNode;
  next: React.ReactNode;
  /** Under the next step, where there is a column for it. */
  under?: React.ReactNode;
  stage: React.ReactNode;
  view?: string;
  finished?: boolean;
  aside: React.ReactNode;
  strip?: React.ReactNode;
  /** On a phone: what the brief is, in one row, and the bar at the thumb. */
  row?: React.ReactNode;
  thumb?: React.ReactNode;
  /** On a phone the answers are given in the sentence itself, so the stage stays away. */
  hideStageOnPhone?: boolean;
}

/** A side column with more in it than fits scrolls by itself. The margin keeps focus rings whole. */
const COLUMN = "@min-[74rem]/page:desk:-mx-2 @min-[74rem]/page:desk:min-h-0 @min-[74rem]/page:desk:overflow-y-auto @min-[74rem]/page:desk:overscroll-contain @min-[74rem]/page:desk:px-2 @min-[74rem]/page:desk:pb-4";

/**
 * Three columns where there is room, the stage under the sentence on a tablet, and one thing at a time on a phone. All of the width is used.
 * The frame is as high as the window: the stage in the middle scrolls, and what stands round it stays. `view`: what is on the stage; another
 * view begins at its top.
 */
export function Frame({ bar, sentence, next, under, stage, view, finished, aside, strip, row, thumb, hideStageOnPhone }: FrameProps) {
  const canvas = React.useRef<HTMLElement>(null);
  React.useEffect(() => { canvas.current?.scrollTo?.({ top: 0 }); }, [view]);
  return (<>
    <div className="@container/page flex min-h-0 w-full flex-1 flex-col">
      {bar}
      {row && <div className="md:hidden">{row}</div>}
      <div className={cn("mx-auto grid w-full max-w-[150rem] flex-1 grid-cols-1 gap-5 md:grid-cols-[minmax(0,1fr)_17rem] md:gap-x-8 md:px-6 md:py-6 desk:min-h-0 desk:grid-rows-[auto_minmax(0,1fr)_auto]", "@min-[74rem]/page:grid-cols-[clamp(17.5rem,21cqw,25rem)_minmax(0,1fr)_clamp(17.5rem,21cqw,25rem)] @min-[74rem]/page:gap-6 @min-[74rem]/page:desk:grid-rows-[minmax(0,1fr)] @min-[100rem]/page:gap-9 @min-[100rem]/page:px-9 @grand/page:gap-14", thumb && "max-md:pb-28")}>
        <div className={cn("contents", "@min-[74rem]/page:flex @min-[74rem]/page:flex-col @min-[74rem]/page:gap-7 @min-[74rem]/page:pt-2", COLUMN)}>
          <div className="max-md:hidden">{sentence}</div>
          <div className="max-md:hidden">{next}</div>
          {under && <div className="hidden @min-[74rem]/page:block">{under}</div>}
        </div>
        <section ref={canvas} aria-label="The studio" data-tour="stage" tabIndex={0} className={cn("@container/stage relative min-w-0 rounded-t-[2.25rem] transition-colors duration-500 focus-visible:-outline-offset-2 md:col-span-2 md:rounded-[2.25rem] desk:min-h-0 desk:overflow-y-auto desk:overscroll-contain @min-[74rem]/page:col-span-1", finished ? "bg-orange-100" : "bg-mist", hideStageOnPhone && "max-md:hidden")}>
          <div className="flex min-h-full flex-col px-4 pb-6 pt-6 md:min-h-[34rem] md:p-8 desk:min-h-full @min-[100rem]/page:p-12">{stage}</div>
        </section>
        {strip && <div className="max-md:hidden md:col-span-2 @min-[74rem]/page:hidden">{strip}</div>}
        <aside aria-label="About this ad" data-tour="facts" className={cn("hidden min-w-0 @min-[74rem]/page:block", COLUMN)}>{aside}</aside>
      </div>
    </div>
    {/* Outside the container: inside it, "fixed" would mean the page and not the screen. */}
    {thumb && <div className="fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-30 border-t border-hair bg-white px-4 py-3 md:hidden">{thumb}</div>}
  </>);
}

export function PhoneRow({ title, text, onOpen }: { title: string; text: string; onOpen?: () => void }) {
  const inside = <><span className="flex min-w-0 flex-1 flex-col text-left"><span className="truncate type-tm">{title}</span><span className="truncate type-bs text-slate">{text}</span></span>{onOpen && <Icon name="chevron-down" size={20} className="shrink-0" />}</>;
  const box = "flex min-h-14 w-full items-center gap-3 border-t border-hair px-4 py-2";
  return onOpen ? <button type="button" onClick={onOpen} className={box}>{inside}</button> : <div className={box}>{inside}</div>;
}
