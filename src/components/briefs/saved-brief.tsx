"use client";

import * as React from "react";
import Link from "next/link";
import { PageContainer } from "@/components/layout/page-container";
import { SavedAdCard } from "@/components/studio/review";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Icon, type IconName } from "@/components/ui/icon";
import { Chip, linkClass, Notice, TextLink } from "@/components/ui/page-parts";
import { cn } from "@/lib/utils";
import { adText, audienceOf, type Brief, dayOf, domainOf, fullHref, type Held, heldBack, studioHref, testOf } from "./brief-model";
import { CopyButton, EditTest, testWords } from "./parts";
import { type BriefDesk, useBrief } from "./use-brief";

/** One brief the merchant wrote before: the ad, and in a few lines who it is for and what the test may cost (Claude Design, file 05 V02). */
export function SavedBrief({ first }: { first: Brief }) {
  const desk = useBrief(first), { brief, version } = desk, [asking, setAsking] = React.useState(false), held = heldBack(version), at = { id: brief.id, version };
  usePageTour("brief", true);
  const day = dayOf(brief.finished ? brief.changed : version.data.generatedAt as string ?? brief.made), full = (main: boolean) => <Button size="lg" variant={main ? "primary" : "secondary"} asChild><Link data-tour="full" href={fullHref(at)}><Icon name="text" size={18} />View full brief</Link></Button>;
  return (
    <PageContainer className="flex flex-col gap-5 md:gap-6">
      <TextLink href="/briefs" icon="arrow-left" className="-my-2 self-start text-slate no-underline hover:underline">Saved briefs</TextLink>
      <div className="grid items-start gap-8 @4xl/page:grid-cols-[minmax(22rem,5fr)_minmax(0,6fr)] @4xl/page:gap-10 @wide/page:gap-16">
        <div data-tour="ad" className={cn("flex flex-col items-center overflow-hidden rounded-3xl px-4 pt-6 md:rounded-[1.75rem] md:pt-9 @wide/page:pt-14 max-@4xl/page:order-2", brief.finished ? "bg-orange-50" : "bg-mist pb-6 md:pb-9 @wide/page:pb-14")}>
          <SavedAdCard desk={desk} picture={brief.picture} domain={domainOf(brief, version)} className="max-w-[23rem] @wide/page:max-w-[29rem]" />
          {brief.finished && <div aria-hidden="true" className="h-7 w-[calc(100%+1.5rem)] max-w-[26rem] rounded-t-[4px] bg-orange md:h-9 @wide/page:max-w-[33rem]" />}
        </div>
        <div className="flex flex-col gap-6 max-@4xl/page:contents">
          <div className="flex flex-col gap-5 max-@4xl/page:order-1">
            <div className="flex flex-col gap-2">
              <p className="flex flex-wrap items-center gap-x-3 gap-y-1"><Mark finished={brief.finished} />{day && <span className="type-bm text-slate">{brief.finished ? "Finished" : "Saved"} {day}</span>}</p>
              <h1 className="type-title @wide/page:text-[3rem] @wide/page:leading-[3.375rem]">{brief.productName}</h1>
            </div>
            <div className="flex flex-wrap gap-2">
              {held ? <><Button size="lg" asChild><Link href={studioHref(at)}>{held.why === "photo" ? held.questions === 1 ? "Answer the question" : "Answer the questions" : "Check the points"}</Link></Button>{full(false)}</>
                : <>{full(true)}{!brief.finished && version.id && <Button size="lg" variant="secondary" onClick={() => setAsking(true)}><Icon name="check" size={18} />Finish this brief</Button>}<CopyButton size="lg" variant="secondary" text={() => adText(version)} done="Copied">Copy the ad text</CopyButton></>}
            </div>
            {held && <WaitingNote held={held} />}
            {desk.failed && !asking && <Notice tone="stop" role="alert" title="That didn’t work">{desk.failed}</Notice>}
          </div>
          <div className="flex flex-col gap-5 max-@4xl/page:order-3"><Facts desk={desk} /><TextLink href={studioHref(at)} icon="pencil" className="self-start">Change this ad in the studio</TextLink></div>
        </div>
      </div>
      <Dialog open={asking} onOpenChange={setAsking} title="Finish this brief?" description="We’ll mark it as finished and save the length of your test. You can still open it, copy it and write new versions."
        footer={<><Button variant="ghost" onClick={() => setAsking(false)}>Not yet</Button><Button isLoading={desk.saving === "finish"} onClick={() => void desk.finish().then((done) => { if (done) setAsking(false); })}>Finish</Button></>}>
        {desk.failed ? <p role="alert" className="flex gap-2 type-bm text-stop"><Icon name="caution" size={18} className="mt-0.5 shrink-0" />{desk.failed}</p> : null}
      </Dialog>
    </PageContainer>
  );
}

export const Mark = ({ finished }: { finished: boolean }) => <span className={cn("flex items-center gap-1.5 type-ls", finished ? "text-pass" : "text-slate")}><Icon name={finished ? "circle-check" : "circle-dashed"} size={16} />{finished ? "Finished" : "Draft"}</span>;

/** Why nothing can be copied, printed or downloaded yet. The brief itself can always be read. */
export function WaitingNote({ held, children }: { held: NonNullable<Held>; children?: React.ReactNode }) {
  return held.why === "photo"
    ? <Notice tone="caution" title={held.questions === 1 ? "One line may not match your photo" : `${held.questions} lines may not match your photo`} action={children}>Once you’ve decided, you can copy, print or download this ad.</Notice>
    : <Notice tone="caution" title={held.points === 1 ? "One of Meta’s points needs your own look" : `${held.points} of Meta’s points need your own look`} action={children}>We can’t check {held.points === 1 ? "it" : "them"} for you. Once you’ve looked, you can copy, print or download this ad.</Notice>;
}

function Fact({ icon, name, tip, children, more }: { icon: IconName; name: string; tip?: TipName; children: React.ReactNode; more?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3.5 border-t border-hair py-3.5 @wide/page:gap-5 @wide/page:py-5">
      <Icon name={icon} size={20} className="mt-0.5 shrink-0 text-slate" />
      <dt className="flex w-24 shrink-0 items-start type-bm leading-6 text-slate @wide/page:w-32 @wide/page:type-bl">{name}{tip && <span className="-my-2.5"><HelpTip term={tip} /></span>}</dt>
      <dd className="flex min-w-0 flex-1 flex-col gap-1"><div className="type-tl @wide/page:text-[1.1875rem] @wide/page:leading-7">{children}</div>{more && <div className="type-bs text-slate @wide/page:type-bm">{more}</div>}</dd>
    </div>
  );
}
const Unknown = ({ children }: { children: React.ReactNode }) => <span className="inline-flex w-max max-w-full rounded-lg border border-dashed border-line px-2.5 py-1 type-bm text-slate">{children}</span>;

function Facts({ desk }: { desk: BriefDesk }) {
  const { brief, version } = desk, who = audienceOf(version), test = testOf(version), words = testWords(test), { hooks } = version.ad, last = brief.versions.length - 1;
  return (
    <dl data-tour="facts" className="border-b border-hair">
      <Fact icon="users" name="Age">{who.age ? <>{who.age}{who.gender && who.gender !== "all genders" && `, ${who.gender}`}</> : <Unknown>This brief doesn’t say</Unknown>}</Fact>
      <Fact icon="map-pin" name="Place" more={who.places?.detail}>{who.places?.names ?? <Unknown>{who.noPlaces}</Unknown>}</Fact>
      <Fact icon="tag" name="Interests" tip="interests">{who.interests.length ? <span className="flex flex-wrap gap-1.5">{who.interests.map((one) => <Chip key={one} className="bg-lagoon-100 text-lagoon-800">{one}</Chip>)}</span> : <Unknown>{who.noInterests}</Unknown>}</Fact>
      <Fact icon="coins" name="Test" tip="test" more={<span className="flex flex-col">{words.each}<EditTest desk={desk} /></span>}>{desk.figures === "working" ? "Working it out" : words.amount}</Fact>
      <Fact icon="video" name="Openings" tip="openings" more={hooks.length > 0 && hooks.map((hook) => `“${hook.primary_text_hook}”`).join(" ")}>{hooks.length ? `${["", "One", "Two", "Three"][hooks.length] ?? hooks.length} to film` : <Unknown>None passed our checks</Unknown>}</Fact>
      {version.id && <Fact icon="files" name="Versions" tip="versions" more={brief.chosen === last ? last > 0 ? "This is the newest one." : "There’s one so far." : <span className="flex flex-wrap items-center gap-x-3">This is version {brief.chosen + 1} of {last + 1}.<button type="button" onClick={() => desk.show(last)} className={cn(linkClass, "min-h-8")}>Go to the newest</button></span>}>
        <span className="flex gap-1.5">{brief.versions.map((one, i) => <button key={one.id} type="button" aria-pressed={i === brief.chosen} aria-label={`Version ${i + 1}`} onClick={() => desk.show(i)} className={cn("flex size-11 items-center justify-center rounded-full type-ll transition-colors", i === brief.chosen ? "bg-ink text-white" : "bg-fog hover:bg-rest")}>{i + 1}</button>)}</span>
      </Fact>}
    </dl>
  );
}
