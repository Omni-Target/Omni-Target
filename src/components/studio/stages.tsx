"use client";

import * as React from "react";
import { type Snapshot, shelfOf, shortName, shownFirst } from "@/components/home/home-view";
import { Fact } from "@/components/briefs/parts";
import { AdPicture } from "@/components/briefs/ad-card";
import { useMediaUpload } from "@/components/campaigns/use-media-upload";
import { firstOrders, type ListedProduct, roleWords, summaryOf } from "@/components/products/product-view";
import { useProductsPage } from "@/hooks/useProducts";
import { useLeftOut } from "@/hooks/useLeftOut";
import { useSettled } from "@/hooks/useSettled";
import { chartHeights } from "@/components/shop-reading/engine-math";
import { Button } from "@/components/ui/button";
import { Glyph, GoalArt, Icon } from "@/components/ui/icon";
import { Bone, linkClass, Notice, ProductPicture } from "@/components/ui/page-parts";
import { confirmedParts } from "@/lib/store-confirmed";
import { money } from "@/lib/currency";
import type { StoreProduct } from "@/lib/store-data";
import { cn } from "@/lib/utils";
import { type Answers, type Goal, GOALS, type Media, mediaOf, type Voice, VOICES, wordsOf } from "./answers";
import type { Orders } from "./proof";

/** The middle of the studio while the merchant answers: one question at a time (Claude Design, file 01 D01 to D06). */

export function StageHead({ title, children, className }: { title: string; children?: React.ReactNode; className?: string }) {
  return <div className={cn("flex flex-col gap-1.5", className)}><h1 className="type-hl md:text-[1.75rem] md:leading-9 @min-[100rem]/page:text-[2.25rem] @min-[100rem]/page:leading-[2.75rem]">{title}</h1>{children && <p className="max-w-[44rem] type-bl text-slate">{children}</p>}</div>;
}
/** One step on, at the foot of the stage. */
export function StageFoot({ children }: { children: React.ReactNode }) {
  return <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-8">{children}</div>;
}
/** The orange plinth under what is chosen. */
const Under = () => <span aria-hidden="true" className="absolute -inset-x-1 -bottom-1.5 h-1.5 rounded-[2px] bg-orange" />;

// ── Which product ────────────────────────────────────────────────────────────────────────────────────────────────────

const NONE_KNOWN: Record<Orders, string> = {
  known: "It’s too early to say which one brings in new people, so pick the one you want to sell.",
  coming: "Your orders are still arriving, but you can already choose one.",
  unknown: "Pick the one you want to sell.",
};
const FOUND = 12, OTHERS = 5;

/** The product the ad sells. One that is chosen stands large and by itself, and the others wait in a small row under it. */
export function Choose({ snapshot, orders, product, looking, onPick, onOwnPicture }: { snapshot: Snapshot; orders: Orders; product: StoreProduct | null; /** The chosen product is being read. */ looking: boolean; onPick: (id: string) => void; onOwnPicture: () => void }) {
  const [search, setSearch] = React.useState(""), words = useSettled(search.trim());
  const { products, store: { currency } } = snapshot, { total } = summaryOf(snapshot);
  const shelf = React.useMemo(() => { const items = shelfOf(snapshot, confirmedParts(snapshot), 6)?.items ?? []; return items.length < 3 ? null : items; }, [snapshot]);
  const few = React.useMemo(() => shownFirst(products, 6), [products]);
  const others = React.useMemo(() => { const first = shelf?.map((item) => products.find((one) => one.id === item.id)!) ?? [], more = few.filter((one) => !first.includes(one)); return [...first, ...more].filter((one) => one.id !== product?.id).slice(0, OTHERS); }, [shelf, few, products, product]);
  const { data: found, isPlaceholderData } = useProductsPage({ search: words, show: "all", sort: "best" }, { page: 1, size: FOUND, enabled: words !== "" });
  const pick = (id: string) => { onPick(id); setSearch(""); };
  const chosen = product || looking;
  return (
    <>
      <StageHead title={words ? "Choose a product" : chosen ? "This is the product your ad will sell" : "Which product should the ad sell?"}>{words || chosen ? null : shelf ? "The taller the block, the more people bought it first." : NONE_KNOWN[orders]}</StageHead>
      {words ? (!found || isPlaceholderData ? <div role="status" aria-label="Looking" className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">{Array.from({ length: 4 }, (_, i) => <Bone key={i} className="aspect-[3/4] rounded-2xl bg-white" />)}</div>
        : found.rows.length ? <><Pictures products={found.rows.map((row) => row.product)} chosen={product} currency={currency} onPick={pick} />{found.matches > FOUND && <p className="pt-4 type-bm text-slate">{(found.matches - FOUND).toLocaleString("en")} more match. Add a word to narrow it down.</p>}</>
          : <p role="status" className="py-10 type-bl">We couldn’t find a product called “{words}”.</p>)
        : chosen ? <>
          {product ? <Chosen product={product} currency={currency} /> : <Bone className="mt-6 h-72 rounded-3xl bg-white" />}
          {others.length > 0 && <section aria-label="Other products" className="pt-6"><h2 className="type-tm text-slate">Or sell another one</h2><ul className="-mx-4 mt-3 flex gap-3 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:grid md:grid-cols-3 md:px-0 @4xl/stage:grid-cols-5">
            {others.map((one) => (
              <li key={one.id} className="w-28 shrink-0 md:w-auto md:min-w-0 md:nth-[n+4]:hidden @4xl/stage:nth-[n+4]:block"><button type="button" onClick={() => pick(one.id)} className="group flex w-full flex-col gap-2 rounded-xl text-left @2xl/stage:flex-row @2xl/stage:items-center">
                <ProductPicture src={one.image_url} size={180} fluid className="aspect-square h-auto w-full rounded-xl bg-white object-contain opacity-80 @2xl/stage:w-14 @2xl/stage:shrink-0 transition group-hover:-translate-y-0.5 group-hover:opacity-100 motion-reduce:transition-none" /><span className="line-clamp-2 type-bs text-slate group-hover:text-ink">{one.name}</span>
              </button></li>
            ))}
          </ul></section>}
        </>
          : shelf ? <Blocks items={shelf.slice(0, 5)} chosen={null} onPick={pick} /> : <Pictures products={few} chosen={null} currency={currency} onPick={pick} large />}
      <StageFoot>
        <label className="flex h-12 min-w-0 flex-1 items-center gap-2.5 rounded-full border border-line bg-white px-4 focus-within:border-focus focus-within:shadow-focus">
          <Icon name="search" size={18} className="shrink-0" /><span className="sr-only">Search your products</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${total === 1 ? "your product" : `${total.toLocaleString("en")} products`}`} className="min-w-0 flex-1 self-stretch bg-transparent type-bl outline-none placeholder:text-slate [&::-webkit-search-cancel-button]:hidden" />
        </label>
        {!chosen && <Button size="lg" variant="secondary" className="h-12 max-sm:w-12 max-sm:px-0" onClick={onOwnPicture}><Icon name="upload" size={18} /><span className="max-sm:sr-only">Use my own picture</span></Button>}
      </StageFoot>
    </>
  );
}

function Chosen({ product, currency }: { product: StoreProduct; currency: string }) {
  const role = roleWords(product), first = firstOrders(product);
  return (
    <div className="mt-6 flex flex-col overflow-hidden rounded-3xl bg-white @2xl/stage:flex-row @2xl/stage:items-stretch">
      <div className="flex flex-col items-center bg-orange-50 px-6 pt-6 @2xl/stage:w-[52%] @2xl/stage:justify-end @2xl/stage:pt-8">
        <ProductPicture src={product.image_url} size={560} fluid className="aspect-square h-auto w-full max-w-[min(17rem,30dvh)] rounded-b-none rounded-t-2xl bg-white object-contain @2xl/stage:max-w-[min(24rem,34dvh)]" />
        <span aria-hidden="true" className="h-5 w-[calc(100%+0.75rem)] max-w-[calc(min(17rem,30dvh)+1rem)] rounded-t-[4px] bg-orange @2xl/stage:max-w-[calc(min(24rem,34dvh)+1rem)]" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col justify-center gap-3 p-6 @2xl/stage:p-8">
        {role && <p className="flex items-center gap-2 type-tm text-lagoon-600"><Glyph name={role.glyph} size={26} />{role.short}</p>}
        <h2 className="type-hl line-clamp-4 @4xl/stage:text-[2rem] @4xl/stage:leading-[2.375rem]">{product.name}</h2>
        <p className="flex flex-wrap gap-x-4 gap-y-1 type-bl text-slate">{product.price > 0 && <span className="tabular-nums text-ink">{money(product.price, currency)}</span>}{product.in_stock === false ? <span className="text-stop">Sold out</span> : product.in_stock ? <span>In stock</span> : null}{Boolean(first) && <span>{first!.toLocaleString("en")} first {first === 1 ? "order" : "orders"}</span>}</p>
      </div>
    </div>
  );
}

function Blocks({ items, chosen, onPick }: { items: ReadonlyArray<{ id: string; name: string; picture: string | null; count: number }>; chosen: string | null; onPick: (id: string) => void }) {
  const heights = chartHeights(items.map((item) => item.count), 100, 3);
  return (
    <div role="group" tabIndex={0} aria-label={`What people buy first, ${items.length} products. Choose one`} className="-mx-4 mt-6 flex flex-1 overflow-x-auto px-4 pt-1 [--pic:88px] md:mx-0 md:overflow-visible md:px-0 md:[--pic:112px] @min-[100rem]/page:[--pic:clamp(9rem,11cqw,13rem)]">
      <ul className="grid w-max flex-1 auto-cols-[6.75rem] grid-flow-col grid-rows-[minmax(0,1fr)_auto] gap-x-3 [--gap:12px] md:auto-cols-fr @min-[100rem]/page:gap-x-6 @min-[100rem]/page:[--gap:24px]">
        {items.map((item, i) => {
          const on = item.id === chosen;
          return (
            <li key={item.id} className="row-span-2 grid min-w-0 grid-rows-subgrid">
              <button type="button" aria-pressed={on} aria-label={`${item.name}, ${item.count.toLocaleString("en")} first ${item.count === 1 ? "order" : "orders"}`} onClick={() => onPick(item.id)} className="group row-span-2 grid grid-rows-subgrid rounded-xl text-left">
                <span className={cn("relative block min-h-[17rem] w-full flex-1 pt-[calc(var(--pic)+10px)] after:absolute after:bottom-0 after:left-0 after:h-0.5 after:bg-ink md:min-h-[21rem] @min-[100rem]/page:min-h-[27rem]", i < items.length - 1 ? "after:-right-(--gap)" : "after:right-0")}>
                  <span className="relative block h-full">
                    <span className={cn("absolute inset-x-0 bottom-0 rounded-t-[4px] transition-colors", on ? "bg-orange" : "bg-lagoon-600 group-hover:bg-lagoon-800")} style={{ height: `${heights[i]}%` }} />
                    <span className="absolute inset-x-0 flex justify-center pb-1.5" style={{ bottom: `${heights[i]}%` }}><ProductPicture src={item.picture} size={210} fluid className="aspect-square h-auto w-(--pic) max-w-full bg-white object-contain transition-transform duration-200 ease-out-quart group-hover:-translate-y-1 motion-reduce:transition-none" /></span>
                  </span>
                </span>
                <span className="flex min-h-24 flex-col gap-0.5 pt-3 text-center"><span className="type-fm tabular-nums @min-[100rem]/page:text-[1.625rem] @min-[100rem]/page:leading-8">{item.count.toLocaleString("en")}</span><span className={cn("line-clamp-3 text-balance @min-[100rem]/page:text-[0.9375rem] @min-[100rem]/page:leading-[1.375rem]", on ? "type-ls" : "type-ts")}>{shortName(item.name, 60)}</span></span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function Pictures({ products, chosen, currency, onPick, large }: { products: readonly ListedProduct[]; chosen: StoreProduct | null; currency: string; onPick: (id: string) => void; large?: boolean }) {
  return (
    <ul className={cn("mt-6 grid grid-cols-2 gap-3 md:gap-4", large ? cn("md:grid-cols-3", products.length === 4 ? "@min-[100rem]/page:grid-cols-4" : products.length < 3 && "md:grid-cols-2") : "md:grid-cols-4 @min-[100rem]/page:grid-cols-6")}>
      {products.map((one) => {
        const on = one.id === chosen?.id;
        return (
          <li key={one.id} className={cn(on && "mb-1.5")}>
            <button type="button" aria-pressed={on} onClick={() => onPick(one.id)} className={cn("group relative flex h-full w-full flex-col gap-3 bg-white p-2.5 pb-3.5 text-left transition-shadow", on ? "rounded-t-2xl" : "rounded-2xl hover:shadow-low")}>
              <ProductPicture src={one.image_url} size={360} fluid className={cn("w-full rounded-xl bg-mist object-contain", large ? "aspect-[4/3]" : "aspect-square")} />
              <span className="flex flex-col gap-0.5 px-1"><span className={cn("line-clamp-2", large ? "type-tl" : "type-tm")}>{one.name}</span><span className="type-bs text-slate">{one.in_stock === false ? "Sold out" : one.price > 0 ? money(one.price, currency) : "No price yet"}</span></span>
              {on && <Under />}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

// ── Goal, voice ──────────────────────────────────────────────────────────────────────────────────────────────────────

export function GoalTiles({ value, onChange }: { value: Goal; onChange: (goal: Goal) => void }) {
  return (
    <div role="group" aria-label="What should the ad do?" className="grid flex-1 grid-cols-2 gap-x-3 gap-y-4 md:gap-x-4 md:gap-y-6 @min-[100rem]/page:gap-x-6 @min-[100rem]/page:gap-y-8">
      {(Object.keys(GOALS) as Goal[]).map((key) => {
        const on = key === value, { title, text } = GOALS[key];
        return (
          <button key={key} type="button" aria-pressed={on} onClick={() => onChange(key)} className={cn("relative flex flex-col gap-3 border p-3.5 text-left transition-colors md:p-5 @min-[100rem]/page:justify-between @min-[100rem]/page:p-8", on ? "rounded-t-[1.25rem] border-white bg-white" : "rounded-[1.25rem] border-hair hover:border-steel md:bg-white/50")}>
            <GoalArt name={key} className="w-full max-w-52 @min-[100rem]/page:max-w-80" />
            <span className="flex flex-col gap-1"><span className="type-tl md:type-hm @min-[100rem]/page:text-[1.5rem] @min-[100rem]/page:leading-8">{title}</span><span className="type-bm text-slate max-md:hidden @min-[100rem]/page:text-base">{text}</span></span>
            {on && <Under />}
          </button>
        );
      })}
    </div>
  );
}

export function VoiceRows({ value, onChange }: { value: Voice; onChange: (voice: Voice) => void }) {
  return (
    <div role="group" aria-label="How should it sound?" className="flex flex-col gap-1.5 md:gap-2.5">
      {(Object.keys(VOICES) as Voice[]).map((key) => {
        const on = key === value, { title, text, example } = VOICES[key];
        return (
          <button key={key} type="button" aria-pressed={on} onClick={() => onChange(key)} className={cn("relative flex flex-col gap-1.5 px-4 py-3.5 text-left transition-colors md:flex-row md:items-center md:gap-6 md:px-5 md:py-5 @min-[100rem]/page:gap-12 @min-[100rem]/page:px-8 @min-[100rem]/page:py-7", on ? "mb-1.5 rounded-t-2xl bg-white max-md:bg-orange-50" : "rounded-2xl border-b border-hair hover:bg-white/60 max-md:hover:bg-mist")}>
            <span className="flex shrink-0 flex-col gap-0.5 md:w-49 @min-[100rem]/page:w-72"><span className="type-tl">{title}</span><span className="type-bs text-slate @min-[100rem]/page:text-sm">{text}</span></span>
            <span className="flex-1 type-hm text-balance @min-[100rem]/page:text-[1.625rem] @min-[100rem]/page:leading-[2.125rem]">{example}</span>
            {on && <Under />}
          </button>
        );
      })}
    </div>
  );
}

// ── Picture ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The merchant's own file, on its way to where the writer can see it. It stays with the studio, so another step does not lose it. */
export function useOwnFile(onReady: (media: Media) => void) {
  const upload = useMediaUpload(), { mediaCloudUrl, isUploading, uploadError, mediaValidation, mediaFile, isVideo } = upload;
  const [told, setTold] = React.useState("");
  const errors = mediaValidation?.errors ?? [];
  const ready = mediaCloudUrl !== "" && !isUploading && mediaValidation !== null && errors.length === 0;
  if (ready && mediaFile && told !== mediaCloudUrl) { setTold(mediaCloudUrl); onReady({ kind: "own", url: mediaCloudUrl, name: mediaFile.name, video: isVideo }); }
  const choose = (file: File | undefined) => { if (file) void upload.handleMediaSelect({ target: { files: [file] } } as unknown as React.ChangeEvent<HTMLInputElement>); };
  return { choose, busy: isUploading, name: mediaFile?.name ?? null, preview: upload.mediaPreviewUrl, video: isVideo, problems: uploadError ? [uploadError] : errors, notes: ready ? mediaValidation.warnings : [], reset: upload.resetMedia };
}
export type OwnFile = ReturnType<typeof useOwnFile>;

export function PicturePicker({ answers, product, file, onChange }: { answers: Answers; product: StoreProduct | null; file: OwnFile; onChange: (media: Media) => void }) {
  const media = mediaOf(answers, product), [own, setOwn] = React.useState(media.kind === "own" || (!product && media.kind !== "none")), [over, setOver] = React.useState(false), input = React.useRef<HTMLInputElement>(null);
  const kind = own ? "own" : media.kind, waiting = own && media.kind !== "own", name = product?.name ?? "your ad";
  const options = [
    ...(product ? [{ key: "shopify" as const, title: "Shopify photo", text: product.image_url ? "The first picture in your shop" : "This product has none yet", off: !product.image_url }] : []),
    { key: "own" as const, title: "My own file", text: "Picture or video", off: false }, { key: "none" as const, title: "No picture", text: "Write the words only", off: false },
  ];
  const pick = (key: "shopify" | "own" | "none") => { setOwn(key === "own"); if (key !== "own") onChange({ kind: key }); };
  return (
    <div className="flex flex-1 flex-col gap-5 @4xl/stage:flex-row @4xl/stage:items-start @4xl/stage:gap-10">
      <div className="relative min-w-0 @4xl/stage:order-1 @4xl/stage:w-80 @4xl/stage:shrink-0">
        <div role="group" aria-label="Which picture goes with it?" className="flex flex-col gap-2.5 sm:flex-row @4xl/stage:flex-col">
          {options.map(({ key, title, text, off }) => {
            const on = key === kind;
            return (
              <button key={key} type="button" aria-pressed={on} disabled={off} onClick={() => pick(key)} className={cn("relative flex min-w-0 flex-1 items-start gap-3 border bg-white px-4 py-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 @4xl/stage:flex-none", on ? "mb-1.5 rounded-t-xl border-hair" : "rounded-xl border-hair enabled:hover:border-steel")}>
                <span aria-hidden="true" className={cn("mt-0.5 flex size-5.5 shrink-0 items-center justify-center rounded-full border-[1.5px]", on ? "border-ink" : "border-steel")}>{on && <span className="size-3 rounded-full bg-ink" />}</span>
                <span className="flex min-w-0 flex-col gap-0.5"><span className="type-tl">{title}</span><span className="type-bs text-slate">{text}</span></span>{on && <Under />}
              </button>
            );
          })}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        {kind === "shopify" && product && <div className="relative w-full max-w-[34rem]"><AdPicture src={product.image_url || null} name={name} className="aspect-square w-full rounded-t-[1.25rem]" /><span aria-hidden="true" className="absolute -inset-x-2 -bottom-2.5 h-2.5 rounded-[3px] bg-orange" /></div>}
        {kind === "none" && <p className="max-w-[34rem] type-bl text-slate">You can add one yourself in Meta Ads Manager.</p>}
        {kind === "own" && (
          <>
            {!waiting && media.kind === "own" && !file.busy && <div className="relative w-full max-w-[34rem]"><AdPicture src={media.url} name={name} className="aspect-square w-full rounded-t-[1.25rem]" /><span aria-hidden="true" className="absolute -inset-x-2 -bottom-2.5 h-2.5 rounded-[3px] bg-orange" /></div>}
            <div onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(event) => { event.preventDefault(); setOver(false); if (!file.busy) file.choose(event.dataTransfer.files[0]); }}
              className={cn("flex flex-col items-center gap-1.5 rounded-[1.25rem] border-[1.5px] border-dashed px-5 py-8 text-center transition-colors", over ? "border-orange bg-orange-50" : "border-line bg-white/50", (waiting || file.busy) && "@min-[100rem]/page:py-16", !waiting && !file.busy && "mt-3 py-4")}>
              {file.busy ? <div role="status" className="flex flex-col items-center gap-2"><Icon name="refresh" size={24} className="animate-spin motion-reduce:animate-none" /><p className="type-tl">Uploading {file.name}</p><p className="type-bm text-slate">Keep this page open until it’s done.</p></div> : <>
                {waiting && <Icon name="upload" size={24} />}
                <p className="type-tl"><span className="max-sm:hidden">{waiting ? "Drop a picture or video here, or " : "Drop another one here, or "}</span><button type="button" onClick={() => input.current?.click()} className={cn(linkClass, "min-h-8 type-tl")}>choose a file</button></p>
                <p className="max-w-[34rem] type-bm text-slate">JPG, PNG, MP4 or MOV. Videos up to 45 seconds.</p></>}
              <input ref={input} type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(event) => { file.choose(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
            {file.problems.length > 0 && <Notice tone="stop" role="alert" title="We can’t use this file">{file.problems.join(" ")}</Notice>}
            {file.notes.length > 0 && !waiting && <Notice tone="caution" title="You can use it, but look at this first">{file.notes.join(" ")}</Notice>}
          </>
        )}
        {kind === "shopify" && <p className="flex items-start gap-2.5 pt-3 type-bm text-slate"><Icon name="info" size={20} className="shrink-0" />This is the first picture you have for this product in Shopify.</p>}
      </div>
    </div>
  );
}

// ── Facts ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** What the writer has to work with. Only what the shop itself says is listed; what may be missing is not guessed. */
export function ShopFacts({ product, answers, currency, most = 6, used }: { product: StoreProduct; answers: Answers; currency: string; most?: number; used?: boolean }) {
  const claims = (product.catalog_claims ?? []).slice(0, most), words = wordsOf(answers, product);
  return (
    <ul className="flex flex-col gap-1">
      {words && <Fact look={used ? "used" : "rest"} title={<span className="line-clamp-5 whitespace-pre-line">{words}</span>}>{answers.words === null ? "Your description in Shopify" : "Your own words for this ad"}</Fact>}
      {claims.map((claim) => <Fact key={`${claim.key}${claim.value}`} look="rest" title={claim.value}>{claim.key.replace(/^.*\./, "").replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase())}</Fact>)}
      {product.price > 0 && <Fact look="rest" title={money(product.price, currency)}>Your price in Shopify</Fact>}
    </ul>
  );
}

export function FactsEditor({ product, answers, currency, onChange }: { product: StoreProduct; answers: Answers; currency: string; onChange: (words: string | null) => void }) {
  const [draft, setDraft] = React.useState<string | null>(null), id = React.useId(), words = wordsOf(answers, product), claims = product.catalog_claims ?? [], category = product.product_type || product.collection, leftOut = useLeftOut(String(product.id), answers.words);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-4 rounded-[1.25rem] bg-white p-5 max-md:border max-md:border-hair md:p-6 @min-[100rem]/page:p-9">
        {draft === null ? <p className={cn("max-h-[26rem] overflow-y-auto whitespace-pre-line", words.length < 260 ? "type-sm leading-9 @min-[100rem]/page:text-[1.75rem] @min-[100rem]/page:leading-[2.625rem]" : "type-bl")}>{words || "Shopify has no description for this product yet."}</p>
          : <><label htmlFor={id} className="type-tl">What should the writer know about it?</label><textarea id={id} autoFocus value={draft} rows={8} maxLength={20_000} onChange={(event) => setDraft(event.target.value)} className="w-full resize-y rounded-lg border border-line px-4 py-3 type-bl outline-none focus-visible:shadow-focus" /><p className="type-bm text-slate">Only for this ad. Your page in Shopify stays as it is.</p></>}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-1 border-t border-hair pt-3">
          <p className="type-bm text-slate">{answers.words === null ? "From Shopify." : "Your own words for this ad."}{product.price > 0 && ` Price ${money(product.price, currency)}.`}{category && ` Category: ${category}.`}</p>
          {draft === null ? <div className="flex gap-5">{answers.words !== null && <button type="button" className={linkClass} onClick={() => onChange(null)}>Use Shopify’s words</button>}<button type="button" className={linkClass} onClick={() => setDraft(words)}><Icon name="pencil" size={18} />Change the words</button></div>
            : <div className="flex gap-2"><Button variant="secondary" onClick={() => setDraft(null)}>Cancel</Button><Button disabled={!draft.trim()} onClick={() => { onChange(draft.trim() === (product.description || product.name) ? null : draft.trim()); setDraft(null); }}>Use these words</Button></div>}
        </div>
      </div>
      {claims.length > 0 && <div className="flex flex-col gap-2"><h2 className="type-hm">Also in your shop</h2><ul className="grid gap-x-8 sm:grid-cols-2 @min-[100rem]/page:grid-cols-3">{claims.slice(0, 9).map((claim) => <Fact key={`${claim.key}${claim.value}`} look="rest" title={claim.value}>{claim.key.replace(/^.*\./, "").replace(/[_-]+/g, " ").replace(/^./, (letter) => letter.toUpperCase())}</Fact>)}</ul></div>}
      {leftOut.length > 0 && <div className="flex flex-col gap-3"><div><h2 className="type-hm">What it won’t say</h2><p className="type-bm text-slate">These may well be true, but an ad can’t say them like this.</p></div><ul className="grid items-start gap-2.5 sm:grid-cols-2 @min-[100rem]/page:grid-cols-3">{leftOut.map((one) => <Fact key={one.claim} look="missing" title={`“${one.claim}”`}>{one.why}</Fact>)}</ul></div>}
      <p className="type-bm text-slate">Something missing? Add it in Shopify first. The writer only says what your shop says.</p>
    </div>
  );
}
