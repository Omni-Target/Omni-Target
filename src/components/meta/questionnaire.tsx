"use client";

import * as React from "react";
import { type GivenAnswer, MetaCheckError } from "@/components/campaigns/use-meta-check";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { questionIsAsked, toggleOption, type MetaCategoryName, type MetaEligibility, type MetaQuestion } from "@/lib/meta-eligibility";
import { cn } from "@/lib/utils";

const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value));

/**
 * What only the merchant can say about the product (Phase 6.5, OA-5), one question at a time: which questions there are, whether an answer
 * leads to another one, and what earlier answers still count, all come from the server. Each answer is saved as the merchant goes on, so
 * they can leave and come back to the question they stopped at; after the last one the product is checked again. The form is made anew for
 * other questions, so nothing of an earlier product stays in it.
 */
export function Questionnaire({ check, busy, onSave, onAnswer }: { check: MetaEligibility; busy: boolean; onSave: (answer: GivenAnswer) => Promise<void>; onAnswer: (answers: GivenAnswer[]) => void }) {
  return <Form key={check.questions.map((question) => `${question.question_id}:${question.question_version}:${question.fact_fingerprint}:${question.current.join()}:${question.note ?? ""}`).join("|")} check={check} busy={busy} onSave={onSave} onAnswer={onAnswer} />;
}

/** A question still to settle: no answer yet, or one the merchant was not sure of. */
const waiting = ({ current }: MetaQuestion) => !current.length || current.includes("unsure");
const reasonOf = (error: unknown) => (error instanceof MetaCheckError ? error.message : "We couldn’t save that. Check your connection and try again.");

function Form({ check, busy: checking, onSave, onAnswer }: React.ComponentProps<typeof Questionnaire>) {
  const [chosen, setChosen] = React.useState<Record<string, string[]>>(() => Object.fromEntries(check.questions.map((question) => [question.question_id, question.current.length ? question.current : question.earlier])));
  const [saved, setSaved] = React.useState<Record<string, string[]>>({}), [saving, setSaving] = React.useState(false), [problem, setProblem] = React.useState<string | null>(null), busy = checking || saving;
  const of = (question: MetaQuestion) => chosen[question.question_id] ?? [];
  const asked = check.questions.filter((question) => questionIsAsked(question, chosen)), changed = asked.filter((question) => !same(of(question), saved[question.question_id] ?? question.current));
  const [step, setStep] = React.useState(() => Math.max(0, asked.findIndex(waiting))), at = Math.min(step, asked.length - 1);
  const legend = React.useRef<HTMLLegendElement>(null), moved = React.useRef(false);
  React.useEffect(() => { if (moved.current) legend.current?.focus({ preventScroll: true }); moved.current = true; }, [at]);
  if (!asked.length) return null;
  const question = asked[at], open = !of(question).length, last = at === asked.length - 1, missing = asked.some((one) => !of(one).length), ready = !missing && (changed.length > 0 || Object.keys(saved).length > 0);
  const go = async (event: React.FormEvent) => {
    event.preventDefault();
    if (open || busy) return;
    if (last) { if (ready) onAnswer(changed.map((one) => ({ question: one, values: of(one) }))); return; }
    if (changed.includes(question)) {
      const values = of(question);
      setSaving(true); setProblem(null);
      try { await onSave({ question, values }); setSaved((now) => ({ ...now, [question.question_id]: values })); } catch (error) { setProblem(reasonOf(error)); return; } finally { setSaving(false); }
    }
    setStep(at + 1);
  };
  return (
    <form className="flex flex-col gap-5 rounded-3xl border border-hair bg-white p-5 md:p-7" onSubmit={go} aria-label="Questions about this product">
      <div className="flex items-center gap-4">
        <ol aria-hidden="true" className="flex flex-1 gap-1.5">{asked.map((one, i) => <li key={one.question_id} className={cn("h-1.5 flex-1 rounded-full transition-colors", i < at || (of(one).length > 0 && i !== at) ? "bg-lagoon-600" : i === at ? "bg-orange" : "bg-fog")} />)}</ol>
        <p className="shrink-0 type-bs text-slate">Question {at + 1} of {asked.length}</p>
      </div>
      <Question key={question.question_id} heading={legend} question={question} chosen={of(question)} disabled={busy} onChoose={(value) => setChosen((now) => ({ ...now, [question.question_id]: toggleOption(question.kind, now[question.question_id] ?? [], value) }))} />
      {of(question).includes("unsure") && <p className="flex gap-3 rounded-2xl bg-caution-soft px-4 py-3.5 type-bm"><Icon name="caution" size={20} className="mt-0.5 text-caution" /><span className="flex-1">That’s fine. Look up the product’s details or its category in Shopify, then come back. We’ll keep your answers, and we can go on once you know.</span></p>}
      <div className="flex flex-wrap items-center gap-2.5">
        <Button type="submit" size="lg" isLoading={busy} disabled={open || (last && !ready)}>{!last ? "Next question" : asked.length === 1 ? "Save my answer" : "Save my answers"}</Button>
        {at > 0 && <Button type="button" size="lg" variant="ghost" disabled={busy} onClick={() => setStep(at - 1)}>Back</Button>}
      </div>
      {problem && <p role="alert" className="type-bm text-stop">{problem}</p>}
      <p className="type-bs text-slate" role="status">{checking ? "Saving, and checking the product again." : saving ? "Saving your answer." : asked.length > 1 ? "Each answer is saved as you go, so you can stop and finish later." : "An answer lasts 12 months, or until the product changes."}</p>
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
            <label key={option.value} className={cn("flex min-h-13 cursor-pointer items-center gap-3 rounded-xl border px-4 py-2.5 transition-colors has-focus-visible:border-focus has-focus-visible:shadow-focus", on ? "border-orange bg-orange-50" : "border-line hover:border-steel", ALONE.has(option.value) && !on && "border-dashed")}>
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

/** What the merchant calls a product that Shopify has no category for. The product may already go ahead: this decides nothing. */
export function CategoryName({ asked, onSave }: { asked: MetaCategoryName; onSave: (answer: GivenAnswer) => Promise<void> }) {
  const id = React.useId(), [name, setName] = React.useState(asked.current ?? ""), [kept, setKept] = React.useState(asked.current), [saving, setSaving] = React.useState(false), [problem, setProblem] = React.useState<string | null>(null), value = name.trim();
  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (saving || value.length < 2 || value === kept) return;
    setSaving(true); setProblem(null);
    try { await onSave({ question: asked, values: [value] }); setKept(value); } catch (error) { setProblem(reasonOf(error)); } finally { setSaving(false); }
  };
  return (
    <form className="flex max-w-[48rem] flex-col gap-3 rounded-3xl border border-hair bg-white p-5 md:p-7" onSubmit={save}>
      <div className="flex flex-col gap-1"><label htmlFor={id} className="type-hm">{asked.text}</label><p id={`${id}-hint`} className="type-bm text-slate">Shopify has no category for it. Add one there too, and we’ll recognise the product next time.</p></div>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <input id={id} value={name} maxLength={60} autoComplete="off" onChange={(event) => setName(event.target.value)} placeholder="For example, camping hammock" aria-describedby={`${id}-hint`} className="h-12 min-w-0 flex-1 rounded-full border border-line bg-white px-5 type-bl outline-none placeholder:text-slate focus:border-focus focus:shadow-focus" />
        <Button type="submit" size="lg" variant="secondary" isLoading={saving} disabled={value.length < 2 || value === kept}>{kept !== null && value === kept ? "Saved" : "Save"}</Button>
      </div>
      {problem && <p role="alert" className="type-bm text-stop">{problem}</p>}
    </form>
  );
}
