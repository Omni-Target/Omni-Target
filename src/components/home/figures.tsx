import type * as React from "react";
import { HelpTip, type TipName } from "@/components/ui/help-tip";
import { Chip, PartBar } from "@/components/ui/page-parts";
import { money } from "@/lib/currency";
import type { HomeModel } from "./home-view";

/** The three figures of Home. One that is not known says so, and why; it never becomes a zero. */
function Figure({ name, value, drawing, note, tip, tag }: { name: string; value: React.ReactNode; drawing?: React.ReactNode; note: React.ReactNode; tip?: TipName; tag?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-2 border-hair py-4 max-md:border-t md:gap-3 md:py-0">
      <div className="flex items-center justify-between gap-3 md:flex-col md:items-start md:gap-3">
        <div className="flex w-full items-center justify-between gap-2 max-md:w-auto md:min-h-7"><h3 className="flex items-center gap-0.5 type-tm">{name}{tip && <HelpTip term={tip} side="top" />}</h3>{tag && <span className="max-md:hidden">{tag}</span>}</div>
        <p className="type-fl whitespace-nowrap max-md:text-[1.75rem] xl:text-[2.5rem] xl:leading-11 @wide/page:text-[3.25rem] @wide/page:leading-14">{value}</p>
      </div>
      {drawing && <div className="flex items-center md:h-11">{drawing}</div>}
      <p className="type-bm text-slate">{note}</p>
    </div>
  );
}

const NotKnown = ({ label }: { label: string }) => <PartBar part={null} whole={1} label={label} />;
const few = <Chip icon="circle-dashed">Few orders</Chip>;
const share = (rate: number) => (rate > 0 && rate < 0.01 ? "Under 1%" : `${Math.round(rate * 100)}%`);

/** Every price of the shop as a thin line, and where the average order stands among them. */
function PriceLine({ prices, average, currency }: { prices: number[]; average: number; currency: string }) {
  const [low, high] = [Math.min(prices[0], average), Math.max(prices.at(-1)!, average)];
  const at = (value: number) => `${((value - low) / (high - low)) * 100}%`;
  const marks = prices.length > 60 ? prices.filter((_, i) => i % Math.ceil(prices.length / 60) === 0) : prices;
  return (
    <div role="img" aria-label={`Product prices run from ${money(prices[0], currency)} to ${money(prices.at(-1)!, currency)}. The average order is ${money(average, currency)}.`} className="relative mx-2 h-11 flex-1">
      <span className="absolute left-0 top-0 type-bs text-slate">{money(low, currency)}</span><span className="absolute right-0 top-0 type-bs text-slate">{money(high, currency)}</span>
      <span className="absolute inset-x-0 top-[30px] h-0.5 bg-steel" />
      {marks.map((price) => <span key={price} className="absolute top-[25px] -ml-px h-3 w-0.5 bg-steel" style={{ left: at(price) }} />)}
      <span className="absolute top-4 -ml-2 h-7 w-4 rounded bg-lagoon-600" style={{ left: at(average) }} />
    </div>
  );
}

export function ProductsFigure({ products }: { products: HomeModel["products"] }) {
  const { total, looked, inStock, soldOut } = products, n = (value: number) => value.toLocaleString("en");
  if (inStock === null || soldOut === null) return <Figure name="Active products" value={n(total)} drawing={<NotKnown label="How many are in stock is not known" />} note="We don’t know how many of them are in stock." />;
  // A very large shop: the closest look was at some of the products, and the figure says of which.
  if (total > looked) return <Figure name="Active products" value={n(total)} drawing={<PartBar part={inStock} whole={looked} label={`${n(inStock)} of ${n(looked)} products are in stock`} />} note={`We looked closely at ${n(looked)} of them. ${n(inStock)} are in stock and ${n(soldOut)} are sold out.`} />;
  return <Figure name="Active products" value={n(inStock)} drawing={<PartBar part={inStock} whole={total} label={`${n(inStock)} of ${n(total)} products are in stock`} />}
    note={soldOut ? `That’s out of ${n(total)} in your shop. The other ${soldOut === 1 ? "one is" : `${n(soldOut)} are`} sold out.` : total === 1 ? "It’s in stock." : `All ${n(total)} products in your shop are in stock.`} />;
}

export function AverageFigure({ model, currency }: { model: HomeModel; currency: string }) {
  const { average, orders, parts } = model;
  if (!average) return <Figure name="Average order" tip="average" value={parts.orders && orders === 0 ? "No orders yet" : "Not known yet"} drawing={<NotKnown label="The average order is not known" />} note={parts.orders ? "We’ll show this once you’ve had an order." : "We can work this out once your orders are in."} />;
  const counted = average.orders30;
  if (average.few) return <Figure name="Average order" tip="average" tag={few} value={money(average.value, currency)} drawing={<NotKnown label="Too few orders to compare with your prices" />} note={counted ? `This is based on ${counted} ${counted === 1 ? "order" : "orders"} in the last 30 days, so one big order could change it a lot.` : "You had no orders in the last 30 days, so this is from the most recent ones we can read. One big order could change it a lot."} />;
  const line = average.prices.length > 1;
  return <Figure name="Average order" tip="average" value={money(average.value, currency)} drawing={line ? <PriceLine prices={average.prices} average={average.value} currency={currency} /> : undefined}
    note={`That’s from ${counted.toLocaleString("en")} orders in the last 30 days.${line ? " Each line is one of your prices." : ""}`} />;
}

export function ReturningFigure({ model, why }: { model: HomeModel; why?: string }) {
  const { returning, since, orders } = model, n = (value: number) => value.toLocaleString("en");
  if (!returning) return <Figure name="Returning buyers" tip="returning" value={orders === 0 ? "None yet" : "Not known yet"} drawing={<NotKnown label="How many buyers came back is not known" />} note={orders === 0 ? "We’ll show this once people have had time to come back." : why ?? "We can count them once we know who placed each order."} />;
  if (!returning.came) return <Figure name="Returning buyers" tip="returning" tag={returning.buyers < 20 ? few : undefined} value="None yet" drawing={<PartBar part={0} whole={returning.buyers} label={`None of ${n(returning.buyers)} buyers ordered again`} />} note={`${returning.buyers === 1 ? "Your one buyer hasn’t" : `None of your ${n(returning.buyers)} buyers has`} ordered a second time yet.`} />;
  return <Figure name="Returning buyers" tip="returning" value={share(returning.rate)} drawing={<PartBar part={returning.came} whole={returning.buyers} label={`${n(returning.came)} of ${n(returning.buyers)} buyers ordered again`} />}
    note={`${n(returning.came)} of your ${n(returning.buyers)} buyers came back${since ? ` since ${since}` : ""}${returning.days !== null && returning.came > 3 ? `, half of them within ${Math.max(1, Math.round(returning.days))} ${Math.round(returning.days) > 1 ? "days" : "day"}` : ""}.`} />;
}
