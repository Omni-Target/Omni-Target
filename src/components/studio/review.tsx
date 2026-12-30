"use client";

import * as React from "react";
import Link from "next/link";
import { AdCard, Line, type LinePart, OpeningCard } from "@/components/briefs/ad-card";
import { adText, assessmentOf, audienceOf, buttonsOf, conditionsOf, dayOf, domainOf, fullHref, leftOutOf, linesOf, openingText, photoOf, testOf, type Version, versionsLeft } from "@/components/briefs/brief-model";
import { EditableLine } from "@/components/briefs/line-editor";
import { AudienceRows, ButtonWords, ConditionList, CopyButton, EditTest, evidenceOf, Fact, LeftOut, Part, PhotoQuestions, Rest, TestChoice, testWords } from "@/components/briefs/parts";
import type { BriefDesk } from "@/components/briefs/use-brief";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Icon } from "@/components/ui/icon";
import { linkClass, Notice } from "@/components/ui/page-parts";
import { productHref } from "@/lib/product-link";
import { textAt } from "@/lib/photo-review";
import { cn } from "@/lib/utils";

/** The saved draft, and the finished brief, in the studio (Claude Design, file 01 D14 to D16). */

const asked = (version: Version, field: string, line: string) => photoOf(version).open.some(({ place }) => place?.field === field && (line.includes(place.text) || place.text.includes(line)));

/** Lines the merchant changed while the ad was being written, and that could not be saved as they are. */
export interface LineDrafts { of: (field: string) => { text: string; messages: string[] } | undefined; done: (field: string) => void }

/** The ad as it is saved. A line the photo may contradict is marked where it stands. */
export function SavedAdCard({ desk, picture, domain, editable, drafts, className }: { desk: Pick<BriefDesk, "brief" | "version"> & Partial<Pick<BriefDesk, "saving" | "change" | "line" | "ask">>; picture: string | null; domain: string | null; editable?: boolean; drafts?: LineDrafts; className?: string }) {
  const { brief, version } = desk, points = version.confirmed ? conditionsOf(version) : [], draft = (field: string) => drafts?.of(field), { line: change } = desk;
  /** A line that can be changed where it stands. One the photo asks about has its answer beside the ad first. */
  const line = (field: string, part: LinePart, name: string, text: string, key?: number) => (editable && change && version.id !== null && !asked(version, field, text)
    ? <EditableLine key={`${key ?? field}|${text}`} part={part} name={name} value={text} points={points} draft={draft(field)} onDraftDone={() => drafts?.done(field)} onSave={(words, confirmed) => change(field, text, words, confirmed)} ask={desk.ask?.(field, text)} /> : <Line key={key ?? field} part={part} look={look(field, text)}>{text}</Line>);
  const lines = linesOf(version.ad.primaryText), look = (field: string, line: string) => (asked(version, field, line) ? "question" as const : "rest" as const);
  return (
    <AdCard brand={brief.brand} picture={picture} product={brief.productName} domain={domain} className={className}
      main={draft("primaryText") ? line("primaryText", "text", "the main text", version.ad.primaryText) : lines.map((text, i) => line("primaryText", "text", lines.length > 1 ? `line ${i + 1} of the main text` : "the main text", text, i))}
      headline={line("headline", "head", "the headline", version.ad.headline)} detail={version.ad.description || draft("description") ? line("description", "detail", "the line under the headline", version.ad.description) : null}
      button={<ButtonWords value={version.cta} options={editable ? buttonsOf(version) : []} busy={Boolean(desk.saving)} onChange={(cta) => void desk.change?.({ cta })} />} />
  );
}

export function Versions({ desk, onAnother, className }: { desk: BriefDesk; onAnother: (() => void) | null; className?: string }) {
  const { brief } = desk, left = versionsLeft(brief), circle = "flex size-11 items-center justify-center rounded-full type-ll transition-colors";
  if (brief.versions[0].id === null) return null;
  return (
    <div className={cn("flex flex-col gap-2.5", className)}>
      <div className="flex items-center gap-1"><h2 className="type-tm">Versions</h2><HelpTip term="versions" /></div>
      <div className="flex flex-wrap gap-1.5">
        {brief.versions.map((version, i) => <button key={version.id} type="button" aria-pressed={i === brief.chosen} aria-label={`Version ${i + 1}${version.tone ? `, ${version.tone}` : ""}`} onClick={() => desk.show(i)} className={cn(circle, i === brief.chosen ? "bg-ink text-white" : "border border-ink bg-white hover:bg-mist")}>{i + 1}</button>)}
        {left > 0 && onAnother && <button type="button" aria-label="Write another version, free" onClick={onAnother} className={cn(circle, "border-[1.5px] border-dashed border-line text-slate hover:border-steel hover:text-ink")}><Icon name="plus" size={18} /></button>}
      </div>
      <p className="type-bs text-slate">{left ? `${left} more ${left === 1 ? "is" : "are"} free` : "You’ve used all four"}</p>
    </div>
  );
}

export function ReviewStage({ desk, picture, shop, opening, onOpening, onAnother, finished, drafts }: { drafts?: LineDrafts; desk: BriefDesk; picture: string | null; shop: string | null; opening: number | null; onOpening: (index: number | null) => void; onAnother: (() => void) | null; finished: boolean }) {
  const { brief, version } = desk, who = audienceOf(version), domain = domainOf(brief, version, shop), { hooks } = version.ad;
  return (
    <div className="flex flex-1 flex-col gap-6 @4xl/stage:gap-8">
      <h1 className="sr-only">{finished ? "The finished brief" : "Your draft"} for {brief.productName}</h1>
      {desk.failed && <Notice tone="stop" role="alert" title="That didn’t work">{desk.failed}</Notice>}
      <div className={cn("flex flex-1 justify-center gap-6 @3xl/stage:gap-10 @4xl/stage:gap-16", finished ? "items-end" : "items-center")}>
        <div data-tour="ad" className={cn("flex w-full max-w-[22rem] flex-col items-center @4xl/stage:max-w-[26rem]", finished && "-mb-6 md:-mb-8 @min-[100rem]/page:-mb-12")}>
          <SavedAdCard desk={desk} picture={picture} domain={domain} editable={!finished} drafts={drafts} />
          {!finished && version.id !== null && photoOf(version).open.length === 0 && <p className="flex items-center gap-1.5 pt-3 type-bs text-slate"><Icon name="pencil" size={15} />Click any line to put it in your own words. It’s free.</p>}
          {finished && <div className="flex w-[calc(100%+2.5rem)] max-w-[100cqw] flex-col gap-0.5 rounded-t-[4px] bg-orange px-6 pb-8 pt-5 text-center"><p className="type-hm">Brief for {brief.productName}</p><p className="type-bm">{["Finished", dayOf(brief.changed)].filter(Boolean).join(" ")}, {hooks.length === 1 ? "1 opening" : `${hooks.length} openings`}, {testOf(version).days} day test</p></div>}
        </div>
        <div className={cn("hidden w-34 shrink-0 flex-col gap-7 md:flex @4xl/stage:w-56", finished && "self-center")}>
          {!finished && <Versions desk={desk} onAnother={onAnother} />}
          <div data-tour="who" className="flex flex-col gap-3 border-t border-rest pt-4"><div className="flex items-center gap-1"><h2 className="type-tm">Who sees it</h2><HelpTip term="audience" /></div><AudienceRows who={who} /><Link href={fullHref({ id: brief.id, version }, "who")} className={cn(linkClass, "min-h-9 type-ls")}>Why these?</Link></div>
        </div>
      </div>
      {!finished && (hooks.length ? (
        <div data-tour="openings" className="grid gap-2 pb-1.5 sm:grid-cols-3 @4xl/stage:gap-4">
          {hooks.map((hook, i) => <OpeningCard key={i} angle={hook.angle} first={`“${hook.primary_text_hook}”`} on={opening === i} question={(["primary_text_hook", "on_screen_text", "visual_cue"] as const).some((field) => asked(version, `hook_${i + 1}.${field}`, hook[field]))} onOpen={() => onOpening(opening === i ? null : i)} />)}
        </div>
      ) : (
        <Notice tone="caution" title="The openings aren’t here yet"><div className="flex flex-col items-start gap-3"><p>{desk.openings.failed ?? "The ones we wrote didn’t pass our checks, so we left them out. Writing new ones is free, and your ad stays as it is."}</p><Button isLoading={desk.openings.busy} disabled={version.id === null} onClick={() => void desk.openings.write()}>Write the openings</Button></div></Notice>
      ))}
    </div>
  );
}

function OpeningInFocus({ desk, index, onClose, drafts }: { desk: BriefDesk; index: number; onClose: () => void; drafts?: LineDrafts }) {
  const { version } = desk, points = version.confirmed ? conditionsOf(version) : [];
  const line = (name: "primary_text_hook" | "visual_cue" | "on_screen_text", part: LinePart, called: string) => { const field = `hook_${index + 1}.${name}`, text = version.ad.hooks[index][name]; return version.id === null || !text || asked(version, field, text) ? <Line part={part} look={asked(version, field, text) ? "question" : "rest"}>{text}</Line> : <EditableLine key={text} part={part} name={called} value={text} points={points} draft={drafts?.of(field)} onDraftDone={() => drafts?.done(field)} onSave={(words, confirmed) => desk.line(field, text, words, confirmed)} ask={desk.ask(field, text)} className="-mx-2 w-[calc(100%+1rem)]" />; };
  const hook = version.ad.hooks[index], held = photoOf(version).open.length > 0 || (conditionsOf(version).length > 0 && !version.confirmed);
  return (
    <>
      <Part title={hook.angle}>{line("primary_text_hook", "say", "the line someone says first")}<p className="type-bs text-slate">The line someone says first.</p></Part>
      <Part title="What to film">{line("visual_cue", "text", "what to film")}</Part>
      <Part title="Words on the screen">{line("on_screen_text", "text", "the words on the screen")}<div className="flex flex-wrap gap-2 pt-1"><CopyButton disabled={held} text={() => openingText(hook)}>Copy this opening</CopyButton><Button variant="secondary" onClick={onClose}>Close</Button></div>{held && <p className="type-bs text-slate">You can copy it once you’ve answered what’s open.</p>}</Part>
    </>
  );
}

/** The column beside the draft: what is asked first, then why the ad is the way it is, and the test. */
export function ReviewAside({ desk, picture, opening, onOpening, drafts }: { drafts?: LineDrafts; desk: BriefDesk; picture: string | null; opening: number | null; onOpening: (index: number | null) => void }) {
  const { brief, version } = desk, { open } = photoOf(version), points = conditionsOf(version), leftOut = leftOutOf(version, brief.productName), used = evidenceOf(version.data);
  if (opening !== null && version.ad.hooks[opening]) return <OpeningInFocus key={opening} desk={desk} drafts={drafts} index={opening} onClose={() => onOpening(null)} />;
  const conditions = points.length > 0 && <Part title="Check these before you use the ad"><ConditionList desk={desk} points={points} waiting={open.length > 0} /></Part>;
  // What waits for an answer has the column to itself: nothing else about the ad matters until then.
  if (open.length) return <Part title="Check this against your photo"><PhotoQuestions desk={desk} open={open} picture={picture} name={brief.productName} /></Part>;
  if (!version.confirmed && conditions) return conditions;
  return (
    <div className="flex flex-col">
      {version.ad.copywriterNote && <Part title="Why this approach"><p className="type-bm text-slate">{textAt(version.ad, "copywriterNote")}</p></Part>}
      {leftOut.length > 0 && <Part title="Left out of this ad"><ul className="flex flex-col gap-2">{leftOut.slice(0, 2).map((line) => <LeftOut key={line} line={line} />)}</ul>{leftOut.length > 2 && <Rest label={`Show ${leftOut.length - 2} more`}><ul className="flex flex-col gap-2 pt-1">{leftOut.slice(2).map((line) => <LeftOut key={line} line={line} />)}</ul></Rest>}</Part>}
      <Part title="Your test" tip="test"><TestChoice desk={desk} test={testOf(version)} /></Part>
      {used.length > 0 && <Part title="Where this ad comes from"><p className="type-bm text-slate">{used.length === 1 ? "One thing in it rests" : `${used.length} things in it rest`} on what your shop says.</p><ul>{used.slice(0, 3).map((one) => <Fact key={one.claim} look="used" title={one.claim}>{one.source_label}</Fact>)}</ul>{used.length > 3 && <Rest label={`Show ${used.length - 3} more`}><ul>{used.slice(3).map((one) => <Fact key={one.claim} look="used" title={one.claim}>{one.source_label}</Fact>)}</ul></Rest>}</Part>}
      {version.confirmed && conditions}
    </div>
  );
}

/** Beside the finished brief: what to film, what to spend, and what to look at before it goes live. */
export function FinishedAside({ desk }: { desk: BriefDesk }) {
  const { brief, version } = desk, test = testOf(version), words = testWords(test), tracking = assessmentOf(version)?.readiness?.checks.find((check) => check.key === "tracking");
  return (
    <div className="flex flex-col">
      {version.ad.hooks.length > 0 && <Part title={version.ad.hooks.length === 1 ? "One opening to film" : `${version.ad.hooks.length === 3 ? "Three" : version.ad.hooks.length} openings to film`}><ul className="flex flex-col gap-3">{version.ad.hooks.map((hook, i) => <li key={i} className="flex items-center gap-3"><div className="min-w-0 flex-1"><p className="type-bs text-slate">{hook.angle}</p><p className="type-tl">“{hook.primary_text_hook}”</p></div><CopyButton size="icon" variant="secondary" text={() => openingText(hook)}>Copy this opening</CopyButton></li>)}</ul></Part>}
      <Part title="Your test" tip="test"><p className="type-tm">{words.amount}{test.total !== null && <span className="text-slate"> for {test.days} days{test.daily !== null && `, which is ${words.each.split(" for ")[0]}`}.</span>}</p><p className="type-bm text-slate">{test.total === null ? words.each : `Wait the full ${test.days} days before you judge it.`}</p><EditTest desk={desk} /></Part>
      <Part title="Before you publish"><p className="type-bm">Meta reviews every ad itself and could still turn it down.</p>{tracking && tracking.status !== "pass" && <p className="flex gap-2 type-bm"><Icon name="caution" size={20} className="shrink-0 text-caution" />Purchase tracking still needs a look. Without it, Meta can’t see your sales.</p>}{brief.productId && <Link href={productHref(brief.productId)} className={linkClass}>Open the shop checks</Link>}</Part>
    </div>
  );
}

export const copyAd = (version: Version) => () => adText(version);
