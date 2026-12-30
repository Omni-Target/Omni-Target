import Link from "next/link";
import { chartHeights } from "@/components/shop-reading/engine-math";
import { HelpTip } from "@/components/ui/help-tip";
import { Pane, ProductPicture, TextLink } from "@/components/ui/page-parts";
import { productHref } from "@/lib/product-link";
import { cn } from "@/lib/utils";
import { shortName, type ShelfItem } from "./home-view";

/** Below this height a number no longer fits inside its block, so it stands under the product's name. */
const ROOM_FOR_NUMBER = 0.2;

/**
 * What people bought first (Claude Design, file 02 H01): the shop's own products standing on blocks, drawn to scale. The first one is
 * marked, unless there are too few orders to single one out (`early`).
 */
export function Shelf({ items, buyers, since, early }: { items: ShelfItem[]; buyers: number | null; since: string | null; early: boolean }) {
  const heights = chartHeights(items.map((item) => item.count), 100, 3);
  const who = buyers ? `${buyers.toLocaleString("en")} new ${buyers === 1 ? "customer" : "customers"}` : "new customers";
  return (
    <Pane data-tour="shelf" className="min-w-0 flex-1 gap-5 max-md:px-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-1 flex-col gap-1">
          <div className="flex items-center gap-1"><h2 className="type-section">What people buy first</h2><HelpTip term="gateway" /></div>
          <p className="type-bm text-slate">This is what {who} bought first{since ? ` since ${since}` : ""}.{items.length > 3 && <span className="md:hidden"> Swipe for more.</span>}</p>
        </div>
        <TextLink href="/products" className="-mt-1.5 max-md:hidden">All products</TextLink>
      </div>
      <div role="group" tabIndex={0} aria-label={`What people buy first, ${items.length} products${items.length > 3 ? ". Scrolls sideways on a small screen" : ""}`} className={cn("-mx-4 overflow-x-auto px-4 pt-1 [--pic:88px] [--tall:158px] md:mx-0 md:overflow-visible md:px-0 md:[--pic:100px] md:[--tall:196px] @wide/page:[--tall:270px]", items.length > 3 ? "@wide/page:[--pic:152px] @grand/page:[--pic:188px]" : "@wide/page:[--pic:208px]")}>
        <ol className={cn("flex w-max gap-2.5 [--gap:10px] md:w-full md:gap-3 md:[--gap:12px] @wide/page:gap-6 @wide/page:[--gap:24px]", items.length > 3 && "md:max-w-[44rem] @wide/page:max-w-none")}>
          {items.map((item, i) => {
            const inside = heights[i] / 100 >= ROOM_FOR_NUMBER;
            const orders = `${item.count.toLocaleString("en")} first ${item.count === 1 ? "order" : "orders"}`;
            return (
              <li key={item.id} className="flex w-26 flex-col md:w-auto md:min-w-0 md:max-w-32 md:flex-1 @wide/page:max-w-72">
                <Link href={productHref(item.id)} aria-label={`${item.name}, ${orders}`} className="group flex flex-1 flex-col rounded-lg">
                  {/* The floor runs on under the gaps, so the blocks stand on one line. */}
                  <span className={cn("relative flex h-[calc(var(--tall)+var(--pic)+12px)] flex-col items-center justify-end after:absolute after:bottom-0 after:left-0 after:h-0.5 after:bg-ink", i < items.length - 1 ? "after:-right-(--gap)" : "after:right-0")}>
                    <ProductPicture src={item.picture} size={200} fluid className="mb-1.5 size-(--pic) transition-transform duration-200 ease-out-quart group-hover:-translate-y-1 motion-reduce:transition-none" />
                    <span className={cn("flex w-full justify-center rounded-t-[4px] pt-2.5", i === 0 && !early ? "bg-orange text-ink" : "bg-lagoon-600 text-white")} style={{ height: `calc(var(--tall) * ${heights[i] / 100})` }}>
                      {inside && <span className="type-fm tabular-nums @wide/page:text-[1.75rem] @wide/page:leading-8">{item.count.toLocaleString("en")}</span>}
                    </span>
                  </span>
                  <span className="flex flex-col gap-px pt-2.5 text-center"><span className="type-ts line-clamp-3 text-balance group-hover:underline @wide/page:text-[0.9375rem] @wide/page:leading-[1.375rem]">{shortName(item.name, 60)}</span>{!inside && <span className="type-bs text-slate">{orders}</span>}</span>
                </Link>
              </li>
            );
          })}
        </ol>
      </div>
      <TextLink href="/products" className="-my-2 self-end md:hidden">All products</TextLink>
    </Pane>
  );
}
