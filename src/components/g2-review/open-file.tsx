"use client";

import * as React from "react";
import { FileJson } from "lucide-react";
import { Button } from "@/components/ui/button";
import { MAX_FILE_BYTES, type Assignment, type OpenedReview, type OpenResult } from "@/modules/g2-review/contract";
import { cn } from "@/lib/utils";

/** Reads a chosen file in this browser and checks it is the reviewer's own. */
export function FilePicker({ id, label, read, onOpened, compact = false }: {
  id: string; label: string; read: (text: string) => Promise<OpenResult>; onOpened: (opened: OpenedReview) => void | Promise<void>; compact?: boolean;
}) {
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [over, setOver] = React.useState(false);
  const input = React.useRef<HTMLInputElement>(null);

  const open = async (file: File | undefined) => {
    if (!file || busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const result: OpenResult = file.size > MAX_FILE_BYTES ? { ok: false, message: "This file is too large to be a review file." } : await read(await file.text());
      if (result.ok) await onOpened(result.value);
      else setMessage(result.message);
    } catch {
      setMessage("The browser could not read this file. Try again.");
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
    }
  };

  return (
    <div>
      <div onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }} onDragLeave={() => setOver(false)} onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        void open(e.dataTransfer.files[0]);
      }} className={cn(!compact && "flex flex-wrap items-center gap-x-5 gap-y-3 rounded-lg border border-dashed px-5 py-6 transition-colors", !compact && (over ? "border-brand-600 bg-brand-50" : "border-border-strong bg-surface"))}>
        <input ref={input} id={id} type="file" accept=".json,application/json" className="sr-only" aria-describedby={message ? `${id}-problem` : undefined} tabIndex={-1} aria-hidden onChange={(e) => void open(e.target.files?.[0])} />
        {!compact && <FileJson className="size-6 text-brand-600" aria-hidden />}
        <Button type="button" variant={compact ? "secondary" : "primary"} size={compact ? "sm" : "md"} isLoading={busy} aria-describedby={message ? `${id}-problem` : undefined} onClick={() => input.current?.click()}>{label}</Button>
        {!compact && <span className="text-sm text-muted-foreground">or drop it here</span>}
      </div>
      <p id={`${id}-problem`} role="alert" className={cn("text-sm font-medium text-danger-700", message && "mt-3")}>{message}</p>
    </div>
  );
}

const ROLE_NAMES = { rule_owner: "the rule owner", second_reviewer: "the independent second reviewer" } as const;

export const WHERE_KEPT = "Your answers are stored only in this browser, on this computer, until you download them.";

export function OpenFile({ assignment, read, onOpened, problem }: {
  assignment: Assignment; read: (text: string) => Promise<OpenResult>; onOpened: (opened: OpenedReview) => Promise<void>;
  /** Why this browser could not store the review. */
  problem: string | null;
}) {
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-12 sm:px-8 sm:py-20">
      <h1 className="text-balance text-2xl font-semibold tracking-[-0.015em]">Open your review file</h1>
      <p className="mt-3 max-w-[65ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
        This page is for <span className="font-medium text-foreground">{assignment.userId}</span>, {ROLE_NAMES[assignment.role]}. If that isn’t you, close it and open your own link. Nobody checks who you are here: your signature on the finished file does that later.
      </p>
      <p className="mt-3 max-w-[65ch] text-[0.9375rem] leading-relaxed text-muted-foreground">
        You were given one file, <span className="font-medium text-foreground">review-{assignment.role}.json</span>. It holds the 150 products and the instructions. If you started on another computer, open the copy you saved there.
      </p>
      <div className="mt-7"><FilePicker id="review-file" label="Choose the file" read={read} onOpened={onOpened} /></div>
      {problem && <p role="alert" className="mt-3 text-sm font-medium text-danger-700">This browser could not store your review, so it was not opened. {problem}</p>}
      <h2 className="mt-10 text-base font-semibold">Before you start</h2>
      <ul className="mt-3 max-w-[65ch] list-disc space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-muted-foreground marker:text-border-strong">
        <li><span className="font-medium text-foreground">Use your own device, or at least your own browser profile.</span> Your answers are not encrypted here, so anyone who uses the same profile can open and read them.</li>
        <li>{WHERE_KEPT} Nothing you open or write here is sent to Omni Target.</li>
        <li>Clearing this site’s data loses them, and so does closing a private window. Save a copy whenever you stop.</li>
        <li>Review alone. Don’t discuss any product with the other reviewer until both reviews are attested.</li>
      </ul>
    </main>
  );
}
