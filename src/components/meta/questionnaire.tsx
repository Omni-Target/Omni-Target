"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { questionIsAsked, toggleOption, type MetaEligibility, type MetaQuestion } from "@/lib/meta-eligibility";
import { cn } from "@/lib/utils";

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * What only the merchant can say about the product (Phase 6.5, OA-5), one question at a time: which questions there are, whether an answer
 * leads to another one, and what earlier answers still count, all come from the server. The answers are saved together, and the product is
 * checked again straight away. The form is made anew for other questions, so nothing of an earlier product stays in it.
 */
export function Questionnaire({ check, busy, onAnswer }: { check: MetaEligibility; busy: boolean; onAnswer: (answers: Array<{ question: MetaQuestion; values: string[] }>) => void }) {
  return <Form key={check.questions.map((question) => `${question.question_id}:${question.question_version}:${question.fact_fingerprint}:${question.current.join()}:${question.note ?? ""}`).join("|")} check={check} busy={busy} onAnswer={onAnswer} />;
}

function Form({ check, busy, onAnswer }: React.ComponentProps<typeof Questionnaire>) {
  const [chosen, setChosen] = React.useState<Record<string, string[]>>(() => Object.fromEntries(check.questions.map((question) => [question.question_id, question.current])));
  const of = (question: MetaQuestion) => chosen[question.question_id] ?? [];
  const asked = check.questions.filter((question) => questionIsAsked(question, chosen)), changed = asked.filter((question) => !same(of(question), question.current));
  const [step, setStep] = React.useState(() => Math.max(0, asked.findIndex((question) => !question.current.length))), at = Math.min(step, asked.length - 1);
  const legend = React.useRef<HTMLLegendElement>(null), moved = React.useRef(false);
  React.useEffect(() => { if (moved.current) legend.current?.focus({ preventScroll: true }); moved.current = true; }, [at]);
  if (!asked.length) return null;
  const question = asked[at], open = !of(question).length, last = at === asked.length - 1, missing = asked.some((one) => !of(one).length);
  const go = (event: React.FormEvent) => {
    event.preventDefault();
    if (open || busy) return;
    if (!last) setStep(at + 1);
    else if (!missing && changed.length) onAnswer(changed.map((one) => ({ question: one, values: of(one) })));
  };
  return (
    <form className="flex flex-col gap-5 rounded-3xl bg-white p-5 max-md:border max-md:border-hair md:p-7" onSubmit={go} aria-label="Questions about this product">
      <div className="flex items-center gap-4">
        <ol aria-hidden="true" className="flex flex-1 gap-1.5">{asked.map((one, i) => <li key={one.question_id} className={cn("h-1.5 flex-1 rounded-full transition-colors", i < at || (of(one).length > 0 && i !== at) ? "bg-lagoon-600" : i === at ? "bg-orange" : "bg-fog")} />)}</ol>
        <p className="shrink-0 type-bs text-slate">Question {at + 1} of {asked.length}</p>
      </div>
      <Question key={question.question_id} heading={legend} question={question} chosen={of(question)} disabled={busy} onChoose={(value) => setChosen((now) => ({ ...now, [question.question_id]: toggleOption(question.kind, now[question.question_id] ?? [], value) }))} />
      {of(question).includes("unsure") && <p className="flex gap-3 rounded-2xl bg-caution-soft px-4 py-3.5 type-bm"><Icon name="caution" size={20} className="mt-0.5 text-caution" /><span className="flex-1">We can only write the brief with a definite answer. You can save this one and change it later.</span></p>}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" size="lg" isLoading={busy} disabled={open || (last && (missing || !changed.length))}>{!last ? "Next question" : asked.length === 1 ? "Save my answer" : "Save my answers"}</Button>
        {at > 0 && <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={() => setStep(at - 1)}>Back</Button>}
      </div>
      <p className="type-bs text-slate" role="status">{busy ? "Saving, and checking the product again." : "An answer lasts 12 months, or until the product changes."}</p>
    </form>
  );
}

const ALONE = new Set(["none", "unsure"]);
function Question({ question, chosen, disabled, onChoose, heading }: { question: MetaQuestion; chosen: readonly string[]; disabled: boolean; onChoose: (value: string) => void; heading: React.Ref<HTMLLegendElement> }) {
  const id = React.useId(), many = question.kind === "multi_select", short = question.options.length > 3 && question.options.every((option) => option.label.length <= 44);
  return (
    <fieldset disabled={disabled} aria-describedby={question.note ? `${id}-note ${id}-hint` : `${id}-hint`} className="min-w-0">
      <legend ref={heading} tabIndex={-1} className="type-hm outline-none md:text-[1.375rem] md:leading-7">{question.text}</legend>
      {question.note && <p id={`${id}-note`} className="pt-1.5 type-bm text-caution">{question.note}</p>}
      <p id={`${id}-hint`} className="pb-3.5 pt-1 type-bm text-slate">{many ? "Choose all that apply." : "Choose one."}</p>
      <div className={cn("grid gap-2", short && "sm:grid-cols-2")}>
        {question.options.map((option) => {
          const on = chosen.includes(option.value);
          return (
            <label key={option.value} className={cn("flex min-h-13 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 transition-colors has-focus-visible:border-steel has-focus-visible:shadow-focus", on ? "border-orange bg-orange-50" : "border-line hover:border-steel", ALONE.has(option.value) && !on && "border-dashed")}>
              <input type={many ? "checkbox" : "radio"} name={id} checked={on} onChange={() => onChoose(option.value)} className="sr-only" />
              <span aria-hidden="true" className={cn("flex size-5.5 shrink-0 items-center justify-center border-[1.5px]", many ? "rounded-md" : "rounded-full", on ? "border-ink bg-ink text-white" : "border-line bg-white")}>{on && <Icon name="check" size={14} />}</span>
              <span className="type-bl">{option.label}</span>
            </label>
          );
        })}
      </div>
      {question.why.length > 0 && (
        <p className="pt-3.5 type-bs text-slate">Why we ask: Meta has rules on {question.why.map((rule, i) => (
          <React.Fragment key={`${rule.url}${rule.subject}`}>{i > 0 && (i === question.why.length - 1 ? " and " : ", ")}<a href={rule.url} target="_blank" rel="noreferrer" className="text-ink underline underline-offset-[3px] hover:decoration-2">{rule.subject}<span className="sr-only"> (opens in a new tab)</span></a></React.Fragment>
        ))}.</p>
      )}
    </fieldset>
  );
}
