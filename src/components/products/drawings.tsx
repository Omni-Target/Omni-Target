import type { CheckLook, CheckWords } from "@/lib/readiness-words";
import { Icon, type IconName } from "@/components/ui/icon";
import { money } from "@/lib/currency";
import type { ProductMoney } from "@/lib/product-check";
import { cn } from "@/lib/utils";
import { dotsOf, type FirstBuyers } from "./product-view";

/** The drawings on a product's page (Claude Design, file 03 G02 to G06): people as dots, a sale as a bar, the shop as nine checks. */

export const Key = ({ className, square, children }: { className: string; square?: boolean; children: React.ReactNode }) => (
  <li className="flex items-center gap-2 type-bm"><span aria-hidden="true" className={cn("size-2.5 shrink-0", square ? "rounded-[3px]" : "rounded-full", className)} />{children}</li>
);

/** Everybody's first order, one dot each: those who came back, those who have not yet, and those who began with something else. */
export function BuyerField({ buyers, label, columns }: { buyers: FirstBuyers; label: string; /** For a narrow place: how many dots stand beside each other. */ columns?: number }) {
  if (columns) return <div role="img" aria-label={label}><Dots buyers={buyers} columns={columns} className="" /></div>;
  return <div role="img" aria-label={label}><Dots buyers={buyers} columns={44} className="sm:hidden" /><Dots buyers={buyers} columns={100} className="hidden sm:block" /></div>;
}
function Dots({ buyers, columns: most, className }: { buyers: FirstBuyers; columns: number; className: string }) {
  const { dots, columns } = dotsOf(buyers, most), step = 9, rows = Math.ceil(dots.all / columns);
  const line = (from: number, to: number) => {
    let d = "";
    for (let row = Math.floor(from / columns); row * columns < to; row++) {
      const start = Math.max(from, row * columns), end = Math.min(to, (row + 1) * columns);
      if (end > start) d += `M${(start - row * columns) * step + 4.5} ${row * step + 4.5}h${((end - start - 1) * step + 0.01).toFixed(2)}`;
    }
    return d;
  };
  const part = (from: number, to: number, colour: string) => (to > from ? <path d={line(from, to)} className={colour} strokeWidth="6.5" strokeLinecap="round" strokeDasharray={`0 ${step}`} /> : null);
  return (
    <svg viewBox={`0 0 ${columns * step} ${rows * step}`} fill="none" aria-hidden="true" className={cn("w-full", className)} style={{ maxWidth: columns < most ? columns * 26 : undefined }}>
      {part(0, dots.back, "stroke-lagoon-800")}{part(dots.back, dots.first, "stroke-lagoon-400")}{part(dots.first, dots.all, "stroke-rest")}
    </svg>
  );
}

interface Segment { name: string; amount: number; colour: string; light?: boolean; shown?: string }
/** Where the money of one sale goes, and what stays. With a cost missing, the last part is what stays at most; at a loss, it is what is lost. */
export function partsOfSale(sale: ProductMoney): { all: Segment[]; last: Segment | null; total: number } {
  const { currency } = sale, spent: Segment[] = ([["Product cost", sale.product, "bg-[#D8D7DE]"], ["Delivery", sale.delivery, "bg-[#C3C2CC]"], ["Payment fees", sale.fees, "bg-[#A9A8B5]"], ["Discounts, refunds and tax", sale.given_back, "bg-[#BDB9C9]"]] as const)
    .filter(([name, amount]) => amount !== null && (amount > 0 || name !== "Discounts, refunds and tax")).map(([name, amount, colour]) => ({ name, amount: amount!, colour }));
  const last: Segment | null = sale.kept !== null
    ? sale.kept > 0 ? { name: "What you’d keep", amount: sale.kept, colour: sale.loses ? "bg-caution-mark" : "bg-lagoon-600", light: !sale.loses }
      : { name: "What you’d lose", amount: Math.abs(sale.kept), colour: "bg-caution-mark" }
    : sale.at_most !== null && sale.at_most > 0 ? { name: "Yours at most", amount: sale.at_most, colour: "bg-lagoon-200", shown: `under ${money(sale.at_most, currency)}` } : null;
  const all = [...spent, ...(last ? [last] : [])];
  return { all, last, total: all.reduce((sum, part) => sum + part.amount, 0) || 1 };
}
/** What a buyer pays, cut into where it goes. */
export function SaleBar({ sale }: { sale: ProductMoney }) {
  const { all, last, total } = partsOfSale(sale), { currency } = sale;
  const words = (part: Segment) => part.shown ?? money(part.amount, currency);
  return (
    <div className="flex flex-col gap-3">
      <div role="img" aria-label={all.map((part) => `${part.name} ${words(part)}`).join(", ")} className="flex h-15 gap-[3px] overflow-hidden rounded-xl md:h-18 @wide/page:h-24">
        {all.filter((part) => part.amount > 0).map((part) => (
          <span key={part.name} style={{ flexGrow: Math.max(part.amount, total * 0.03) }} className={cn("flex basis-0 items-center justify-center overflow-hidden", part.colour)}>
            {part.amount / total > 0.13 && <span className={cn("whitespace-nowrap type-fm tabular-nums max-sm:text-base @wide/page:text-[1.625rem]", part.light && "text-white", part.amount / total <= 0.2 && "max-md:hidden")}>{words(part)}</span>}
          </span>
        ))}
      </div>
      <ul className="grid grid-cols-2 gap-x-5 gap-y-2.5 md:flex md:flex-wrap md:justify-between">
        {all.map((part) => (
          <li key={part.name} className="flex flex-col gap-0.5"><span className={cn("flex items-center gap-2", part === last ? "type-tm" : "type-bm text-slate")}><span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", part.colour)} />{part.name}</span><span className={cn("pl-4.5 tabular-nums", part === last ? "type-tl" : "type-bl")}>{words(part)}</span></li>
        ))}
      </ul>
    </div>
  );
}

const MARK: Record<CheckLook, { icon: IconName | null; box: string; text: string; said: string }> = {
  pass: { icon: "check", box: "rounded-full bg-pass-soft text-pass", text: "text-slate", said: "Fine" },
  attention: { icon: "caution", box: "rounded-lg bg-caution-soft text-caution", text: "text-caution", said: "Needs a look" },
  fail: { icon: "x", box: "rounded-full bg-stop-soft text-stop", text: "text-stop", said: "Stops the ad" },
  unknown: { icon: null, box: "rounded-full border border-dashed border-steel", text: "text-slate", said: "Not known" },
};
/** The same checks as a row of marks, for a narrow place. What is open is said in words beside it. */
export function CheckMarks({ checks }: { checks: CheckWords[] }) {
  const passed = checks.filter((check) => check.look === "pass").length;
  return (
    <div role="img" aria-label={`${passed} of ${checks.length} checks look fine`} className="flex flex-wrap gap-1.5">
      {checks.map((check) => <span key={check.key} className={cn("flex size-6.5 items-center justify-center", MARK[check.look].box)}>{MARK[check.look].icon && <Icon name={MARK[check.look].icon!} size={14} />}</span>)}
    </div>
  );
}

export function Checks({ checks, className }: { checks: CheckWords[]; className?: string }) {
  return (
    <ul className={cn("grid gap-x-6 sm:grid-cols-2 @4xl/page:grid-cols-3 @wide/page:gap-x-10", className)}>
      {checks.map((check) => {
        const mark = MARK[check.look];
        return (
          <li key={check.key} className="flex items-start gap-3 border-b border-hair py-3 @wide/page:py-4">
            <span className={cn("flex size-6.5 shrink-0 items-center justify-center", mark.box)}>{mark.icon && <Icon name={mark.icon} size={15} />}<span className="sr-only">{mark.said}: </span></span>
            <span className="flex min-w-0 flex-1 flex-col"><span className="type-tm @wide/page:text-[0.9375rem]">{check.title}</span><span className={cn("type-bs @wide/page:text-sm", mark.text)}>{check.text}</span></span>
          </li>
        );
      })}
    </ul>
  );
}
