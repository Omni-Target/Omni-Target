"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Icon, type IconName } from "@/components/ui/icon";
import { linkClass, Pane } from "@/components/ui/page-parts";
import { questionIsAsked, toggleOption, type MetaAnswer, type MetaEligibility, type MetaQuestion, type MetaRuleLink } from "@/lib/meta-eligibility";
import { cn } from "@/lib/utils";

/** What a check against Meta's rules found, part by part (Claude Design, file 04 R03 to R20): conditions, questions, answers, rules. */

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
      <Lines title="What Meta asks for" lines={check.required} icon="key" />
      <Lines title="Conditions" lines={check.conditions} icon="users" />
      <Lines title="Check these yourself before you use the brief" lines={check.unchecked.map((rule) => rule.text)} icon="eye" />
      <Lines title="Your photo or video, which we don’t check" lines={check.pictures} icon="image" />
    </div>
  );
}

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value));

/** The questions only the merchant can answer. A follow-up shows once the answer before it makes it matter. */
export function Questions({ check, busy, onAnswer }: { check: MetaEligibility; busy: boolean; onAnswer: (answers: Array<{ question: MetaQuestion; values: string[] }>) => void }) {
  const [chosen, setChosen] = React.useState<Record<string, string[]>>(() => Object.fromEntries(check.questions.map((q) => [q.question_id, q.current])));
  const of = (question: MetaQuestion) => chosen[question.question_id] ?? [];
  const asked = check.questions.filter((question) => questionIsAsked(question, chosen)), changed = asked.filter((question) => !same(of(question), question.current));
  const open = asked.some((question) => !of(question).length), unsure = asked.some((question) => of(question).includes("unsure"));
  if (!asked.length) return null;
  return (
    <form className="flex flex-col gap-6" onSubmit={(event) => { event.preventDefault(); if (!open && changed.length && !busy) onAnswer(changed.map((question) => ({ question, values: of(question) }))); }}>
      {asked.map((question) => <Question key={question.question_id} question={question} chosen={of(question)} onChoose={(value) => setChosen((now) => ({ ...now, [question.question_id]: toggleOption(question.kind, now[question.question_id] ?? [], value) }))} />)}
      {unsure && <div className="flex gap-3 rounded-2xl bg-caution-soft px-4 py-3.5"><Icon name="caution" size={20} className="mt-0.5 text-caution" /><p className="flex-1 type-bm">We need a definite answer before we can write this brief. We’ll still save this one, and you can change it later.</p></div>}
      <div className="flex flex-col items-start gap-3">
        <Button type="submit" size="lg" isLoading={busy} disabled={open || !changed.length}>Save answer and check again</Button>
        <p className="max-w-[34rem] type-bm text-slate">We’ll keep a record of who answered and when. Your answer lasts 12 months, or until the product changes.</p>
      </div>
    </form>
  );
}

const ALONE = new Set(["none", "unsure"]);
function Question({ question, chosen, onChoose }: { question: MetaQuestion; chosen: readonly string[]; onChoose: (value: string) => void }) {
  const id = React.useId(), many = question.kind === "multi_select", firstAlone = question.options.findIndex((option) => ALONE.has(option.value));
  return (
    <fieldset aria-describedby={question.note ? `${id}-note ${id}-hint` : `${id}-hint`} className="min-w-0">
      <legend className="pb-1 type-tl">{question.text}</legend>
      {question.note && <p id={`${id}-note`} className="pb-1 type-bm text-caution">{question.note}</p>}
      <p id={`${id}-hint`} className="pb-2 type-bm text-slate">{many ? "Choose all that apply." : "Choose one."}</p>
      {question.options.map((option, i) => {
        const on = chosen.includes(option.value);
        return (
          <React.Fragment key={option.value}>
            {many && i > 0 && i === firstAlone && <hr className="my-1.5 border-0 border-t border-hair" />}
            <label className={cn("-mx-2.5 flex cursor-pointer items-start gap-3 rounded-xl px-2.5 py-[9px] transition-colors", on ? "bg-orange-50" : "hover:bg-mist")}>
              <input type={many ? "checkbox" : "radio"} name={id} checked={on} onChange={() => onChoose(option.value)} className="size-6 shrink-0 cursor-pointer accent-ink" />
              <span className="type-bl">{option.label}</span>
            </label>
          </React.Fragment>
        );
      })}
      {question.why.length > 0 && (
        <p className="pt-2 type-bm text-slate">We ask because Meta has rules on {question.why.map((rule, i) => (
          <React.Fragment key={`${rule.url}${rule.subject}`}>{i > 0 && (i === question.why.length - 1 ? " and " : ", ")}<a href={rule.url} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-[3px] hover:decoration-2">{rule.subject}<span className="sr-only"> (opens in a new tab)</span></a></React.Fragment>
        ))}.</p>
      )}
    </fieldset>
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
