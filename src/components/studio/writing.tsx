"use client";

import { AdCard, type LinePart, LiveWords, OpeningCard } from "@/components/briefs/ad-card";
import { EditableLine, type LineResult } from "@/components/briefs/line-editor";
import { CheckedProduct } from "@/components/meta/scene";
import { Icon, type IconName } from "@/components/ui/icon";
import type { SectionId } from "@/lib/campaigns/generation-events";
import type { LiveLine, Writing } from "@/lib/campaigns/generation-client";
import { cn } from "@/lib/utils";
import { setLiveEdit, useLiveEdits } from "./live-edits";
import { StageHead } from "./stages";

/** The ad while it is being written (Claude Design, file 01 D10 to D13): the writer's own words as they come, always marked as a draft until they are checked. */

/** The line someone says first in opening `n`. */
const hook = (writing: Writing, n: number) => writing.lines[`hook_${n}.primary_text_hook` as SectionId];
const OPENINGS = [1, 2, 3] as const;
export const anyWords = (writing: Writing) => Object.keys(writing.lines).length > 0;

type Step = { title: string; look: "waiting" | "writing" | "done" | "checking"; note: string };
const NOTE = { waiting: "Not started", writing: "Writing now", done: "Written", checking: "Being checked" } as const;
/** The same steps the server reports, and no others. */
export function stepsOfWriting(writing: Writing): Step[] {
  const { phase, checked } = writing, of = (lines: Array<LiveLine | undefined>): Step["look"] => {
    const there = lines.filter((line): line is LiveLine => line !== undefined);
    return !there.length ? "waiting" : there.length === lines.length && there.every((line) => line.state !== "writing") ? "done" : "writing";
  };
  const hooks = OPENINGS.map((n) => hook(writing, n)), reviewing = phase === "reviewing";
  const step = (title: string, look: Step["look"], note?: string): Step => ({ title, look, note: note ?? NOTE[look] });
  const after = checked || reviewing || phase === "saving" ? "done" : null;
  return [
    step("Main text", after ?? of([writing.lines.primaryText])), step("Headline", after ?? of([writing.lines.headline, writing.lines.description])), step("Three openings", after ?? of(hooks)),
    step("Check against your shop’s facts", checked ? "done" : reviewing ? "checking" : "waiting", checked ? (checked.replaced + checked.added + checked.removed ? "Done, with changes" : "Done") : undefined),
  ];
}
const DRAWN: Record<Step["look"], [IconName, string]> = { waiting: ["circle-dashed", "text-steel"], writing: ["pen-line", "text-orange-text"], done: ["circle-check", "text-lagoon-600"], checking: ["eye", "text-lagoon-600"] };
export function WritingSteps({ writing }: { writing: Writing }) {
  return (
    <ol className="flex flex-col">
      {stepsOfWriting(writing).map(({ title, look, note }) => <li key={title} className="flex min-h-11 items-center gap-2.5 border-b border-hair py-2"><Icon name={DRAWN[look][0]} size={18} className={cn("shrink-0", DRAWN[look][1])} /><span className={cn("flex-1 type-tm", look === "waiting" && "text-slate")}>{title}</span><span className="type-bs text-slate">{note}</span></li>)}
    </ol>
  );
}

/** What stands over the ad: whether these words are a draft, being checked, or checked. */
function State({ writing }: { writing: Writing }) {
  const { phase, checked } = writing;
  const [icon, text, look]: [IconName, string, string] = checked ? ["circle-check", "Checked", "bg-pass-soft text-pass"] : phase === "reviewing" ? ["eye", "Draft, being checked", "bg-lagoon-100 text-lagoon-800"] : ["pencil", "Draft, not checked yet", "bg-white text-ink"];
  return <p className={cn("flex h-8 w-max items-center gap-1.5 self-center rounded-full pl-2.5 pr-3.5 type-ls", look)}><Icon name={icon} size={16} />{text}</p>;
}

const keepAs = (field: string, written: string | null) => async (text: string): Promise<LineResult> => {
  if (!text.trim()) return { ok: false, messages: ["The ad needs this line, so it can’t be left empty."] };
  setLiveEdit(field, written !== null && text.trim() === written.trim() ? null : text.trim());
  return { ok: true };
};
/** The merchant's own words in a line of a draft: kept through everything the writer still does, and saved with the ad. */
function Own({ field, part, name, text }: { field: string; part: LinePart; name: string; text: string }) {
  return <EditableLine key={text} part={part} name={name} value={text} onSave={keepAs(field, null)} className="whitespace-pre-line bg-orange-50"
    mark={<span className="mt-1 flex w-max items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 type-bs text-ink"><Icon name="check" size={13} />Your words</span>} />;
}

export interface LiveAdProps { writing: Writing; brand: string; product: string; picture: string | null; domain: string | null; /** The writing stopped, or nobody knows whether it goes on. */ faded?: boolean; label?: boolean; /** Lines can be changed while the others are still being written. */ editable?: boolean }
export function LiveAd({ writing, brand, product, picture, domain, faded, label = true, editable = false }: LiveAdProps) {
  const { lines } = writing, button = lines.cta?.text, edits = useLiveEdits();
  /** The writer's words as they come. A line that is written can be changed at once; the merchant's own words then stand there. */
  const words = (field: SectionId, part: LinePart, name: string, rows: number) => {
    const line = lines[field], own = edits[field];
    if (!editable || !line?.text || (line.state === "writing" && own === undefined)) return own !== undefined && !line ? <Own field={field} part={part} name={name} text={own} /> : <LiveWords line={line} part={part} rows={rows} />;
    return own !== undefined ? <Own field={field} part={part} name={name} text={own} /> : <EditableLine key={field} part={part} name={name} value={line.text} onSave={keepAs(field, line.text)} className={cn("whitespace-pre-line", line.state === "checking" && "bg-lagoon-50")} />;
  };
  return (
    <div className={cn("flex flex-1 flex-col gap-5 @4xl/stage:gap-7", faded && "opacity-55")}>
      {label && <State writing={writing} />}
      <div className="flex flex-1 items-center justify-center">
        <AdCard brand={brand} picture={picture} product={product} domain={domain} className="max-w-[22rem] @4xl/stage:max-w-[26rem]"
          main={words("primaryText" as SectionId, "text", "the main text", 4)} headline={words("headline" as SectionId, "head", "the headline", 1)} detail={words("description" as SectionId, "detail", "the line under the headline", 1)}
          button={button ? <span className="flex h-10 shrink-0 items-center rounded-lg bg-rest px-3.5 type-ll">{button}</span> : <span role="img" aria-label="The button isn’t chosen yet" className="flex h-10 w-23 shrink-0 items-center justify-center rounded-lg border border-dashed border-line"><span className="h-0.5 w-12 rounded bg-steel" /></span>} />
      </div>
      <div className="grid gap-2 sm:grid-cols-3 @4xl/stage:gap-4">
        {OPENINGS.map((n) => { const line = hook(writing, n); return <OpeningCard key={n} angle={`Opening ${n}`} first={line?.text ? `“${line.text}”` : null} waiting={!line?.text} />; })}
      </div>
    </div>
  );
}

/** The product with the shield on it: while we look, and when nothing stops it. */
export function GateStage({ state, name, picture, title, children }: { state: "unchecked" | "open"; name: string; picture: string | null; title: string; children: React.ReactNode }) {
  return (
    <div role="status" className="flex flex-1 flex-col items-center justify-center gap-7 text-center">
      <CheckedProduct working={state === "unchecked"} state={state} name={name} picture={picture} className="h-90 w-full max-w-[30rem] text-left @4xl/stage:h-[30rem] @4xl/stage:max-w-[40rem]" />
      <StageHead title={title} className="max-w-[36rem] items-center">{children}</StageHead>
    </div>
  );
}
