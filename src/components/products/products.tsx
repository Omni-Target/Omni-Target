"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { dayWords, type Snapshot } from "@/components/home/home-view";
import { PageContainer } from "@/components/layout/page-container";
import { Refresh } from "@/components/shop-reading/refresh";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Icon } from "@/components/ui/icon";
import { Bone, Notice, PageHead, Pane, ProductPicture } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useShop } from "@/hooks/useShop";
import { money } from "@/lib/currency";
import { productHref } from "@/lib/product-link";
import { cn } from "@/lib/utils";
import { type Catalogue, catalogueOf, isShow, isSort, type Lacks, type Row, type Show, SHOWS, type Sort, SORTS } from "./product-view";

const PAGE = 12, LARGE_PAGE = 6, PHONE_STEP = 9;

/** Every product of the shop, side by side (Claude Design, file 03 G01 to G20). */
export function Products() {
  const shop = useShop();
  const ready = shop.state === "home" || shop.state === "arriving" || shop.state === "partial";
  return (
    <PageContainer className="flex flex-col gap-6">
      {ready && shop.snapshot ? <List snapshot={shop.snapshot} arriving={shop.state === "arriving"} partial={shop.state === "partial"} refreshing={Boolean(shop.data?.refreshing)} />
        : shop.state === "wait" ? <ProductsLoading /> : <ShopStopped state={shop.state} shop={shop} what="products" />}
    </PageContainer>
  );
}

const Head = ({ since }: { since?: string | null }) => <PageHead title="Products" lead={`See what each product does for your shop, side by side.${since ? ` First orders are counted since ${since}.` : ""}`} actions={<SpendButton asChild><Link href="/campaigns">Start a brief</Link></SpendButton>} />;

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
    typed, setTyped, page, show: isShow(show) ? show : "all" as Show, sort: isSort(sort) ? sort : "best" as Sort,
    setShow: (value: Show) => put({ show: value === "all" ? null : value, page: null }), setSort: (value: Sort) => put({ sort: value === "best" ? null : value, page: null }),
    setPage: (value: number) => put({ page: value > 1 ? String(value) : null }),
    clear: () => { setTyped(""); put({ q: null, show: null, page: null }); },
  };
}

function List({ snapshot, arriving, partial, refreshing }: { snapshot: Snapshot; arriving: boolean; partial: boolean; refreshing: boolean }) {
  const question = useQuestion(), { show, sort } = question;
  const search = React.useDeferredValue(question.typed);
  const list = React.useMemo(() => catalogueOf(snapshot, { search, show, sort }), [snapshot, search, show, sort]);
  const currency = snapshot.store.currency, since = list.parts.orders ? dayWords(snapshot.orders.oldest_order_date) : null;
  const size = list.large ? LARGE_PAGE : PAGE, pages = Math.max(1, Math.ceil(list.rows.length / size)), page = Math.min(question.page, pages);
  const shown = list.rows.slice((page - 1) * size, page * size);
  usePageTour("products", list.rows.length > 0);
  const top = React.useRef<HTMLDivElement>(null);
  const turn = (to: number) => { question.setPage(to); top.current?.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); };
  return (
    <>
      <Head since={list.most > 0 ? since : null} />
      {arriving && <Notice icon="refresh" title="Your products are here, and your orders are still on their way.">We’ll show who buys what first once they’re here. You can already write a brief.</Notice>}
      {partial && <Notice tone="caution" title="We couldn’t read your orders, so we can’t say who buys what first." action={<Button variant="secondary" asChild><Link href="/dashboard">See what to do</Link></Button>}>Your products are all here, and you can still write a brief.</Notice>}
      <div ref={top} className="scroll-mt-6"><Tools question={question} list={list} /></div>
      {show === "no-cost" && list.rows.length > 0 && <Notice icon="coins" title="Add a cost in Shopify and we can tell you what a sale earns." action={<Button variant="secondary" asChild><a href={`https://${snapshot.store.domain}/admin/products`} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />Open Shopify<span className="sr-only"> in a new tab</span></a></Button>}>You can still write a brief without it.</Notice>}
      {!list.rows.length ? <Nothing search={question.typed.trim()} show={show} onClear={question.clear} refreshing={refreshing} /> : <>
        {list.large ? <Large rows={shown} currency={currency} known={list.most > 0} /> : <>
          <Table rows={shown} list={list} currency={currency} />
          <PhoneList key={`${show}|${sort}|${search}`} rows={list.rows} most={list.most} currency={currency} />
        </>}
        <Pager className={list.large ? undefined : "max-md:hidden"} page={page} pages={pages} from={(page - 1) * size + 1} to={Math.min(page * size, list.rows.length)} of={list.rows.length} onTurn={turn} />
      </>}
      {list.total > snapshot.products.length && <p className="type-bm text-slate">We show the first {snapshot.products.length.toLocaleString("en")} of your {list.total.toLocaleString("en")} products here.</p>}
    </>
  );
}

function Tools({ question, list }: { question: ReturnType<typeof useQuestion>; list: Catalogue }) {
  return (
    <div data-tour="find" className="flex flex-col gap-3">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between md:gap-4">
        <label className="flex h-12 w-full items-center gap-2.5 rounded-full border border-ink px-4 focus-within:shadow-focus md:max-w-[21.25rem] @wide/page:max-w-[30rem]">
          <Icon name="search" size={18} />
          <input type="search" aria-label="Search products" placeholder="Search by name or category" value={question.typed} onChange={(event) => question.setTyped(event.target.value)}
            className="min-w-0 flex-1 self-stretch bg-transparent type-bl outline-none placeholder:text-steel [&::-webkit-search-cancel-button]:hidden" />
          {question.typed && <button type="button" aria-label="Clear the search" onClick={() => question.setTyped("")} className="-mr-2 flex size-9 items-center justify-center rounded-full hover:bg-fog"><Icon name="x" size={16} /></button>}
        </label>
        <label className="relative flex h-11 items-center gap-2 self-start rounded-full focus-within:shadow-focus md:h-12 md:self-auto md:border md:border-hair md:pl-4.5">
          <Icon name="sort" size={18} className="text-slate" />
          <select aria-label="Sort products" value={question.sort} onChange={(event) => question.setSort(event.target.value as Sort)} className="h-full cursor-pointer appearance-none bg-transparent pr-8 type-ll outline-none md:pr-10.5">
            {(Object.keys(SORTS) as Sort[]).filter((key) => key !== "best" || !list.large || list.most > 0).map((key) => <option key={key} value={key}>{SORTS[key]}</option>)}
            {list.large && list.most === 0 && <option value="best">Our order</option>}
          </select>
          <Icon name="chevron-down" size={18} className="pointer-events-none absolute right-1 md:right-3.5" />
        </label>
      </div>
      <div role="group" aria-label="Show" className="-mx-4 flex gap-2 overflow-x-auto px-4 py-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:p-0">
        {(Object.keys(SHOWS) as Show[]).filter((key) => list.counts[key] !== undefined).map((key) => {
          const on = key === question.show;
          return (
            <button key={key} type="button" aria-pressed={on} onClick={() => question.setShow(key)} className={cn("flex h-11 shrink-0 items-center gap-2 rounded-full border px-4 type-ll transition-colors", on ? "border-ink bg-ink text-white" : "border-hair hover:bg-fog")}>
              {SHOWS[key]}<span className={cn("type-bm tabular-nums", on ? "text-ink-muted" : "text-slate")}>{list.counts[key]!.toLocaleString("en")}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

const stockWords = (sold: Lacks["sold"]) => (sold === "out" ? "sold out" : sold === "unknown" ? "stock not known yet" : "in stock");

function InShop({ lacks, className }: { lacks: Lacks; className?: string }) {
  const [icon, colour, text] = lacks.sold === "out" ? ["x", "text-stop", "Sold out"] as const
    : lacks.missing.length ? ["caution", "text-caution", lacks.missing.length === 1 ? lacks.missing[0] : `${lacks.missing.length} things to fix`] as const
      : lacks.sold === "unknown" ? ["circle-dashed", "text-slate", "Stock not known yet"] as const : ["check", "text-pass", "Nothing missing"] as const;
  return <span className={cn("flex items-center gap-1.5 type-bm", colour, className)}><Icon name={icon} size={16} /><span className={colour === "text-pass" ? "text-ink" : undefined}>{text}</span></span>;
}

function FirstBar({ count, most, className }: { count: number | null; most: number; className?: string }) {
  if (count === null) return <span className={cn("block h-2.5 rounded-[3px] border border-dashed border-steel", className)} />;
  return <span aria-hidden="true" className={cn("block h-2.5 overflow-hidden rounded-[3px] bg-fog", className)}><span className={cn("block h-full", count === most && most > 0 ? "bg-orange" : "bg-lagoon-600")} style={{ width: `${count ? Math.max(2, (count / most) * 100) : 0}%` }} /></span>;
}

function ColumnHead({ children, tip, right, className, tour }: { children: React.ReactNode; tip?: TipName; right?: boolean; className?: string; tour?: string }) {
  return <th scope="col" data-tour={tour} className={cn("border-b border-ink px-3 pb-2.5 text-left align-bottom type-ts whitespace-nowrap text-slate first:pl-0", className)}><span className={cn("flex items-center gap-0.5", right && "justify-end")}>{children}{tip && <HelpTip term={tip} />}</span></th>;
}

/** The table, from a tablet on. Two columns are left out where they no longer fit; the product's page has everything. */
function Table({ rows, list, currency }: { rows: Row[]; list: Catalogue; currency: string }) {
  const cell = "border-b border-hair px-3 py-2.5 type-bm tabular-nums @wide/page:py-3.5 @wide/page:text-[0.9375rem]", wide = "hidden @5xl/page:table-cell";
  return (
    <table className="hidden w-full table-fixed border-separate border-spacing-0 md:table">
      <caption className="sr-only">Your products, one in each row</caption>
      <thead><tr>
        <ColumnHead className="w-[46%] @5xl/page:w-[32%]">Product</ColumnHead>
        <ColumnHead tip="first" tour="brings" className="w-[28%] @5xl/page:w-[18%]">First orders</ColumnHead>
        <ColumnHead tip="roles" className={cn(wide, "w-[17%]")}>Who it is for</ColumnHead>
        <ColumnHead tip="afterCost" right tour="leaves" className="w-[26%] @5xl/page:w-[17%]">After product cost</ColumnHead>
        <ColumnHead tip="inShopify" className={cn(wide, "w-[16%] pl-8")}>In Shopify</ColumnHead>
      </tr></thead>
      <tbody>
        {rows.map(({ product, first, role, left, lacks }) => (
          <tr key={product.id}>
            <th scope="row" className={cn(cell, "pl-0 text-left font-normal")}>
              <Link href={productHref(product.id)} className="group flex items-center gap-3.5 rounded-lg @wide/page:gap-5">
                <ProductPicture src={product.image_url} size={88} fluid className="size-14 @wide/page:size-20 @wide/page:rounded-xl" />
                <span className="flex min-w-0 flex-col"><span className="line-clamp-2 type-tl group-hover:underline @wide/page:text-[1.0625rem]">{product.name}</span><span className="type-bs text-slate">{product.price > 0 ? `${money(product.price, currency)}, ` : ""}{stockWords(lacks.sold)}</span></span>
              </Link>
            </th>
            <td className={cell}><span className="flex items-center gap-2.5"><FirstBar count={first} most={list.most} className="w-24 @wide/page:w-40" /><span className="type-tm">{first === null ? <span className="text-slate">Not known</span> : first.toLocaleString("en")}</span></span></td>
            <td className={cn(cell, wide, role?.glyph === "role/few" && "text-slate")}>{role?.short ?? "Not known yet"}</td>
            <td className={cn(cell, "text-right", left === null && "text-slate")}>{left === null ? "No cost yet" : money(left, currency)}</td>
            <td className={cn(cell, wide, "pl-8")}><InShop lacks={lacks} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PhoneList({ rows, most, currency }: { rows: Row[]; most: number; currency: string }) {
  const [shown, setShown] = React.useState(PHONE_STEP), left = rows.length - shown;
  return (
    <div className="flex flex-col gap-4 md:hidden">
      <ul className="flex flex-col">
        {rows.slice(0, shown).map(({ product, first, left: kept, lacks }) => (
          <li key={product.id} className="border-b border-hair">
            <Link href={productHref(product.id)} className="flex items-center gap-3.5 py-3">
              <ProductPicture src={product.image_url} size={72} />
              <span className="flex min-w-0 flex-1 flex-col gap-1">
                <span className="line-clamp-2 type-tl">{product.name}</span>
                <span className="flex items-center gap-2"><FirstBar count={first} most={most} className="h-2 w-18" /><span className="type-bs text-slate">{first === null ? "Not known yet" : `${first.toLocaleString("en")} first ${first === 1 ? "order" : "orders"}`}</span></span>
                <span className="flex flex-wrap gap-x-2.5 type-bs text-slate">{product.price > 0 && <span>{money(product.price, currency)}</span>}{lacks.sold === "out" ? <span className="text-stop">Sold out</span> : <span>{kept === null ? "No cost yet" : `${money(kept, currency)} after product cost`}</span>}</span>
              </span>
              <Icon name="chevron-right" size={18} className="text-slate" />
            </Link>
          </li>
        ))}
      </ul>
      {left > 0 && <Button variant="secondary" className="w-full" onClick={() => setShown(shown + PHONE_STEP)}>Show {Math.min(PHONE_STEP, left)} more</Button>}
      <p role="status" className="text-center type-bs text-slate">{Math.min(shown, rows.length).toLocaleString("en")} of {rows.length.toLocaleString("en")} shown</p>
    </div>
  );
}

/** For a shop with little to compare yet: few products, drawn large, with what is known about each. */
function Large({ rows, currency, known }: { rows: Row[]; currency: string; known: boolean }) {
  return (
    <ul className="grid gap-x-6 gap-y-9 sm:grid-cols-2 @5xl/page:grid-cols-3 @wide/page:gap-x-8 @wide/page:gap-y-12">
      {rows.map(({ product, first, left, lacks }) => (
        <li key={product.id} className="flex min-w-0">
          <Link href={productHref(product.id)} className="group flex w-full flex-col gap-4 rounded-2xl">
            <span className="block overflow-hidden rounded-2xl bg-mist"><ProductPicture src={product.image_url} size={640} fluid className="aspect-[4/3] h-auto w-full rounded-2xl transition-transform duration-300 ease-out-quart group-hover:scale-[1.02] motion-reduce:transition-none" /></span>
            <span className="flex flex-col gap-1.5">
              <span className="flex items-start justify-between gap-4"><span className="line-clamp-2 type-hm group-hover:underline">{product.name}</span>{product.price > 0 && <span className="shrink-0 type-hm tabular-nums">{money(product.price, currency)}</span>}</span>
              <span className="flex flex-wrap items-center gap-x-4 gap-y-1 type-bm text-slate">
                <InShop lacks={lacks} />
                {left !== null && <span>{money(left, currency)} after product cost</span>}
                {known && Boolean(first) && <span>{first!.toLocaleString("en")} first {first === 1 ? "order" : "orders"}</span>}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Pager({ page, pages, from, to, of, onTurn, className }: { page: number; pages: number; from: number; to: number; of: number; onTurn: (page: number) => void; className?: string }) {
  const near = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  return (
    <nav aria-label="Pages" className={cn("flex flex-wrap items-center justify-between gap-3 py-1", className)}>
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
      <div className="flex flex-col">{Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex items-center gap-6 border-b border-hair py-3"><Bone className="size-14 shrink-0 rounded-lg @wide/page:size-20" /><div className="flex flex-1 flex-col gap-2"><Bone className="h-4 w-52 max-w-full" /><Bone className="h-3 w-28" /></div><Bone className="h-3 w-36 max-md:hidden" /><Bone className="h-3 w-24 max-lg:hidden" /><Bone className="h-3 w-16 max-md:hidden" /></div>
      ))}</div>
    </>
  );
}
