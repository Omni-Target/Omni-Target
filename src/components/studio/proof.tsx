"use client";

import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { fetchMetaCheck, metaCheckKey, type MetaCheckResult } from "@/components/campaigns/use-meta-check";
import { Part } from "@/components/briefs/parts";
import { Gate, type GateState } from "@/components/meta/gate";
import { gateOf } from "@/components/meta/outcomes";
import { BuyerField, CheckMarks, Key, partsOfSale } from "@/components/products/drawings";
import { firstBuyersOf, roleWords } from "@/components/products/product-view";
import type { TipName } from "@/components/ui/help-tip";
import { Glyph, type GlyphName, Icon, type IconName } from "@/components/ui/icon";
import { Bone } from "@/components/ui/page-parts";
import { useProductCheck } from "@/hooks/useProductCheck";
import { money } from "@/lib/currency";
import type { ProductMoney } from "@/lib/product-check";
import { shopWords } from "@/lib/readiness-words";
import type { StoreProduct } from "@/lib/store-data";
import { cn } from "@/lib/utils";

/** What the shop's own figures say about the product the ad is for: four short answers beside the work (Claude Design, file 01). */
export interface Answer {
  key: "buyers" | "earns" | "shop" | "meta";
  ask: string;
  tip: TipName;
  mark: { icon: IconName; colour?: string } | { glyph: GlyphName };
  /** For a strip or a row, where there is little room. */
  short: string;
  /** The answer in a sentence or two. */
  text: React.ReactNode;
  drawing?: React.ReactNode;
}
export type Orders = "known" | "coming" | "unknown";

function buyersAnswer(product: StoreProduct, orders: Orders): Answer {
  const base = { key: "buyers" as const, ask: "Who buys it first?", tip: "buyers" as const }, buyers = firstBuyersOf(product), role = roleWords(product);
  const mark = { glyph: role?.glyph ?? ("role/new" as const) };
  if (orders === "coming") return { ...base, mark, short: "Orders still arriving", text: "Your orders are still arriving from Shopify, so we can’t tell yet. You can already write this ad." };
  if (!buyers || orders === "unknown") return { ...base, mark, short: "Not known yet", text: "We can’t tell who buys it first, so the ad won’t say anything about it." };
  const { first, back, all } = buyers;
  if (!first) return { ...base, mark, short: "Nobody so far", text: all ? "Nobody has bought this first so far. You can still write this ad." : "You haven’t had an order yet. You can still write this ad." };
  const strong = product.product_decision?.role_confidence === "strong", what = role?.glyph === "role/gateway" ? (strong ? " We think it’s a solid gateway product." : " It’s an early sign, so start with a small test.")
    : role?.glyph === "role/few" ? " That’s too few to call it a gateway product, or to rule it out." : role?.glyph === "role/repeat" ? " It tends to bring people back." : role?.glyph === "role/both" ? " New and returning customers both buy it." : "";
  const said = `${first.toLocaleString("en")} ${first === 1 ? "person" : "people"}`;
  return {
    ...base, mark, short: `${first.toLocaleString("en")} first ${first === 1 ? "buyer" : "buyers"}`,
    text: <><strong className="font-medium text-ink">{said} bought this first</strong>, out of {all.toLocaleString("en")} new {all === 1 ? "customer" : "customers"}.{what}</>,
    drawing: <><BuyerField buyers={buyers} columns={44} label={`${first} of ${all} first orders had this product`} />{back > 0 && <ul><Key className="bg-lagoon-800">{back.toLocaleString("en")} of them came back within 60 days</Key></ul>}</>,
  };
}

function SaleStrip({ sale }: { sale: ProductMoney }) {
  const { all, last, total } = partsOfSale(sale), words = (amount: number, shown?: string) => shown ?? money(amount, sale.currency);
  return (
    <div className="flex flex-col gap-2">
      <div role="img" aria-label={all.map((part) => `${part.name} ${words(part.amount, part.shown)}`).join(", ")} className="flex h-11 gap-0.5 overflow-hidden rounded-lg">
        {all.filter((part) => part.amount > 0).map((part) => <span key={part.name} style={{ flexGrow: Math.max(part.amount, total * 0.03) }} className={cn("flex basis-0 items-center justify-center overflow-hidden", part.colour)}>{part.amount / total > 0.2 && <span className={cn("whitespace-nowrap type-ts tabular-nums", part.light && "text-white")}>{words(part.amount, part.shown)}</span>}</span>)}
      </div>
      <dl className="flex flex-col gap-1">{all.map((part) => <div key={part.name} className={cn("flex items-center gap-2", part === last ? "type-tm" : "type-bs text-slate")}><span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", part.colour)} /><dt className="flex-1">{part.name}</dt><dd className="tabular-nums">{words(part.amount, part.shown)}</dd></div>)}</dl>
    </div>
  );
}

const WAITING = <><span className="sr-only">Working it out</span><Bone className="h-11 rounded-lg" /><Bone className="h-4 w-4/5" /></>;
type CheckQuery = ReturnType<typeof useProductCheck>;
function earnsAnswer({ data, isLoading }: CheckQuery): Answer {
  const base = { key: "earns" as const, ask: "Does it earn enough?", tip: "left" as const, mark: { icon: "coins" as const, colour: "text-lagoon-600" } }, sale = data?.money;
  if (isLoading) return { ...base, short: "Working it out", text: null, drawing: WAITING };
  if (!data) return { ...base, short: "Not known", text: "We couldn’t work this out just now. You can still write the brief." };
  if (!sale) return { ...base, short: "Not known", text: "We don’t know your shop’s currency yet, so we can’t work this out." };
  const drawing = sale.taken !== null && sale.product !== null ? <SaleStrip sale={sale} /> : undefined;
  if (sale.kept !== null) {
    const kept = money(Math.abs(sale.kept), sale.currency), price = sale.taken === null ? "" : ` from each ${money(sale.taken, sale.currency)} sale`;
    if (sale.kept <= 0) return { ...base, mark: { icon: "caution", colour: "text-caution" }, short: sale.kept === 0 ? "Nothing is left" : `You’d lose ${kept}`, drawing, text: sale.kept === 0 ? "A sale leaves you nothing, so there’s nothing to pay for an ad with." : <><strong className="font-medium text-ink">You’d lose {kept} on each sale</strong>, before you pay for any ad.</> };
    return { ...base, ...(sale.loses ? { mark: { icon: "caution" as const, colour: "text-caution" } } : {}), short: `${kept} a sale`, drawing, text: <><strong className="font-medium text-ink">You’d keep {sale.loses ? "only " : ""}{kept}</strong>{price} after costs. {sale.loses ? "That leaves very little to pay for ads." : "Part of that can pay for your ads."}</> };
  }
  if (sale.missing.includes("price")) return { ...base, short: "No price", text: "It has no price in Shopify, so we can’t work this out." };
  if (sale.cost !== "known") return { ...base, short: "No cost yet", text: `${sale.cost === "zero" ? "Shopify says it costs you nothing" : sale.cost === "partial" ? "Some of its options have no cost in Shopify" : sale.cost === "other_currency" ? "Its cost in Shopify is in another currency" : "Shopify doesn’t have a cost for this product"}, so we can’t work this out. You can still write the brief.` };
  return { ...base, short: sale.at_most !== null && sale.at_most > 0 ? `Under ${money(sale.at_most, sale.currency)} a sale` : "Not known", drawing, text: sale.at_most !== null && sale.at_most > 0 ? <><strong className="font-medium text-ink">You’d keep less than {money(sale.at_most, sale.currency)}</strong>. Some of your costs are still missing, so the real amount is lower.</> : "Some of your costs are still missing, so we can’t work this out." };
}

function shopAnswer({ data, isLoading }: CheckQuery): Answer {
  const base = { key: "shop" as const, ask: "Is the shop ready for it?", tip: "shop" as const, mark: { icon: "shop" as const } };
  if (isLoading) return { ...base, short: "Looking", text: null, drawing: WAITING };
  if (!data?.shop) return { ...base, short: "Not known", text: "We couldn’t check your shop just now. You can still write the brief." };
  const { checks, passed, first } = shopWords(data.shop.checks, { country: data.shop.country, kept: data.money?.kept ?? null }), all = checks.length, open = all - passed, stops = checks.some((check) => check.look === "fail");
  return {
    ...base, mark: open ? { icon: "caution", colour: stops ? "text-stop" : "text-caution" } : { icon: "circle-check", colour: "text-pass" }, short: `${passed} of ${all} checks`, drawing: <CheckMarks checks={checks} />,
    text: <><strong className="font-medium text-ink">It passes {open ? `${passed} of our` : "all"} {all} checks</strong>{!open ? ", so your shop is ready." : stops ? `. ${first?.fix ? `${first.fix.title.replace(/\.$/, "")}.` : "Look at its page before you start the ad."}` : `, so it’s nearly ready.${first?.fix ? ` ${first.fix.title.replace(/\.$/, "")}.` : ""}`}</>,
  };
}

const META: Record<GateState, { glyph: GlyphName; short: string }> = {
  open: { glyph: "gate/open", short: "No rule found" }, conditions: { glyph: "gate/conditions", short: "With conditions" }, question: { glyph: "gate/question", short: "One question" },
  closed: { glyph: "gate/closed", short: "Not allowed" }, unchecked: { glyph: "gate/unchecked", short: "Not checked yet" }, unavailable: { glyph: "gate/unavailable", short: "Can’t check now" },
};
function metaAnswer(found: MetaCheckResult | undefined, checking: boolean): Answer {
  const state = found ? gateOf(found) : "unchecked", { glyph, short } = META[state];
  return {
    key: "meta", ask: "Do Meta’s rules allow it?", tip: "meta", mark: { glyph }, short: checking ? "Checking now" : found ? short : "Not checked yet", drawing: <Gate state={state} className="w-32" />,
    text: checking ? "We’re checking it now." : found ? <><strong className="font-medium text-ink">{found.title}</strong> This is our check, not Meta’s approval.</> : <><strong className="font-medium text-ink">We haven’t checked this yet.</strong> We’ll do it when you ask for the ad.</>,
  };
}

/** `meta`: whether this deployment offers the check. */
export function useProof(product: StoreProduct | null, orders: Orders, meta: boolean, checking = false): Answer[] {
  const id = product ? String(product.id) : null, check = useProductCheck(id);
  const { data: found } = useQuery({ queryKey: metaCheckKey(id ?? ""), queryFn: () => fetchMetaCheck(Number(id)), enabled: false });
  return product ? [buyersAnswer(product, orders), earnsAnswer(check), shopAnswer(check), ...(meta && found !== null ? [metaAnswer(found, checking)] : [])] : [];
}

const Mark = ({ mark, size }: { mark: Answer["mark"]; size: number }) => ("glyph" in mark ? <Glyph name={mark.glyph} size={size + 6} className="shrink-0" /> : <Icon name={mark.icon} size={size} className={cn("shrink-0", mark.colour)} />);

export function ProofColumn({ answers }: { answers: readonly Answer[] }) {
  return <div className="flex flex-col">{answers.map((one) => <Part key={one.key} title={one.ask} tip={one.tip}>{one.drawing}{one.text && <p className="type-bm text-slate">{one.text}</p>}</Part>)}</div>;
}

/** On a tablet: four answers under the stage. The rest opens beside it. */
export function ProofStrip({ answers, onOpen }: { answers: readonly Answer[]; onOpen: () => void }) {
  if (!answers.length) return null;
  return (
    <button type="button" onClick={onOpen} aria-label="Open what your shop knows about this product" className="grid w-full auto-cols-fr grid-flow-col gap-2 border-t border-hair pt-4 text-left">
      {answers.map((one) => <span key={one.key} className="flex min-w-0 items-center gap-2.5 rounded-xl px-2 py-2.5"><Mark mark={one.mark} size={22} /><span className="flex min-w-0 flex-col"><span className="truncate type-bs text-slate">{one.ask}</span><span className="type-tm">{one.short}</span></span></span>)}
    </button>
  );
}

/** On a phone: the same answers as rows. */
export function ProofRows({ answers, onOpen }: { answers: readonly Answer[]; onOpen: () => void }) {
  return (
    <ul className="flex flex-col">
      {answers.map((one, i) => <li key={one.key}><button type="button" onClick={onOpen} className={cn("flex min-h-15 w-full items-center gap-3.5 border-hair py-3 text-left", i > 0 && "border-t")}><span className="flex w-7.5 justify-center"><Mark mark={one.mark} size={24} /></span><span className="flex min-w-0 flex-1 flex-col"><span className="type-bs text-slate">{one.ask}</span><span className="type-tm">{one.short}</span></span><Icon name="chevron-right" size={18} className="shrink-0" /></button></li>)}
    </ul>
  );
}
