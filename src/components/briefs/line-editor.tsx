"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { MAX_EDITED_TEXT } from "@/lib/photo-review";
import { cn } from "@/lib/utils";
import { type LinePart, WORDS } from "./ad-card";

/** What became of a change: saved, or the reasons it was not. `confirm`: the points about Meta's rules have to be looked at again. */
export type LineResult = { ok: true } | { ok: false; messages: string[]; confirm?: boolean };

export interface EditableLineProps {
  part: LinePart;
  /** What the line is called, for those who cannot see where it stands: "the headline". */
  name: string;
  value: string;
  /** The merchant's points about Meta's rules, when they confirmed them for the words as they are. */
  points?: readonly string[];
  disabled?: boolean;
  /** Words that could not be saved before: the editor opens with them. */
  draft?: { text: string; messages: string[] };
  onDraftDone?: () => void;
  onSave: (text: string, confirmed: boolean) => Promise<LineResult>;
  /** Under the words, while they are not being changed. */
  mark?: React.ReactNode;
  className?: string;
}

/** One line of the ad that the merchant can put in their own words, where it stands (Claude Design, file 01 D12). The others stay as they are. */
export function EditableLine({ part, name, value, points = [], disabled, draft, onDraftDone, onSave, mark, className }: EditableLineProps) {
  const [open, setOpen] = React.useState(false), button = React.useRef<HTMLButtonElement>(null), back = React.useRef(false);
  React.useEffect(() => { if (!open && back.current) { back.current = false; button.current?.focus(); } }, [open]);
  const close = () => { back.current = true; setOpen(false); onDraftDone?.(); };
  if (open || draft) return <Editor part={part} name={name} value={value} points={points} first={draft} onSave={onSave} onClose={close} />;
  return (
    <button ref={button} type="button" disabled={disabled} onClick={() => setOpen(true)} className={cn("group/line relative block w-full rounded-lg px-2 py-1 pr-8 text-left transition-colors enabled:hover:bg-orange-50", WORDS[part], part === "detail" && "py-0.5", className)}>
      {value}{mark}<span className="sr-only">{/[.!?]$/.test(value) ? " " : ". "}Change {name}</span>
      {!disabled && <Icon name="pencil" size={15} className="absolute right-2 top-2 text-slate opacity-0 transition-opacity group-hover/line:opacity-100 group-focus-visible/line:opacity-100 [@media(hover:none)]:opacity-60" />}
    </button>
  );
}

function Editor({ part, name, value, points, first, onSave, onClose }: Pick<EditableLineProps, "part" | "name" | "value" | "onSave"> & { points: readonly string[]; first?: { text: string; messages: string[] }; onClose: () => void }) {
  const id = React.useId(), area = React.useRef<HTMLTextAreaElement>(null), [text, setText] = React.useState(first?.text ?? value), [busy, setBusy] = React.useState(false);
  const [messages, setMessages] = React.useState<readonly string[]>(first?.messages ?? []), [confirm, setConfirm] = React.useState(points.length > 0), [looked, setLooked] = React.useState(false);
  // As high as its words, so that nothing of the line is out of sight.
  React.useLayoutEffect(() => { const box = area.current; if (box) { box.style.height = "auto"; box.style.height = `${box.scrollHeight + 2}px`; } }, [text]);
  React.useEffect(() => { const box = area.current; box?.focus(); box?.setSelectionRange(box.value.length, box.value.length); }, []);
  const same = text.trim() === value.trim(), save = async () => {
    if (busy || same || (confirm && !looked)) return;
    setBusy(true);
    const result = await onSave(text, looked);
    if (result.ok) { onClose(); return; }
    setBusy(false); setMessages(result.messages); if (result.confirm) setConfirm(true);
  };
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-orange-50 p-2" onKeyDown={(event) => { if (event.key === "Escape") { event.stopPropagation(); if (!busy) onClose(); } else if (event.key === "Enter" && (part !== "text" || event.metaKey || event.ctrlKey) && event.target === area.current) { event.preventDefault(); void save(); } }}>
      <label htmlFor={id} className="sr-only">Your words for {name}</label>
      <textarea ref={area} id={id} value={text} rows={1} maxLength={MAX_EDITED_TEXT * (value.length > MAX_EDITED_TEXT ? 3 : 1)} disabled={busy} aria-invalid={messages.length > 0 || undefined} aria-describedby={messages.length ? `${id}-wrong` : undefined} onChange={(event) => setText(event.target.value)}
        className={cn("w-full resize-none overflow-hidden rounded-lg border bg-white px-2.5 py-1.5 outline-none focus-visible:border-focus focus-visible:shadow-focus", messages.length ? "border-stop" : "border-line", WORDS[part], "text-ink")} />
      {messages.length > 0 && <div id={`${id}-wrong`} role="alert" className="flex flex-col gap-1">{messages.map((message) => <p key={message} className="flex gap-2 type-bs text-stop"><Icon name="caution" size={16} className="mt-px shrink-0" />{message}</p>)}</div>}
      {confirm && points.length > 0 && <label className="flex cursor-pointer gap-2.5 rounded-lg bg-caution-soft px-3 py-2.5 type-bs"><input type="checkbox" checked={looked} disabled={busy} onChange={(event) => setLooked(event.target.checked)} className="mt-0.5 size-4.5 shrink-0 accent-ink" /><span>My new words keep to this too: {points.join(" ")}</span></label>}
      <div className="flex items-center gap-1.5"><Button size="sm" isLoading={busy} disabled={same || (confirm && !looked)} onClick={() => void save()}>Save</Button><Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>Cancel</Button></div>
    </div>
  );
}
