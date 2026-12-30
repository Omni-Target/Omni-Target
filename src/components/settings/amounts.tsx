"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { HelpTip } from "@/components/ui/help-tip";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page-parts";
import { useToast } from "@/components/ui/toast";
import { getCurrencySymbol } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { changesOf, entriesOf, type Entry, type Field, type StoredInput, type StoredInputs, wrongWith } from "./inputs";
import { useDraft } from "./parts";

/** The fields of one part of Settings: what is typed, what is wrong with it, and saving it. What was typed stays when saving fails. */
export function useAmounts(part: "costs" | "limits", fields: readonly Field[], initial: StoredInputs, done: string) {
  const [stored, setStored] = React.useState<readonly StoredInput[]>(initial.inputs), [entries, put, settle] = useDraft(part, () => entriesOf(fields, initial.inputs));
  const [saving, setSaving] = React.useState(false), [failed, setFailed] = React.useState<string | null>(null), { toast } = useToast(), router = useRouter(), client = useQueryClient();
  const wrong = Object.fromEntries(fields.map((field) => [field.key, wrongWith(field, entries[field.key]!)])), blocked = Object.values(wrong).some(Boolean);
  const save = async () => {
    if (saving || blocked) return;
    const changes = changesOf(fields, entries, stored);
    setSaving(true);
    setFailed(null);
    try {
      const response = await fetch("/api/economics/inputs", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ changes }) });
      if (!response.ok) { setFailed(whyNot(response.status, ((await response.json().catch(() => null)) as { error?: string } | null)?.error)); return; }
      const now = new Date().toISOString(), saved = changes.flatMap((change) => (change.state === "cleared" ? [] : [{ ...change, entered_at: now }]));
      setStored([...stored.filter((input) => !changes.some((change) => change.key === input.key)), ...saved]);
      settle(entriesOf(fields, saved));
      void client.invalidateQueries({ queryKey: ["product-check"] });
      router.refresh();
      toast({ variant: "success", title: done });
    } catch { setFailed("Check your connection and try again."); } finally { setSaving(false); }
  };
  const changed = JSON.stringify(entries) !== JSON.stringify(entriesOf(fields, stored));
  const last = stored.filter((input) => fields.some((field) => field.key === input.key)).map((input) => input.entered_at).sort().at(-1) ?? null;
  return { entries, set: (key: string, entry: Entry) => put({ ...entries, [key]: entry }), wrong, blocked, save, saving, failed, changed, last };
}
export type Amounts = ReturnType<typeof useAmounts>;

function whyNot(status: number, said: string | undefined): string {
  if (status === 429) return "You’ve saved many times in a row. Wait a few minutes and try again.";
  if (status === 409) return "Your shop isn’t connected at the moment. Connect it again in Settings, under Shop.";
  if (said?.includes("currency")) return "We don’t know your shop’s currency yet. Try again once we’ve read your shop.";
  return "The problem is on our side. Try again in a moment.";
}

export function AmountField({ field, amounts, currency, className }: { field: Field; amounts: Amounts; currency: string | null; className?: string }) {
  const id = React.useId(), entry = amounts.entries[field.key]!, wrong = amounts.wrong[field.key], unit = field.kind === "percent" ? "percent" : currency ?? "";
  const under = wrong ?? field.hint;
  return (
    <div className={cn("flex flex-col justify-end gap-1.5", className)}>
      <div className="flex items-center gap-0.5"><label htmlFor={id} className="type-tm">{field.label}<span className="sr-only">, in {unit}</span></label>{field.tip && <HelpTip term={field.tip} className="-my-3" />}</div>
      <div className={cn("flex h-12 items-center gap-1.5 rounded-xl px-3.5 focus-within:border-ink focus-within:shadow-focus", wrong ? "border-2 border-stop" : entry.none ? "border border-steel bg-fog" : entry.text ? "border border-ink bg-white" : "border border-dashed border-steel bg-white")}>
        {field.kind === "money" && currency && <span aria-hidden="true" className="type-bl text-slate">{getCurrencySymbol(currency).trim()}</span>}
        <input id={id} inputMode="decimal" autoComplete="off" placeholder="Not known" value={entry.none ? field.none : entry.text} readOnly={entry.none} disabled={amounts.saving} aria-invalid={wrong ? true : undefined} aria-describedby={under ? `${id}-under` : undefined}
          onChange={(event) => amounts.set(field.key, { text: event.target.value, none: false })} className={cn("h-full min-w-0 flex-1 bg-transparent type-bl outline-none placeholder:text-slate", entry.none && "text-slate")} />
        {field.kind === "percent" && <span aria-hidden="true" className="type-bl text-slate">%</span>}
      </div>
      {(under || field.none) && (
        <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-3">
          {under && <p id={`${id}-under`} role={wrong ? "alert" : undefined} className={cn("flex items-center gap-1.5 type-bs", wrong ? "text-stop" : "text-slate")}>{wrong && <Icon name="caution" size={15} />}{under}</p>}
          {field.none && !wrong && <label className="flex cursor-pointer items-center gap-2 type-bs text-slate max-md:min-h-9"><input type="checkbox" checked={entry.none} disabled={amounts.saving} onChange={(event) => amounts.set(field.key, { text: "", none: event.target.checked })} className="size-[1.125rem] accent-ink" />{field.none}<span className="sr-only">: {field.label}</span></label>}
        </div>
      )}
    </div>
  );
}

/** The one button of the form, and what became of it. */
export function SaveBar({ amounts, label, what, note }: { amounts: Amounts; label: string; what: string; note?: string }) {
  const last = amounts.last ? new Date(amounts.last).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : null;
  return (
    <div className="flex flex-col gap-4 border-t border-hair pt-5">
      {amounts.failed && <Notice tone="stop" icon="caution" role="alert" title={`We couldn’t save your ${what}`}>What you typed is still here. {amounts.failed}</Notice>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
        <Button type="submit" size="lg" isLoading={amounts.saving} disabled={amounts.blocked}>{label}</Button>
        <p className="type-bm text-slate">{amounts.changed ? "You have changes that aren’t saved yet." : last ? `Last saved ${last}.` : note}{!amounts.changed && last && note ? ` ${note}` : ""}</p>
      </div>
    </div>
  );
}
