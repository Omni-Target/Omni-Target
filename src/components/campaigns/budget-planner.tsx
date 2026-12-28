"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Calculator, Sprout, TrendingUp, TriangleAlert } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { budgetPlanFor } from "@/lib/campaigns/brief";
import { BUDGET_TEST_DURATIONS, describeBudgetPlan, normalizeMaxTotalBudget } from "@/lib/budget-plan";
import { describeBriefEconomics, type BriefEconomics } from "@/lib/brief-economics";
import { holdBudgetText, type BriefAssessment } from "@/lib/brief-assessment";
import type { RecommendationText } from "@/lib/budget-recommendation";
import type { AiInsights, StoreInsights } from "./types";

/**
 * Test budget. Phase 4: a brief linked to a product shows the deterministic engine's recorded recommendation
 * (verdict, per-order economics and a budget within the merchant's limits), worded by describeBriefEconomics()
 * like the PDF and plain text. Changing the limit or the test length asks the server to recalculate; nothing is
 * computed here. Briefs saved before Phase 4 keep the S0.6 view: the merchant's own maximum, split evenly.
 * Phase 5: a product that is not ready to advertise has its amounts held (holdBudgetText), whatever the economics allow.
 * Every recommendation says which of the three types it is, why, what it is based on, what it does not establish and what
 * would improve it (budget-recommendation.ts), here in the card and never behind a tooltip. A product that is likely to lose
 * money says so first: the merchant has the final say, and needs to know.
 */
interface BudgetPlannerProps {
  aiInsights: AiInsights | null;
  storeInsights: StoreInsights | null;
  selectedDuration: 7 | 14 | 30;
  setSelectedDuration: (duration: 7 | 14 | 30) => void;
  maxTestBudget: number | null;
  setMaxTestBudget: (value: number | null) => void;
  economics?: BriefEconomics | null;
  /** Phase 5: the product's recorded assessment; a NOT_READY product's amounts are held. */
  assessment?: BriefAssessment | null;
  recalculating?: boolean;
  /** Records the merchant's confirmation that the product's zero unit cost is correct, then recalculates. */
  onConfirmZeroCost?: () => void;
}

const VERDICT_TONE: Record<string, string> = {
  GO: "border-emerald-300 bg-emerald-50 text-emerald-800",
  PILOT: "border-sky-300 bg-sky-50 text-sky-800",
  DO_NOT_LAUNCH: "border-red-300 bg-red-50 text-red-800",
  BLOCKED: "border-red-300 bg-red-50 text-red-800",
  INSUFFICIENT_DATA: "border-amber-300 bg-amber-50 text-amber-800",
};

const TYPE_STYLE = {
  starter: { icon: Sprout, tone: "border-sky-300 bg-sky-50 text-sky-900" },
  profitability_aware: { icon: Calculator, tone: "border-violet-300 bg-violet-50 text-violet-900" },
  performance_scaling: { icon: TrendingUp, tone: "border-emerald-300 bg-emerald-50 text-emerald-900" },
} as const;

/** Which type of recommendation this is, and why the merchant is seeing it. */
function RecommendationType({ recommendation }: { recommendation: RecommendationText }) {
  const { icon: Icon, tone } = TYPE_STYLE[recommendation.type];
  return (
    <div className={`mb-4 rounded-lg border px-4 py-3 ${tone}`}>
      <p className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 shrink-0" aria-hidden />{recommendation.label}</p>
      <p className="mt-1.5 text-xs leading-relaxed">{recommendation.why}</p>
    </div>
  );
}

/** What it rests on, what it does not say, and what would make it better. */
function RecommendationBasis({ recommendation }: { recommendation: RecommendationText }) {
  const lists: Array<[string, string[]]> = [["What this is based on", recommendation.based_on], ["What this does not tell you", recommendation.not_established],
    ["What would give you a better recommendation", recommendation.improves]];
  return (
    <div className="mt-5 space-y-4 border-t border-border pt-4">
      {lists.filter(([, items]) => items.length > 0).map(([title, items]) => (
        <section key={title}>
          <h4 className="text-xs font-semibold text-foreground">{title}</h4>
          <ul className="mt-1 list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
            {items.map((item) => <li key={item}>{item}</li>)}
          </ul>
        </section>
      ))}
      <Link href="/settings#costs" className="inline-block text-xs font-medium text-foreground underline underline-offset-2">Open costs and limits in Settings</Link>
    </div>
  );
}

export function BudgetPlanner({
  aiInsights,
  storeInsights,
  selectedDuration,
  setSelectedDuration,
  maxTestBudget,
  setMaxTestBudget,
  economics = null,
  assessment = null,
  recalculating = false,
  onConfirmZeroCost,
}: BudgetPlannerProps) {
  const inputId = useId();
  const [draft, setDraft] = useState(maxTestBudget != null ? String(maxTestBudget) : "");
  const [error, setError] = useState<string | null>(null);

  const plan = budgetPlanFor({ aiInsights, storeInsights, maxTestBudget, selectedDuration });
  const engine = economics ? describeBriefEconomics(economics) : null;
  const text = holdBudgetText(engine ?? describeBudgetPlan(plan), assessment);
  const currency = economics?.currency ?? plan.currency;

  const commit = () => {
    if (draft.trim() === "") {
      setError(null);
      setMaxTestBudget(null);
      return;
    }
    const parsed = normalizeMaxTotalBudget(draft);
    if (parsed === null) {
      setError("Enter an amount greater than zero.");
      return;
    }
    setError(null);
    setMaxTestBudget(parsed);
  };

  return (
    <Card className="p-6" aria-busy={recalculating}>
      <h3 className="mb-1 text-sm font-semibold uppercase tracking-widest text-subtle-foreground">
        {engine?.recommendation ? "Budget recommendation" : engine ? "Economics and test budget" : "Test budget"}
      </h3>

      {engine?.warning && <Alert variant="danger" icon={<TriangleAlert className="size-4.5" aria-hidden />} title={engine.warning.title} className="mb-4 mt-2">{engine.warning.text}</Alert>}

      {engine?.recommendation && <RecommendationType recommendation={engine.recommendation} />}

      {engine && (
        <div className="mb-4 space-y-3">
          <p className={`inline-block rounded-md border px-2 py-1 text-xs font-semibold ${engine.warning && engine.verdict !== "PILOT" ? VERDICT_TONE.DO_NOT_LAUNCH : engine.verdict && !(engine.recommendation && engine.verdict === "INSUFFICIENT_DATA") ? VERDICT_TONE[engine.verdict] : "border-border text-muted-foreground"}`}>
            {engine.verdict_label}
          </p>
          {onConfirmZeroCost && economics?.reasons?.some((r) => r.code === "UNIT_COST_ZERO") && (
            <button type="button" disabled={recalculating} onClick={onConfirmZeroCost}
              className="rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground hover:bg-surface-subtle focus-visible:outline focus-visible:outline-2">
              Confirm the variants with a zero unit cost really cost nothing
            </button>
          )}
          {engine.reasons.length > 0 && (
            <ul className="list-disc space-y-1 pl-5 text-xs leading-relaxed text-muted-foreground">
              {engine.reasons.map((reason) => <li key={reason}>{reason}</li>)}
            </ul>
          )}
          {engine.figures.length > 0 && (
            <dl className="grid gap-2 sm:grid-cols-2">
              {engine.figures.map(([label, value]) => (
                <div key={label} className="flex items-baseline justify-between gap-3 border-b border-border py-1">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-sm font-semibold text-foreground">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
      )}

      <p className="text-sm font-semibold text-foreground">{text.heading}</p>
      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{text.explanation}</p>
      {recalculating && <p role="status" className="mt-2 text-xs text-muted-foreground">Recalculating…</p>}

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <Field
          label={`${engine ? "Most you will spend on this test" : "Maximum test budget"} (${currency})`}
          htmlFor={inputId}
          hint={engine ? "Your limit for this product. The recommendation never exceeds it." : "The most you are willing to spend on this whole test."}
          error={error ?? undefined}
        >
          <Input
            id={inputId}
            inputMode="decimal"
            placeholder="e.g. 300"
            value={draft}
            invalid={Boolean(error)}
            disabled={recalculating}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === "Enter") commit();
            }}
          />
        </Field>
        <Field label="Test length">
          <SegmentedControl
            size="sm"
            options={BUDGET_TEST_DURATIONS.map((days) => ({ label: `${days} days`, value: String(days) }))}
            value={String(selectedDuration)}
            onChange={(value) => setSelectedDuration(Number(value) as 7 | 14 | 30)}
          />
        </Field>
      </div>

      <dl className="mt-5 grid gap-3 sm:grid-cols-3">
        {[
          [engine ? "Daily budget" : "Daily cap", text.daily],
          [engine ? "Test budget" : "Maximum total spend", text.total],
          ["Test length", text.duration],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg border border-border bg-surface-subtle px-3 py-2">
            <dt className="text-[11px] font-medium uppercase tracking-wide text-subtle-foreground">{label}</dt>
            <dd className="mt-0.5 text-sm font-semibold text-foreground">{value}</dd>
          </div>
        ))}
      </dl>

      {engine?.recommendation && <RecommendationBasis recommendation={engine.recommendation} />}
    </Card>
  );
}
