"use client";

import * as React from "react";
import { useUser } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { BRIEFS_QUERY_KEY, type BriefListItem, fetchBriefHistory } from "@/components/campaigns/brief-history";
import { PageContainer } from "@/components/layout/page-container";
import type { Landed } from "@/components/shop-reading/engine";
import { DRAWN, type Drawn } from "@/components/shop-reading/engine-math";
import { FiveBlocks } from "@/components/shop-reading/engine";
import { EnginePage } from "@/components/shop-reading/engine-page";
import { FirstLook, GIVE_PERMISSION, Give, SAID, useNow } from "@/components/shop-reading/first-look";
import { FIRST_JOBS, HOME_JOBS } from "@/components/shop-reading/jobs";
import { recall, remember } from "@/components/shop-reading/memory";
import { firstProblem, lineAbout, partsOut, type Problem, sayPartsIn, sinceWords } from "@/components/shop-reading/words";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Bone, GoRow, linkClass, Notice, PageHead, Pane, PartHead, ProductPicture, Rule, ShareRows, Stopped, TextLink } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useToast } from "@/components/ui/toast";
import { useMounted } from "@/components/ui/use-mounted";
import { type StoreDataResponse, useForceSyncStoreData, useStoreData } from "@/hooks/useStoreData";
import { ReadAgainError, useReadAgain, useStoreImport } from "@/hooks/useStoreImport";
import { handOver } from "@/lib/campaign-draft";
import { productHref } from "@/lib/product-link";
import { BLOCKS, type ShopReading } from "@/modules/ingestion/reading";
import { Arriving, GoodToDo, ProductsIn, StartABrief } from "./arriving";
import { AverageFigure, ProductsFigure, ReturningFigure } from "./figures";
import { type HomeModel, homeModel, homeState, type HomeState, type Snapshot } from "./home-view";
import { Shelf } from "./shelf";

/** How long the drawing takes to turn into the page (Claude Design, file 02 H12). */
const LANDING_MS = 1_050, WORTH_LANDING_MS = 1_200;
const ENGINE: ReadonlySet<HomeState> = new Set(["wait", "first-look"]);

/** Store Intelligence: the first page after signing in. What it shows is decided in home-view.ts. */
export function Home({ userId }: { userId: string }) {
  const mounted = useMounted(); // the figures kept in this browser are not known to the server
  const store = useStoreData();
  const follow = useStoreImport();
  const { status, reading } = follow;
  const data = mounted ? store.data : undefined;
  const state = homeState({ store: data, storeFailed: store.isError && !store.data, status, statusFailed: follow.outOfSight && !status });
  const snapshot = (data?.connected ? data.data ?? null : null) as Snapshot | null;
  const tracking = useTracking(state === "home");
  const model = React.useMemo(() => (snapshot ? homeModel(snapshot, { trackingConfirmed: tracking }) : null), [snapshot, tracking]);
  const [watching, setWatching] = React.useState(false);
  const shopName = (useUser().user?.publicMetadata as { storeName?: string } | undefined)?.storeName ?? null; // known from connecting, before anything is read

  const engine = !mounted || ENGINE.has(state);
  const { landing, shown } = useLanding(engine, state, model);
  usePageTour("home", state === "home" && !landing && Boolean(model?.shelf));

  const page = () => {
    if (shown === "wait") return <GettingReady landing={landing} />;
    if (shown === "first-look" || (watching && state === "arriving")) {
      return reading ? (
        <FirstLook shop={snapshot?.store.name ?? shopName} reading={reading} outOfSight={follow.outOfSight} onCheck={() => void follow.refetch()} checking={false} landing={landing}
          aside={state === "arriving" ? <button type="button" className={linkClass} onClick={() => setWatching(false)}>Back to your products</button> : undefined} />
      ) : <GettingReady landing={landing} />;
    }
    switch (state) {
      case "home": return <FullHome userId={userId} data={data!} model={model!} snapshot={snapshot!} follow={follow} refreshFailed={store.isError} />;
      case "arriving": return <Arriving products={snapshot!.products} total={model!.products.total} currency={snapshot!.store.currency} reading={reading!} outOfSight={follow.outOfSight} onWatch={() => setWatching(true)} />;
      case "partial": return <PartialHome snapshot={snapshot!} model={model!} reading={reading} />;
      case "not-read": return <NotRead reading={reading!} />;
      case "no-products": return <Stopped icon="package" title="There are no products in your shop yet" text="Add one in Shopify and refresh this page. Then you can write an ad for it."><Refresh big /></Stopped>;
      case "reconnect": return (
        <Stopped icon="plug" title="Shopify needs you to sign in again" text="The connection has ended, so we can’t read your new orders. Your briefs and settings are safe." after="When you reconnect, we’ll ask Shopify for the same read access as before.">
          <Button size="lg" asChild><a href={GIVE_PERMISSION}><Icon name="plug" size={20} />Reconnect the shop</a></Button><SavedBriefs />
        </Stopped>
      );
      case "no-shop": return (
        <Stopped icon="store" title="Connect your shop to see your numbers" text="We read your products and orders from Shopify, and work out which product to advertise first.">
          <Button size="lg" asChild><Link href="/onboarding/connect-shopify?from=dashboard"><Icon name="store" size={20} />Connect your shop</Link></Button><SavedBriefs />
        </Stopped>
      );
      default: return (
        <Stopped icon="refresh" title="We couldn’t load your numbers" text="The problem is on our side. Your shop is still connected and nothing was lost.">
          <Button size="lg" isLoading={store.isFetching} onClick={() => { void store.refetch(); void follow.refetch(); }}>{!store.isFetching && <Icon name="refresh" size={20} />}Try again</Button><SavedBriefs />
        </Stopped>
      );
    }
  };
  return <PageContainer>{page()}</PageContainer>;
}

/**
 * The step from the drawing to the page: when the blocks were on screen long enough to be seen, they land on the real chart first.
 * Never without all five numbers, and never for somebody who asked for less motion.
 */
function useLanding(engine: boolean, state: HomeState, model: HomeModel | null): { landing: readonly Landed[] | null; shown: HomeState | null } {
  const [worth, setWorth] = React.useState(false);
  const [before, setBefore] = React.useState<{ engine: boolean; state: HomeState }>({ engine, state });
  const [landing, setLanding] = React.useState<{ blocks: Landed[]; on: HomeState } | null>(null);
  if (before.engine !== engine || before.state !== state) {
    setBefore({ engine, state });
    const items = model?.shelf?.items ?? [];
    setLanding(before.engine && state === "home" && worth && items.length === BLOCKS.length ? { blocks: items.map(({ count, picture }) => ({ count, picture })), on: before.state } : null);
  }
  React.useEffect(() => {
    if (!engine) return;
    const timer = setTimeout(() => setWorth(!window.matchMedia("(prefers-reduced-motion: reduce)").matches), WORTH_LANDING_MS);
    return () => { clearTimeout(timer); setWorth(false); };
  }, [engine]);
  React.useEffect(() => {
    if (!landing) return;
    const timer = setTimeout(() => setLanding(null), LANDING_MS);
    return () => clearTimeout(timer);
  }, [landing]);
  return { landing: landing?.blocks ?? null, shown: landing ? landing.on : engine ? (ENGINE.has(state) ? state : "wait") : null };
}

/** Whether the merchant has said when Meta counts a purchase. Null: not known, so nothing is said about it. */
function useTracking(enabled: boolean): boolean | null {
  const { data } = useQuery({
    queryKey: ["economics-inputs"], enabled, staleTime: 5 * 60_000, retry: 1,
    queryFn: async () => {
      const res = await fetch("/api/economics/inputs", { cache: "no-store" });
      if (!res.ok) throw new Error(`Costs failed (${res.status})`);
      return (await res.json()) as { inputs: Array<{ key: string }> };
    },
  });
  return data ? data.inputs.some((input) => input.key === "purchase_event_basis") : null;
}

const BUSY: readonly Drawn[] = HOME_JOBS.map(() => "busy");
function GettingReady({ landing }: { landing: readonly Landed[] | null }) {
  return (
    <EnginePage title="Getting your numbers ready" over={<>Getting your numbers ready</>} jobs={HOME_JOBS} states={BUSY} landing={landing}
      idle={<div className="flex flex-col gap-1.5"><h2 className="type-hm md:type-hl">Five small jobs, one machine</h2><p className="type-bl text-slate">Press a block to see what it does. The big wheel spins too.</p></div>}
      say={(i) => `${HOME_JOBS[i].name}. What this is`} status={{ tone: "calm", text: "This usually takes a moment. You can leave this page, and your numbers will be here when you come back." }} />
  );
}

const SavedBriefs = () => <Button size="lg" variant="secondary" asChild><Link href="/briefs">Open saved briefs</Link></Button>;

function Refresh({ big, busy = false }: { big?: boolean; busy?: boolean }) {
  const sync = useForceSyncStoreData();
  const { toast } = useToast();
  const [asking, setAsking] = React.useState(false);
  const refresh = () => {
    setAsking(true);
    sync().catch(() => toast({ variant: "danger", title: "We couldn’t refresh your numbers", description: "The ones you see are still the last we worked out. Please try again in a minute." })).finally(() => setAsking(false));
  };
  const going = asking || busy;
  return <Button variant="secondary" size={big ? "lg" : "md"} disabled={going} onClick={refresh}><Icon name="refresh" size={big ? 20 : 18} className={going ? "animate-spin motion-reduce:animate-none" : undefined} />{going ? "Refreshing" : "Refresh"}</Button>;
}

/** "Read it again": only what is missing. */
function ReadAgain({ reading, size, children }: { reading: ShopReading; size?: "lg"; children?: React.ReactNode }) {
  const again = useReadAgain();
  const { toast } = useToast();
  const unread = BLOCKS.filter((block) => reading.blocks[block] === "unread");
  if (!unread.length) return null;
  const ask = () => again.mutate(unread.length > 1 ? "missing" : unread[0], {
    onError: (error) => {
      if (error instanceof ReadAgainError && error.code === "reconnect") window.location.assign(GIVE_PERMISSION);
      else toast({ variant: "danger", title: "We couldn’t start reading it again", description: error instanceof ReadAgainError && error.code === "shopify_unavailable" ? "Shopify isn’t answering just now. Please try again in a minute." : "Nothing has changed. Please try again in a minute." });
    },
  });
  return <Button size={size} isLoading={again.isPending} onClick={ask}>{!again.isPending && <Icon name="refresh" size={size ? 20 : 18} />}{children ?? "Read it again"}</Button>;
}

const SO: Record<Problem["block"], string> = {
  products: "We couldn’t read your products, so there’s nothing to write an ad about yet",
  stock: "We couldn’t read your stock, so we can’t tell you what’s sold out",
  orders: "We couldn’t read your orders, so we can’t show what people buy first",
  customers: "We couldn’t work out who came back, so we can’t say who brings new people in",
  shop: "We couldn’t read your shop settings, so we can’t tell if you’re ready for ads",
};
const AGAIN: Record<Problem["block"], string> = { products: "Read products again", stock: "Read stock again", orders: "Read orders again", customers: "Count them again", shop: "Read settings again" };

/** What is missing from the shop's reading, where it can be put right. Nothing about a part that Shopify keeps closed whatever we do. */
function MissingPart({ reading }: { reading: ShopReading | null }) {
  if (!reading) return null;
  const going = reading.phase !== "ended", problem = firstProblem(reading, going);
  if (going && BLOCKS.some((block) => ["reading", "waiting"].includes(reading.blocks[block]))) {
    return <Notice icon="refresh" title="We’re reading the missing part of your shop" role="status">{sayPartsIn(reading)} You can keep working, and the rest will appear here by itself.</Notice>;
  }
  if (!problem || problem.state === "withheld") return null;
  if (problem.state === "needs_permission") return <Notice tone="caution" icon="key" title={problem.title} action={<Give />}>{problem.text}</Notice>;
  const out = partsOut(reading), others = out.length === 1 ? "The other four parts are in." : sayPartsIn(reading);
  return <Notice tone="caution" title={SO[problem.block]} action={going ? undefined : <ReadAgain reading={reading}>{out.filter((block) => reading.blocks[block] === "unread").length > 1 ? "Read them again" : AGAIN[problem.block]}</ReadAgain>}>{others}</Notice>;
}

/** The first look ended without the products (Claude Design, file 06 A33). */
function NotRead({ reading }: { reading: ShopReading }) {
  const problem = firstProblem(reading, false), closed = problem?.state === "needs_permission";
  const states = BLOCKS.map((block) => DRAWN[reading.blocks[block]]);
  return (
    <div className="flex flex-col gap-10">
      <Pane className="gap-8 px-6 md:px-14 md:py-14 lg:flex-row lg:items-center lg:justify-between lg:gap-14">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-5">
          <span className="flex size-16 items-center justify-center rounded-2xl bg-white"><Icon name={closed ? "key" : "refresh"} size={30} /></span>
          <div className="flex flex-col gap-2">
            <h1 className="type-title">{closed ? problem.title : "We couldn’t finish reading your shop"}</h1>
            <p className="type-bl text-slate">{closed ? problem.text : `${sayPartsIn(reading)} We couldn’t read your products, and we need them to write an ad. Your shop is still connected, so you don’t need to connect it again.`}</p>
          </div>
          {closed ? <Give /> : <ReadAgain reading={reading} size="lg" />}
        </div>
        <FiveBlocks jobs={FIRST_JOBS} states={states} say={BLOCKS.map((block, i) => `${FIRST_JOBS[i].name}: ${SAID[reading.blocks[block]]}`).join(". ")} />
      </Pane>
      <GoodToDo title="Good to do in the meantime" />
    </div>
  );
}

/** The reading ended and the orders are not in: what is confirmed, and nothing that rests on orders. A brief can be written. */
function PartialHome({ snapshot, model, reading }: { snapshot: Snapshot; model: HomeModel; reading: ShopReading | null }) {
  return (
    <div className="flex flex-col gap-7 md:gap-8">
      <MissingPart reading={reading} />
      <PageHead over={model.shop} title="Your products are here. We don’t have your orders." lead="You can look around and write a brief. Until your orders are in, we won’t guess what people buy first or who comes back." actions={<StartABrief />} />
      <ProductsIn products={snapshot.products} total={model.products.total} currency={snapshot.store.currency} note={model.products.soldOut === null ? "We don’t know how many of them are in stock." : model.products.soldOut ? `${model.products.inStock!.toLocaleString("en")} are in stock, and ${model.products.soldOut.toLocaleString("en")} sold out.` : "All of them are in stock."} />
      <Todos model={model} />
      <GoodToDo title="Good to do in the meantime" />
    </div>
  );
}

function Todos({ model }: { model: HomeModel }) {
  if (!model.todos.length) return null;
  const icon = { tracking: "caution", costs: "coins", "sold-out": "package" } as const;
  return (
    <section data-tour="look" className="flex min-w-0 flex-1 flex-col gap-2">
      <PartHead title="Worth a look" />
      <div className="flex flex-col">{model.todos.map((todo) => <GoRow key={todo.key} href={todo.href} icon={icon[todo.key]} tone={todo.key === "tracking" ? "caution" : "lagoon"} title={todo.title} text={todo.text} action={todo.action} />)}</div>
    </section>
  );
}

function NextStep({ model }: { model: HomeModel }) {
  const router = useRouter();
  const { best } = model;
  if (!best) return (
    <Pane tone="ink" data-tour="best" className="justify-between gap-7 xl:w-84 @wide/page:w-104 @wide/page:shrink-0">
      <div className="flex flex-col gap-2.5"><p className="type-tm text-ink-muted">What you can do now</p><h2 className="type-hl">Pick a product you want more people to meet</h2><p className="type-bl text-ink-muted">You can write a brief for any product. {model.products.inStock === null ? "We don’t know what’s in stock right now, so check that before you advertise one." : model.story.early || !model.shelf ? "We just can’t tell you yet which one sells best to new people." : "Nothing stands out enough for us to name one."}</p></div>
      <Button variant="spend" size="lg" className="w-full" asChild><Link href="/campaigns"><Icon name="package" size={20} />Choose a product</Link></Button>
    </Pane>
  );
  const within = model.products.total > model.products.looked ? model.products.looked : null; // a very large shop: said of those we ranked
  const { product, count, most, check } = best, people = `${count.toLocaleString("en")} ${count === 1 ? "person" : "people"}`;
  return (
    <Pane tone="ink" data-tour="best" className="justify-between gap-7 xl:w-84 @wide/page:w-104 @wide/page:shrink-0">
      {product.image_url && <ProductPicture src={product.image_url} size={360} fluid className="hidden h-52 w-full rounded-2xl bg-white object-contain @wide/page:block" />}
      <div className="flex flex-col gap-2.5">
        <p className="type-tm text-ink-muted">Next best step</p>
        <h2 className="type-hl line-clamp-5">Write an ad for {product.name}</h2>
        <p className="type-bl text-ink-muted">{count ? `${people} bought it on their first order.${most ? within ? ` None of the ${within.toLocaleString("en")} products we looked at brings you more new customers.` : " No other product brings you more new customers." : ""}` : "It shows up more and more in first orders."}{check && " There’s something to check first, so have a look at the product."}</p>
      </div>
      <div className="flex flex-col gap-2.5">
        <SpendButton size="lg" className="w-full" onClick={() => { handOver(product); router.push("/campaigns"); }}>Start a brief</SpendButton>
        <Link href={productHref(product.id)} className="flex h-11 items-center justify-center gap-1.5 rounded-full type-ll transition-colors hover:bg-ink-3">Look at the product first<Icon name="arrow-right" size={18} /></Link>
      </div>
    </Pane>
  );
}

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long" }) : "");
function LatestBriefs() {
  const { data, isPending, isError, refetch } = useQuery({ queryKey: BRIEFS_QUERY_KEY, queryFn: fetchBriefHistory });
  const row = (brief: BriefListItem) => {
    const done = ["complete", "active", "launched"].includes((brief.status ?? "").toLowerCase());
    return (
      <li key={brief.id}>
        <Link href={`/campaigns/${brief.id}`} className="-mx-3 flex items-center gap-3.5 rounded-xl px-3 py-2.5 transition-colors hover:bg-fog">
          <ProductPicture src={brief.media_url} size={56} />
          <span className="flex min-w-0 flex-1 flex-col gap-px"><span className="truncate type-tl">{brief.headline ? `“${brief.headline}”` : brief.product_name ?? "Brief"}</span><span className="truncate type-bm text-slate">{[brief.headline ? brief.product_name : null, day(brief.created_at)].filter(Boolean).join(", ")}</span></span>
          <span className={done ? "type-bm text-pass" : "type-bm text-slate"}>{done ? "Finished" : "Draft"}</span>
          <Icon name="chevron-right" size={18} className="text-slate" />
        </Link>
      </li>
    );
  };
  return (
    <section className="flex w-full flex-col gap-2 xl:w-[28.75rem] xl:shrink-0 @wide/page:w-[40%]">
      <PartHead title="Latest briefs" action={data?.length ? <TextLink href="/briefs" className="-my-2">All briefs</TextLink> : undefined} />
      {isPending ? <div className="flex flex-col gap-3 pt-2">{[0, 1, 2].map((i) => <Bone key={i} className="h-12 w-full" />)}</div>
        : isError && !data ? <p className="flex flex-wrap items-center gap-x-3 type-bm text-slate">We couldn’t load your briefs just now.<button type="button" className={linkClass} onClick={() => void refetch()}>Try again</button></p>
          : data.length ? <ul className="flex flex-col">{data.slice(0, 3).map(row)}</ul>
            : <p className="py-2 type-bm text-slate">You haven’t written a brief yet. When you do, you’ll find it here.</p>}
    </section>
  );
}

function Updated({ data, going, failed }: { data: StoreDataResponse; going: boolean; failed: boolean }) {
  const now = useNow();
  const since = sinceWords(data.snapshotAt, now), busy = Boolean(data.refreshing);
  return (
    <div className="flex items-center gap-3">
      <p className="flex flex-col md:items-end">
        {busy || going ? <><span className="type-tm">{going ? "Reading your shop again" : "Working out new numbers"}</span>{since && <span className="type-bs text-slate">These numbers are from {since}</span>}</>
          : <span className="type-bm text-slate">{since ? `Updated ${since}` : "We don’t know when these numbers were updated"}{failed && ". We couldn’t check for newer ones"}</span>}
      </p>
      <Refresh busy={busy} />
    </div>
  );
}

/** "We've read your shop", once, to whoever has just had it read. */
function Welcome({ userId, follow, model }: { userId: string; follow: ReturnType<typeof useStoreImport>; model: HomeModel }) {
  const [closed, setClosed] = React.useState<string | null>(() => recall(userId, "met"));
  const [watched] = React.useState(() => recall(userId, "watched"));
  const now = useNow(60_000);
  const line = lineAbout(follow.status, follow.going, now, closed, watched);
  if (!line?.key || line.tone !== "done") return null;
  const key = line.key, orders = model.orders ?? 0;
  return (
    <Notice icon="circle-check" title="We’ve read your shop, and here’s what we found." action={<button type="button" aria-label="Close this message" onClick={() => { remember(userId, "met", key); setClosed(key); }} className="flex size-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-lagoon-200 max-sm:absolute max-sm:right-2 max-sm:top-2"><Icon name="x" size={20} /></button>} className="relative max-sm:pr-13">
      We went through {model.products.looked.toLocaleString("en")} {model.products.looked === 1 ? "product" : "products"} and {orders ? `${orders.toLocaleString("en")} ${orders === 1 ? "order" : "orders"}${model.since ? ` since ${model.since}` : ""}` : "found no orders yet"}.
    </Notice>
  );
}

function FullHome({ userId, data, model, snapshot, follow, refreshFailed }: { userId: string; data: StoreDataResponse; model: HomeModel; snapshot: Snapshot; follow: ReturnType<typeof useStoreImport>; refreshFailed: boolean }) {
  const { story, shelf, orders } = model, currency = snapshot.store.currency;
  const reading = follow.reading, blocked = reading ? BLOCKS.some((block) => reading.blocks[block] === "needs_permission") : false;
  const updated = <Updated data={data} going={follow.going && reading?.phase !== "ended"} failed={refreshFailed} />;
  const why = reading?.blocks.customers === "withheld" ? "Shopify doesn’t tell us who your customers are, so we can’t count who came back." : undefined;
  return (
    <div className="flex animate-[fade-in_.35s_both] flex-col gap-7 md:gap-8">
      {data.needsReauthForOrders ? <Notice tone="caution" icon="key" title="We can only see the last 60 days of orders" action={<Give />}>Shopify needs your permission to show us older ones. Until then, your numbers only cover those 60 days.</Notice>
        : data.needsShopifyReauthorization && !blocked ? <Notice tone="caution" icon="key" title="Shopify hasn’t let us see everything yet" action={<Give />}>Some checks need a little more of your shop. We only read, so nothing in your shop will change.</Notice>
          : <MissingPart reading={reading} />}
      <Welcome userId={userId} follow={follow} model={model} />
      <PageHead className="lg:items-start" over={model.shop} title={story.lines.map((line, i) => <React.Fragment key={line}>{i > 0 && <> <br className="max-md:hidden" /></>}{line}</React.Fragment>)} lead={story.lead} actions={<div className="max-md:hidden">{updated}</div>} />
      <div className="flex flex-col gap-6 xl:flex-row xl:items-stretch">
        {shelf ? <Shelf items={shelf.items} buyers={shelf.buyers} since={model.since} early={story.early} /> : <ProductsIn products={snapshot.products} total={model.products.total} currency={currency} note={orders === 0 ? "Nobody has bought one yet." : "We can’t tell yet which one people buy first."} />}
        <NextStep model={model} />
      </div>
      <div className="flex flex-col md:flex-row md:gap-8 md:py-2 xl:gap-10">
        <ProductsFigure products={model.products} />
        <AverageFigure model={model} currency={currency} />
        <ReturningFigure model={model} why={why} />
      </div>
      <Rule />
      <div className="flex flex-col gap-10 xl:flex-row xl:gap-14"><Todos model={model} /><LatestBriefs /></div>
      {Boolean(orders) && (model.channels.length > 0 || model.countries.length > 0) && <>
        <Rule />
        <div className="grid gap-10 lg:grid-cols-2 lg:gap-14">
          {model.channels.length > 0 && <section className="flex flex-col gap-2.5"><PartHead title="Where orders come from" lead={`Here’s where your ${orders!.toLocaleString("en")} ${orders === 1 ? "order" : "orders"} came from${model.since ? ` since ${model.since}` : ""}.`} /><ShareRows rows={model.channels} whole={orders!} /></section>}
          <section className="flex flex-col gap-2.5"><PartHead title="Where they are sent" lead={model.countries.length ? "These are the same orders by country." : "We can’t read a country on your orders, so we won’t name a place."} />{model.countries.length > 0 && <ShareRows rows={model.countries} whole={orders!} />}</section>
        </div>
      </>}
      <div className="flex justify-center md:hidden">{updated}</div>
    </div>
  );
}
