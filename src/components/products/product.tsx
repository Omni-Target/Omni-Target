"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import type { Snapshot } from "@/components/home/home-view";
import { fetchMetaCheck, metaCheckKey } from "@/components/campaigns/use-meta-check";
import { PageContainer } from "@/components/layout/page-container";
import { Gate } from "@/components/meta/gate";
import { gateOf, metaRulesHref } from "@/components/meta/outcomes";
import { Refresh } from "@/components/shop-reading/refresh";
import { ShopStopped } from "@/components/shop-reading/shop-stopped";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Glyph, Icon } from "@/components/ui/icon";
import { Bone, Chip, Notice, ProductPicture, Stopped } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useProductCheck } from "@/hooks/useProductCheck";
import { useFreshProduct } from "@/hooks/useFreshProduct";
import { useProduct } from "@/hooks/useProducts";
import { useShop } from "@/hooks/useShop";
import { handOver } from "@/lib/campaign-draft";
import { money } from "@/lib/currency";
import type { ProductCheck, ProductMoney } from "@/lib/product-check";
import { type CheckFix, type FixPlace, shopWords } from "@/lib/readiness-words";
import type { StoreProduct } from "@/lib/store-data";
import { cn } from "@/lib/utils";
import { BuyerField, Checks, Key, SaleBar } from "./drawings";
import { dotsOf, firstBuyersOf, heroSentence, roleWords, summaryOf } from "./product-view";

const Back = () => <Link href="/products" className="-my-2 inline-flex min-h-11 items-center gap-2 self-start type-tm text-slate underline decoration-1 underline-offset-[3px] hover:text-ink"><Icon name="arrow-left" size={18} />Products</Link>;

/** One product, in four answers (Claude Design, file 03 G02 to G21). `meta`: whether this deployment offers the Meta check. */
export function Product({ id, meta }: { id: string; meta: boolean }) {
  const shop = useShop();
  const ready = shop.state === "home" || shop.state === "arriving" || shop.state === "partial";
  const { product, looking, failed, again } = useProduct(id, ready ? shop.snapshot?.products : undefined, shop.data?.snapshotAt);
  return (
    <PageContainer className="flex flex-col gap-7">
      <Back />
      {ready && product ? <Answers product={product} snapshot={shop.snapshot!} orders={shop.state === "arriving" ? "coming" : shop.state === "partial" ? "unknown" : "known"} meta={meta} />
        : ready && looking ? <ProductLoading />
          : ready && failed ? <Stopped icon="refresh" title="We couldn’t get this product just now" text="The problem is on our side. Your shop is fine."><Button size="lg" onClick={again}><Icon name="refresh" size={20} />Try again</Button></Stopped>
        : ready ? <Stopped icon="package" title="We couldn’t find this product" text="It may be new, or no longer in your shop. New products show up the next time we refresh."><Refresh big variant="primary">Refresh from Shopify</Refresh><Button size="lg" variant="secondary" asChild><Link href="/products">See all products</Link></Button></Stopped>
          : shop.state === "wait" ? <ProductLoading /> : <ShopStopped state={shop.state} shop={shop} what="products" />}
    </PageContainer>
  );
}

function Answers({ product, snapshot, orders, meta }: { product: StoreProduct; snapshot: Snapshot; orders: "known" | "coming" | "unknown"; meta: boolean }) {
  const router = useRouter();
  const query = useProductCheck(String(product.id)), check = query.data ?? null;
  const { most, total, stored } = React.useMemo(() => summaryOf(snapshot), [snapshot]), fresh = useFreshProduct(String(product.id));
  const currency = snapshot.store.currency, role = roleWords(product), out = product.in_stock === false, loses = Boolean(check?.money?.loses);
  const sentence = heroSentence(product, { most, orders, money: check?.money ?? null, whole: total <= stored });
  const ground = loses ? "bg-caution-soft" : role?.glyph === "role/gateway" && !out ? "bg-orange-50" : "bg-mist", block = loses ? "bg-caution-mark" : role?.glyph === "role/gateway" && !out ? "bg-orange" : "bg-lagoon-600";
  const start = () => { handOver(product); router.push("/campaigns"); };
  usePageTour("product", !query.isLoading);

  const buys = <Buyers key="q1" product={product} orders={orders} />, earns = <Earns key="q2" query={query} product={product} />, shop = <ShopReady key="q3" query={query} />;
  const order = out ? [shop, buys, earns] : loses ? [earns, buys, shop] : [buys, earns, shop];
  return (
    <>
      <div className="flex flex-col gap-6 md:flex-row md:items-center md:gap-9 @wide/page:gap-14">
        <div className={cn("flex shrink-0 flex-col items-center overflow-hidden rounded-3xl pt-6 md:w-70 @5xl/page:w-100 @wide/page:w-[34rem] @wide/page:pt-10", ground)}>
          <ProductPicture src={product.image_url} size={440} fluid className="h-56 w-[78%] rounded-t-xl rounded-b-none bg-white object-cover md:h-52 @5xl/page:h-76 @wide/page:h-[25rem]" />
          <span aria-hidden="true" className={cn("h-6 w-[88%] rounded-t-[4px] @wide/page:h-9", block)} />
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-3.5">
          {role && <p className="flex items-center gap-2.5 type-tl text-lagoon-600"><Glyph name={role.glyph} size={30} /><span>{role.name}</span><HelpTip term={role.tip} /></p>}
          <h1 className="type-title @wide/page:text-[3rem] @wide/page:leading-[3.375rem]">{product.name}</h1>
          <p className="max-w-[40rem] type-bl text-slate @wide/page:text-[1.125rem] @wide/page:leading-7">{sentence}</p>
          <div className="flex flex-wrap gap-2 pt-1">
            {product.price > 0 && <Chip>{money(product.price, currency)}</Chip>}
            {out ? <Chip icon="x" className="bg-stop-soft text-stop">Sold out</Chip> : <Chip>{product.in_stock === null ? "Stock not known yet" : product.has_partial_stock ? `${product.in_stock_variant_count} of ${product.total_variant_count} options in stock` : "In stock"}</Chip>}
            {(product.product_type || product.collection) && <Chip className="max-w-full"><span className="truncate">{product.product_type || product.collection}</span></Chip>}
          </div>
          <div className="flex flex-col gap-2 pt-2 sm:flex-row sm:flex-wrap">
            <SpendButton size="lg" onClick={start}>Start a brief</SpendButton>
            {check ? <Button size="lg" variant="secondary" asChild><a href={check.shopify_url} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={20} />Open in Shopify<span className="sr-only"> in a new tab</span></a></Button> : query.isLoading && <Button size="lg" variant="secondary" disabled><Icon name="arrow-up-right" size={20} />Open in Shopify</Button>}
          </div>
        </div>
      </div>
      <div className="flex flex-col"><Freshness fresh={fresh} />{order}{meta && <MetaRules key="q4" id={String(product.id)} />}</div>
    </>
  );
}

/** Whether what follows is what Shopify says now. It is read again each time the merchant comes back to this page. */
function Freshness({ fresh }: { fresh: ReturnType<typeof useFreshProduct> }) {
  const [icon, colour, words] = fresh.reading ? ["refresh", "text-slate", "Looking for changes in Shopify"] as const : fresh.failed ? ["caution", "text-caution", "We couldn’t reach Shopify, so this is from earlier"] as const : fresh.read ? ["circle-check", "text-pass", "Up to date with Shopify"] as const : [null, "", ""] as const;
  return <div className="flex min-h-11 items-center gap-2 pb-1 type-bm text-slate" role="status">{icon && <><Icon name={icon} size={18} className={cn(colour, fresh.reading && "animate-spin motion-reduce:animate-none")} />{words}{!fresh.reading && <button type="button" onClick={fresh.again} className="ml-1 min-h-11 type-ll text-ink underline decoration-1 underline-offset-[3px]">{fresh.failed ? "Try again" : "Check again"}</button>}</>}</div>;
}

/** One of the four questions: the answer on the left, the drawing it rests on beside it. */
function Question({ n, ask, tip, answer, text, children }: { n: 1 | 2 | 3 | 4; ask: string; tip: TipName; answer: React.ReactNode; text?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section data-tour={`q${n}`} className="flex flex-col gap-4 border-t border-hair py-6 md:py-8 @4xl/page:flex-row @4xl/page:items-start @4xl/page:gap-12 @wide/page:gap-16 @wide/page:py-11">
      <div className="flex shrink-0 flex-col gap-2 @4xl/page:w-75 @wide/page:w-100">
        <div className="flex items-center gap-1"><h2 className="type-tm text-slate">{ask}</h2><HelpTip term={tip} /></div>
        <div className="type-hl max-md:text-[1.375rem] max-md:leading-7 @wide/page:text-[2rem] @wide/page:leading-[2.375rem]">{answer}</div>
        {text && <p className="type-bm text-slate @wide/page:text-[0.9375rem] @wide/page:leading-[1.4375rem]">{text}</p>}
      </div>
      {children && <div className="flex min-w-0 flex-1 flex-col gap-4">{children}</div>}
    </section>
  );
}

const of = (count: number) => count.toLocaleString("en");

function Buyers({ product, orders }: { product: StoreProduct; orders: "known" | "coming" | "unknown" }) {
  const buyers = firstBuyersOf(product), few = roleWords(product)?.glyph === "role/few";
  const ask = { n: 1 as const, ask: "Who buys it first?", tip: "buyers" as const };
  if (!buyers || orders !== "known") return (
    <Question {...ask} answer={orders === "coming" ? "We’ll know once your orders are in" : "We can’t tell yet"} text={orders === "coming" ? "They’re still on their way from Shopify." : "We need your orders and to know who placed them. Home shows what’s missing."}>
      <div className="h-18 rounded-xl border border-dashed border-line" />
    </Question>
  );
  const { first, back, all } = buyers, others = all - first, { per } = dotsOf(buyers, 100);
  if (!all) return <Question {...ask} answer="You haven’t had an order yet" text="Once people start buying, you’ll see here who began with this product."><div className="h-18 rounded-xl border border-dashed border-line" /></Question>;
  return (
    <Question {...ask} answer={first === 0 ? "Nobody bought this first" : first === 1 ? "One person bought this first" : `${of(first)} people bought this first`}
      text={few ? "That’s too few to call it a gateway product, or to rule it out." : back ? `${of(back)} of them came back for more within 60 days.` : first ? "Nobody has come back within 60 days so far." : undefined}>
      <BuyerField buyers={buyers} label={`${of(first)} of ${of(all)} first orders had this product, and ${of(back)} of those buyers came back within 60 days`} />
      <ul className="flex flex-col gap-1.5 sm:flex-row sm:flex-wrap sm:gap-x-6">
        {back > 0 && <Key className="bg-lagoon-800">{of(back)} came back</Key>}
        {first - back > 0 && <Key className="bg-lagoon-400">{of(first - back)} haven’t come back so far</Key>}
        {others > 0 && <Key className="bg-rest">{of(others)} bought something else first</Key>}
      </ul>
      {per > 1 && <p className="type-bs text-slate">One dot stands for {of(per)} people.</p>}
    </Question>
  );
}

type CheckQuery = ReturnType<typeof useProductCheck>;
const Waiting = ({ n, ask, tip }: { n: 2 | 3; ask: string; tip: TipName }) => (
  <Question n={n} ask={ask} tip={tip} answer={<><span role="status" className="sr-only">Working it out</span><Bone className="h-8 w-52" /></>}><Bone className="h-18 rounded-xl" /><div className="flex gap-6"><Bone className="h-4 flex-1" /><Bone className="h-4 flex-1" /><Bone className="h-4 flex-1" /></div></Question>
);
const Failed = ({ n, ask, tip, query }: { n: 2 | 3; ask: string; tip: TipName; query: CheckQuery }) => (
  <Question n={n} ask={ask} tip={tip} answer="We couldn’t work this out just now" text="The problem is on our side. You can still write a brief."><div><Button variant="secondary" isLoading={query.isFetching} onClick={() => void query.refetch()}>{!query.isFetching && <Icon name="refresh" size={18} />}Try again</Button></div></Question>
);

const NO_COST: Record<Exclude<ProductMoney["cost"], "known">, string> = {
  missing: "Shopify doesn’t have a cost for this product.", partial: "Some of its options have no cost in Shopify.",
  zero: "Shopify says it costs you nothing, so we can’t rely on that.", other_currency: "Its cost in Shopify is in another currency than your shop.",
};

function Earns({ query, product }: { query: CheckQuery; product: StoreProduct }) {
  const ask = { n: 2 as const, ask: "What does a sale earn?", tip: "left" as const };
  if (query.isLoading) return <Waiting {...ask} />;
  if (!query.data) return <Failed {...ask} query={query} />;
  const sale = query.data.money, url = query.data.shopify_url;
  const empty = <div aria-hidden="true" className="h-18 rounded-xl border-[1.5px] border-dashed border-line @wide/page:h-24" />;
  if (!sale) return <Question {...ask} answer="We can’t say yet" text="We don’t know your shop’s currency yet. Refresh from Shopify and we’ll look again.">{empty}<div><Refresh>Refresh from Shopify</Refresh></div></Question>;
  const about = sale.units_per_order > 1 ? ` People usually buy ${sale.units_per_order.toLocaleString("en", { maximumFractionDigits: 1 })} at a time, so we count that many.` : "";
  const rough = sale.estimated ? " Some of it is your shop’s average or your own estimate." : "";
  if (sale.kept !== null) {
    const amount = money(Math.abs(sale.kept), sale.currency);
    if (sale.kept <= 0) return <Question {...ask} answer={sale.kept === 0 ? "A sale leaves you nothing" : `You’d lose ${amount} on each sale`} text={`That’s before you pay for any ad.${about}${rough}`}><SaleBar sale={sale} /><Loss /></Question>;
    if (sale.loses) return <Question {...ask} answer={`You’d only keep ${amount} from each sale`} text={`An ad would have to bring in each sale for less than that.${about}${rough}`}><SaleBar sale={sale} /><Loss /></Question>;
    return <Question {...ask} answer={`You’d keep ${amount} from each sale`} text={`That’s after product, delivery and fees. Part of it can pay for ads, as long as an ad costs less than this per sale.${about}${rough}`}><SaleBar sale={sale} /></Question>;
  }
  if (sale.missing.includes("price")) return <Question {...ask} answer="We can’t say yet" text="It has no price in Shopify.">{empty}<Add href={url} outside="Set a price in Shopify">An ad needs a price to show.</Add></Question>;
  if (sale.cost !== "known") return <Question {...ask} answer="We can’t say yet" text={NO_COST[sale.cost]}>{empty}<Add href={url} outside={sale.cost === "missing" ? "Add the cost in Shopify" : "Look at the cost in Shopify"}>You can still write a brief. We’ll just leave out the budget advice.</Add></Question>;
  const lacking = [sale.missing.includes("delivery") && "delivery", sale.missing.includes("fees") && "payment fees", sale.missing.includes("returns") && "returns"].filter(Boolean) as string[];
  const why = lacking.length ? `We don’t know your ${lacking.length > 1 ? `${lacking.slice(0, -1).join(", ")} and ${lacking.at(-1)}` : lacking[0]} yet, so the real amount is lower.` : sale.orders_read ? "A few of your costs are still missing, so the real amount is lower." : "We can be more exact once your orders are in.";
  return (
    <Question {...ask} answer={sale.at_most !== null && sale.at_most > 0 ? `You’d keep less than ${money(sale.at_most, sale.currency)} from each sale` : "We can’t say yet"} text={`${why}${about}`}>
      {sale.taken !== null && sale.product !== null && product.price > 0 ? <SaleBar sale={sale} /> : empty}
      <Add href="/settings/costs">You can still write a brief. We’ll just leave out the budget advice.</Add>
    </Question>
  );
}

const Loss = () => <FixRow fix={{ title: "You’d likely lose money advertising this", text: "You can still write the brief. Raising the price or selling it in a bundle would help." }} />;
const Add = ({ href, outside, children }: { href: string; outside?: string; children: React.ReactNode }) => (
  <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:gap-4">
    <Button asChild>{outside ? <a href={href} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />{outside}<span className="sr-only"> in a new tab</span></a> : <Link href={href}><Icon name="coins" size={18} />Add your costs</Link>}</Button>
    <p className="type-bm text-slate">{children}</p>
  </div>
);

/** Where a fix is made. The shop's own admin opens beside this page, so nothing here is lost. */
function fixHref(to: Exclude<FixPlace, "refresh">, shopifyUrl: string): string {
  const admin = shopifyUrl.replace(/\/products\/.*$/, "");
  return { product: shopifyUrl, costs: "/settings/costs", meta: "https://business.facebook.com/events_manager2", password: `${admin}/online_store/preferences`, shipping: `${admin}/settings/shipping`, policies: `${admin}/settings/legal` }[to];
}

function FixRow({ fix, shopifyUrl }: { fix: CheckFix; shopifyUrl?: string }) {
  const { action } = fix;
  const href = action && action.to !== "refresh" && shopifyUrl ? fixHref(action.to, shopifyUrl) : null;
  return (
    <Notice tone="caution" title={fix.title} action={action?.to === "refresh" ? <Refresh>{action.label}</Refresh> : href && action ? (
      <Button variant="secondary" className="max-sm:self-start" asChild>{href.startsWith("/") ? <Link href={href}>{action.label}</Link> : <a href={href} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />{action.label}<span className="sr-only"> in a new tab</span></a>}</Button>
    ) : undefined}>{fix.text}</Notice>
  );
}

function shopAnswer(words: ReturnType<typeof shopWords>, launch: "blocked" | "unconfirmed" | null): { answer: string; text: string } {
  const { checks, passed } = words, all = checks.length, open = all - passed;
  const soldOut = checks.some((check) => check.key === "stock" && check.look === "fail"), stops = checks.filter((check) => check.look === "fail").length;
  if (soldOut) return { answer: "Not while it is sold out", text: open === 1 ? "Everything else looks fine." : `${passed} of our ${all} checks look fine.` };
  if (!open) return { answer: `It passes all ${all} checks`, text: "Your shop is ready for this ad." };
  if (stops || launch === "blocked") return { answer: `It passes ${passed} of our ${all} checks`, text: "You can write the brief now, but don’t start the ad before this is fixed." };
  return { answer: `It passes ${passed} of our ${all} checks`, text: open === 1 ? "It’s nearly ready. There’s one thing to look at before you spend on ads." : `There are ${open} things to look at before you spend on ads.` };
}

const Summary = ({ children }: { children: React.ReactNode }) => (
  <summary className="flex min-h-11 w-max cursor-pointer list-none items-center gap-1.5 type-ll underline decoration-1 underline-offset-[3px] [&::-webkit-details-marker]:hidden"><Icon name="chevron-right" size={18} className="transition-transform group-open:rotate-90 motion-reduce:transition-none" /><span>{children}</span></summary>
);

function ShopReady({ query }: { query: CheckQuery }) {
  const ask = { n: 3 as const, ask: "Is the shop ready for it?", tip: "shop" as const };
  if (query.isLoading) return <Waiting {...ask} />;
  const data: ProductCheck | undefined = query.data;
  if (!data?.shop) return data ? <Question {...ask} answer="We can’t say yet" text="We don’t know enough about your shop yet. Refresh from Shopify and we’ll look again."><div><Refresh>Refresh from Shopify</Refresh></div></Question> : <Failed {...ask} query={query} />;
  const words = shopWords(data.shop.checks, { country: data.shop.country, kept: data.money?.kept ?? null });
  // What a sale leaves has its own part above, with its own way to fix it.
  const fixes = words.checks.filter((check) => check.fix && !(check.key === "economics" && check.look !== "fail" && data.money));
  const first = fixes.find((check) => check === words.first) ?? fixes.find((check) => check.look === "fail") ?? fixes[0] ?? null, rest = fixes.filter((check) => check !== first);
  return (
    <Question {...ask} {...shopAnswer(words, data.shop.launch)}>
      {first?.fix && <FixRow fix={first.fix} shopifyUrl={data.shopify_url} />}
      {rest.length > 0 && (
        <details className="group">
          <Summary>{rest.length === 1 ? "Show one more thing to look at" : `Show ${rest.length} more things to look at`}</Summary>
          <div className="flex flex-col gap-2.5 pt-2">{rest.map((check) => <FixRow key={check.key} fix={check.fix!} shopifyUrl={data.shopify_url} />)}</div>
        </details>
      )}
      <Checks checks={words.checks} className="max-md:hidden" />
      <details className="group md:hidden"><Summary>See all {words.checks.length} checks</Summary><Checks checks={words.checks} /></details>
    </Question>
  );
}

/** Only shows what was already asked; asking is the merchant's own step, on the page about Meta's rules. */
function MetaRules({ id }: { id: string }) {
  const { data } = useQuery({ queryKey: metaCheckKey(id), queryFn: () => fetchMetaCheck(Number(id)), enabled: false });
  return (
    <Question n={4} ask="What do Meta’s rules say?" tip="meta" answer={data ? data.title : "We haven’t checked this yet"} text={data ? "This is our check, not Meta’s approval." : "Ask us any time. It takes a few seconds and doesn’t use a credit."}>
      <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center sm:gap-7">
        <Gate state={data ? gateOf(data) : "unchecked"} className="w-44 @wide/page:w-64" />
        <div className="flex flex-1 flex-col items-start gap-3">
          <p className="max-w-[38rem] type-bl">{data ? data.message : "We’ll compare the product, its category and its words with Meta’s rules."}</p>
          <Button variant={data ? "secondary" : "primary"} asChild><Link href={metaRulesHref(id)}><Icon name="gate" size={18} />{data ? "See what we found" : "Check Meta’s rules"}</Link></Button>
        </div>
      </div>
    </Question>
  );
}

export function ProductLoading() {
  return (
    <>
      <p role="status" className="sr-only">Getting this product</p>
      <div className="flex flex-col gap-6 md:flex-row md:items-center md:gap-9 @wide/page:gap-14"><Bone className="h-62 rounded-3xl md:w-70 @5xl/page:h-88 @5xl/page:w-100 @wide/page:h-[29rem] @wide/page:w-[34rem]" /><div className="flex flex-1 flex-col gap-4"><Bone className="h-5 w-40" /><Bone className="h-10 w-80 max-w-full" /><Bone className="h-5 w-full max-w-[32rem]" /><div className="flex gap-2"><Bone className="h-7 w-18 rounded-full" /><Bone className="h-7 w-24 rounded-full" /></div><Bone className="h-14 w-60 rounded-full" /></div></div>
      {[0, 1, 2].map((i) => <div key={i} className="flex gap-12 border-t border-hair pt-8"><Bone className="h-10 w-75 max-w-full" /><Bone className="h-20 flex-1 rounded-xl max-md:hidden" /></div>)}
    </>
  );
}
