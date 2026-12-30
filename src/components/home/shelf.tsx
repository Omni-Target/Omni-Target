"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { Gallery, Lit, litLink } from "@/components/products/gallery";
import { HelpTip } from "@/components/ui/help-tip";
import { SpendButton } from "@/components/ui/spend-button";
import { money } from "@/lib/currency";
import { handOver } from "@/lib/campaign-draft";
import { productHref } from "@/lib/product-link";
import type { StoreProduct } from "@/lib/store-data";
import { type HomeModel, shortName, type ShelfItem, shownFirst } from "./home-view";

type Shown = ShelfItem & { product: StoreProduct };

const Head = ({ title, tip, text }: { title: string; tip?: boolean; text: string }) => (
  <div className="flex items-start justify-between gap-4">
    <div className="flex flex-1 flex-col gap-1"><div className="flex items-center gap-1"><h2 className="type-section">{title}</h2>{tip && <HelpTip term="gateway" on="dark" />}</div><p className="type-bm text-ink-muted">{text}</p></div>
    <Link href="/products" className={`${litLink} -mt-2 shrink-0 max-md:hidden`}>All products</Link>
  </div>
);

function Actions({ product, tour }: { product: StoreProduct; tour?: string }) {
  const router = useRouter();
  return (
    <div data-tour={tour} className="flex flex-col items-center gap-1 sm:flex-row sm:gap-4">
      <SpendButton size="lg" onClick={() => { handOver(product); router.push("/campaigns"); }}>Start a brief</SpendButton>
      <Link href={productHref(product.id)} className={litLink}>Look at it first</Link>
    </div>
  );
}

/**
 * What people bought first: the shop's own products in the gallery, and the one we would advertise next in the light. That one is named
 * only when there is one (`model.best`); it joins the row when it is not among the products bought first most often.
 */
export function Shelf({ model, products }: { model: HomeModel; products: readonly StoreProduct[] }) {
  const router = useRouter(), { best, since } = model, { items, buyers } = model.shelf!;
  const row = best && !items.some((item) => item.id === best.product.id) ? [...items, { id: best.product.id, name: best.product.name, picture: best.product.image_url || null, count: best.count }] : items;
  const shown = row.flatMap((item): Shown[] => { const product = item.id === best?.product.id ? best.product : products.find((one) => one.id === item.id); return product ? [{ ...item, product }] : []; });
  const who = buyers ? `${buyers.toLocaleString("en")} new ${buyers === 1 ? "customer" : "customers"}` : "new customers", within = model.products.total > model.products.looked ? model.products.looked : null; // a very large shop: said of those we ranked
  return (
    <Gallery items={shown} first={best?.product.id} label="What people buy first" tour="shelf" onOpen={(item) => router.push(productHref(item.id))} openWords="Look at this product"
      head={<Head title="What people buy first" tip text={`This is what ${who} bought first${since ? ` since ${since}` : ""}.`} />}>
      {({ product, name, count }) => {
        const pick = product.id === best?.product.id, people = `${count.toLocaleString("en")} ${count === 1 ? "person" : "people"}`;
        return <>
          <Lit name={shortName(name, 80)}>
            {count > 0 ? <span>{people} bought it first{pick && best.most ? (within ? `, the most of the ${within.toLocaleString("en")} products we compared` : ", more than anything else you sell") : ""}.</span> : <span>It shows up more and more in first orders.</span>}
            {product.in_stock === false ? <span className="text-white">It’s sold out right now.</span> : pick && <span className="text-white">We’d advertise this one next.{best.check && " Have a look at it first."}</span>}
          </Lit>
          <Actions product={product} tour="best" />
        </>;
      }}
    </Gallery>
  );
}

/** The products that are in, and nothing said about them that rests on orders (Claude Design, file 06 A31). */
export function ProductsIn({ products, total, currency, note = "Ready to look at" }: { products: StoreProduct[]; total: number; currency: string; note?: string }) {
  const router = useRouter(), shown = shownFirst(products, 6).map((product) => ({ id: product.id, name: product.name, picture: product.image_url || null, product }));
  return (
    <Gallery items={shown} label="Your products" onOpen={(item) => router.push(productHref(item.id))} openWords="Look at this product" head={<Head title={`${total.toLocaleString("en")} ${total === 1 ? "product" : "products"}`} text={note} />}>
      {({ product, name }) => <>
        <Lit name={shortName(name, 80)}>{product.price > 0 && <span className="tabular-nums">{money(product.price, currency)}</span>}{product.in_stock !== null && <span>{product.in_stock ? "In stock" : "Sold out"}</span>}</Lit>
        <Actions product={product} tour="best" />
      </>}
    </Gallery>
  );
}
