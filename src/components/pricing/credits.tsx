"use client";

import * as React from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { PageContainer } from "@/components/layout/page-container";
import { ConnectShop } from "@/components/settings/parts";
import { usePageTour } from "@/components/tour/tour";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Icon, type IconName } from "@/components/ui/icon";
import { Bone, Notice, PageHead, Pane, PartHead } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useCredits } from "@/hooks/useCredits";
import { isNoCredits, type NoCredits } from "@/lib/billing-return";
import { CREDIT_PACKS, type CreditPack } from "@/lib/credit-packs";
import { money } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { eachPrice, packName, PurchaseDialog } from "./purchase-dialog";
import { Squares } from "./squares";

/** What the merchant has, what more costs and what uses it (Claude Design, file 07 S20 to S26). */
const PACKS = CREDIT_PACKS.filter((pack) => ["starter", "growth", "scale"].includes(pack.id));
type Return = { added: number } | { why: NoCredits };
function returnIn(params: URLSearchParams): Return | null {
  const billing = params.get("billing"), added = Number(params.get("credits")), why = params.get("reason");
  if (billing === "success") return { added: Number.isInteger(added) && added > 0 && added <= 100 ? added : 0 };
  if (billing === "error") return { why: isNoCredits(why) ? why : "unverified" };
  return params.get("status") === "cancelled" ? { why: "not_paid" } : params.get("status") === "failed" ? { why: "unverified" } : null;
}

export function Credits() {
  const params = useSearchParams(), [back, setBack] = React.useState(() => returnIn(params)), balance = useCredits(), { credits, shop } = balance;
  const [pack, setPack] = React.useState<CreditPack | null>(null), [open, setOpen] = React.useState(false);
  const known = credits !== null, came = back !== null;
  // Told once: a page that is loaded again shows the credits, not the purchase.
  React.useEffect(() => { if (came && window.location.search) window.history.replaceState(null, "", window.location.pathname); }, [came]);
  usePageTour("credits", known && !back);
  const head = <PageHead title="Credits" lead="One credit writes one brief, and we only use it once the brief is saved." />;
  if (back) return <PageContainer className="flex flex-col gap-7">{head}<Returned back={back} credits={credits} onDone={() => setBack(null)} /></PageContainer>;
  const off = !known || !shop;
  return (
    <PageContainer className="flex flex-col gap-8 @wide/page:gap-10">
      {head}
      {known && !shop ? <Notice tone="caution" icon="plug" title="Connect your shop first" action={<ConnectShop from="pricing" />}>You’ll pay through Shopify, so we need the connection first.{credits > 0 ? ` You already have ${credits} ${credits === 1 ? "credit" : "credits"}.` : ""}</Notice>
        : <Balance balance={balance} />}
      <section className="flex flex-col gap-3.5" aria-labelledby="add">
        <PartHead id="add" title="Add credits" action={<p className="hidden items-center gap-3 type-bm md:flex"><Icon name="store" size={20} />You’ll pay through Shopify, on your normal Shopify bill.</p>} />
        <ul className="grid gap-3 @3xl/page:grid-cols-3 @3xl/page:gap-0 @3xl/page:border-t @3xl/page:border-ink">
          {PACKS.map((one) => (
            <li key={one.id} className="flex flex-col gap-[1.125rem] rounded-[1.25rem] border border-hair p-5 @3xl/page:rounded-none @3xl/page:border-0 @3xl/page:border-l @3xl/page:px-7 @3xl/page:py-7 @3xl/page:first:border-l-0 @3xl/page:first:pl-0 @3xl/page:last:pr-0 @wide/page:gap-7 @wide/page:px-10 @wide/page:py-9">
              <div className="flex items-start justify-between gap-3">
                <div className="flex flex-col gap-0.5"><h3 className="type-hm @wide/page:type-hl">{packName(one)}</h3><p className="type-bl text-slate">{one.credits} briefs</p></div>
                <p className="flex flex-col items-end"><span className="type-fl @wide/page:text-[2.75rem] @wide/page:leading-[3rem]">{money(one.price_usd, "USD")}</span><span className="type-bs text-slate">{eachPrice(one)} each</span></p>
              </div>
              <div className="flex flex-1 items-end @3xl/page:min-h-16"><Squares count={one.credits} columns={10} size={18} className="@wide/page:hidden" /><Squares count={one.credits} columns={10} size={26} className="hidden @wide/page:grid" /></div>
              <Button className="w-full" variant={off ? "secondary" : "primary"} disabled={off} onClick={() => { setPack(one); setOpen(true); }}>Buy {one.credits} credits</Button>
            </li>
          ))}
        </ul>
        {!known && !balance.isLoading ? <p className="type-bm text-slate">You can buy again as soon as we can read your balance.</p> : <p className="flex items-center gap-3 type-bm md:hidden"><Icon name="store" size={20} />You’ll pay through Shopify, on your normal Shopify bill.</p>}
      </section>
      <Uses />
      <PurchaseDialog pack={pack} open={open} onOpenChange={setOpen} shop={shop} />
    </PageContainer>
  );
}

function Balance({ balance: { credits, isUnlimited, unlimitedUntil, isLoading, isFetching, refetch } }: { balance: ReturnType<typeof useCredits> }) {
  if (isLoading) return <Bone className="h-36 w-full rounded-3xl" />;
  if (credits === null) return (
    <section className="flex flex-col gap-4 rounded-3xl border-[1.5px] border-dashed border-steel p-5 sm:flex-row sm:items-center sm:justify-between md:p-7">
      <div className="flex flex-col gap-1"><p className="type-bm text-slate">Your balance</p><h2 className="type-hl">We can’t read it right now</h2><p className="type-bl text-slate">Your credits are safe. The problem is on our side.</p></div>
      <Button isLoading={isFetching} onClick={() => void refetch()}>{!isFetching && <Icon name="refresh" size={18} />}Try again</Button>
    </section>
  );
  const until = unlimitedUntil?.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const [title, text] = isUnlimited ? ["Unlimited briefs", `You can write as many as you like${until ? ` until ${until}` : ""}.${credits > 0 ? ` Your ${credits} ${credits === 1 ? "credit stays" : "credits stay"} on your account.` : ""}`]
    : credits <= 0 ? ["No credits left", "Add some below, and you can write your next brief. The ones you’ve saved stay yours to read, copy and download."]
      : [`${credits.toLocaleString("en")} ${credits === 1 ? "credit" : "credits"}`, `That’s enough for ${credits === 1 ? "one brief, and you get three more versions of it for free" : `${credits.toLocaleString("en")} briefs, and you get three more versions of each for free`}.`];
  return (
    <Pane tone="ink" data-tour="balance" className="gap-6 md:px-[1.875rem] md:py-7 lg:flex-row lg:items-center lg:justify-between @wide/page:px-11 @wide/page:py-10">
      <div className="flex flex-col gap-1.5"><p className="type-bm text-ink-muted">You have</p><h2 className="type-dl @wide/page:text-[3.5rem] @wide/page:leading-[3.75rem]">{title}</h2><p className="type-bl max-w-[36rem] text-ink-muted">{text}</p></div>
      {!isUnlimited && credits > 0 && credits <= 40 && <><Squares count={credits} columns={credits <= 7 ? 7 : 10} size={credits <= 10 ? 26 : 18} colour="bg-orange" className="@wide/page:hidden" /><Squares count={credits} columns={credits <= 10 ? 10 : 20} size={credits <= 10 ? 44 : 26} colour="bg-orange" className="hidden @wide/page:grid" /></>}
    </Pane>
  );
}

const USES: Array<{ icon: IconName; title: string; cost: string; spends?: true }> = [
  { icon: "pen-line", title: "A brief, when it is saved", cost: "1 credit", spends: true }, { icon: "repeat", title: "Three more versions of it", cost: "Free" },
  { icon: "gate", title: "Checking Meta’s rules", cost: "Free" }, { icon: "download", title: "Reading, copying, the PDF", cost: "Free" },
];
const Uses = () => (
  <section data-tour="uses" className="flex flex-col gap-4">
    <PartHead title="What uses a credit" help={<HelpTip term="credit" />} />
    <ul className="grid gap-2.5 sm:grid-cols-2 sm:gap-4 @4xl/page:grid-cols-4">
      {USES.map((use) => (
        <li key={use.title} className="flex items-center gap-3.5 rounded-[1.25rem] bg-mist p-[1.125rem] @4xl/page:flex-col @4xl/page:items-start @4xl/page:gap-4 @wide/page:p-6">
          <span className={cn("flex size-11 shrink-0 items-center justify-center rounded-[0.875rem]", use.spends ? "bg-orange" : "bg-lagoon-100 text-lagoon-800")}><Icon name={use.icon} size={21} /></span>
          <div className="flex flex-col"><h3 className="type-tl">{use.title}</h3><p className={cn("type-bm", use.spends ? "text-orange-text" : "text-slate")}>{use.cost}</p></div>
        </li>
      ))}
    </ul>
  </section>
);

const NOT_ADDED: Record<NoCredits, { icon: IconName; title: string; text: string; again?: true }> = {
  not_paid: { icon: "info", title: "No credits were added", text: "The payment wasn’t confirmed in Shopify, so you weren’t charged.", again: true },
  waiting: { icon: "clock", title: "Shopify hasn’t confirmed your payment yet", text: "You don’t have to pay again. We’ll add your credits as soon as Shopify confirms it." },
  review: { icon: "clock", title: "We’re looking at your purchase", text: "We’ve recorded it, so you don’t have to pay again. If your credits don’t show up, write to us and we’ll put it right." },
  already_added: { icon: "info", title: "We’ve handled this purchase before", text: "Nothing was added a second time." },
  test: { icon: "info", title: "That was a test payment", text: "Test payments don’t add credits here, and you weren’t charged.", again: true },
  signed_out: { icon: "user", title: "You were signed out when you came back", text: "We checked for your purchase again just now. If the credits aren’t there yet, please don’t pay again. Come back in a few minutes, or write to us." },
  other_shop: { icon: "store", title: "This purchase belongs to another shop", text: "Sign in with the account of the shop that paid, and open this page there." },
  unverified: { icon: "refresh", title: "We couldn’t check your purchase with Shopify", text: "If Shopify charged you, please don’t pay again. We check for new purchases when you open this page, and you can write to us if the credits don’t show up." },
};
const WRITE_TO_US = "mailto:hello@app.omnitarget.co";

function Returned({ back, credits, onDone }: { back: Return; credits: number | null; onDone: () => void }) {
  const has = credits === null ? "" : ` You have ${credits} ${credits === 1 ? "credit" : "credits"}.`;
  if ("added" in back) {
    const before = credits !== null && back.added > 0 && credits >= back.added ? credits - back.added : null;
    return (
      <Pane role="status" className="min-h-[24rem] items-start justify-center gap-5 bg-pass-soft px-6 md:px-12 md:py-12">
        {before !== null && credits !== null && credits <= 60 && <div aria-hidden="true" className="flex flex-wrap items-end gap-x-5 gap-y-3">{before > 0 && <Squares count={before} columns={10} size={22} colour="bg-orange" />}<Squares count={back.added} columns={10} size={22} /></div>}
        <h2 className="type-title max-w-[48rem]">{!back.added ? "We’ve added your credits" : before === null ? `We’ve added ${back.added} credits` : before === 0 ? `We’ve added ${back.added} credits` : `We’ve added ${back.added} credits, so you now have ${credits}`}.</h2>
        <p className="type-bl">You’ll find the payment on your Shopify bill.</p>
        <div className="flex flex-wrap gap-2 pt-1"><SpendButton size="lg" asChild><Link href="/campaigns">Start a brief</Link></SpendButton><Button size="lg" variant="secondary" onClick={onDone}>Back to Credits</Button></div>
      </Pane>
    );
  }
  const { icon, title, text, again } = NOT_ADDED[back.why];
  return (
    <Pane role="status" className="min-h-[24rem] items-start justify-center gap-5 px-6 md:px-12 md:py-12">
      <span className="flex size-15 items-center justify-center rounded-[1.125rem] bg-white"><Icon name={icon} size={28} /></span>
      <div className="flex flex-col gap-2"><h2 className="type-title max-w-[48rem]">{title}</h2><p className="type-bl max-w-[38rem] text-slate">{text}{has}</p></div>
      <div className="flex flex-wrap gap-2 pt-1"><Button size="lg" onClick={onDone}>{again ? "Try again" : "Back to Credits"}</Button>{["review", "signed_out", "unverified"].includes(back.why) ? <Button size="lg" variant="secondary" asChild><a href={WRITE_TO_US}><Icon name="mail" size={20} />Write to us</a></Button> : <Button size="lg" variant="secondary" asChild><Link href="/dashboard">Go to Home</Link></Button>}</div>
    </Pane>
  );
}
