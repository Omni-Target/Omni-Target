"use client";

import * as React from "react";
import { CheckCircle2, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { Assignment, LabelStatus, ReviewFile } from "@/modules/g2-review/contract";
import type { Review } from "./use-review";

export const when = (iso: string) => new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

/** What is left, or the one deliberate step that ends the review. */
export function FinishDialog({ open, onOpenChange, assignment, file, statuses, flags, onSelect, onFinish, busy, problem }: {
  open: boolean; onOpenChange: (open: boolean) => void; assignment: Assignment; file: ReviewFile; statuses: ReadonlyMap<string, LabelStatus>; flags: readonly string[];
  onSelect: (id: string) => void; onFinish: () => void; busy: boolean; problem: string | null;
}) {
  const [sure, setSure] = React.useState(false);
  const numbered = file.items.map((item, i) => ({ id: item.review_id, title: item.product.title, number: i + 1 }));
  const left = numbered.filter((p) => statuses.get(p.id) !== "reviewed");
  const flagged = numbered.filter((p) => flags.includes(p.id) && statuses.get(p.id) === "reviewed");
  const links = (products: typeof numbered) => (
    <ul className="mt-2 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
      {products.map((p) => <li key={p.id}><button type="button" onClick={() => onSelect(p.id)} aria-label={`Product ${p.number}, ${p.title}`} className="min-w-10 rounded-sm border border-border px-2 py-1 text-sm tabular-nums hover:border-brand-600 hover:text-brand-700">{p.number}</button></li>)}
    </ul>
  );
  const close = (next: boolean) => {
    setSure(false);
    onOpenChange(next);
  };
  return (
    <Dialog open={open} onOpenChange={close} size="lg" title={left.length > 0 ? `${left.length} ${left.length === 1 ? "product still needs" : "products still need"} an answer` : "Finish your review"}
      description={left.length > 0 ? "You can finish once every product is reviewed. Choose one to go to it." : `All ${numbered.length} products are reviewed.`}
      footer={left.length > 0 ? <Button variant="secondary" onClick={() => close(false)}>Keep reviewing</Button> : (
        <><Button variant="ghost" onClick={() => close(false)}>Keep reviewing</Button><Button disabled={!sure} isLoading={busy} onClick={onFinish}>Finish review</Button></>
      )}>
      {left.length > 0 ? links(left) : (
        <div className="space-y-4 text-sm leading-relaxed text-muted-foreground">
          {flagged.length > 0 && <div><p className="font-medium text-foreground">{flagged.length} {flagged.length === 1 ? "is" : "are"} still flagged to come back to</p>{links(flagged)}</div>}
          <p>Finishing locks your answers and writes the time and your name into the file, as <span className="font-medium text-foreground">{assignment.reviewer}</span>{assignment.reviewer !== assignment.userId && ". That is what the approved ruleset calls you, and the signing step needs exactly that"}. You then download the file and hand it over yourself. Nothing is sent from here.</p>
          <label className="flex cursor-pointer gap-3 text-foreground"><input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-1 size-4 shrink-0 accent-brand-600" />
            <span>I am {assignment.userId}. I labelled every product myself, on the facts shown, and have not seen the engine’s results or the other reviewer’s answers.</span></label>
          {problem && <p role="alert" className="font-medium text-danger-700">{problem}</p>}
        </div>
      )}
    </Dialog>
  );
}

/** The review as finished: the file to hand over, every finished version, and how to correct one. */
export function Finished({ review, assignment }: { review: Review; assignment: Assignment }) {
  const [ask, setAsk] = React.useState<"reopen" | "remove" | null>(null);
  const { versions, record } = review;
  const latest = versions.find((v) => v.version === record?.finishedVersion);
  if (!record || !latest) return null;
  const downloaded = (record.downloadedVersion ?? 0) >= latest.version;
  return (
    <main className="mx-auto w-full max-w-2xl px-5 py-12 sm:px-8 sm:py-16">
      <CheckCircle2 className="size-8 text-success-600" aria-hidden />
      <h1 className="mt-4 text-balance text-2xl font-semibold tracking-[-0.015em]">Your review is finished</h1>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-muted-foreground">{review.totals.reviewed} products reviewed by {assignment.userId}, {when(latest.completed_at)}. Your answers are locked.</p>
      <div className="mt-6 flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button size="lg" onClick={() => void review.downloadVersion(latest)}><Download className="size-4" aria-hidden />Download review-{assignment.role}.json</Button>
        <p role="status" className={downloaded ? "text-sm text-muted-foreground" : "text-sm font-medium text-warning-700"}>{downloaded ? "Downloaded" : "Not downloaded yet"}</p>
      </div>
      {review.problem && <p role="alert" className="mt-3 text-sm font-medium text-danger-700">{review.problem}</p>}

      <h2 className="mt-10 text-base font-semibold">What to do next</h2>
      <ol className="mt-3 max-w-[65ch] list-decimal space-y-2 pl-5 text-[0.9375rem] leading-relaxed text-muted-foreground">
        <li>Hand the file to the operator privately. It replaces the blank file of the same name in the private run folder.</li>
        <li>Attest it with your own signing key before you see anything else. This page did not check who you are, and that signature does. The operator can check the file against the SHA-256 below.</li>
        <li>Say nothing about any product to the other reviewer until both reviews are attested.</li>
      </ol>

      <h2 className="mt-10 text-base font-semibold">Finished versions</h2>
      <ul className="mt-3 divide-y divide-border-subtle border-y border-border-subtle">
        {[...versions].reverse().map((v) => (
          <li key={v.version} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2 py-3">
            <div className="min-w-0"><p className="text-sm font-medium">Version {v.version}, {when(v.completed_at)}</p><p className="mt-0.5 break-all text-xs text-muted-foreground">SHA-256 {v.sha256}</p></div>
            {v.version !== latest.version && <Button variant="secondary" size="sm" onClick={() => void review.downloadVersion(v)}>Download version {v.version}</Button>}
          </li>
        ))}
      </ul>

      <div className="mt-8 flex flex-wrap gap-3">
        <Button variant="secondary" onClick={() => setAsk("reopen")}>Reopen to correct an answer</Button>
        <Button variant="danger-soft" disabled={!downloaded} onClick={() => setAsk("remove")}>Remove from this browser</Button>
      </div>
      {!downloaded && <p className="mt-2 text-sm text-muted-foreground">Download the file before removing it from this browser.</p>}

      <ConfirmDialog open={ask === "reopen"} onOpenChange={() => setAsk(null)} title="Reopen your review?" confirmLabel="Reopen" onConfirm={() => {
        setAsk(null);
        void review.reopen();
      }}>
        <p className="text-sm leading-relaxed text-muted-foreground">Version {latest.version} stays as it is, with its time. When you finish again, your corrected review becomes version {Math.max(...versions.map((v) => v.version)) + 1}. If you have already attested, stop and tell the operator first: an attestation covers one exact file.</p>
      </ConfirmDialog>
      <ConfirmDialog open={ask === "remove"} onOpenChange={() => setAsk(null)} title="Remove your review from this browser?" confirmLabel="Remove" destructive onConfirm={() => {
        setAsk(null);
        void review.remove();
      }}>
        <p className="text-sm leading-relaxed text-muted-foreground">This deletes the products, your answers and every finished version from this browser. It can’t be undone. Keep the file you downloaded until the operator confirms it.</p>
      </ConfirmDialog>
    </main>
  );
}
