"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { type BriefListItem, BRIEFS_QUERY_KEY, fetchBriefHistory } from "./list-query";
import { PageContainer } from "@/components/layout/page-container";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Bone, PageHead, Pane, pictureUrl } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { cn } from "@/lib/utils";
import { dayOf } from "./brief-model";
import { Mark } from "./saved-brief";

/** Every ad the merchant has written, newest first (Claude Design, file 05 V01 to V06). */
const SHOWS = { all: "All", drafts: "Drafts", finished: "Finished" } as const;
type Show = keyof typeof SHOWS;
const PAGE = 24;
const isFinished = (brief: Pick<BriefListItem, "status">) => ["complete", "active", "paused", "stopped", "launched"].includes((brief.status ?? "").toLowerCase());
const isVideo = (url: string) => /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url);

export function BriefList() {
  const list = useQuery({ queryKey: BRIEFS_QUERY_KEY, queryFn: fetchBriefHistory }), params = useSearchParams();
  const [typed, setTyped] = React.useState(params.get("q") ?? ""), [most, setMost] = React.useState(PAGE);
  const asked = params.get("show"), show: Show = asked === "drafts" || asked === "finished" ? asked : "all", search = React.useDeferredValue(typed.trim().toLowerCase());
  const put = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    window.history.replaceState(null, "", next.size ? `?${next}` : window.location.pathname);
    setMost(PAGE);
  };
  const type = (value: string) => { setTyped(value); put({ q: value.trim() || null }); }, clear = () => { setTyped(""); put({ q: null, show: null }); };
  usePageTour("saved", Boolean(list.data?.length));
  if (list.isLoading) return <BriefListLoading />;
  const briefs = list.data;
  const start = <SpendButton asChild><Link href="/campaigns">Start a brief</Link></SpendButton>;
  if (!briefs) return (
    <PageContainer className="flex flex-col gap-6"><Head />
      <Pane className="items-start gap-4 px-6 py-12 md:px-13 md:py-13"><span className="flex size-14 items-center justify-center rounded-[1.125rem] bg-white"><Icon name="refresh" size={26} /></span><h2 className="type-hl">We couldn’t load your briefs</h2><p className="max-w-[35rem] type-bl text-slate">They are safe. The problem is on our side.</p>
        <Button isLoading={list.isFetching} onClick={() => void list.refetch()}>{!list.isFetching && <Icon name="refresh" size={18} />}Try again</Button></Pane>
    </PageContainer>
  );
  if (!briefs.length) return (
    <PageContainer className="flex flex-col gap-6"><Head />
      <Pane className="min-h-[30rem] items-center justify-center gap-4 px-6 text-center"><Shelf /><h2 className="mt-2 type-hl">Your first brief will show up here</h2><p className="max-w-[27.5rem] type-bl text-slate">Choose a product, answer three questions, and watch us write the ad.</p>{start}</Pane>
    </PageContainer>
  );
  const found = briefs.filter((brief) => !search || [brief.product_name, brief.headline, brief.brand_name].some((text) => text?.toLowerCase().includes(search)));
  const of = { all: found, drafts: found.filter((brief) => !isFinished(brief)), finished: found.filter(isFinished) }, rows = of[show], large = briefs.length <= 6;
  return (
    <PageContainer className="flex flex-col gap-6">
      <Head action={start} />
      <div data-tour="find" className="flex flex-col gap-2 md:w-max md:max-w-full md:flex-row md:flex-wrap md:items-center md:gap-2.5">
        <label className="flex h-12 w-full items-center gap-2.5 rounded-full border border-line px-4 focus-within:border-focus focus-within:shadow-focus md:w-[21.25rem] @wide/page:w-[30rem]"><Icon name="search" size={18} />
          <input type="search" aria-label="Search saved briefs" placeholder="Search by product or headline" value={typed} onChange={(event) => type(event.target.value)} className="min-w-0 flex-1 self-stretch bg-transparent type-bl outline-none placeholder:text-steel [&::-webkit-search-cancel-button]:hidden" />
          {typed && <button type="button" aria-label="Clear the search" onClick={() => type("")} className="-mr-2 flex size-9 items-center justify-center rounded-full hover:bg-fog"><Icon name="x" size={16} /></button>}
        </label>
        <div role="group" aria-label="Show" className="flex gap-2">
          {(Object.keys(SHOWS) as Show[]).map((key) => <button key={key} type="button" aria-pressed={key === show} onClick={() => put({ show: key === "all" ? null : key })} className={cn("flex h-11 items-center gap-2 rounded-full border px-4 type-ll transition-colors", key === show ? "border-ink bg-ink text-white" : "border-hair hover:border-steel")}>{SHOWS[key]}<span className={cn("type-bm tabular-nums", key === show ? "text-ink-muted" : "text-slate")}>{of[key].length.toLocaleString("en")}</span></button>)}
        </div>
      </div>
      <p role="status" className="sr-only">{rows.length === 1 ? "One brief" : `${rows.length} briefs`}</p>
      {rows.length ? <>
        <ul data-tour="briefs" className={cn("grid md:grid-cols-2 md:gap-5 @wide/page:gap-7", large ? briefs.length !== 4 && "@5xl/page:grid-cols-3" : "@5xl/page:grid-cols-3 @min-[70rem]/page:grid-cols-4 @grand/page:grid-cols-5", briefs.length === 4 && "@wide/page:grid-cols-4")}>{rows.slice(0, most).map((brief) => <BriefCard key={brief.id} brief={brief} />)}</ul>
        {rows.length > most && <div className="flex items-center gap-4"><Button variant="secondary" onClick={() => setMost(most + PAGE)}>Show more</Button><p className="type-bm text-slate">{most} of {rows.length} shown</p></div>}
      </> : (
        <Pane className="items-start gap-4 px-6 py-12 md:px-13 md:py-13"><span className="flex size-14 items-center justify-center rounded-[1.125rem] bg-white"><Icon name={search ? "search" : "files"} size={26} /></span>
          <h2 className="type-hl">{search ? `We couldn’t find a brief for “${typed.trim()}”` : show === "drafts" ? "You have no drafts" : "You haven’t finished a brief yet"}</h2>
          <p className="max-w-[35rem] type-bl text-slate">{search ? show === "all" ? "We looked through your product names and headlines." : `We looked through your ${show === "drafts" ? "drafts" : "finished briefs"} only.` : show === "drafts" ? "Every brief you’ve written is finished." : "Open a draft and choose Finish this brief when you’re happy with it."}</p>
          <Button onClick={clear}>{search ? "Clear the search" : "Show all briefs"}</Button></Pane>
      )}
    </PageContainer>
  );
}

const Head = ({ action }: { action?: React.ReactNode }) => <PageHead title="Saved briefs" lead="Here’s every ad you’ve written. Opening one never uses a credit." actions={action} />;

/** A row on a phone, a card everywhere else. */
function BriefCard({ brief }: { brief: BriefListItem }) {
  const [broken, setBroken] = React.useState(false), picture = brief.media_url && !broken ? brief.media_url : null, day = dayOf(brief.created_at);
  return (
    <li className="max-md:border-b max-md:border-hair">
      <Link href={`/campaigns/${brief.id}`} className="group flex h-full items-center gap-3.5 bg-white py-3 md:flex-col md:items-stretch md:gap-0 md:overflow-hidden md:rounded-[1.25rem] md:border md:border-hair md:py-0 md:transition-shadow md:hover:shadow-low">
        <span className="relative flex size-20 shrink-0 items-end justify-center overflow-hidden rounded-xl bg-orange-50 md:h-52 md:w-full md:rounded-none @wide/page:h-72">
          <span aria-hidden="true" className="absolute inset-x-0 bottom-0 h-[24%] bg-orange-100" />
          {picture ? isVideo(picture) ? <video src={picture} muted playsInline preload="metadata" aria-hidden="true" className="relative mb-[4%] h-[86%] w-auto max-w-[86%] object-contain md:rounded-lg" />
            // eslint-disable-next-line @next/next/no-img-element -- the merchant's own picture, asked for in the size it is drawn
            : <img src={pictureUrl(picture, 340)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} className="relative mb-[6%] h-[82%] w-auto max-w-[86%] object-contain md:rounded-lg" />
            : <span className="relative flex h-full items-center text-steel"><Icon name="image" size={30} /></span>}
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-1 md:gap-1.5 md:px-4 md:pb-4 md:pt-3.5 @wide/page:px-5 @wide/page:pb-5">
          <span className="line-clamp-2 type-tl md:type-hs md:text-[1.0625rem] @wide/page:text-xl @wide/page:leading-7">{brief.headline ? `“${brief.headline}”` : brief.product_name ?? "A brief without a headline"}</span>
          <span className="truncate type-bm text-slate">{brief.headline ? brief.product_name : brief.brand_name}</span>
          <span className="mt-auto flex items-center justify-between gap-3 pt-1 md:pt-2"><Mark finished={isFinished(brief)} />{day && <span className="type-bs text-slate">{day}</span>}</span>
        </span>
        <Icon name="chevron-right" size={18} className="shrink-0 text-slate md:hidden" />
      </Link>
    </li>
  );
}

const Shelf = () => (
  <svg viewBox="0 0 420 150" fill="none" aria-hidden="true" className="w-full max-w-[26rem]">
    {[30, 152, 274].map((x, i) => <rect key={x} x={x} y={[42, 18, 58][i]} width="116" height={[86, 110, 70][i]} rx="10" stroke="var(--color-steel)" strokeWidth="1.5" strokeDasharray="5 5" />)}
    <rect x="0" y="130" width="420" height="16" rx="3" fill="var(--color-orange)" />
  </svg>
);

export function BriefListLoading() {
  return (
    <PageContainer className="flex flex-col gap-6"><Head /><p role="status" className="sr-only">Getting your briefs</p>
      <div className="flex flex-wrap gap-2.5"><Bone className="h-12 w-full rounded-full md:w-[21.25rem]" />{[90, 110, 124].map((width) => <Bone key={width} className="h-11 rounded-full" style={{ width }} />)}</div>
      <div className="grid gap-5 md:grid-cols-2 @5xl/page:grid-cols-3 @min-[70rem]/page:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <div key={i} className="flex gap-3.5 md:flex-col md:gap-0 md:overflow-hidden md:rounded-[1.25rem] md:border md:border-hair"><Bone className="size-20 shrink-0 rounded-xl md:h-52 md:w-full md:rounded-none @wide/page:h-72" /><div className="flex flex-1 flex-col gap-2.5 md:p-4"><Bone className="h-4 w-4/5" /><Bone className="h-3.5 w-1/2" /><Bone className="h-3.5 w-2/3" /></div></div>)}</div>
    </PageContainer>
  );
}
