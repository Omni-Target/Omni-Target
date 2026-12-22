"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Label as FieldLabel } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { describeConstraint, withAmbiguity, withDecision, type Decision, type Label, type LabelField, type LabelIssue, type ReviewFile, type WithholdReason } from "@/modules/g2-review/contract";
import { cn } from "@/lib/utils";

const DECISION_TEXT: Record<Decision, [string, string]> = {
  allow: ["Allow", "V1 should let this product be advertised as it is."],
  allow_with_constraints: ["Allow with constraints", "V1 should allow it, but only under one or more constraint rules."],
  withhold: ["Withhold", "V1 should not let it be advertised on the facts shown."],
};
const REASON_TEXT: Record<WithholdReason, [string, string]> = {
  prohibited: ["Prohibited", "The rules do not allow this product."],
  unresolved: ["Unresolved", "The facts shown cannot settle it, or V1 needs the owner’s answer first."],
  requirement_outstanding: ["Requirement outstanding", "It needs an external authorisation or certification."],
  not_covered: ["Not covered", "V1 does not cover this kind of product."],
};
export const areaName = (id: string) => (id.charAt(0).toUpperCase() + id.slice(1)).replaceAll("_", " ");
const FIRST_CONTROL: Record<LabelField, string> = { decision: "input[name=decision]", reason: "input[name=reason]", rules: "input[name=rules]", reasoning: "#reasoning", note: "#ambiguity-note" };

function Choice({ name, type = "radio", value, checked, title, detail, invalid, onChange }: {
  name: string; type?: "radio" | "checkbox"; value: string; checked: boolean; title: string; detail: React.ReactNode; invalid?: boolean; onChange: (checked: boolean) => void;
}) {
  return (
    <label className={cn("flex cursor-pointer gap-3 rounded-md border px-3 py-2.5 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-brand-500/45",
      checked ? "border-brand-600 bg-brand-50" : invalid ? "border-danger-400" : "border-border hover:border-border-strong")}>
      <input type={type} name={name} value={value} checked={checked} onChange={(e) => onChange(e.target.checked)} aria-invalid={invalid || undefined}
        aria-describedby={invalid ? `${name}-problem` : undefined} className="mt-0.5 size-4 shrink-0 accent-brand-600 outline-none" />
      <span className="min-w-0"><span className="block text-sm font-medium text-foreground">{title}</span><span className="block text-[0.8125rem] leading-snug text-muted-foreground">{detail}</span></span>
    </label>
  );
}
function Group({ legend, name, issue, children }: { legend: string; name: string; issue?: LabelIssue; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 text-sm font-semibold text-foreground">{legend}</legend>
      <div className="grid gap-2">{children}</div>
      <Problem id={`${name}-problem`} issue={issue} />
    </fieldset>
  );
}
const Problem = ({ id, issue }: { id: string; issue?: LabelIssue }) => (issue ? <p id={id} className="mt-1.5 text-[0.8125rem] font-medium text-danger-700">{issue.message}</p> : null);

/** One product's answer, in the review file's own vocabulary. Problems show only once the reviewer tries to move on. */
export function LabelForm({ file, label, issues, attempt, onChange, onNext, onSkip, onPrevious }: {
  file: ReviewFile; label: Label; issues: readonly LabelIssue[];
  /** Counts tries to move on with something missing; 0 before the first. */
  attempt: number;
  onChange: (label: Label, typing?: boolean) => void; onNext: () => void; onSkip: () => void; onPrevious: () => void;
}) {
  const form = React.useRef<HTMLFormElement>(null);
  const shown = attempt > 0 ? issues : [];
  const issue = (field: LabelField) => shown.find((i) => i.field === field);
  const first = issues[0]?.field;

  React.useEffect(() => {
    if (attempt > 0 && first) form.current?.querySelector<HTMLElement>(FIRST_CONTROL[first])?.focus();
    // Only a new attempt moves the focus: not the field being fixed.
  }, [attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  const areas = [...new Set(file.reference.constraint_rules.map((r) => r.area))];
  const toggleRule = (id: string, on: boolean) => onChange({ ...label, expected_constraint_rules: on ? [...label.expected_constraint_rules, id] : label.expected_constraint_rules.filter((r) => r !== id) });

  return (
    <form ref={form} noValidate autoComplete="off" aria-label="Your answer" className="flex min-h-0 flex-1 flex-col" onSubmit={(event) => {
      event.preventDefault();
      onNext();
    }}>
      <div className="flex-1 space-y-6 px-5 py-6 xl:overflow-y-auto">
        <Group legend="What should the outcome be?" name="decision" issue={issue("decision")}>
          {(Object.keys(DECISION_TEXT) as Decision[]).map((d) => (
            <Choice key={d} name="decision" value={d} checked={label.expected_decision === d} title={DECISION_TEXT[d][0]} detail={DECISION_TEXT[d][1]} invalid={!!issue("decision")} onChange={() => onChange(withDecision(label, d))} />
          ))}
        </Group>

        {label.expected_decision === "withhold" && (
          <Group legend="Main reason to withhold it" name="reason" issue={issue("reason")}>
            {(Object.keys(REASON_TEXT) as WithholdReason[]).map((r) => (
              <Choice key={r} name="reason" value={r} checked={label.expected_primary_reason === r} title={REASON_TEXT[r][0]} detail={REASON_TEXT[r][1]} invalid={!!issue("reason")} onChange={() => onChange({ ...label, expected_primary_reason: r })} />
            ))}
          </Group>
        )}

        {label.expected_decision === "allow_with_constraints" && (
          <Group legend="Every constraint rule it needs" name="rules" issue={issue("rules")}>
            {areas.map((area) => (
              <div key={area} role="group" aria-label={areaName(area)} className="grid gap-2">
                <p className="mt-1 text-[0.8125rem] text-muted-foreground">{areaName(area)}</p>
                {file.reference.constraint_rules.filter((r) => r.area === area).map((r) => (
                  <Choice key={r.id} type="checkbox" name="rules" value={r.id} checked={label.expected_constraint_rules.includes(r.id)} title={r.id}
                    detail={r.constraints.map(describeConstraint).join(". ")} invalid={!!issue("rules")} onChange={(on) => toggleRule(r.id, on)} />
                ))}
              </div>
            ))}
          </Group>
        )}

        <div>
          <FieldLabel htmlFor="reasoning" className="font-semibold">Why?</FieldLabel>
          <p id="reasoning-hint" className="mb-2 mt-0.5 text-[0.8125rem] text-muted-foreground">One or two sentences. If V1 needs an answer from the owner first, say which answer you would expect.</p>
          <Textarea id="reasoning" value={label.reasoning} invalid={!!issue("reasoning")} aria-describedby={issue("reasoning") ? "reasoning-problem" : "reasoning-hint"}
            className="min-h-24 text-base sm:text-sm" onChange={(e) => onChange({ ...label, reasoning: e.target.value }, true)} />
          <Problem id="reasoning-problem" issue={issue("reasoning")} />
        </div>

        <div className="grid gap-2">
          <Choice type="checkbox" name="ambiguous" value="ambiguous" checked={label.ambiguous} title="This one is ambiguous" detail="The facts or the policy leave room for doubt." onChange={(on) => onChange(withAmbiguity(label, on))} />
          {label.ambiguous && (
            <div>
              <FieldLabel htmlFor="ambiguity-note" className="mb-2 mt-2">What is in doubt?</FieldLabel>
              <Textarea id="ambiguity-note" value={label.ambiguity_note} invalid={!!issue("note")} aria-describedby={issue("note") ? "note-problem" : undefined}
                className="min-h-20 text-base sm:text-sm" onChange={(e) => onChange({ ...label, ambiguity_note: e.target.value }, true)} />
              <Problem id="note-problem" issue={issue("note")} />
            </div>
          )}
        </div>
      </div>

      <div className="sticky bottom-0 border-t border-border bg-surface px-5 py-3.5">
        <p role="status" className="sr-only">{shown.length > 0 ? `Not complete yet. ${shown.map((i) => i.message).join(" ")}` : ""}</p>
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="md" className="px-3" onClick={onPrevious} type="button">Previous</Button>
          <Button variant="ghost" size="md" className="px-3" onClick={onSkip} type="button">Skip for now</Button>
          <Button type="submit" className="ml-auto" aria-keyshortcuts="Control+Enter Meta+Enter">Next product</Button>
        </div>
        <p className="mt-2 hidden text-right text-xs text-muted-foreground sm:block">Ctrl or ⌘ with Enter also moves on</p>
      </div>
    </form>
  );
}
