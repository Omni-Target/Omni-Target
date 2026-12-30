"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { shortName, type Snapshot } from "@/components/home/home-view";
import { Gallery, Lit } from "@/components/products/gallery";
import { roleWords, summaryOf } from "@/components/products/product-view";
import { Button } from "@/components/ui/button";
import { Icon, type IconName } from "@/components/ui/icon";
import { Notice, PageHead, ProductPicture, Stopped, Sweep } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useProductsById } from "@/hooks/useProducts";
import type { useShopCheck } from "@/hooks/useShopCheck";
import { handOver } from "@/lib/campaign-draft";
import { productHref } from "@/lib/product-link";
import type { StoreProduct } from "@/lib/store-data";
import { cn } from "@/lib/utils";
import { metaRulesHref } from "./outcomes";
import { type Lane, laneOf, type Mark, stoppedWords } from "./shop-check";

/** The shop's products, each on its own line that ends where it stopped (Claude Design, file 04 R21 to R26, R36, R43). */

const ROUND = 5; // the server's own number of products for each request
const STATIONS = ["Money", "Shop", "Meta"] as const;
const MARKS: Record<Mark, { icon: IconName | null; look: string; said: string }> = {
  pass: { icon: "check", look: "rounded-full bg-pass-soft text-pass", said: "fine" }, look: { icon: "caution", look: "rounded-[10px] bg-caution-soft text-caution", said: "needs a look" },
  ask: { icon: "question", look: "rounded-[10px] bg-caution-soft text-caution", said: "open question" }, stop: { icon: "x", look: "rounded-[10px] bg-stop-soft text-stop", said: "stopped here" },
  none: { icon: null, look: "rounded-full border-2 border-rest", said: "not checked" },
};
const said = (marks: readonly Mark[]) => marks.map((mark, i) => `${STATIONS[i]}: ${MARKS[mark].said}`).join(". ");
const NOT_YET: Lane["marks"] = ["none", "none", "none"];

function Track({ marks, busy }: { marks: Lane["marks"]; busy?: boolean }) {
  return (
    <div role="img" aria-label={said(marks)} className="flex shrink-0 items-center gap-1 @5xl/page:w-75 @5xl/page:gap-0 @wide/page:w-[27rem]">
      {marks.map((mark, i) => (
        <React.Fragment key={STATIONS[i]}>
          <span className={cn("hidden min-w-0 flex-1 @5xl/page:block", mark === "none" ? "border-t-2 border-dashed border-rest" : "h-[3px] bg-ink")} />
          <span className={cn("flex size-7 shrink-0 items-center justify-center @5xl/page:size-8 @wide/page:size-10", MARKS[mark].look, busy && "animate-pulse motion-reduce:animate-none")}>{MARKS[mark].icon && <Icon name={MARKS[mark].icon} size={17} />}</span>
        </React.Fragment>
      ))}
    </div>
  );
}

const TONES = { yes: "text-pass", look: "text-caution", stop: "text-stop" };

function Row({ rank, product, lane }: { rank: number; product?: StoreProduct; lane: Lane | null }) {
  const router = useRouter(), id = product ? String(product.id) : null, role = product ? roleWords(product) : null;
  const variant = lane?.tone === "yes" ? "primary" as const : "secondary" as const;
  const href = !lane || !id ? null : lane.action.go === "product" ? productHref(id) : lane.action.go === "meta" ? metaRulesHref(id) : lane.action.go === "costs" ? "/settings/costs" : null;
  return (
    <li className="flex flex-col gap-3 border-t border-hair py-4 @5xl/page:flex-row @5xl/page:items-center @5xl/page:gap-7 @wide/page:gap-10 @wide/page:py-5">
      <div className="flex min-w-0 items-center gap-3 @5xl/page:w-64 @5xl/page:gap-3.5 @wide/page:w-[24rem] @wide/page:gap-5">
        <span className="hidden w-5 shrink-0 type-fm text-slate @5xl/page:block"><span className="sr-only">Number </span>{rank}</span>
        <ProductPicture src={product?.image_url} size={112} fluid className="size-13 @5xl/page:size-14 @wide/page:size-22 @wide/page:rounded-xl" />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="line-clamp-2 type-tl">{product?.name ?? "A product we no longer have"}</h2>
          {role && <p className="hidden type-bs text-slate @5xl/page:block">{role.short}</p>}
          {lane && <p className={cn("type-bm @5xl/page:hidden", TONES[lane.tone])}>{lane.title}</p>}
        </div>
        <div className="@5xl/page:hidden"><Track marks={lane?.marks ?? NOT_YET} busy={!lane} /></div>
      </div>
      <div className="hidden @5xl/page:block"><Track marks={lane?.marks ?? NOT_YET} busy={!lane} /></div>
      {lane ? <>
        <div className="min-w-0 flex-1"><p className="hidden type-tl @5xl/page:block">{lane.title}</p><p className="type-bm text-slate @wide/page:text-[0.9375rem] @wide/page:leading-[1.4375rem]">{lane.text}</p></div>
        {product && (href ? <Button variant={variant} className="self-start @5xl/page:self-auto" asChild><Link href={href}>{lane.action.label}<span className="sr-only">: {product.name}</span></Link></Button>
          : <Button variant={variant} className="self-start @5xl/page:self-auto" onClick={() => { handOver(product); router.push("/campaigns"); }}>{lane.action.label}<span className="sr-only">: {product.name}</span></Button>)}
      </> : <p className="flex items-center gap-2.5 type-bm text-slate"><Icon name="refresh" size={18} className="animate-spin-slow motion-reduce:animate-none" />Checking this one</p>}
    </li>
  );
}

function Cover({ done, total, others, busy }: { done: number; total: number; others: number; busy: boolean }) {
  return (
    <div className="flex flex-col gap-2.5">
      <div role="img" aria-label={`${done} of ${total} products checked`} className="flex h-4 gap-[3px]">
        {total <= 40 ? Array.from({ length: total }, (_, i) => <span key={i} className={cn("flex-1 rounded-[3px]", i < done ? "bg-lagoon-600" : "bg-lagoon-200", busy && i >= done && i < done + ROUND && "animate-pulse motion-reduce:animate-none")} />)
          : <><span className="rounded-[3px] bg-lagoon-600" style={{ flexGrow: done }} /><span className={cn("rounded-[3px] bg-lagoon-200", busy && "animate-pulse motion-reduce:animate-none")} style={{ flexGrow: total - done }} /></>}
      </div>
      <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-6"><p className="type-bm">{done} of {total} checked, starting with the ones that bring in the most new people.</p>{others > 0 && <p className="type-bm text-slate">The other {others.toLocaleString("en")} are sold out, or don’t clearly bring in new people yet.</p>}</div>
    </div>
  );
}

const five = (n: number) => (n === 1 ? "product" : `${n} products`);

export function ShopLanes({ check, snapshot }: { check: ReturnType<typeof useShopCheck>; snapshot: Snapshot }) {
  const { found, checking, stopped, ask } = check;
  const [open, setOpen] = React.useState(false), heading = React.useRef<HTMLHeadingElement>(null);
  // The same list, in the same order, that the server works through: what is being checked now is known before the answer is here.
  const { queue, total: inShop } = React.useMemo(() => summaryOf(snapshot), [snapshot]), looked = found?.products.length ?? 0;
  const products = useProductsById(React.useMemo(() => [...(found?.products ?? []).map((one) => one.product_id), ...queue.slice(looked, looked + ROUND)], [found, queue, looked]), snapshot.products);
  const lanes = (found?.products ?? []).map((one) => ({ id: one.product_id, rank: one.rank, lane: laneOf(one, { recommended: found!.recommended.includes(one.product_id), product: products.get(one.product_id) }) }));
  const done = lanes.length, total = found?.total ?? queue.length, waiting = checking ? queue.slice(done, done + ROUND) : [], left = Math.min(ROUND, total - done);
  const others = found?.others ?? Math.max(0, inShop - total), yes = found?.recommended.length ?? 0;
  const router = useRouter(), passed = lanes.flatMap(({ id, lane }) => { const product = lane.tone === "yes" ? products.get(id) : undefined; return product ? [{ id, name: product.name, picture: product.image_url || null, product, lane }] : []; });
  const before = React.useRef(done);
  React.useEffect(() => { if (done > before.current) heading.current?.focus({ preventScroll: true }); before.current = done; }, [done]);

  if (!checking && stopped && !done) return stopped === "limit"
    ? <Stopped icon="clock" title="You’ve checked 10 times this hour" text="You can check again within the hour. Until then, you can still check a single product."><Button size="lg" asChild><Link href="/meta-rules">Check one product</Link></Button></Stopped>
    : <Stopped icon="refresh" title="We can’t check Meta’s rules right now" text="The problem is on our side and has nothing to do with your products."><Button size="lg" onClick={() => ask(true)}><Icon name="refresh" size={20} />Try again</Button><Button size="lg" variant="secondary" asChild><Link href="/products">Go to Products</Link></Button></Stopped>;
  if (!checking && !done) return <Stopped icon="search" title="We can’t judge any product yet" text="We need more first orders to see which products bring in new people. You can still check a single product."><Button size="lg" asChild><Link href="/meta-rules">Check one product</Link></Button></Stopped>;
  if (!checking && !stopped && !yes && !open) return (
    <Stopped icon="search" title={done === 1 ? "It didn’t pass all three" : `None of these ${done} passed all three`} text={`${stoppedWords(lanes.map((one) => one.lane))}${found?.next ? ` The next ${left === 1 ? "one" : left} may do better, and you` : " You"} can write a brief for any product you like.`}>
      {found?.next && <Button size="lg" onClick={() => ask()}>Check the next {left === 1 ? "one" : left}</Button>}<Button size="lg" variant={found?.next ? "secondary" : "primary"} onClick={() => setOpen(true)}>{done === 1 ? "See why" : "See why each one stopped"}</Button>
    </Stopped>
  );

  const title = !done ? `Checking your first ${five(waiting.length)}` : `We recommend ${yes === 0 ? "none" : yes} of ${found?.next ? `the first ${done}` : done}`;
  const lead = !done ? "You’ll get all the answers together."
    : found?.next ? <><span className="@5xl/page:hidden">The three marks stand for money, your shop and Meta’s rules.</span><span className="hidden @5xl/page:inline">Each line ends where a product stopped.</span></> : "These are all the products we can judge today. We’ll be able to judge more as orders come in.";
  return (
    <>
      <PageHead title={<span ref={heading} tabIndex={-1} className="outline-none">{title}</span>} lead={lead} />
      <p role="status" className="sr-only">{checking ? "Checking" : `${done} of ${total} products checked. ${yes} recommended.`}</p>
      <Cover done={done} total={total} others={others} busy={checking} />
      {checking && <Sweep />}
      {!checking && passed.length > 0 && (
        <Gallery items={passed} label="Products we recommend" onOpen={(item) => router.push(productHref(item.id))} openWords="Look at this product">
          {({ name, product, lane }) => <><Lit name={shortName(name, 80)}><span>{lane.text}</span></Lit><SpendButton size="lg" onClick={() => { handOver(product); router.push("/campaigns"); }}>Start a brief</SpendButton></>}
        </Gallery>
      )}
      <div>
        <div aria-hidden="true" className="hidden gap-7 pb-1 @5xl/page:flex @wide/page:gap-10"><span className="w-64 shrink-0 @wide/page:w-[24rem]" /><span className="flex w-75 shrink-0 @wide/page:w-[27rem]">{STATIONS.map((name) => <span key={name} className="flex-1 text-right type-ts text-slate @wide/page:type-tm">{name}</span>)}</span></div>
        <ul>
          {lanes.map((one) => <Row key={one.id} rank={one.rank} product={products.get(one.id)} lane={one.lane} />)}
          {waiting.map((id, i) => <Row key={id} rank={done + i + 1} product={products.get(id)} lane={null} />)}
        </ul>
      </div>
      {!checking && stopped === "limit" && <Notice icon="clock" title="You’ve checked 10 times this hour">You can check again within the hour. Everything you’ve checked so far is still in the list.</Notice>}
      {!checking && stopped === "changed" && <Notice icon="refresh" title="Your shop has newer numbers now" action={<Button onClick={() => ask(true)}>Start again</Button>}>The order of your products may have changed, so we’d have to begin with the first one again.</Notice>}
      {!checking && (stopped === "unavailable" || stopped === "off") && <Notice tone="caution" title="We couldn’t check the next products" action={<Button variant="secondary" onClick={() => ask()}>Try again</Button>}>The problem is on our side. What you’ve checked so far is still here.</Notice>}
      {!checking && !stopped && found?.next && <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4"><Button size="lg" onClick={() => ask()}>Check the next {left === 1 ? "one" : left}</Button><p className="type-bm text-slate">You can check 10 times an hour.</p></div>}
      <p className="max-w-[45rem] type-bm text-slate">A recommendation isn’t Meta’s approval.</p>
    </>
  );
}
