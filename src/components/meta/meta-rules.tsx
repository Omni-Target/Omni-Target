"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { MetaCheckError, metaCheckKey } from "@/components/campaigns/use-meta-check";
import type { Snapshot } from "@/components/home/home-view";
import { PageContainer } from "@/components/layout/page-container";
import { summaryOf } from "@/components/products/product-view";
import { Freshness } from "@/components/shop-reading/freshness";
import { Refresh } from "@/components/shop-reading/refresh";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Glyph, type GlyphName, Icon, type IconName } from "@/components/ui/icon";
import { Bone, PageHead, Pane, PartHead, ProductPicture, Stopped, Sweep } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useFreshProduct } from "@/hooks/useFreshProduct";
import { useProductMetaCheck } from "@/hooks/useProductMetaCheck";
import { useProduct, useProductsPage } from "@/hooks/useProducts";
import { useSettled } from "@/hooks/useSettled";
import { useShop } from "@/hooks/useShop";
import { useShopCheck } from "@/hooks/useShopCheck";
import { handOver } from "@/lib/campaign-draft";
import { productHref } from "@/lib/product-link";
import { confirmedParts, gatewayConfirmed } from "@/lib/store-confirmed";
import { cn } from "@/lib/utils";
import { CheckProblem, Findings } from "./findings";
import { RuleLinks } from "./outcome";
import { gateOf, metaRulesHref, type Step, stepsOf } from "./outcomes";
import { GateScene } from "./scene";
import { ShopLanes } from "./shop-lanes";

const HOME = "/meta-rules", SHOP = `${HOME}?view=shop`;

/**
 * What Meta's rules say (Claude Design, file 04): one product, or the shop's products five at a time. Which one is on the page stands in
 * the address. `one` and `shop`: what this deployment offers.
 */
export function MetaRules({ one, shop: whole }: { one: boolean; shop: boolean }) {
  const shop = useShop(), check = useShopCheck(), router = useRouter(), params = useSearchParams(), [starting, begin] = React.useTransition();
  const id = params.get("product"), ready = shop.state === "home" || shop.state === "arriving" || shop.state === "partial", { snapshot } = shop;
  const lanes = whole && params.get("view") === "shop" && (check.found !== null || check.checking || check.stopped !== null);
  if (!one && !whole) return <PageContainer><Stopped icon="gate" title="The Meta check is switched off here" text="We don’t write an ad for a product we haven’t checked, so briefs have to wait until it’s back on."><Button size="lg" asChild><Link href="/products">Go to Products</Link></Button></Stopped></PageContainer>;
  return (
    <PageContainer className="flex flex-col gap-7">
      {shop.state === "wait" ? <MetaRulesLoading /> : !ready || !snapshot ? <ShopStopped state={shop.state} shop={shop} what="products" />
        : one && id && /^\d{1,16}$/.test(id) ? <OneProduct key={id} id={id} snapshot={snapshot} />
          : lanes ? <><Back /><ShopLanes check={check} snapshot={snapshot} /></>
            : <Overview snapshot={snapshot} arriving={shop.state === "arriving"} one={one} whole={whole} checked={check.found?.products.length ?? 0} starting={starting} onShop={() => begin(() => { if (!check.found) check.ask(); router.push(SHOP); })} />}
    </PageContainer>
  );
}

const Back = () => <Link href={HOME} className="-my-2 inline-flex min-h-11 items-center gap-2 self-start type-tm text-slate underline decoration-1 underline-offset-[3px] hover:text-ink"><Icon name="arrow-left" size={18} />Meta rules</Link>;

const COMMON: Array<[GlyphName, string, string]> = [
  ["gate/open", "No rule found", "No rule we check stops it."],
  ["gate/conditions", "Conditions to keep", "The ad has to keep to them."],
  ["gate/question", "One question first", "Only you can answer it."],
  ["gate/closed", "Not allowed", "A rule bans it from ads."],
  ["gate/unavailable", "Can’t check now", "Something is missing."],
];

function Overview({ snapshot, arriving, one, whole, checked, starting, onShop }: { snapshot: Snapshot; arriving: boolean; one: boolean; whole: boolean; checked: number; starting: boolean; onShop: () => void }) {
  usePageTour("meta", snapshot.products.length > 0);
  return (
    <>
      <PageHead title="What do Meta’s rules say?" lead={one && whole ? "Check one product, or find the ones worth advertising." : one ? "Pick a product and we’ll check it for you." : "Ask us which products in your shop are worth advertising."} />
      <div className="flex flex-col gap-5 @4xl/page:flex-row @4xl/page:items-stretch @4xl/page:gap-6">
        {one && <PickOne snapshot={snapshot} />}
        {whole && <WholeShop snapshot={snapshot} arriving={arriving} checked={checked} starting={starting} onStart={onShop} alone={!one} />}
      </div>
      <section data-tour="outcomes" className="flex flex-col gap-4 pt-2">
        <PartHead title="Common Meta outcomes" />
        <ul className="grid border-t border-hair @4xl/page:grid-cols-5">
          {COMMON.map(([glyph, title, text], i) => (
            <li key={glyph} className={cn("flex items-center gap-4 border-hair py-3.5 max-@4xl/page:border-b @4xl/page:flex-col @4xl/page:items-start @4xl/page:gap-2.5 @4xl/page:py-6 @4xl/page:pr-4", i > 0 && "@4xl/page:border-l @4xl/page:pl-5")}>
              <Glyph name={glyph} size={44} className="@wide/page:size-16" /><div className="flex flex-col gap-0.5"><h3 className="type-tl">{title}</h3><p className="type-bm text-slate">{text}</p></div>
            </li>
          ))}
        </ul>
        <p className="type-bm text-slate">Meta reviews every ad itself and could still turn it down.</p>
      </section>
    </>
  );
}

const SHOWN = 5;

function PickOne({ snapshot }: { snapshot: Snapshot }) {
  const router = useRouter(), client = useQueryClient(), [going, go] = React.useTransition();
  const [search, setSearch] = React.useState(""), [picked, setPicked] = React.useState<string | null>(null);
  const words = useSettled(search), { total } = summaryOf(snapshot), { data, isError } = useProductsPage({ search: words, show: "all", sort: "best" }, { page: 1, size: SHOWN });
  const shown = data?.rows.map((row) => row.product) ?? [], matches = data?.matches ?? 0, product = shown.find((one) => String(one.id) === picked) ?? shown[0] ?? null;
  // Pressing the button asks for a new check, also when this product was checked before.
  const start = () => { if (!product) return; client.removeQueries({ queryKey: metaCheckKey(product.id), exact: true }); go(() => router.push(metaRulesHref(String(product.id)))); };
  return (
    <Pane data-tour="one" className="flex-1 gap-5 @wide/page:gap-7 @wide/page:p-10">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1"><h2 className="type-section">Can I advertise this product?</h2><HelpTip term="meta" /></div>
        <p className="type-bl text-slate">It takes a few seconds and it’s free.</p>
      </div>
      <form className="flex flex-1 flex-col gap-5 @wide/page:gap-7" onSubmit={(event) => { event.preventDefault(); start(); }}>
        <label className="flex h-12 items-center gap-2.5 rounded-full border border-line bg-white px-4 focus-within:border-focus focus-within:shadow-focus">
          <Icon name="search" size={18} /><span className="sr-only">Search your products</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder={`Search ${total === 1 ? "your product" : `${total.toLocaleString("en")} products`}`} className="min-w-0 flex-1 self-stretch bg-transparent type-bl outline-none placeholder:text-slate [&::-webkit-search-cancel-button]:hidden" />
        </label>
        {shown.length ? (
          <div role="group" aria-label="Choose a product" className="-mx-5 flex flex-1 gap-1 overflow-x-auto px-5 pb-2 md:mx-0 md:px-0 @wide/page:gap-3">
            {shown.map((one) => {
              const on = one === product;
              return (
                <button key={one.id} type="button" aria-pressed={on} onClick={() => setPicked(String(one.id))} className={cn("relative flex w-28 shrink-0 flex-col items-center gap-2.5 px-2 pb-4 pt-4 transition-colors md:w-auto md:min-w-0 md:flex-1 md:shrink md:basis-0 @wide/page:gap-4 @wide/page:px-4 @wide/page:pt-6", shown.length < 4 && "md:max-w-60 @wide/page:max-w-80", on ? "rounded-t-2xl bg-white" : "rounded-2xl hover:bg-white/60")}>
                  <ProductPicture src={one.image_url} size={260} fluid className="aspect-square w-full max-w-65 rounded-xl bg-white object-cover" />
                  <span className="line-clamp-2 type-ts @wide/page:type-tm">{one.name}</span>
                  {on && <span aria-hidden="true" className="absolute inset-x-0 -bottom-1 h-[7px] rounded-[2px] bg-orange" />}
                </button>
              );
            })}
          </div>
        ) : data ? <p role="status" className="py-6 type-bl">We couldn’t find a product called “{words.trim()}”.</p> : isError ? <p role="alert" className="py-6 type-bl">We couldn’t get your products just now. Please try again in a minute.</p>
          : <div role="status" aria-label="Getting your products" className="flex flex-1 gap-3">{Array.from({ length: SHOWN }, (_, i) => <Bone key={i} className="aspect-square flex-1 rounded-xl" />)}</div>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
          <Button type="submit" size="lg" disabled={!product} isLoading={going} className="min-w-0 max-w-full">{!going && <Icon name="gate" size={20} />}<span className="truncate">{product ? `Check ${product.name}` : "Check this product"}</span></Button>
          {matches > SHOWN && <p className="type-bm text-slate">{words.trim() ? `${(matches - SHOWN).toLocaleString("en")} more match. Add a word to narrow it down.` : "Not here? Search for it by name."}</p>}
        </div>
      </form>
    </Pane>
  );
}

const THREE: Array<[IconName, string]> = [["coins", "Does a sale leave enough money?"], ["shop", "Is the shop ready for it?"], ["gate", "Do Meta’s rules allow it?"]];

function WholeShop({ snapshot, arriving, checked, starting, onStart, alone }: { snapshot: Snapshot; arriving: boolean; checked: number; starting: boolean; onStart: () => void; alone: boolean }) {
  const { queue, held } = React.useMemo(() => summaryOf(snapshot), [snapshot]), count = queue.length, known = gatewayConfirmed(confirmedParts(snapshot));
  const why = arriving ? "We can start as soon as your orders are in." : !known ? "We need your orders for this one, and we couldn’t read them. Home shows what to do." : count ? null : held ? "The products that bring in new people are sold out right now." : "It’s too early for this one. We need a few more first orders to see which products bring in new people.";
  return (
    <section data-tour="shop" className={cn("flex min-w-0 flex-col justify-between gap-6 rounded-3xl bg-lagoon-600 p-5 text-white md:p-7 @wide/page:p-10", alone ? "flex-1" : "@4xl/page:w-[24.5rem] @wide/page:w-[31rem]")}>
      <div className="flex flex-col gap-4.5">
        <div className="flex flex-col gap-1.5"><div className="flex items-end gap-1"><h2 className="type-section">Which products <br />should I advertise?</h2><HelpTip term="queue" on="dark" /></div><p className="type-bl">We check the ones that bring in new customers.</p></div>
        <ul className="flex flex-col">{THREE.map(([icon, text], i) => <li key={icon} className={cn("flex min-h-12.5 items-center gap-3.5 border-white/30 @wide/page:min-h-16", i > 0 && "border-t")}><Icon name={icon} size={22} /><span className="type-tl">{text}</span></li>)}</ul>
      </div>
      {why ? <p className="rounded-2xl bg-lagoon-800 px-4 py-3.5 type-bm">{why}</p>
        : <Button size="lg" className="w-full" isLoading={starting} onClick={onStart}>{checked ? `See the ${checked === 1 ? "product" : `${checked} products`} we checked` : count > SHOWN ? `Check the first ${SHOWN} products` : count === 1 ? "Check the one that does" : `Check these ${count} products`}</Button>}
    </section>
  );
}

function OneProduct({ id, snapshot }: { id: string; snapshot: Snapshot }) {
  const router = useRouter(), check = useProductMetaCheck(id), { data } = check, heading = React.useRef<HTMLHeadingElement>(null);
  // What the merchant puts right in Shopify is read when they come back to this page, and the check is made anew where they left it.
  const fresh = useFreshProduct(id), { product } = useProduct(id, snapshot.products, undefined, true), name = product?.name ?? "This product";
  // A new outcome takes the place of the old one: the reader starts at its heading.
  React.useEffect(() => { if (data) heading.current?.focus({ preventScroll: true }); }, [data]);
  const missing = check.failed instanceof MetaCheckError && check.failed.code === "product_not_found";
  if (missing) return <><Back /><Stopped icon="package" title="We couldn’t find this product" text="It may be new, or no longer in your shop."><Refresh big variant="primary">Refresh from Shopify</Refresh><Button size="lg" variant="secondary" asChild><Link href={HOME}>Choose another product</Link></Button></Stopped></>;
  if (data === null) return <><Back /><Stopped icon="gate" title="The Meta check is switched off here" text="We don’t write an ad for a product we haven’t checked, so briefs have to wait until it’s back on."><Button size="lg" asChild><Link href={productHref(id)}>Back to the product</Link></Button></Stopped></>;

  const steps: Step[] = data ? stepsOf(data) : ["again", "product"];
  const admin = `https://${snapshot.store.domain}/admin`;
  const go = (step: Step, i: number) => {
    const variant = i === 0 ? "primary" as const : "secondary" as const;
    const outside = (href: string, label: string) => <Button key={step} size="lg" variant={variant} asChild><a href={href} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />{label}<span className="sr-only"> in a new tab</span></a></Button>;
    switch (step) {
      case "write": return product ? <SpendButton key={step} size="lg" onClick={() => { handOver(product); router.push("/campaigns"); }}>Write a brief</SpendButton> : null;
      case "another": return <Button key={step} size="lg" variant={variant} asChild><Link href={HOME}>{i === 0 ? "Choose another product" : "Check another"}</Link></Button>;
      case "again": return <Button key={step} size="lg" variant={variant} isLoading={check.busy} onClick={check.again}>{!check.busy && <Icon name="refresh" size={18} />}Check again</Button>;
      case "shopify": return outside(`${admin}/products/${id}`, "Open in Shopify");
      case "category": return outside(`${admin}/products/${id}`, "Set the category in Shopify");
      case "settings": return outside(`${admin}/settings/general`, "Open store settings in Shopify");
      case "product": return <Button key={step} size="lg" variant={variant} asChild><Link href={productHref(id)}>Back to the product</Link></Button>;
    }
  };
  const title = "type-hl @4xl/page:text-[2.125rem] @4xl/page:leading-[2.5625rem] @4xl/page:tracking-[-0.028em] @wide/page:text-[2.75rem] @wide/page:leading-[3.125rem] outline-none";
  return (
    <>
      <Back />
      <div className="flex flex-col gap-6 @4xl/page:flex-row @4xl/page:items-stretch @4xl/page:gap-12 @wide/page:gap-18">
        <GateScene working={check.checking} state={data ? gateOf(data) : check.failed ? "unavailable" : "unchecked"} name={name} picture={product?.image_url} className="h-75 w-full sm:h-110 @4xl/page:sticky @4xl/page:top-6 @4xl/page:h-[45rem] @4xl/page:max-h-[calc(100dvh-7rem)] @4xl/page:min-h-[34rem] @4xl/page:w-[45%]" />
        <div aria-busy={check.busy} className="flex min-w-0 flex-1 flex-col gap-5.5 @4xl/page:justify-center @4xl/page:py-2">
          {!check.checking && <Freshness fresh={fresh} quiet />}
          {check.checking ? (
            <div role="status" className="flex flex-col gap-6">
              <div className="flex flex-col gap-2.5"><h1 className={title}>Checking Meta’s rules</h1><p className="max-w-[36rem] type-bl text-slate">We’re comparing {product ? "this product" : "it"} with the rules we know. This takes a few seconds and it’s free.</p></div>
              <Sweep className="max-w-[36rem]" />
              <div aria-hidden="true" className="flex max-w-[36rem] flex-col gap-3"><Bone className="h-5 w-4/5" /><Bone className="h-5 w-3/5" /><Bone className="mt-2 h-12 w-48 rounded-full" /></div>
            </div>
          ) : <>
            <div className="flex flex-col gap-2.5">
              <h1 ref={heading} tabIndex={-1} className={title}>{data ? data.title : "We can’t check Meta’s rules right now"}</h1>
              <p className="max-w-[38rem] type-bl text-slate">{data ? data.message : "The check didn’t finish. This is on our side. Nothing was written and no credit was used."}</p>
            </div>
            {data && <>
              <Findings data={data} check={check} productId={id} />
            </>}
            <CheckProblem problem={check.problem} />
            {steps.length > 0 && <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">{steps.map(go)}</div>}
            {data && <RuleLinks rules={data.rules} />}
          </>}
        </div>
      </div>
    </>
  );
}

export function MetaRulesLoading() {
  return (
    <>
      <p role="status" className="sr-only">Getting your products</p>
      <div className="flex flex-col gap-3"><Bone className="h-10 w-96 max-w-full" /><Bone className="h-5 w-[32rem] max-w-full" /></div>
      <div className="flex flex-col gap-5 @4xl/page:flex-row @4xl/page:gap-6"><Bone className="h-[29rem] flex-1 rounded-3xl max-@4xl/page:flex-none" /><Bone className="h-[29rem] rounded-3xl @4xl/page:w-[24.5rem] @wide/page:w-[31rem]" /></div>
    </>
  );
}
