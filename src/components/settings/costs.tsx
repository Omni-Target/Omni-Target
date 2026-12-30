"use client";

import { SaleBar } from "@/components/products/drawings";
import { usePageTour } from "@/components/tour/tour";
import { Bone, Pane } from "@/components/ui/page-parts";
import { useShop } from "@/hooks/useShop";
import { money } from "@/lib/currency";
import { compareProductsForTest } from "@/lib/gateway-decision";
import { AmountField, type Amounts, SaveBar, useAmounts } from "./amounts";
import { COST_FIELDS, COST_GROUPS, exampleSale, type StoredInputs } from "./inputs";
import { PartTitle } from "./parts";

export function CostsPart({ initial }: { initial: StoredInputs }) {
  const amounts = useAmounts("costs", COST_FIELDS, initial, "That’s saved. Your products and new briefs use these numbers now.");
  usePageTour("settings", true);
  return (
    <div className="flex flex-col gap-7">
      <PartTitle title="What an order costs you" lead="If you don’t know something, leave it empty. We’ll say “not known” instead of guessing." />
      <div className="flex flex-col gap-7 @wide/page:grid @wide/page:grid-cols-[minmax(0,1fr)_minmax(24rem,34rem)] @wide/page:items-start @wide/page:gap-12">
        <Example amounts={amounts} />
        <form noValidate className="flex min-w-0 flex-col gap-8" onSubmit={(event) => { event.preventDefault(); void amounts.save(); }}>
          {COST_GROUPS.map((group, n) => (
            <fieldset key={group.title} data-tour={n === 0 ? "fees" : undefined} className="flex min-w-0 flex-col gap-3.5">
              <legend className="mb-3.5 type-hm">{group.title}{group.lead && <span className="mt-0.5 block type-bm font-normal text-slate">{group.lead}</span>}</legend>
              <div className={`grid gap-x-5 gap-y-5 sm:grid-cols-2 ${group.fields.length === 4 ? "@4xl/page:grid-cols-4 @wide/page:grid-cols-2 @grand/page:grid-cols-4" : "@4xl/page:grid-cols-3"}`}>
                {group.fields.map((field) => <AmountField key={field.key} field={field} amounts={amounts} currency={initial.currency} className={group.fields.length === 4 ? "justify-start" : undefined} />)}
              </div>
            </fieldset>
          ))}
          <SaveBar amounts={amounts} label="Save costs" what="costs" note="You’ll find the cost of the product itself in Shopify, next to its price." />
        </form>
      </div>
    </div>
  );
}

/** One of the shop's own products, sold with the numbers in the form. */
function Example({ amounts }: { amounts: Amounts }) {
  const { snapshot, state } = useShop(), currency = snapshot?.store.currency;
  const product = snapshot && currency ? snapshot.products.filter((one) => one.price > 0 && (one.unit_cost ?? 0) > 0 && (!one.unit_cost_currency || one.unit_cost_currency === currency)).sort(compareProductsForTest)[0] : undefined;
  const sale = product && currency ? exampleSale(product, amounts.entries, currency) : null;
  return (
    <Pane tone="lagoon" data-tour="example" className="gap-3.5 bg-lagoon-50 @wide/page:sticky @wide/page:top-8 @wide/page:order-last">
      {sale && product && currency ? <>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5"><h3 className="type-tl">One {product.name}, sold for {money(product.price, currency)}</h3><p className="type-bs text-slate">An example with the numbers on this page</p></div>
        <SaleBar sale={sale} />
        <p className="type-bs text-slate">{sale.kept === null ? "You’ll keep less than this, because some costs are still empty." : "Once a product has orders, its own page goes by those."}</p>
      </> : state === "wait" ? <><Bone className="h-6 w-64 max-w-full bg-lagoon-100" /><Bone className="h-15 w-full rounded-xl bg-lagoon-100" /></>
        : <><h3 className="type-tl">What a sale leaves you</h3><div className="h-13 rounded-xl border border-dashed border-steel" aria-hidden="true" /><p className="type-bm max-w-[36rem]">When one of your products has a price and a cost in Shopify, you’ll see here where the money of a sale goes.</p></>}
    </Pane>
  );
}
