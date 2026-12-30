"use client";

import * as React from "react";
import Link from "next/link";
import { Engine } from "@/components/shop-reading/engine";
import { DRAWN, nextAtWork } from "@/components/shop-reading/engine-math";
import { heldBlock, sayBlock } from "@/components/shop-reading/first-look";
import { FIRST_JOBS } from "@/components/shop-reading/jobs";
import { firstProblem, sayPartsIn } from "@/components/shop-reading/words";
import { Icon } from "@/components/ui/icon";
import { GoRow, linkClass, PageHead, Pane, ProductPicture, TextLink } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import type { StoreProduct } from "@/lib/store-data";
import { money } from "@/lib/currency";
import { productHref } from "@/lib/product-link";
import { cn } from "@/lib/utils";
import { BLOCKS, type ShopReading } from "@/modules/ingestion/reading";
import { shownFirst } from "./home-view";

const COLUMNS = ["", "", "md:grid-cols-2", "md:grid-cols-3", "md:grid-cols-4"];

/**
 * The products that are in, and nothing said about them that rests on orders (Claude Design, file 06 A31). A few of them, large, instead
 * of many small ones: four, or six where the page has room for them in one row (owner, 2026-12-30).
 */
export function ProductsIn({ products, total, currency, note = "Ready to look at" }: { products: StoreProduct[]; total: number; currency: string; note?: string }) {
  const shown = shownFirst(products, 6);
  return (
    <Pane className="flex-1 gap-5">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-0.5"><h2 className="type-section">{total.toLocaleString("en")} {total === 1 ? "product" : "products"}</h2><p className="type-bm text-slate">{note}</p></div>
        <TextLink href="/products">See&nbsp;them&nbsp;all</TextLink>
      </div>
      <ul className={cn("grid grid-cols-2 gap-x-3.5 gap-y-6 md:gap-x-5 @wide/page:gap-x-6", COLUMNS[Math.min(4, shown.length)], shown.length === 6 && "@grand/page:grid-cols-6")}>
        {shown.map((product) => (
          <li key={product.id} className={cn("min-w-0 nth-[n+5]:hidden", shown.length === 6 && "@grand/page:nth-[n+5]:block")}>
            <Link href={productHref(product.id)} className="group flex flex-col gap-3 rounded-2xl">
              <ProductPicture src={product.image_url} size={320} fluid className="aspect-square max-h-84 w-full rounded-2xl bg-white object-contain transition-transform duration-200 ease-out-quart group-hover:-translate-y-1 motion-reduce:transition-none" />
              <span className="flex flex-col gap-0.5">
                <span className="type-tl line-clamp-2 group-hover:underline">{product.name}</span>
                <span className="flex flex-wrap items-baseline gap-x-2.5 type-bm text-slate">{product.price > 0 && <span className="tabular-nums">{money(product.price, currency)}</span>}{product.in_stock !== null && <span className={product.in_stock ? undefined : "text-stop"}>{product.in_stock ? "In stock" : "Sold out"}</span>}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Pane>
  );
}

export function GoodToDo({ title }: { title: string }) {
  return (
    <section className="flex flex-col gap-1.5">
      <h2 className="type-section">{title}</h2>
      <div className="grid gap-x-10 md:grid-cols-2">
        <GoRow href="/settings#brand-voice" icon="pencil" title="Your brand’s voice" text="Which words to use, and which to avoid." />
        <GoRow href="/settings#costs" icon="coins" title="What an order costs you" text="Delivery and payment fees, so we can tell you what a sale earns." />
      </div>
    </section>
  );
}

export const StartABrief = ({ children = "Start a brief" }: { children?: React.ReactNode }) => <SpendButton asChild><Link href="/campaigns">{children}</Link></SpendButton>;

/** Home while the products are in and the orders are not: the shop can be used, and the small engine tells the rest. */
export function Arriving({ products, total, currency, reading, outOfSight, onWatch }: { products: StoreProduct[]; total: number; currency: string; reading: ShopReading; outOfSight: boolean; onWatch: () => void }) {
  const states = React.useMemo(() => BLOCKS.map((block) => DRAWN[reading.blocks[block]]), [reading.blocks]);
  const [job, setJob] = React.useState(() => nextAtWork(0, states));
  const [held, setHeld] = React.useState<number | null>(null);
  const going = reading.phase !== "ended", quiet = states.includes("unknown"), ordersIn = reading.blocks.orders === "done";
  const problem = firstProblem(reading, going);
  const pressed = held === null ? null : heldBlock(reading, going, held);

  // The small drawing is 336 px wide; a narrow phone gets it a little smaller, and a wide page a little larger.
  const place = React.useRef<HTMLDivElement>(null);
  const [scale, setScale] = React.useState(1);
  React.useEffect(() => {
    const element = place.current!, watcher = new ResizeObserver(() => setScale(Math.min(1.24, element.clientWidth / 336)));
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  const said = quiet || outOfSight ? { title: "We can’t see right now if the reading is still going", text: "What’s in stays in. If the reading has stopped, we start it again by ourselves." }
    : problem ? { title: problem.title, text: problem.text }
      : ordersIn ? { title: "Your orders are in", text: "We’re working out your numbers now. They’ll appear here by themselves." }
        : { title: "Your orders are still arriving", text: "A block gets its tick when that part is really in. Press one to see what it does." };
  return (
    <div className="flex flex-col gap-7 md:gap-8">
      <p aria-live="polite" className="sr-only">{sayPartsIn(reading)}</p>
      <PageHead title={ordersIn ? "Your products and orders are here. Your numbers are next." : "Your products are here. Older orders are still coming."}
        lead="You can look around and write a brief now. We’ll show what people buy first once the orders are in." actions={<StartABrief />} />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_21rem] @wide/page:grid-cols-[minmax(0,1fr)_26rem]">
        <ProductsIn products={products} total={total} currency={currency} />
        <div className="flex flex-col gap-4 md:max-xl:flex-row">
          <div ref={place} className="w-84 max-w-full shrink-0 max-md:self-center @wide/page:w-104"><Engine size="mini" scale={scale} jobs={FIRST_JOBS} states={states} job={job} onJob={setJob} held={held} onHold={setHeld} say={(i) => sayBlock(reading, i)} /></div>
          <Pane as="div" tone="lagoon" className="min-h-40 flex-1 gap-1.5 px-6 py-5 md:px-6 md:py-5">
            <div key={held ?? "said"} className="arrive flex flex-col items-start gap-1.5">
              <h2 className="type-tl">{pressed?.title ?? said.title}</h2>
              <p className="type-bm">{pressed?.text ?? said.text}</p>
              {pressed?.more}
              {pressed ? <button type="button" className={linkClass} onClick={() => setHeld(null)}>Show all five again</button>
                : <button type="button" className={linkClass} onClick={onWatch}>See how it’s going<Icon name="arrow-right" size={18} /></button>}
            </div>
          </Pane>
        </div>
      </div>
      <GoodToDo title="Good to do while you wait" />
    </div>
  );
}
