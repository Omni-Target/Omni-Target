"use client";

import * as React from "react";
import { Check, Circle, CircleDashed, Flag } from "lucide-react";
import type { LabelStatus, ReviewFile } from "@/modules/g2-review/contract";
import { cn } from "@/lib/utils";
import type { Totals } from "./use-review";

export const STATUS_TEXT: Record<LabelStatus, string> = { todo: "Not started", started: "Not complete", reviewed: "Reviewed" };
const FILTERS = [["all", "All"], ["open", "To do"], ["reviewed", "Reviewed"], ["flagged", "Flagged"]] as const;
type Filter = (typeof FILTERS)[number][0];

function StatusIcon({ status }: { status: LabelStatus }) {
  if (status === "reviewed") return <Check className="size-4 text-success-700" aria-hidden />;
  if (status === "started") return <CircleDashed className="size-4 text-warning-700" aria-hidden />;
  return <Circle className="size-4 text-border-strong" aria-hidden />;
}

/** Every product in this reviewer's order, with where it stands. One tab stop: the arrow keys move within the list. */
export function ProductList({ file, statuses, flags, totals, current, onSelect }: {
  file: ReviewFile; statuses: ReadonlyMap<string, LabelStatus>; flags: readonly string[]; totals: Totals; current: string; onSelect: (id: string) => void;
}) {
  const [filter, setFilter] = React.useState<Filter>("all");
  const list = React.useRef<HTMLOListElement>(null);
  const counts: Record<Filter, number> = { all: totals.total, open: totals.todo + totals.started, reviewed: totals.reviewed, flagged: totals.flagged };
  const shown = file.items.map((item, i) => ({ id: item.review_id, title: item.product.title, number: i + 1, status: statuses.get(item.review_id) ?? "todo" }))
    .filter(({ id, status }) => filter === "all" || (filter === "flagged" ? flags.includes(id) : filter === "reviewed" ? status === "reviewed" : status !== "reviewed"));
  const tabStop = shown.some((p) => p.id === current) ? current : shown[0]?.id;

  React.useEffect(() => {
    list.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, filter]);

  const onKeyDown = (event: React.KeyboardEvent) => {
    const buttons = [...(list.current?.querySelectorAll("button") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[event.key];
    if (at < 0 || to === undefined || !buttons[to]) return;
    event.preventDefault();
    buttons[to].focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="group" aria-label="Show products" className="grid grid-cols-2 gap-1 border-b border-border-subtle p-3">
        {FILTERS.map(([value, text]) => (
          <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
            className={cn("flex items-center justify-between rounded-sm px-2.5 py-1.5 text-[0.8125rem] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand-500/45",
              filter === value ? "bg-brand-50 font-medium text-brand-700" : "text-muted-foreground hover:bg-surface-muted")}>
            {text}<span className="tabular-nums">{counts[value]}</span>
          </button>
        ))}
      </div>
      {shown.length === 0 && <p className="p-4 text-sm text-muted-foreground">{filter === "flagged" ? "Nothing is flagged." : filter === "open" ? "Every product is reviewed." : "Nothing is reviewed yet."}</p>}
      <ol ref={list} onKeyDown={onKeyDown} aria-label="Products" className="min-h-0 flex-1 overflow-y-auto py-1">
        {shown.map((p) => (
          <li key={p.id}>
            <button type="button" tabIndex={p.id === tabStop ? 0 : -1} aria-current={p.id === current ? "true" : undefined} onClick={() => onSelect(p.id)}
              className={cn("flex w-full items-center gap-2.5 px-3 py-2 text-left text-[0.8125rem] outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60",
                p.id === current ? "bg-brand-50 text-foreground shadow-[inset_3px_0_0_var(--color-brand-600)]" : "text-muted-foreground hover:bg-surface-muted")}>
              <span className="w-7 shrink-0 text-right tabular-nums text-muted-foreground">{p.number}</span>
              <span className="min-w-0 flex-1 truncate">{p.title}</span>
              {flags.includes(p.id) && <><Flag className="size-3.5 shrink-0 fill-warning-400 text-warning-700" aria-hidden /><span className="sr-only">Flagged.</span></>}
              <StatusIcon status={p.status} /><span className="sr-only">{STATUS_TEXT[p.status]}</span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The whole review as one strip, a cell per product, so a gap shows at a glance. The list says the same in words. */
export function ReviewStrip({ file, statuses, flags, current, onSelect }: {
  file: ReviewFile; statuses: ReadonlyMap<string, LabelStatus>; flags: readonly string[]; current: string; onSelect: (id: string) => void;
}) {
  return (
    <div aria-hidden className="flex h-5 cursor-pointer items-end gap-px" onClick={(event) => {
      const id = (event.target as HTMLElement).dataset.id;
      if (id) onSelect(id);
    }}>
      {file.items.map(({ review_id: id }) => {
        const status = statuses.get(id) ?? "todo";
        return (
          <span key={id} data-id={id} className={cn("min-w-0 flex-1 rounded-t-[1px] transition-[height] duration-150 hover:h-5", id === current ? "h-5" : "h-3",
            flags.includes(id) ? "bg-warning-500" : status === "reviewed" ? "bg-brand-600" : status === "started" ? "bg-brand-300" : id === current ? "bg-subtle-foreground" : "bg-border")} />
        );
      })}
    </div>
  );
}
