"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { linkClass, Pane } from "@/components/ui/page-parts";
import type { MetaAnswer, MetaEligibility, MetaRuleLink } from "@/lib/meta-eligibility";
import { cn } from "@/lib/utils";

/** What a check against Meta's rules found, part by part (Claude Design, file 04 R03 to R20): conditions, answers, rules. */

export function RuleLinks({ rules }: { rules: readonly MetaRuleLink[] }) {
  if (!rules.length) return null;
  return (
    <ul className="flex flex-col gap-1 border-t border-hair pt-2">
      {rules.map((rule) => (
        <li key={`${rule.url}${rule.subject}${rule.text ?? ""}`}>
          {rule.text && <p className="pt-2 type-bm text-slate">{rule.text}</p>}
          <a href={rule.url} target="_blank" rel="noreferrer" className={linkClass}><span>Meta’s rules on {rule.subject} (opens in a new tab)</span></a>
        </li>
      ))}
    </ul>
  );
}

function Lines({ title, lines, icon }: { title: string; lines: readonly string[]; icon: IconName }) {
  if (!lines.length) return null;
  return (
    <section className="flex flex-col">
      <h2 className="pb-1 type-tl">{title}</h2>
      <ul>{lines.map((line, i) => <li key={line} className={cn("flex gap-3 py-[11px]", i > 0 && "border-t border-hair")}><Icon name={icon} size={20} className="mt-0.5" /><span className="min-w-0 flex-1 type-bl">{line}</span></li>)}</ul>
    </section>
  );
}

/** What Meta asks for, and what the ad has to keep to. */
export function Conditions({ check }: { check: MetaEligibility }) {
  if (!check.required.length && !check.conditions.length && !check.unchecked.length && !check.pictures.length) return null;
  return (
    <div className="flex flex-col gap-5">
      <Lines title="What Meta asks for" lines={check.required} icon="text" />
      <Lines title="Conditions" lines={check.conditions} icon="shield" />
      <Lines title="Check these yourself before you use the brief" lines={check.unchecked.map((rule) => rule.text)} icon="eye" />
      <Lines title="Your photo or video, which we don’t check" lines={check.pictures} icon="image" />
    </div>
  );
}

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** Answers on record that no question on the page shows. Each can be taken back; the record of it stays. */
export function Answers({ check, busy, onWithdraw }: { check: MetaEligibility; busy: boolean; onWithdraw: (questionId: string) => Promise<unknown> }) {
  const [asking, setAsking] = React.useState<MetaAnswer | null>(null);
  const recorded = check.answers.filter((answer) => !check.questions.some((question) => question.question_id === answer.question_id));
  const close = React.useCallback(() => setAsking(null), []);
  if (!recorded.length) return null;
  return (
    <>
      <ul className="flex flex-col gap-2.5">
        {recorded.map((answer) => (
          <li key={answer.question_id}><Pane as="div" className="gap-2.5 rounded-[1.25rem] px-4.5 py-5 md:px-4.5 md:py-5">
            <p className="type-bs text-slate">Your answer, {dayOf(answer.answered_at)}{answer.counts ? "" : ". It no longer counts."}</p>
            <p className="type-tm">{answer.text}</p>
            <div className="flex items-center justify-between gap-3"><p className="min-w-0 type-tl">{answer.labels.join("; ")}</p><Button variant="secondary" disabled={busy} onClick={() => setAsking(answer)} aria-label={`Withdraw your answer to: ${answer.text}`}>Withdraw</Button></div>
          </Pane></li>
        ))}
      </ul>
      <Dialog open={asking !== null} onOpenChange={close} title="Withdraw this answer?" description="We’ll ask again the next time you check this product. The old answer stays on record, marked as withdrawn."
        footer={<><Button variant="ghost" disabled={busy} onClick={close}>Keep it</Button><Button isLoading={busy} onClick={() => { if (asking) void onWithdraw(asking.question_id).catch(() => undefined).finally(close); }}>Withdraw</Button></>} />
    </>
  );
}
