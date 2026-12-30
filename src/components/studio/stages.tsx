"use client";

import * as React from "react";
import { type Snapshot, shelfOf, shortName, shownFirst } from "@/components/home/home-view";
import { Fact } from "@/components/briefs/parts";
import { AdPicture } from "@/components/briefs/ad-card";
import { useMediaUpload } from "@/components/campaigns/use-media-upload";
import { Gallery, Lit, OnWall } from "@/components/products/gallery";
import { firstOrders, type ListedProduct, roleWords, summaryOf } from "@/components/products/product-view";
import { useProductsPage } from "@/hooks/useProducts";
import { useLeftOut } from "@/hooks/useLeftOut";
import { useSettled } from "@/hooks/useSettled";
import { Button } from "@/components/ui/button";
import { GoalArt, Icon } from "@/components/ui/icon";
import { Bone, linkClass, Notice } from "@/components/ui/page-parts";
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
const FOUND = 12;

/** The product the ad sells: the shop's products in the gallery, and the one that is chosen in the light. A search shows what fits as pictures. */
export function Choose({ snapshot, orders, product, looking, onPick, onOwnPicture }: { snapshot: Snapshot; orders: Orders; product: StoreProduct | null; /** The chosen product is being read. */ looking: boolean; onPick: (id: string) => void; onOwnPicture: () => void }) {
  const [search, setSearch] = React.useState(""), words = useSettled(search.trim());
  const { products, store: { currency } } = snapshot, { total } = summaryOf(snapshot);
  const shelf = React.useMemo(() => { const items = shelfOf(snapshot, confirmedParts(snapshot), 6)?.items ?? []; return items.length < 3 ? null : items; }, [snapshot]);
  const row = React.useMemo(() => {
    const own = shelf ? shelf.map((item) => products.find((one) => one.id === item.id)!) : shownFirst(products, 6);
    return (product && !own.some((one) => one.id === product.id) ? [product, ...own] : own).map((one) => ({ id: one.id, name: one.name, picture: one.image_url || null, product: one }));
  }, [shelf, products, product]);
  const { data: found, isPlaceholderData } = useProductsPage({ search: words, show: "all", sort: "best" }, { page: 1, size: FOUND, enabled: words !== "" });
  const pick = (id: string) => { onPick(id); setSearch(""); };
  const chosen = product || looking;
  return (
    <>
      <StageHead title={words ? "Choose a product" : chosen ? "This is the product your ad will sell" : "Which product should the ad sell?"}>{words || chosen ? null : shelf ? "These are the ones people buy first." : NONE_KNOWN[orders]}</StageHead>
      {words ? (!found || isPlaceholderData ? <div role="status" aria-label="Looking" className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4 md:gap-4">{Array.from({ length: 4 }, (_, i) => <Bone key={i} className="aspect-[3/4] rounded-2xl bg-white" />)}</div>
        : found.rows.length ? <><Pictures products={found.rows.map((one) => one.product)} chosen={product} currency={currency} onPick={pick} />{found.matches > FOUND && <p className="pt-4 type-bm text-slate">{(found.matches - FOUND).toLocaleString("en")} more match. Add a word to narrow it down.</p>}</>
          : <p role="status" className="py-10 type-bl">We couldn’t find a product called “{words}”.</p>)
        : looking && !product ? <Bone className="mt-6 min-h-96 flex-1 rounded-3xl bg-white" />
          : <Gallery items={row} first={product?.id} size="small" label="Products to choose from" className="mt-6 flex-1" onOpen={(item) => pick(item.id)} openWords="Choose this product">
            {({ id, name, product: one }) => {
              const role = roleWords(one), first = firstOrders(one), on = id === product?.id;
              return <>
                <Lit name={shortName(name, 80)}>{role?.glyph === "role/gateway" && <span className="text-white">Gateway Product</span>}{Boolean(first) && <span>{first!.toLocaleString("en")} first {first === 1 ? "order" : "orders"}</span>}{one.in_stock === false ? <span className="text-white">Sold out</span> : one.price > 0 && <span className="tabular-nums">{money(one.price, currency)}</span>}</Lit>
                {on ? <p className="flex h-12 items-center gap-2 type-tl"><span className="flex size-7 items-center justify-center rounded-full bg-orange text-ink"><Icon name="check" size={18} /></span>Chosen</p>
                  : <Button size="lg" variant="secondary" className="h-12 border-white" onClick={() => pick(id)}>{product ? "Choose this one instead" : "Choose this product"}</Button>}
              </>;
            }}
          </Gallery>}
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

/** What a search found, as pictures. */
function Pictures({ products, chosen, currency, onPick }: { products: readonly ListedProduct[]; chosen: StoreProduct | null; currency: string; onPick: (id: string) => void }) {
  return (
    <ul className="hang mt-6 grid grid-cols-2 gap-x-3 gap-y-6 md:grid-cols-3 md:gap-x-4 @4xl/stage:grid-cols-4 @min-[100rem]/page:grid-cols-6">
      {products.map((one) => {
        const on = one.id === chosen?.id;
        return (
          <li key={one.id} className="min-w-0">
            <button type="button" aria-pressed={on} onClick={() => onPick(one.id)} className="group flex w-full flex-col gap-2.5 rounded-2xl text-left outline-offset-4">
              <span className="relative block w-full"><OnWall src={one.image_url || null} size={360} className="bg-white" />{on && <span className="absolute right-2.5 top-2.5 flex size-8 items-center justify-center rounded-full bg-orange text-ink"><Icon name="check" size={18} /></span>}</span>
              <span className="flex flex-col gap-0.5"><span className="line-clamp-2 type-tm">{one.name}</span><span className="type-bs text-slate">{one.in_stock === false ? "Sold out" : one.price > 0 ? money(one.price, currency) : "No price yet"}</span></span>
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
