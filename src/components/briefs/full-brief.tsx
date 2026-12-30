"use client";

import * as React from "react";
import Link from "next/link";
import { PageContainer } from "@/components/layout/page-container";
import { BuyerField, Key, SaleBar } from "@/components/products/drawings";
import { Shield } from "@/components/meta/shield";
import { SavedAdCard } from "@/components/studio/review";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Icon } from "@/components/ui/icon";
import { Bone, Chip, linkClass, ProductPicture, TextLink } from "@/components/ui/page-parts";
import type { CheckLook } from "@/lib/readiness-words";
import { type FullBrief, fullBriefText, type Said, shopLines } from "@/lib/full-brief";
import { cn } from "@/lib/utils";
import { type Brief, briefHref, briefPdf, domainOf, fullBrief, heldBack, studioHref } from "./brief-model";
import { CopyButton, EditTest, Rest } from "./parts";
import { PdfFailed, PdfPreview, usePdfFile } from "./pdf";
import { WaitingNote } from "./saved-brief";
import { useBrief } from "./use-brief";

const PARTS = [["the-ad", "The ad"], ["openings", "Openings"], ["who", "Who sees it"], ["money", "Money and test"], ["setup", "Set it up in Meta"], ["checks", "Checks and limits"], ["why", "Why this product"], ["after", "After the test"]] as const;

/**
 * The whole brief, to read before it is taken along (Claude Design, file 05 V10 and V11). Everything it says comes from lib/full-brief,
 * which the PDF draws too. What the brief does not hold stands in a dashed box, with the reason.
 */
export function FullBriefPage({ first }: { first: Brief }) {
  const desk = useBrief(first), { brief, version } = desk, held = heldBack(version), at = { id: brief.id, version };
  const params = React.useMemo(() => briefPdf(brief, version), [brief, version]), full = React.useMemo(() => fullBrief(brief, version), [brief, version]);
  const pdf = { campaignId: brief.id, versionId: version.id, params }, file = usePdfFile(pdf), [looking, setLooking] = React.useState(false), close = () => setLooking(false);
  usePageTour("full", true);
  const everything = <CopyButton variant="secondary" disabled={held !== null} text={() => fullBriefText(full)}>Copy everything</CopyButton>;
  const see = <Button variant="secondary" disabled={held !== null} onClick={() => { file.clear(); setLooking(true); }}><Icon name="eye" size={18} />See the PDF</Button>;
  const download = <Button disabled={held !== null} isLoading={file.making && !looking} onClick={() => void file.make()}>{!(file.making && !looking) && <Icon name="download" size={18} />}{file.making ? "Making the PDF" : "Download PDF"}</Button>;
  return (
    <>
      <div className="z-30 hidden items-center justify-between gap-4 border-b border-hair bg-white px-5 py-4 md:sticky md:top-0 md:flex xl:px-9">
        <TextLink href={briefHref(at)} icon="arrow-left" className="no-underline hover:underline">Back to the brief</TextLink>
        <div data-tour="take" className="flex items-center gap-2">{everything}{see}{download}</div>
      </div>
      <PageContainer className="flex flex-col gap-6">
        <TextLink href={briefHref(at)} icon="arrow-left" className="-my-1 self-start no-underline md:hidden">Back to the brief</TextLink>
        {held && <WaitingNote held={held}><Button asChild><Link href={studioHref(at)}>{held.why === "photo" ? "Look at the photo" : "Look at the points"}</Link></Button></WaitingNote>}
        {!looking && <PdfFailed file={file} />}
        <div className="grid items-start gap-x-14 @4xl/page:grid-cols-[12.5rem_minmax(0,1fr)] @min-[100rem]/page:grid-cols-[14rem_minmax(0,1fr)_26rem] @min-[100rem]/page:gap-x-20">
          <Contents openings={full.openings.length} />
          <article className="@container/article flex min-w-0 flex-col">
            <header className="flex flex-col gap-5 pb-8 sm:flex-row sm:items-center sm:gap-7">
              <ProductPicture src={brief.picture ?? full.picture} size={208} fluid className="size-28 rounded-[1.25rem] bg-orange-50 object-contain sm:size-40 @wide/page:size-52" />
              <div className="flex min-w-0 flex-col gap-1.5">
                <p className="type-tm text-slate">Full brief{brief.versions.length > 1 && `, version ${brief.chosen + 1} of ${brief.versions.length}`}</p>
                <h1 className="type-title @wide/page:text-[3rem] @wide/page:leading-[3.375rem]">{full.product}</h1>
                <p className="type-bl text-slate">Written {full.written} for {full.brand}.{full.price && ` ${full.price}.`}</p>
                {full.url && <a href={full.url} target="_blank" rel="noreferrer" className={cn(linkClass, "min-h-9 self-start")}><Icon name="arrow-up-right" size={18} />Open the product’s page<span className="sr-only"> in a new tab</span></a>}
              </div>
            </header>
            <div data-tour="take" className="mb-8 flex flex-wrap gap-2 md:hidden">{download}{see}{everything}</div>
            <TheAd ad={full.ad} locked={held !== null} />
            <Openings openings={full.openings} locked={held !== null} />
            <Who who={full.who} />
            <Money money={full.money} working={desk.figures === "working" || desk.saving === "choice"} edit={<EditTest desk={desk} />} />
            <SetUp setup={full.setup} />
            <Checks checks={full.checks} />
            <Why why={full.why} />
            <After after={full.after} />
          </article>
          <aside aria-label="The ad" className="sticky top-28 hidden rounded-[1.75rem] bg-mist p-6 @min-[100rem]/page:block"><SavedAdCard desk={desk} picture={brief.picture} domain={domainOf(brief, version)} /></aside>
        </div>
      </PageContainer>
      {looking && <PdfPreview brief={pdf} file={file} onClose={close} />}
    </>
  );
}

/** The parts of the brief; the one being read is marked. */
function Contents({ openings }: { openings: number }) {
  const [here, setHere] = React.useState<string>(PARTS[0][0]);
  React.useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => { const top = entries.filter((entry) => entry.isIntersecting)[0]; if (top) setHere(top.target.id); }, { rootMargin: "-15% 0px -75% 0px" });
    for (const [id] of PARTS) { const part = document.getElementById(id); if (part) watch.observe(part); }
    return () => watch.disconnect();
  }, []);
  return (
    <nav aria-label="In this brief" data-tour="parts" className="-mx-4 mb-6 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:px-0 @4xl/page:sticky @4xl/page:top-28 @4xl/page:mb-0 @4xl/page:overflow-visible @4xl/page:py-0">
      <p className="hidden px-3 pb-2 type-ts text-slate @4xl/page:block">In this brief</p>
      <ul className="flex gap-1.5 @4xl/page:flex-col @4xl/page:gap-0.5">
        {PARTS.map(([id, name]) => <li key={id} className="shrink-0"><a href={`#${id}`} aria-current={here === id ? "true" : undefined} className={cn("flex min-h-11 items-center rounded-full px-4 transition-colors hover:bg-fog max-@4xl/page:border max-@4xl/page:border-hair @4xl/page:rounded-[0.625rem] @4xl/page:px-3", here === id ? "bg-fog type-ll text-ink" : "type-tm text-slate")}>{id === "openings" && openings === 3 ? "Three openings" : name}</a></li>)}
      </ul>
    </nav>
  );
}

function Section({ id, title, lead, tip, children }: { id: string; title: string; lead?: string; tip?: TipName; children: React.ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="flex scroll-mt-20 flex-col gap-4 border-t border-hair pb-8 pt-9 md:scroll-mt-24 @wide/page:gap-6 @wide/page:pb-12 @wide/page:pt-12">
      <div className="flex flex-col gap-1.5"><div className="flex items-center gap-1"><h2 id={`${id}-title`} className="type-section @wide/page:text-[2.125rem] @wide/page:leading-10">{title}</h2>{tip && <HelpTip term={tip} />}</div>{lead && <p className="max-w-[46rem] type-bl text-slate">{lead}</p>}</div>
      {children}
    </section>
  );
}
const Rows = ({ children }: { children: React.ReactNode }) => <dl className="flex flex-col divide-y divide-hair">{children}</dl>;
function Row({ name, note, copy, children }: { name: string; note?: React.ReactNode; copy?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 py-3.5 @2xl/article:flex-row @2xl/article:gap-6 @wide/page:py-5">
      <dt className="shrink-0 type-bm leading-6 text-slate @2xl/article:w-36 @wide/page:@2xl/article:w-44">{name}</dt>
      <dd className="flex min-w-0 flex-1 items-start justify-between gap-3">
        <div className="flex min-w-0 max-w-[52rem] flex-1 flex-col gap-1"><div className="type-bl @wide/page:text-[1.125rem] @wide/page:leading-7">{children}</div>{note && <div className="type-bm text-slate">{note}</div>}</div>
        {copy}
      </dd>
    </div>
  );
}
const Gap = ({ title, children }: { title: string; children?: React.ReactNode }) => <div className="flex items-start gap-3 rounded-[0.875rem] border border-dashed border-line px-4 py-3.5"><Icon name="circle-dashed" size={20} className="mt-0.5 shrink-0 text-steel" /><div className="flex flex-col gap-0.5"><p className="type-tl">{title}</p>{children && <p className="type-bm text-slate">{children}</p>}</div></div>;
/** A gap among the rows: it still says what it is about. */
const GapRow = ({ name, title, children }: { name: string; title: string; children?: React.ReactNode }) => <div className="py-3.5"><dt className="sr-only">{name}</dt><dd><Gap title={title}>{children}</Gap></dd></div>;
const Strong = ({ children }: { children: React.ReactNode }) => <span className="type-tl @wide/page:text-[1.125rem]">{children}</span>;
const Bullets = ({ items }: { items: readonly string[] }) => <ul className="flex flex-col gap-1.5">{items.map((item) => <li key={item} className="flex gap-2.5"><span aria-hidden="true" className="mt-2.5 size-1.5 shrink-0 rounded-full bg-steel" /><span>{item}</span></li>)}</ul>;
const copyPart = (name: string, text: string, locked: boolean, tour?: string) => <span data-tour={tour} className="shrink-0"><CopyButton variant="ghost" size="icon" disabled={locked} text={() => text}>Copy the {name}</CopyButton></span>;

function TheAd({ ad, locked }: { ad: FullBrief["ad"]; locked: boolean }) {
  return (
    <Section id="the-ad" title="The ad">
      <Rows>
        <Row name="Main text" copy={copyPart("main text", ad.main.join("\n\n"), locked, "copy")}><div className="flex flex-col gap-2.5">{ad.main.map((line, i) => <p key={i}>{line}</p>)}</div></Row>
        <Row name="Headline" copy={copyPart("headline", ad.headline, locked)}><Strong>{ad.headline}</Strong></Row>
        {ad.description && <Row name="Description" copy={copyPart("description", ad.description, locked)}>{ad.description}</Row>}
        <Row name="Button" note={ad.allowed.length > 1 && `These suit this product: ${ad.allowed.join(", ")}.`}>{ad.button}</Row>
        {ad.goal && <Row name="Goal">{ad.goal}</Row>}
        {ad.offer && <Row name="Offer">{ad.offer}</Row>}
        {ad.note && <Row name="Copywriter’s note">{ad.note}</Row>}
      </Rows>
    </Section>
  );
}

function Openings({ openings, locked }: { openings: FullBrief["openings"]; locked: boolean }) {
  return (
    <Section id="openings" title={openings.length === 3 ? "Three openings" : "Openings"} tip="openings" lead={openings.length ? "Use one for the first three seconds of a video, or as the first line of a new picture ad." : undefined}>
      {openings.length ? <ul className="grid gap-4 @min-[44rem]/article:grid-cols-3">
        {openings.map((one, i) => (
          <li key={i} className="relative flex flex-col gap-4 rounded-[1.25rem] border border-hair p-5 @4xl/article:p-6">
            <div className="flex flex-col gap-1 pr-10"><p className="type-bm text-slate">{one.angle}</p><h3 className="type-hm">“{one.first}”</h3></div>
            <dl className="flex flex-col gap-3 @xl/article:max-@[44rem]/article:flex-row @xl/article:max-@[44rem]/article:gap-8">
              <div className="flex-1"><dt className="type-ts text-slate">What to film</dt><dd className="type-bl">{one.film}</dd></div><div className="flex-1"><dt className="type-ts text-slate">Words on the screen</dt><dd className="type-bl">{one.screen}</dd></div>
            </dl>
            <span className="absolute right-2 top-2"><CopyButton variant="ghost" size="icon" disabled={locked} text={() => `Say first: ${one.first}\nFilm: ${one.film}\nOn the screen: ${one.screen}`}>Copy opening {i + 1}</CopyButton></span>
          </li>
        ))}
      </ul> : <Gap title="This brief has no openings">The ones we wrote didn’t pass our checks, so we left them out. You can ask for new ones in the studio, and they’re free.</Gap>}
    </Section>
  );
}

const Answer = ({ name, said, children }: { name: string; said: Said; children?: React.ReactNode }) => (said.known ? <Row name={name} note={said.note}><Strong>{said.text}</Strong>{children}</Row> : <GapRow name={name} title={said.title}>{said.note}</GapRow>);
function Who({ who }: { who: FullBrief["who"] }) {
  return (
    <Section id="who" title="Who sees it" tip="audience">
      <Rows>
        <Answer name="Age" said={who.age} />
        {who.gender && <Row name="Gender"><Strong>{who.gender}</Strong></Row>}
        <Answer name="Place" said={who.place}>{who.spots.length > 0 && <span className="mt-1.5 flex flex-wrap gap-1.5">{who.spots.map((spot) => <Chip key={spot} icon="map-pin">{spot}</Chip>)}</span>}</Answer>
        {who.abroad.length > 0 && <Row name="Buyers abroad"><Bullets items={who.abroad} /></Row>}
        {who.from && <Row name="Where they come from" note={who.from.rows.length > 0 && <Bullets items={who.from.rows} />}>{who.from.text}</Row>}
        {who.interests.length ? <Row name="Interests" note={who.interestsNote}><span className="flex flex-wrap gap-1.5">{who.interests.map((one) => <Chip key={one} className="bg-lagoon-100 text-lagoon-800">{one}</Chip>)}</span></Row> : <GapRow name="Interests" title="This brief has no interests">{who.noInterests}</GapRow>}
      </Rows>
    </Section>
  );
}

function Money({ money, working, edit }: { money: FullBrief["money"]; working: boolean; edit: React.ReactNode }) {
  const amounts = [["In total", money.total], ["A day", money.daily], ["Length", `${money.days} days`]] as const;
  return (
    <Section id="money" title="Money and test" tip="test">
      {money.warning && <div className="flex items-start gap-3.5 rounded-2xl bg-caution-soft px-5 py-4"><Icon name="caution" size={22} className="mt-0.5 shrink-0 text-caution" /><div className="flex flex-col gap-1"><p className="type-tl">{money.warning.title}</p><p className="type-bl">{money.warning.text}</p></div></div>}
      {working ? <div role="status"><span className="sr-only">Working out the amounts</span><Bone className="h-14 w-80 max-w-full" /></div>
        : money.total || money.daily ? <dl className="flex flex-wrap gap-x-10 gap-y-4 @wide/page:gap-x-16">{amounts.filter(([, value]) => value).map(([name, value]) => <div key={name}><dt className="type-bm text-slate">{name}</dt><dd className="type-fl text-[1.75rem] leading-9 @2xl/article:text-[2.25rem] @2xl/article:leading-[2.75rem] @wide/page:text-[2.875rem] @wide/page:leading-[3.375rem]">{value}</dd></div>)}</dl>
          : <Gap title={money.heading}>{money.explanation}</Gap>}
      {edit}
      {(money.total || money.daily) && !working && <p className="max-w-[52rem] type-bl">{money.explanation}</p>}
      {money.sale && money.sale.product !== null && (money.sale.kept !== null || (money.sale.at_most ?? 0) > 0) && <div className="flex flex-col gap-3 pt-2"><h3 className="type-tl">Where the money of one sale goes</h3><SaleBar sale={money.sale} /></div>}
      <Rows>
        {money.kind && <Row name="Why this advice" note={money.kind.text}><Strong>{money.kind.title}</Strong></Row>}
        {money.basedOn.length > 0 && <Row name="Based on"><Bullets items={money.basedOn} /></Row>}
        {money.notKnown.length > 0 && <Row name="Not known"><Bullets items={money.notKnown} /></Row>}
        {money.improves.length > 0 && <Row name="What would help" note={<Link href="/settings/costs" className={linkClass}>Add your costs</Link>}><Bullets items={money.improves} /></Row>}
        <Row name="When to start" note={money.when.note}>{money.when.text}</Row>
      </Rows>
      {money.figures.length > 0 && <Rest label="Show all the figures"><dl className="grid gap-x-10 pb-2 @2xl/article:grid-cols-2">{money.figures.map(([name, value]) => <div key={name} className="flex items-baseline justify-between gap-4 border-b border-hair py-2.5"><dt className="type-bm text-slate">{name}</dt><dd className="type-tm tabular-nums">{value}</dd></div>)}</dl></Rest>}
    </Section>
  );
}

function SetUp({ setup }: { setup: FullBrief["setup"] }) {
  return (
    <Section id="setup" title="Set it up in Meta">
      <Rows>{setup.rows.map((row) => <Row key={row.label} name={row.label} note={row.note}>{row.text}</Row>)}</Rows>
      <ol className="grid gap-3 @min-[44rem]/article:grid-cols-3">{setup.steps.map((step, i) => <li key={step.title} className="flex gap-4 rounded-2xl bg-mist px-5 py-4 @min-[44rem]/article:flex-col @min-[44rem]/article:gap-2 @min-[44rem]/article:py-5"><span className="type-fm text-slate">{i + 1}</span><div className="flex flex-col gap-0.5"><h3 className="type-tl">{step.title}</h3><p className="type-bl">{step.text}</p></div></li>)}</ol>
    </Section>
  );
}

const LOOKS: Record<CheckLook, { icon: "circle-check" | "caution" | "ban" | "circle-dashed"; box: string; text: string }> = {
  pass: { icon: "circle-check", box: "bg-pass-soft", text: "text-pass" }, attention: { icon: "caution", box: "bg-caution-soft", text: "text-caution" },
  fail: { icon: "ban", box: "bg-stop-soft", text: "text-stop" }, unknown: { icon: "circle-dashed", box: "border border-dashed border-line", text: "text-steel" },
};
function Checks({ checks }: { checks: FullBrief["checks"] }) {
  return (
    <Section id="checks" title="Checks and limits">
      <ul className="grid gap-3 @4xl/article:grid-cols-2">{shopLines(checks.shop).map((line) => <li key={line.title} className={cn("flex items-start gap-3.5 rounded-2xl px-5 py-4", LOOKS[line.look].box)}><Icon name={LOOKS[line.look].icon} size={22} className={cn("mt-0.5 shrink-0", LOOKS[line.look].text)} /><div className="flex flex-col gap-0.5"><h3 className="type-tl">{line.title}</h3>{line.text && <p className="type-bl">{line.text}</p>}</div></li>)}</ul>
      <div className="flex items-start gap-4 py-2"><Shield state={checks.meta.look === "unknown" ? "unchecked" : checks.meta.look} className="size-11" /><div className="flex flex-col gap-0.5"><h3 className="type-tl">{checks.meta.title}</h3><p className="max-w-[46rem] type-bl text-slate">{checks.meta.text}</p></div></div>
      <Rows>
        {checks.points.length > 0 && <Row name="Points to look at"><Bullets items={checks.points} /></Row>}
        {checks.leftOut.length > 0 && <Row name="Left out of this ad"><Bullets items={checks.leftOut} /></Row>}
        {checks.more.length > 0 && <Row name="Good to know"><Bullets items={checks.more} /></Row>}
      </Rows>
    </Section>
  );
}

function Why({ why }: { why: FullBrief["why"] }) {
  const buyers = why.buyers;
  return (
    <Section id="why" title="Why this product" tip="first">
      <p className="max-w-[46rem] type-bl @wide/page:text-[1.125rem] @wide/page:leading-7">{why.text}</p>
      {buyers && buyers.first > 0 && <><BuyerField buyers={buyers} label={`${buyers.first.toLocaleString("en")} of ${buyers.all.toLocaleString("en")} first orders had this product`} /><ul className="flex flex-wrap gap-x-6 gap-y-2">{buyers.back > 0 && <Key className="bg-lagoon-800">{buyers.back.toLocaleString("en")} came back</Key>}<Key className="bg-lagoon-400">{(buyers.first - buyers.back).toLocaleString("en")} started with it</Key>{buyers.all > buyers.first && <Key className="bg-rest">{(buyers.all - buyers.first).toLocaleString("en")} bought something else first</Key>}</ul></>}
      {why.note && <p className="type-bm text-slate">{why.note}</p>}
    </Section>
  );
}

const After = ({ after }: { after: FullBrief["after"] }) => (
  <Section id="after" title="After the test" lead="Give Meta 48 to 72 hours before you change anything.">
    <Rows>{after.map((one) => <Row key={one.title} name={one.title}>{one.text}</Row>)}</Rows>
  </Section>
);
