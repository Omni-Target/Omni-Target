"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { dayWords, shortName, type Snapshot } from "@/components/home/home-view";
import { PageContainer } from "@/components/layout/page-container";
import { Refresh } from "@/components/shop-reading/refresh";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Glyph, Icon } from "@/components/ui/icon";
import { Bone, Notice, PageHead, Pane } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { DropdownMenu, DropdownMenuChoice } from "@/components/ui/menu";
import { useOnPhone } from "@/hooks/useOnPhone";
import { type ProductsPage, useProductsList, useProductsPage } from "@/hooks/useProducts";
import { useShop } from "@/hooks/useShop";
import { confirmedParts } from "@/lib/store-confirmed";
import { money } from "@/lib/currency";
import { productHref } from "@/lib/product-link";
import { cn } from "@/lib/utils";
import { Gallery, Lit, OnWall } from "./gallery";
import { type CatalogueSummary, isShow, isSort, type Row, type Show, SHOWS, type Sort, SORTS, summaryOf } from "./product-view";

const PAGE = 12, LARGE_PAGE = 6, PHONE_STEP = 8, IN_LIGHT = 7;

/** The gateway products in the gallery, and under it every product of the shop on a wall of pictures (owner, 2026-12-30). */
export function Products() {
  const shop = useShop();
  const ready = shop.state === "home" || shop.state === "arriving" || shop.state === "partial";
  return (
    <PageContainer className="flex flex-col gap-6">
      {ready && shop.snapshot ? <List snapshot={shop.snapshot} arriving={shop.state === "arriving"} partial={shop.state === "partial"} refreshing={Boolean(shop.data?.refreshing)} at={shop.data?.snapshotAt ?? null} />
        : shop.state === "wait" ? <ProductsLoading /> : <ShopStopped state={shop.state} shop={shop} what="products" />}
    </PageContainer>
  );
}

const Head = ({ since }: { since?: string | null }) => <PageHead title="Products" lead={since ? `First orders are counted since ${since}.` : "Everything you sell."} actions={<SpendButton asChild><Link href="/campaigns">Start a brief</Link></SpendButton>} />;

/** What is searched, shown and sorted stands in the address, so Back from a product returns to the same place. */
function useQuestion() {
  const params = useSearchParams();
  const asked = params.get("q") ?? "", show = params.get("show"), sort = params.get("sort"), page = Math.max(1, Math.floor(Number(params.get("page")) || 1));
  const [typed, setTyped] = React.useState(asked), [before, setBefore] = React.useState(asked);
  if (before !== asked) { setBefore(asked); if (asked !== typed.trim()) setTyped(asked); }
  const put = React.useCallback((changes: Record<string, string | null>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) { if (value) next.set(key, value); else next.delete(key); }
    const text = next.toString();
    window.history.replaceState(null, "", text ? `?${text}` : window.location.pathname);
  }, []);
  React.useEffect(() => {
    if (typed.trim() === asked) return;
    const timer = setTimeout(() => put({ q: typed.trim() || null, page: null }), 250);
    return () => clearTimeout(timer);
  }, [typed, asked, put]);
  return {
    typed, setTyped, page, search: asked, show: isShow(show) ? show : "all" as Show, sort: isSort(sort) ? sort : "best" as Sort,
    setShow: (value: Show) => put({ show: value === "all" ? null : value, page: null }), setSort: (value: Sort) => put({ sort: value === "best" ? null : value, page: null }),
    setPage: (value: number) => put({ page: value > 1 ? String(value) : null }),
    clear: () => { setTyped(""); put({ q: null, show: null, page: null }); },
  };
}

/** The numbers over the list come with the shop. The products themselves are asked of the server, a page at a time. */
function List({ snapshot, arriving, partial, refreshing, at }: { snapshot: Snapshot; arriving: boolean; partial: boolean; refreshing: boolean; at: string | null }) {
  const question = useQuestion(), { show, sort, search } = question, phone = useOnPhone();
  const whole = React.useMemo(() => summaryOf(snapshot), [snapshot]), stacked = phone && !whole.large, size = whole.large ? LARGE_PAGE : PAGE;
  const one = useProductsPage({ search, show, sort }, { page: question.page, size, at, enabled: !stacked }), many = useProductsList({ search, show, sort }, { size: PHONE_STEP, at, enabled: stacked });
  const pages = stacked ? many.data?.pages : one.data && [one.data], first: ProductsPage | undefined = pages?.[0], rows = pages?.flatMap((page) => page.rows) ?? [];
  const asked = stacked ? many : one, waiting = asked.isPlaceholderData && asked.isFetching;
  const currency = snapshot.store.currency, since = confirmedParts(snapshot).orders ? dayWords(snapshot.orders.oldest_order_date) : null;
  // Whoever comes for a certain list finds that list first. The gallery then stays as it was, so nothing jumps while a list is searched.
  const [open] = React.useState(() => !search && question.page === 1 && (show === "all" || show === "gateway"));
  const light = useProductsPage({ search: "", show: "gateway", sort: "best" }, { page: 1, size: IN_LIGHT, at, enabled: open && Boolean(whole.counts.gateway) });
  usePageTour("products", rows.length > 0);
  const top = React.useRef<HTMLDivElement>(null);
  const turn = (to: number) => { question.setPage(to); top.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
  return (
    <>
      <Head since={whole.most > 0 ? since : null} />
      {arriving && <Notice icon="refresh" title="Your orders are still on their way.">You can already write a brief.</Notice>}
      {partial && <Notice tone="caution" title="We couldn’t read your orders, so we can’t say who buys what first." action={<Button variant="secondary" asChild><Link href="/dashboard">See what to do</Link></Button>} />}
      {open && Boolean(whole.counts.gateway) && (light.data ? <InLight rows={light.data.rows} currency={currency} /> : light.isPending && <Bone className="h-[min(44rem,80svh)] w-full rounded-3xl" />)}
      <div ref={top} className="scroll-mt-6"><Tools question={question} whole={whole} /></div>
      {show === "no-cost" && rows.length > 0 && <Notice icon="coins" title="Add a cost in Shopify to see what a sale earns." action={<Button variant="secondary" asChild><a href={`https://${snapshot.store.domain}/admin/products`} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />Open Shopify<span className="sr-only"> in a new tab</span></a></Button>} />}
      {!first ? (asked.isError ? <Notice tone="caution" title="We couldn’t get your products just now." action={<Button variant="secondary" onClick={() => void asked.refetch()}>Try again</Button>} /> : <Waiting large={whole.large} />)
        : !rows.length ? <Nothing search={search} show={show} onClear={question.clear} refreshing={refreshing} />
          : <div aria-busy={waiting} className={cn("flex flex-col gap-6 transition-opacity duration-200", waiting && "opacity-50")}>
            <Wall rows={rows} currency={currency} sort={sort} large={whole.large} />
            {stacked && <More shown={rows.length} of={first.matches} busy={many.isFetchingNextPage} onMore={many.hasNextPage ? () => void many.fetchNextPage() : null} />}
            {!stacked && <Pager page={first.page} pages={first.pages} from={(first.page - 1) * size + 1} to={(first.page - 1) * size + rows.length} of={first.matches} onTurn={turn} />}
          </div>}
      {whole.total > whole.stored && <p className="type-bm text-slate">These are the first {whole.stored.toLocaleString("en")} of your {whole.total.toLocaleString("en")} products.</p>}
    </>
  );
}

const COLUMNS = { large: "grid-cols-2 @4xl/page:grid-cols-3", many: "grid-cols-2 @3xl/page:grid-cols-3 @5xl/page:grid-cols-4 @grand/page:grid-cols-6" };
const HANGING = "grid gap-x-3.5 gap-y-8 md:gap-x-6 md:gap-y-12";
function Waiting({ large, count = large ? LARGE_PAGE : 8 }: { large: boolean; count?: number }) {
  return <div role="status" aria-label="Getting your products" className={cn(HANGING, COLUMNS[large ? "large" : "many"])}>{Array.from({ length: count }, (_, i) => <div key={i} className="flex flex-col gap-3"><Bone className="aspect-square w-full rounded-2xl" /><Bone className="h-4 w-3/5" /></div>)}</div>;
}

const sortsOf = (whole: CatalogueSummary) => (Object.keys(SORTS) as Sort[]).map((key) => [key, key === "best" && whole.large && whole.most === 0 ? "Our order" : SORTS[key]] as const);

function Tools({ question, whole }: { question: ReturnType<typeof useQuestion>; whole: CatalogueSummary }) {
  const sorts = sortsOf(whole), chosen = sorts.find(([key]) => key === question.sort)![1];
  return (
    <div data-tour="find" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
        <label className="flex h-12 w-full items-center gap-2.5 rounded-full border border-line px-4 focus-within:border-focus focus-within:shadow-focus md:max-w-[21.25rem] @wide/page:max-w-[30rem]">
          <Icon name="search" size={18} />
          <input type="search" aria-label="Search products" placeholder="Search by name or category" value={question.typed} onChange={(event) => question.setTyped(event.target.value)}
            className="min-w-0 flex-1 self-stretch bg-transparent type-bl outline-none placeholder:text-steel [&::-webkit-search-cancel-button]:hidden" />
          {question.typed && <button type="button" aria-label="Clear the search" onClick={() => question.setTyped("")} className="-mr-2 flex size-9 items-center justify-center rounded-full hover:bg-fog"><Icon name="x" size={16} /></button>}
        </label>
        <DropdownMenu pill align="end" label={`Sort products. Now: ${chosen}`} className="max-md:left-0 max-md:right-auto" trigger={
          <span className="flex h-11 items-center gap-2.5 rounded-full border border-line bg-white pl-4 pr-3.5 type-ll transition-colors hover:border-steel hover:bg-mist md:h-12"><Icon name="sort" size={18} className="text-slate" />{chosen}<Icon name="chevron-down" size={18} className="text-slate" /></span>
        }>
          {sorts.map(([key, label]) => <DropdownMenuChoice key={key} checked={key === question.sort} onSelect={() => question.setSort(key)}>{label}</DropdownMenuChoice>)}
        </DropdownMenu>
      </div>
      <div role="group" aria-label="Show" className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
        {(Object.keys(SHOWS) as Show[]).filter((key) => whole.counts[key] !== undefined).map((key) => {
          const on = key === question.show;
          return (
            <button key={key} type="button" aria-pressed={on} onClick={() => question.setShow(key)} className={cn("flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 type-ll transition-colors", on ? "border-ink bg-ink text-white" : "border-hair hover:bg-fog")}>
              {SHOWS[key]}<span className={cn("type-bm tabular-nums", on ? "text-ink-muted" : "text-slate")}>{whole.counts[key]!.toLocaleString("en")}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** The one fact under a name: that it cannot be bought, or else what the list is sorted by. The product's own page has the rest. */
export function factOf({ product, first, left }: Row, sort: Sort, currency: string): { text: string; stop?: boolean } | null {
  if (product.in_stock === false) return { text: "Sold out", stop: true };
  if (sort === "left") return { text: left === null ? "No cost yet" : `${money(left, currency)} after product cost` };
  return sort === "best" && first ? { text: `${first.toLocaleString("en")} first ${first === 1 ? "order" : "orders"}` } : null;
}

/** The gateway products, one at a time in the light. */
function InLight({ rows, currency }: { rows: Row[]; currency: string }) {
  const router = useRouter(), items = rows.map((row) => ({ id: String(row.product.id), name: row.product.name, picture: row.product.image_url || null, row }));
  if (!items.length) return null;
  return (
    <Gallery items={items} label="Your gateway products" tour="light" onOpen={(item) => router.push(productHref(item.id))} openWords="Look at this product"
      head={<div className="flex flex-col gap-1"><div className="flex items-center gap-1"><h2 className="type-section">{items.length === 1 ? "Your gateway product" : "Your gateway products"}</h2><HelpTip term="gateway" on="dark" /></div><p className="type-bm text-ink-muted">New people tend to start here.</p></div>}>
      {({ id, name, row }) => <>
        <Lit name={shortName(name, 80)}>{Boolean(row.first) && <span>{row.first!.toLocaleString("en")} first {row.first === 1 ? "order" : "orders"}</span>}{row.product.in_stock === false ? <span className="text-white">Sold out</span> : row.product.price > 0 && <span className="tabular-nums">{money(row.product.price, currency)}</span>}</Lit>
        <Button size="lg" variant="secondary" className="border-white" asChild><Link href={productHref(id)}>Look at this product</Link></Button>
      </>}
    </Gallery>
  );
}

/** Every product as a picture on one wall. The one that is pointed at keeps its light, and the others step back (`.hang`, globals.css). */
function Wall({ rows, currency, sort, large }: { rows: Row[]; currency: string; sort: Sort; large: boolean }) {
  return (
    <ul data-tour="wall" className={cn("hang", HANGING, COLUMNS[large ? "large" : "many"])}>
      {rows.map((row) => {
        const { product, role } = row, fact = factOf(row, sort, currency), gateway = role?.glyph === "role/gateway";
        return (
          <li key={product.id} className="min-w-0">
            <Link href={productHref(product.id)} className="group flex flex-col gap-3 rounded-2xl outline-offset-6">
              <span className="relative block">
                <OnWall src={product.image_url || null} size={large ? 560 : 400} className={product.in_stock === false ? "opacity-55" : undefined} />
                {gateway && <span className="absolute left-3 top-3 flex size-9 items-center justify-center rounded-full bg-white shadow-low"><Glyph name="role/gateway" size={20} label="Gateway Product" /></span>}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className={cn("line-clamp-2", large ? "type-hm" : "type-tl")}>{product.name}</span>
                <span className="flex flex-wrap gap-x-3 type-bm text-slate">{product.price > 0 && <span className="tabular-nums">{money(product.price, currency)}</span>}{fact && <span className={fact.stop ? "text-stop" : undefined}>{fact.text}</span>}</span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function More({ shown, of, busy, onMore }: { shown: number; of: number; busy: boolean; onMore: (() => void) | null }) {
  return (
    <div className="flex flex-col gap-4">
      {onMore && <Button variant="secondary" className="w-full" isLoading={busy} onClick={onMore}>Show {Math.min(PHONE_STEP, of - shown)} more</Button>}
      <p role="status" className="text-center type-bs text-slate">{shown.toLocaleString("en")} of {of.toLocaleString("en")} shown</p>
    </div>
  );
}

function Pager({ page, pages, from, to, of, onTurn }: { page: number; pages: number; from: number; to: number; of: number; onTurn: (page: number) => void }) {
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 py-1">
      <p role="status" className="type-bm text-slate">{from.toLocaleString("en")} to {to.toLocaleString("en")} of {of.toLocaleString("en")}</p>
      {pages > 1 && <div className="flex items-center gap-1">
        <Button variant="secondary" disabled={page === 1} onClick={() => onTurn(page - 1)}><Icon name="arrow-left" size={18} />Back</Button>
        <span className="hidden items-center gap-1 px-1 sm:flex">
          {near.map((n, i) => (
            <React.Fragment key={n}>
              {i > 0 && n - near[i - 1] > 1 && <span aria-hidden="true" className="w-6 text-center type-ll text-slate">…</span>}
              <button type="button" aria-label={`Page ${n}`} aria-current={n === page ? "page" : undefined} onClick={() => onTurn(n)} className={cn("flex size-11 items-center justify-center rounded-full type-ll tabular-nums", n === page ? "bg-ink text-white" : "hover:bg-fog")}>{n}</button>
            </React.Fragment>
          ))}
        </span>
        <Button variant="secondary" disabled={page === pages} onClick={() => onTurn(page + 1)}>Next</Button>
      </div>}
    </nav>
  );
}

function Nothing({ search, show, onClear, refreshing }: { search: string; show: Show; onClear: () => void; refreshing: boolean }) {
  const none = { gateway: ["We haven’t found a gateway product yet", "A product gets that name once enough new customers start with it. Until then, any product can have a brief."], "no-cost": ["Every product has a cost", "So we can work out what each sale earns."], "sold-out": ["Nothing is sold out", "Every product here can be bought right now."], "in-stock": ["Nothing is in stock right now", "Add stock in Shopify, then refresh this page."], all: ["There’s nothing here yet", ""] }[show];
  return (
    <Pane className="items-start gap-4 px-6 py-10 md:p-12">
      <div className="flex flex-col gap-1.5"><h2 className="type-hl">{search ? `We couldn’t find “${search}”` : none[0]}</h2><p className="max-w-[35rem] type-bl text-slate">{search ? "Check the spelling, or try the category instead. New products show up the next time we refresh." : none[1]}</p></div>
      <div className="flex flex-wrap gap-2 pt-1"><Button onClick={onClear}>{search ? "Clear the search" : "Show all products"}</Button>{search && <Refresh busy={refreshing}>Refresh from Shopify</Refresh>}</div>
    </Pane>
  );
}

export function ProductsLoading() {
  return (
    <>
      <Head />
      <p role="status" className="sr-only">Getting your products</p>
      <div className="flex justify-between gap-4"><Bone className="h-12 w-85 max-w-full rounded-full" /><Bone className="h-12 w-55 rounded-full max-md:hidden" /></div>
      <div className="flex gap-2 overflow-hidden">{[88, 116, 112, 116, 132].map((width, i) => <Bone key={i} style={{ width }} className="h-11 shrink-0 rounded-full" />)}</div>
      <Waiting large={false} />
    </>
  );
}
