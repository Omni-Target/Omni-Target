"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";

/**
 * A word, explained where it stands. Opens with the pointer, the keyboard or a tap, closes with Escape, and never holds something a
 * merchant needs to decide. The words are the approved ones (Claude Design, file 00).
 */
export const TIPS = {
  first: ["First orders", "This is the first time we see someone buy from you. We count each person once, over all the orders we can read."],
  buyers: ["Who buys it first", "We count the people whose very first order had this product. If they order again within 60 days, we say they came back."],
  gateway: ["Gateway Product", "It turns up more in first orders than in later ones, so it tends to bring new people in. We only say so from 3 first orders, when it’s in at least 5% of them all."],
  roles: ["Four groups", "A Gateway Product brings new people in, and a Repeat Favorite brings them back. Some do both. Insufficient Data just means there aren’t enough orders to tell yet."],
  few: ["Insufficient Data", "There aren’t enough orders yet to say who this product is for. It doesn’t mean anything is wrong with it."],
  both: ["New and returning customers", "New and returning customers both buy it, and neither group stands out."],
  repeat: ["Repeat Favorite", "It turns up more in later orders than in first ones, so it tends to bring people back."],
  average: ["Average order", "This is what one order is worth, based on the last 30 days. If you had no orders in that time, we use the most recent ones we can read."],
  returning: ["Returning buyers", "These are buyers who’ve ordered more than once. We can’t always recognise people who check out as guests, so a few may be missing."],
  left: ["What you’d keep", "This is what you keep from a sale after product cost, delivery and fees. If your orders show discounts, refunds or taxes, we take those off too. Your ads are paid from what’s left."],
  afterCost: ["After product cost", "This is the price less what the product costs you. Open a product to see what’s left after delivery and fees too."],
  inShopify: ["What Shopify shows", "Here we look at its stock, picture, description and price. Open a product to see all nine checks."],
  shop: ["Our shop checks", "We look at the page, stock, delivery, pictures, description, price, refunds and tracking, and at whether a sale leaves you money."],
  meta: ["Our check, not Meta’s", "We compare the product with the Meta rules we know for your country. Meta still reviews every ad itself."],
  queue: ["How we choose", "We start with the products that bring in the most new people. We only recommend one when the answer to all three questions is yes."],
  steps: ["What the writer uses", "We use your answers, your Shopify page and your orders. Dashed words are our suggestions, so tap one to change it."],
  audience: ["Who sees it", "This is a starting point for Meta. We only name a place when enough of your orders point to it."],
  interests: ["Interests", "These are topics that fit the product. Meta may still show the ad to other people."],
  test: ["Test", "It’s a small amount to learn from before you spend more. You can set the most we may suggest in Settings."],
  openings: ["Openings", "These are ways to start a video. Film them all, and see which one keeps people watching."],
  versions: ["Versions", "Each time you write this ad again, we keep the older one too. You get three more versions for free."],
  state: ["Draft or finished", "You can still change a draft. Finished just means you’re happy with it. We don’t send anything to Meta either way."],
  credit: ["One credit, one brief", "We only use a credit once your brief is saved. Reading, copying, the PDF and Meta checks are free."],
  fees: ["Payment fees", "This is what your payment provider keeps from each sale, usually a share of the amount plus a fixed part."],
  fulfil: ["Fulfilment", "This covers picking, packing and the box. If you don’t know it, just leave it empty."],
  landed: ["Landed costs", "This covers freight and duties that aren’t in your Shopify cost yet, as a share of that cost."],
  selling: ["Other selling fees", "This could be a fee for using a payment provider outside Shopify, for example."],
} as const satisfies Record<string, readonly [string, string]>;

export type TipName = keyof typeof TIPS;

export function HelpTip({ term, side = "bottom", on = "light", className }: { term: TipName; side?: "top" | "bottom"; on?: "light" | "dark"; className?: string }) {
  const [title, text] = TIPS[term];
  const id = React.useId();
  const [open, setOpen] = React.useState(false);
  const [shift, setShift] = React.useState(0);
  const root = React.useRef<HTMLSpanElement>(null);

  React.useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") { event.stopPropagation(); setOpen(false); } };
    const away = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("keydown", close, true);
    document.addEventListener("pointerdown", away);
    return () => { document.removeEventListener("keydown", close, true); document.removeEventListener("pointerdown", away); };
  }, [open]);

  // The card stands under the mark's left edge and moves aside when the screen ends there.
  const show = () => {
    const mark = root.current?.getBoundingClientRect();
    const screen = document.documentElement.clientWidth, width = Math.min(268, screen - 24);
    if (mark) setShift(Math.max(12, Math.min(screen - 12 - width, mark.left - 10)) - (mark.left - 10));
    setOpen(true);
  };

  return (
    <span ref={root} className={cn("relative -my-1 inline-flex size-7 shrink-0 align-middle", className)} onPointerEnter={(e) => e.pointerType === "mouse" && show()} onPointerLeave={(e) => e.pointerType === "mouse" && setOpen(false)}>
      <button type="button" aria-label={`What does this mean: ${title}`} aria-describedby={id} onFocus={show} onBlur={() => setOpen(false)} onClick={show}
        className={cn("relative flex size-7 cursor-help items-center justify-center rounded-full transition-colors after:absolute after:-inset-2", on === "dark" ? "text-white hover:bg-white/15" : "text-lagoon-600 hover:bg-lagoon-100")}>
        <Icon name="info" size={17} />
      </button>
      <span role="tooltip" id={id} style={{ left: -10 + shift }}
        className={cn("absolute z-60 flex w-[16.75rem] max-w-[calc(100vw-1.5rem)] flex-col gap-0.5 rounded-xl bg-lagoon-800 px-4 pb-3.5 pt-3 text-left whitespace-normal shadow-help",
          // Closed, it takes no room at all: beside the edge of a small screen it would let the page scroll sideways.
          side === "top" ? "bottom-full mb-2" : "top-full mt-2", open ? "arrive" : "hidden")}>
        <span aria-hidden="true" style={{ left: 18 - shift }} className={cn("absolute size-3 rotate-45 rounded-[2px] bg-lagoon-800", side === "top" ? "-bottom-[5px]" : "-top-[5px]")} />
        <span className="type-ls text-white">{title}</span>
        <span className="type-bs text-lagoon-100">{text}</span>
      </span>
    </span>
  );
}
