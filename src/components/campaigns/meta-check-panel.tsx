"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { outcomeAllowsBrief, questionIsAsked, toggleOption, type MetaEligibility, type MetaQuestion, type MetaRuleLink } from "@/lib/meta-eligibility";

export interface MetaCheckPanelProps {
  check: MetaEligibility;
  productName: string;
  busy: boolean;
  error: string;
  onBack: () => void;
  onRecheck: () => void;
  onAnswer: (answers: Array<{ question: MetaQuestion; values: string[] }>) => void;
  onWithdraw: (questionId: string) => void;
  onWriteBrief: () => void;
}

const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const link = "font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700";

function Rules({ rules }: { rules: readonly MetaRuleLink[] }) {
  if (!rules.length) return null;
  return (
    <ul className="space-y-2 text-sm text-muted-foreground">
      {rules.map((rule) => (
        <li key={`${rule.url}${rule.subject}${rule.text ?? ""}`}>
          {rule.text && <span className="block text-foreground">{rule.text}</span>}
          <a href={rule.url} target="_blank" rel="noreferrer" className={link}>Meta&apos;s rules on {rule.subject} (opens in a new tab)</a>
        </li>
      ))}
    </ul>
  );
}

function Lines({ heading, lines }: { heading: string; lines: readonly string[] }) {
  if (!lines.length) return null;
  return (
    <section>
      <h2 className="text-sm font-semibold text-foreground">{heading}</h2>
      <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">{lines.map((line) => <li key={line}>{line}</li>)}</ul>
    </section>
  );
}

function Question({ question, chosen, onChoose }: { question: MetaQuestion; chosen: readonly string[]; onChoose: (value: string) => void }) {
  const id = useId();
  const described = [question.note ? `${id}-note` : null, `${id}-hint`].filter(Boolean).join(" ");
  return (
    <fieldset aria-describedby={described} className="min-w-0">
      <legend className="text-sm font-semibold text-foreground">{question.text}</legend>
      {question.note && <p id={`${id}-note`} className="mt-1.5 text-sm text-warning-700">{question.note}</p>}
      <p id={`${id}-hint`} className="mt-1 text-xs text-muted-foreground">{question.kind === "multi_select" ? "Choose all that apply." : "Choose one."}</p>
      <div className="mt-3 space-y-1">
        {question.options.map((option) => (
          <div key={option.value} className="flex items-start gap-2.5 py-1">
            <input
              id={`${id}-${option.value}`} name={id} type={question.kind === "multi_select" ? "checkbox" : "radio"}
              checked={chosen.includes(option.value)} onChange={() => onChoose(option.value)} className="mt-0.5 size-4 shrink-0 accent-brand-600"
            />
            <label htmlFor={`${id}-${option.value}`} className="text-sm text-foreground">{option.label}</label>
          </div>
        ))}
      </div>
      {question.why.length > 0 && (
        <p className="mt-2 text-xs text-muted-foreground">
          We ask because Meta has rules on {question.why.map((rule, i) => (
            <span key={rule.url}>{i > 0 && (i === question.why.length - 1 ? " and " : ", ")}
              <a href={rule.url} target="_blank" rel="noreferrer" className={link}>{rule.subject}</a></span>
          ))}. Links open in a new tab.
        </p>
      )}
    </fieldset>
  );
}

function Questions({ check, busy, onAnswer }: Pick<MetaCheckPanelProps, "check" | "busy" | "onAnswer">) {
  const [chosen, setChosen] = useState<Record<string, string[]>>(() => Object.fromEntries(check.questions.map((q) => [q.question_id, q.current])));
  const [problem, setProblem] = useState("");
  const asked = check.questions.filter((q) => questionIsAsked(q, chosen));
  const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v) => b.includes(v));
  const changed = asked.filter((q) => !same(chosen[q.question_id] ?? [], q.current));
  return (
    <form
      className="space-y-7"
      onSubmit={(event) => {
        event.preventDefault();
        const unanswered = asked.some((q) => !(chosen[q.question_id] ?? []).length);
        const found = unanswered ? "Please answer every question above." : changed.length === 0 ? "Choose a new answer first." : "";
        setProblem(found);
        if (!found) onAnswer(changed.map((question) => ({ question, values: chosen[question.question_id] })));
      }}
    >
      {asked.map((question) => (
        <Question
          key={question.question_id} question={question} chosen={chosen[question.question_id] ?? []}
          onChoose={(value) => { setProblem(""); setChosen((now) => ({ ...now, [question.question_id]: toggleOption(question.kind, now[question.question_id] ?? [], value) })); }}
        />
      ))}
      {problem && <p role="alert" className="text-sm font-medium text-danger-600">{problem}</p>}
      <Button type="submit" size="lg" isLoading={busy}>Save answer and check again</Button>
      <p className="text-xs text-muted-foreground">We keep a record of who answered and when. An answer counts for 12 months, or until the product changes.</p>
    </form>
  );
}

/**
 * What Meta's rules say about this product, and what the merchant can do about it (Phase 6.5, OA-5). Plain on purpose: one
 * message, one next step, and the questions when an answer can settle it. It never says that Meta approved anything.
 */
export function MetaCheckPanel({ check, productName, busy, error, onBack, onRecheck, onAnswer, onWithdraw, onWriteBrief }: MetaCheckPanelProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  // The panel takes the place of the form, and changes when an answer is checked: the reader starts at its heading.
  useEffect(() => heading.current?.focus(), [check]);
  const allowed = outcomeAllowsBrief(check.outcome);
  const canRecheck = !allowed && check.outcome !== "needs_answer";
  // An answer whose question is shown above is changed there.
  const recorded = check.answers.filter((answer) => !check.questions.some((q) => q.question_id === answer.question_id));
  return (
    <div className="mx-auto max-w-2xl" aria-busy={busy}>
      <button type="button" onClick={onBack} className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> Back to the brief
      </button>
      <p className="text-sm text-muted-foreground">{productName}</p>
      <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-foreground outline-none">{check.title}</h1>
      <p className="mt-2 text-sm text-muted-foreground">{check.message}</p>
      {check.next && <p className="mt-3 text-sm font-medium text-foreground">{check.next}</p>}

      <Card className="mt-6 space-y-6 p-5 empty:hidden">
        {check.questions.length > 0 && <Questions key={check.questions.map((q) => `${q.question_id}${q.current.join()}${q.note ?? ""}`).join("|")} check={check} busy={busy} onAnswer={onAnswer} />}
        <Lines heading="What Meta asks for" lines={check.required} />
        <Lines heading="Conditions" lines={check.conditions} />
        <Lines heading="Check these yourself before you use the brief" lines={check.unchecked.map((rule) => rule.text)} />
        {check.unchecked.length > 0 && <p className="text-xs text-muted-foreground">These depend on meaning or on the picture, so we can&apos;t check them for you.</p>}
        <Lines heading="Your photo or video, which we don't check" lines={check.pictures} />
        <Rules rules={check.rules} />
      </Card>

      {recorded.length > 0 && (
        <section className="mt-6">
          <h2 className="text-sm font-semibold text-foreground">Your answers</h2>
          <ul className="mt-2 divide-y divide-border-subtle">
            {recorded.map((answer) => (
              <li key={answer.question_id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                <div className="min-w-0 flex-1">
                  <p className="text-muted-foreground">{answer.text}</p>
                  <p className="mt-0.5 text-foreground">{answer.labels.join("; ")}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">Answered on {dateOf(answer.answered_at)}{answer.counts ? "" : ". This answer no longer counts"}</p>
                </div>
                <Button variant="outline" size="sm" disabled={busy} onClick={() => onWithdraw(answer.question_id)} aria-label={`Withdraw your answer to: ${answer.text}`}>Withdraw</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {error && <Alert variant="danger" className="mt-5">{error}</Alert>}
      {allowed && <Button size="xl" className="mt-8 w-full" isLoading={busy} onClick={onWriteBrief}>Write the brief</Button>}
      {canRecheck && <Button variant="secondary" className="mt-6" isLoading={busy} onClick={onRecheck}>Check again</Button>}
    </div>
  );
}
