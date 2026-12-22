"use client";

import { Drawer } from "@/components/ui/drawer";
import type { ReviewFile } from "@/modules/g2-review/contract";
import { areaName } from "./label-form";

/** The approved instructions and reference lists, word for word as the review file carries them. */
export function Reference({ file, open, onOpenChange }: { file: ReviewFile; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { reference: r, instructions } = file;
  return (
    <Drawer open={open} onOpenChange={onOpenChange} title="Instructions" description="From your review file" width="max-w-xl">
      <div tabIndex={0} role="region" aria-label="Instructions and reference lists" className="outline-none">
      <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-foreground marker:text-muted-foreground">
        {instructions.map((line, i) => <li key={i}>{line}</li>)}
      </ol>
      <p className="mt-4 rounded-md bg-surface-subtle px-3.5 py-3 text-sm text-muted-foreground">This page fills in reviewer, completed and completed_at for you when you finish. Skip the instruction to attest with a signing key: reviews are no longer signed.</p>
      <h3 className="mt-8 text-sm font-semibold">Questions V1 can ask a shop owner</h3>
      <ul className="mt-3 space-y-3 text-sm leading-relaxed">
        {r.questions.map((q) => <li key={q.id}>{q.text}<span className="block text-xs text-muted-foreground">{q.id}</span></li>)}
      </ul>
      <h3 className="mt-8 text-sm font-semibold">Areas the ruleset lists</h3>
      <ul className="mt-3 grid gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
        {r.areas.map((a) => <li key={a.id}>{areaName(a.id)}<span className="block text-xs text-muted-foreground">{a.class.replaceAll("_", " ")}</span></li>)}
      </ul>
      <p className="mt-8 text-xs text-muted-foreground">Meta ruleset version {file.ruleset.version}, run {file.run_id}</p>
      </div>
    </Drawer>
  );
}
