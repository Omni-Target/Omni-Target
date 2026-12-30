import * as React from "react";
import { Icon } from "@/components/ui/icon";
import { pictureUrl } from "@/components/ui/page-parts";
import type { LiveLine } from "@/lib/campaigns/generation-client";
import { cn } from "@/lib/utils";
import { linesOf } from "./brief-model";

/**
 * The ad as people would see it in their feed (Claude Design, file 01). It is a drawing of the merchant's own ad: nothing in it that Meta
 * would add, such as likes or comments, is made up.
 */
const isVideo = (url: string) => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url);
export const initialsOf = (name: string) => name.split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "?";

export function AdPicture({ src, name, className }: { src: string | null; name: string; className?: string }) {
  if (!src) return <div className={cn("flex flex-col items-center justify-center gap-2 bg-orange-50 px-6 text-center text-slate", className)}><Icon name="image" size={30} /><p className="type-bs">This ad was written without a picture</p></div>;
  if (isVideo(src)) return <video src={src} controls muted playsInline preload="metadata" aria-label={`The video for ${name}`} className={cn("bg-ink object-contain", className)} />;
  // eslint-disable-next-line @next/next/no-img-element -- the merchant's own picture, shown exactly as it is
  return <img src={pictureUrl(src, 520)} alt={`The picture for ${name}`} className={cn("bg-orange-50 object-contain", className)} />;
}

export interface AdCardProps {
  brand: string;
  picture: string | null;
  product: string;
  /** Null: not known, and then the ad shows none. */
  domain: string | null;
  main: React.ReactNode;
  headline: React.ReactNode;
  detail: React.ReactNode;
  button: React.ReactNode;
  className?: string;
}
export function AdCard({ brand, picture, product, domain, main, headline, detail, button, className }: AdCardProps) {
  return (
    <article aria-label={`The ad for ${product}`} className={cn("relative w-full shrink-0 rounded-[1.25rem] bg-white shadow-high", className)}>
      <div className="flex items-center gap-2.5 px-4 pb-1.5 pt-3.5">
        <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-ink type-ls text-white">{initialsOf(brand)}</span>
        <div className="min-w-0"><p className="truncate type-tm">{brand}</p><p className="type-bs text-slate">Sponsored</p></div>
      </div>
      <div className="flex flex-col gap-0.5 px-2 pb-2.5">{main}</div>
      <AdPicture src={picture} name={product} className="aspect-square w-full" />
      <div className="flex items-center gap-2 rounded-b-[1.25rem] bg-mist py-3 pl-2 pr-3.5">
        <div className="min-w-0 flex-1">{domain && <p className="truncate px-2 type-bs text-slate">{domain}</p>}{headline}{detail}</div>
        {button}
      </div>
    </article>
  );
}

export const WORDS = { text: "type-at", head: "type-ah", detail: "type-bs text-slate", say: "type-hl" } as const;
export type LinePart = keyof typeof WORDS;

/** Lines that are still to come: as many dashes as a line would take. */
export function Dashes({ rows, className }: { rows: number; className?: string }) {
  return <span aria-hidden="true" className={cn("flex flex-col gap-3.5 px-2 py-2.5", className)}>{Array.from({ length: rows }, (_, i) => <span key={i} className={cn("border-t-[1.5px] border-dashed border-line", i > 0 && i === rows - 1 && "w-3/5")} />)}</span>;
}
const Caret = () => <span aria-hidden="true" className="ml-0.5 inline-block h-[1.1em] w-[2px] translate-y-[0.2em] animate-pulse bg-orange motion-reduce:animate-none" />;

/** Words as they arrive. They are the writer's own, and no line is ever cut up to look as if it were being typed. */
export function LiveWords({ line, part, rows }: { line: LiveLine | undefined; part: LinePart; rows: number }) {
  if (!line?.text) return line?.state === "writing" ? <p className="px-2 py-1"><Caret /></p> : <Dashes rows={rows} />;
  const lines = part === "text" ? linesOf(line.text) : [line.text];
  return lines.map((text, i) => (
    <p key={i} className={cn("rounded-lg px-2 py-1 transition-colors", WORDS[part], line.state === "checking" && "bg-lagoon-50")}>{text}{line.state === "writing" && i === lines.length - 1 && <Caret />}</p>
  ));
}

export function Line({ part, look = "rest", children }: { part: LinePart; look?: "rest" | "question" | "answered"; children: React.ReactNode }) {
  return <p className={cn("rounded-lg px-2 py-1", WORDS[part], look === "question" && "bg-caution-soft text-ink outline-[1.5px] outline-dashed outline-caution")}>{children}</p>;
}

/** One way to start the video: whose idea it is, and the line someone says first. */
export function OpeningCard({ angle, first, waiting, on, question, onOpen }: { angle: string; first: React.ReactNode; waiting?: boolean; on?: boolean; question?: boolean; onOpen?: () => void }) {
  const box = "relative flex min-h-27 min-w-0 flex-1 flex-col justify-between gap-2 px-3.5 pb-3.5 pt-3 text-left @min-[100rem]/page:min-h-34 @min-[100rem]/page:px-5 @min-[100rem]/page:pt-4";
  if (waiting) return <div className={cn(box, "rounded-xl border border-dashed border-line")}><p className="truncate type-bs text-slate">{angle}</p><Dashes rows={2} className="px-0" /></div>;
  const inside = <><span className="block truncate type-bs text-slate">{angle}</span><span className="line-clamp-4 block type-hs @min-[100rem]/page:type-hm">{first}</span></>;
  if (!onOpen) return <div className={cn(box, "rounded-xl border border-hair bg-white")}>{inside}</div>;
  return (
    <button type="button" aria-pressed={on} onClick={onOpen} className={cn(box, "border bg-white transition-colors", on ? "rounded-t-xl border-white" : "rounded-xl border-hair hover:border-steel", question && "border-dashed border-caution bg-caution-soft")}>
      {inside}{on && <span aria-hidden="true" className="absolute -inset-x-1 -bottom-1.5 h-1.5 rounded-[2px] bg-orange" />}
    </button>
  );
}
