"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { MetaCheckError, metaCheckKey } from "@/components/campaigns/use-meta-check";
import type { Snapshot } from "@/components/home/home-view";
import { PageContainer } from "@/components/layout/page-container";
import { catalogueOf } from "@/components/products/product-view";
import { Refresh } from "@/components/shop-reading/refresh";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Glyph, type GlyphName, Icon, type IconName } from "@/components/ui/icon";
import { Bone, Notice, PageHead, Pane, PartHead, ProductPicture, Stopped } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useProductMetaCheck } from "@/hooks/useProductMetaCheck";
import { useShop } from "@/hooks/useShop";
import { useShopCheck } from "@/hooks/useShopCheck";
import { handOver } from "@/lib/campaign-draft";
import { listGatewayTestCandidates } from "@/lib/gateway-decision";
import { productHref } from "@/lib/product-link";
import { gatewayConfirmed } from "@/lib/store-confirmed";
import { cn } from "@/lib/utils";
import { Answers, Conditions, Questions, RuleLinks } from "./outcome";
import { gateOf, metaRulesHref, needsFreshShop, type Step, stepsOf } from "./outcomes";
import { GateScene } from "./scene";
import { ShopLanes } from "./shop-lanes";

const HOME = "/meta-rules", SHOP = `${HOME}?view=shop`;

/**
 * What Meta's rules say (Claude Design, file 04): one product, or the shop's products five at a time. Which one is on the page stands in
 * the address. `one` and `shop`: what this deployment offers.
 */
export function MetaRules({ one, shop: whole }: { one: boolean; shop: boolean }) {
  const shop = useShop(), check = useShopCheck(), router = useRouter(), params = useSearchParams();
  const id = params.get("product"), ready = shop.state === "home" || shop.state === "arriving" || shop.state === "partial", { snapshot } = shop;
  const lanes = whole && params.get("view") === "shop" && (check.found !== null || check.checking || check.stopped !== null);
  if (!one && !whole) return <PageContainer><Stopped icon="gate" title="Meta checks aren’t available yet" text="You can still write a brief. We’ll show them here as soon as they’re ready."><Button size="lg" asChild><Link href="/products">Go to Products</Link></Button></Stopped></PageContainer>;
  return (
    <PageContainer className="flex flex-col gap-7">
      {shop.state === "wait" ? <MetaRulesLoading /> : !ready || !snapshot ? <ShopStopped state={shop.state} shop={shop} what="products" />
        : one && id && /^\d{1,16}$/.test(id) ? <OneProduct key={id} id={id} snapshot={snapshot} />
          : lanes ? <><Back /><ShopLanes check={check} snapshot={snapshot} /></>
            : <Overview snapshot={snapshot} arriving={shop.state === "arriving"} one={one} whole={whole} checked={check.found?.products.length ?? 0} onShop={() => { if (!check.found) check.ask(); router.push(SHOP); }} />}
    </PageContainer>
  );
}

const Back = () => <Link href={HOME} className="-my-2 inline-flex min-h-11 items-center gap-2 self-start type-tm text-slate underline decoration-1 underline-offset-[3px] hover:text-ink"><Icon name="arrow-left" size={18} />Meta rules</Link>;

const COMMON: Array<[GlyphName, string, string]> = [
  ["gate/open", "No rule found", "None of the rules we check stops the product."],
  ["gate/conditions", "Conditions to keep", "You can advertise it if the ad keeps to a few conditions."],
  ["gate/question", "One question first", "The listing leaves something open, so we ask you."],
  ["gate/closed", "Not allowed", "One of Meta’s rules bans it from ads."],
  ["gate/unavailable", "Can’t check now", "Something is missing, or the check didn’t finish."],
];

function Overview({ snapshot, arriving, one, whole, checked, onShop }: { snapshot: Snapshot; arriving: boolean; one: boolean; whole: boolean; checked: number; onShop: () => void }) {
  usePageTour("meta", snapshot.products.length > 0);
  return (
    <>
      <PageHead title="What do Meta’s rules say?" lead={one && whole ? "Check one product, or ask us which ones in your shop are worth advertising." : one ? "Pick a product and we’ll check it for you." : "Ask us which products in your shop are worth advertising."} />
      <div className="flex flex-col gap-5 @4xl/page:flex-row @4xl/page:items-stretch @4xl/page:gap-6">
        {one && <PickOne snapshot={snapshot} />}
        {whole && <WholeShop snapshot={snapshot} arriving={arriving} checked={checked} onStart={onShop} alone={!one} />}
      </div>
      <section data-tour="outcomes" className="flex flex-col gap-4 pt-2">
        <PartHead title="Common Meta outcomes" lead="Here’s what we might tell you about a product." />
        <ul className="grid border-t border-hair @4xl/page:grid-cols-5">
          {COMMON.map(([glyph, title, text], i) => (
            <li key={glyph} className={cn("flex items-center gap-4 border-hair py-3.5 max-@4xl/page:border-b @4xl/page:flex-col @4xl/page:items-start @4xl/page:gap-2.5 @4xl/page:py-6 @4xl/page:pr-4", i > 0 && "@4xl/page:border-l @4xl/page:pl-5")}>
              <Glyph name={glyph} size={44} className="@wide/page:size-16" /><div className="flex flex-col gap-0.5"><h3 className="type-tl">{title}</h3><p className="type-bm text-slate">{text}</p></div>
            </li>
          ))}
        </ul>
        <p className="type-bm text-slate">We check the rules, not your finished ad. Meta reviews every ad itself and could still turn it down.</p>
      </section>
    </>
  );
}

const SHOWN = 5;

function PickOne({ snapshot }: { snapshot: Snapshot }) {
  const router = useRouter(), client = useQueryClient();
  const [search, setSearch] = React.useState(""), [picked, setPicked] = React.useState<string | null>(null);
  const words = React.useDeferredValue(search);
  const { rows, total } = React.useMemo(() => catalogueOf(snapshot, { search: words, show: "all", sort: "best" }), [snapshot, words]);
  const shown = rows.slice(0, SHOWN).map((row) => row.product), product = shown.find((one) => String(one.id) === picked) ?? shown[0] ?? null;
  // Pressing the button asks for a new check, also when this product was checked before.
  const start = () => { if (!product) return; client.removeQueries({ queryKey: metaCheckKey(product.id), exact: true }); router.push(metaRulesHref(String(product.id))); };
  return (
    <Pane data-tour="one" className="flex-1 gap-5 @wide/page:gap-7 @wide/page:p-10">
      <div className="flex flex-col gap-1">
        <div className="flex items-center gap-1"><h2 className="type-section">Can I advertise this product?</h2><HelpTip term="meta" /></div>
        <p className="type-bl text-slate">We’ll compare it with the Meta rules we know. It takes a few seconds and doesn’t use a credit.</p>
      </div>
      <form className="flex flex-1 flex-col gap-5 @wide/page:gap-7" onSubmit={(event) => { event.preventDefault(); start(); }}>
        <label className="flex h-12 items-center gap-2.5 rounded-full border border-ink bg-white px-4 focus-within:shadow-focus">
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
        ) : <p role="status" className="py-6 type-bl">We couldn’t find a product called “{words.trim()}”.</p>}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
          <Button type="submit" size="lg" disabled={!product} className="min-w-0 max-w-full"><Icon name="gate" size={20} /><span className="truncate">{product ? `Check ${product.name}` : "Check this product"}</span></Button>
          {rows.length > SHOWN && <p className="type-bm text-slate">{words.trim() ? `${(rows.length - SHOWN).toLocaleString("en")} more match. Add a word to narrow it down.` : "Not here? Search for it by name."}</p>}
        </div>
      </form>
    </Pane>
  );
}

const THREE: Array<[IconName, string]> = [["coins", "Does a sale leave enough money?"], ["shop", "Is the shop ready for it?"], ["gate", "Do Meta’s rules allow it?"]];

function WholeShop({ snapshot, arriving, checked, onStart, alone }: { snapshot: Snapshot; arriving: boolean; checked: number; onStart: () => void; alone: boolean }) {
  const list = React.useMemo(() => listGatewayTestCandidates(snapshot.products), [snapshot]), count = list.candidates.length, known = gatewayConfirmed(catalogueOf(snapshot, { search: "", show: "all", sort: "name" }).parts);
  const why = arriving ? "We can start as soon as your orders are in." : !known ? "We need your orders for this one, and we couldn’t read them. Home shows what to do." : count ? null : list.held.length ? "The products that bring in new people are sold out right now." : "It’s too early for this one. We need a few more first orders to see which products bring in new people.";
  return (
    <section data-tour="shop" className={cn("flex min-w-0 flex-col justify-between gap-6 rounded-3xl bg-lagoon-600 p-5 text-white md:p-7 @wide/page:p-10", alone ? "flex-1" : "@4xl/page:w-[24.5rem] @wide/page:w-[31rem]")}>
      <div className="flex flex-col gap-4.5">
        <div className="flex flex-col gap-1.5"><div className="flex items-end gap-1"><h2 className="type-section">Which products <br />should I advertise?</h2><HelpTip term="queue" on="dark" /></div><p className="type-bl">We’ll take the products that bring in new customers and ask three things about each one.</p></div>
        <ul className="flex flex-col">{THREE.map(([icon, text], i) => <li key={icon} className={cn("flex min-h-12.5 items-center gap-3.5 border-white/30 @wide/page:min-h-16", i > 0 && "border-t")}><Icon name={icon} size={22} /><span className="type-tl">{text}</span></li>)}</ul>
      </div>
      {why ? <p className="rounded-2xl bg-lagoon-800 px-4 py-3.5 type-bm">{why}</p>
        : <Button size="lg" className="w-full" onClick={onStart}>{checked ? `See the ${checked === 1 ? "product" : `${checked} products`} we checked` : count > SHOWN ? `Check the first ${SHOWN} products` : count === 1 ? "Check the one that does" : `Check these ${count} products`}</Button>}
    </section>
  );
}

function OneProduct({ id, snapshot }: { id: string; snapshot: Snapshot }) {
  const router = useRouter(), check = useProductMetaCheck(id), { data } = check, heading = React.useRef<HTMLHeadingElement>(null);
  const product = snapshot.products.find((one) => String(one.id) === id), name = product?.name ?? "This product";
  // A new outcome takes the place of the old one: the reader starts at its heading.
  React.useEffect(() => { if (data) heading.current?.focus({ preventScroll: true }); }, [data]);
  const missing = check.failed instanceof MetaCheckError && check.failed.code === "product_not_found";
  if (missing) return <><Back /><Stopped icon="package" title="We couldn’t find this product" text="It may be new, or no longer in your shop. New products show up the next time we refresh."><Refresh big variant="primary">Refresh from Shopify</Refresh><Button size="lg" variant="secondary" asChild><Link href={HOME}>Choose another product</Link></Button></Stopped></>;
  if (data === null) return <><Back /><Stopped icon="gate" title="Meta checks aren’t available yet" text="You can still write a brief. We’ll show them here as soon as they’re ready."><Button size="lg" asChild><Link href={productHref(id)}>Back to the product</Link></Button></Stopped></>;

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
        <GateScene state={data ? gateOf(data) : check.failed ? "unavailable" : "unchecked"} name={name} picture={product?.image_url} className="h-75 w-full sm:h-110 @4xl/page:sticky @4xl/page:top-6 @4xl/page:h-[45rem] @4xl/page:max-h-[calc(100dvh-7rem)] @4xl/page:min-h-[34rem] @4xl/page:w-[45%]" />
        <div aria-busy={check.busy} className="flex min-w-0 flex-1 flex-col gap-5.5 @4xl/page:justify-center @4xl/page:py-2">
          {check.checking ? (
            <div role="status" className="flex flex-col gap-5">
              <div className="flex flex-col gap-2.5"><h1 className={title}>Checking Meta’s rules</h1><p className="max-w-[36rem] type-bl text-slate">We’re comparing the product, its category and its words with the Meta rules we know. It takes a few seconds and doesn’t use a credit.</p></div>
              <p className="flex items-center gap-3 type-tl"><Icon name="refresh" size={22} className="animate-spin text-slate motion-reduce:animate-none" />Waiting for the answer</p>
            </div>
          ) : <>
            <div className="flex flex-col gap-2.5">
              <h1 ref={heading} tabIndex={-1} className={title}>{data ? data.title : "We can’t check Meta’s rules right now"}</h1>
              <p className="max-w-[38rem] type-bl text-slate">{data ? data.message : "The check didn’t finish. This is on our side. Nothing was written and no credit was used."}</p>
            </div>
            {data && <>
              <Conditions check={data} />
              {data.next && data.outcome !== "needs_answer" && <div className="flex max-w-[48rem] flex-col gap-3 rounded-2xl bg-lagoon-50 px-4.5 py-3.5"><div className="flex gap-3"><Icon name="arrow-right" size={20} className="mt-0.5 text-lagoon-800" /><p className="flex-1 type-bl">{data.next}</p></div>{needsFreshShop(steps) && <div className="sm:pl-8"><Refresh>Refresh from Shopify</Refresh></div>}</div>}
              <Questions key={data.questions.map((q) => `${q.question_id}${q.current.join()}${q.note ?? ""}`).join("|")} check={data} busy={check.busy} onAnswer={(answers) => check.answer(data, answers)} />
              <Answers check={data} busy={check.busy} onWithdraw={check.withdraw} />
            </>}
            {check.problem && <Notice tone="stop" role="alert" title="That didn’t work">{check.problem instanceof MetaCheckError ? check.problem.message : "We couldn’t reach Omnitarget. Check your connection and try again."}</Notice>}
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
