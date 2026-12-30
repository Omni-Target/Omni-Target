"use client";

import { Pane } from "@/components/ui/page-parts";
import { money } from "@/lib/currency";
import { cn } from "@/lib/utils";
import { AmountField, SaveBar, useAmounts } from "./amounts";
import { type Entries, LIMIT_FIELDS, numberIn, PURCHASE_FIELD, type StoredInputs } from "./inputs";
import { PartTitle } from "./parts";

const FIELDS = [...LIMIT_FIELDS, PURCHASE_FIELD];
const CHOICES = [
  { value: "", title: "Not sure", text: "We’ll use the safer figure." },
  { value: "0", title: "When the order is placed", text: "Shopify’s Facebook & Instagram app counts it here, even if nobody has paid yet." },
  { value: "1", title: "Only when it is paid" },
];

export function LimitsPart({ initial }: { initial: StoredInputs }) {
  const amounts = useAmounts("limits", FIELDS, initial, "That’s saved. We’ll stay under these amounts in your next brief."), chosen = amounts.entries[PURCHASE_FIELD.key]!.text;
  return (
    <div className="flex flex-col gap-7">
      <PartTitle title="Advertising limits" lead="Tell us the most you want to spend. We’ll never suggest more than this in a brief." />
      <Month entries={amounts.entries} currency={initial.currency} />
      <form noValidate className="flex flex-col gap-8" onSubmit={(event) => { event.preventDefault(); void amounts.save(); }}>
        <div className="grid items-start gap-x-5 gap-y-5 sm:grid-cols-2 @wide/page:grid-cols-4">{LIMIT_FIELDS.map((field) => <AmountField key={field.key} field={field} amounts={amounts} currency={initial.currency} className="justify-start" />)}</div>
        <fieldset disabled={amounts.saving} className="min-w-0"><legend className="mb-3 type-hm">{PURCHASE_FIELD.label}</legend>
          <div className="grid gap-2 @wide/page:grid-cols-3 @wide/page:gap-4">
            {CHOICES.map((choice) => (
              <label key={choice.value} className={cn("flex cursor-pointer items-start gap-3.5 rounded-[0.875rem] border px-4 py-3.5 has-focus-visible:shadow-focus", chosen === choice.value ? "border-ink" : "border-hair hover:border-steel")}>
                <input type="radio" name="purchase" value={choice.value} checked={chosen === choice.value} onChange={() => amounts.set(PURCHASE_FIELD.key, { text: choice.value, none: false })} className="size-[1.375rem] shrink-0 accent-ink outline-none" />
                <span className="flex flex-col"><span className="type-tl">{choice.title}</span>{choice.text && <span className="type-bm text-slate">{choice.text}</span>}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <SaveBar amounts={amounts} label="Save limits" what="limits" />
      </form>
    </div>
  );
}

const COUNT = ["", "one test", "two tests", "three tests", "four tests", "five tests", "six tests", "seven tests", "eight tests", "nine tests"];
export function monthWords(month: number | null, test: number | null, say: (n: number) => string): string {
  if (month && test && test <= month) { const n = Math.floor(month / test); return `Your ${say(month)} a month covers ${COUNT[n] ?? `${n.toLocaleString("en")} tests`} of ${say(test)}.`; }
  if (month && test) return `One test of ${say(test)} would be more than your month allows, so we’d stay under ${say(month)}.`;
  if (month) return `We’ll never suggest more than ${say(month)} in a month.`;
  if (test) return `We’ll never suggest more than ${say(test)} for one test.`;
  return "You haven’t set a limit yet. The most for one product test is a good one to start with.";
}
function Month({ entries, currency }: { entries: Entries; currency: string | null }) {
  const of = (key: string) => numberIn(entries[key]!.text) || null, month = of("ad_monthly_limit"), test = of("ad_test_limit"), say = (n: number) => (currency ? money(n, currency) : n.toLocaleString("en")), fits = month !== null && test !== null && test <= month;
  return (
    <Pane tone="lagoon" className="gap-3.5 bg-lagoon-50">
      <h3 className="type-tl">In a month</h3>
      {fits ? <div aria-hidden="true" className="flex h-10 gap-[3px] overflow-hidden rounded-lg @wide/page:h-14">
        <span style={{ flexGrow: test }} className="flex basis-0 items-center justify-center overflow-hidden bg-lagoon-600 type-ls text-white">{test / month > 0.12 && <span className="whitespace-nowrap">{say(test)} test</span>}</span>
        {month > test && <span style={{ flexGrow: month - test }} className="flex basis-0 items-center justify-center overflow-hidden bg-lagoon-200 type-ls">{(month - test) / month > 0.25 && <span className="whitespace-nowrap">{say(month - test)} left for others</span>}</span>}
      </div> : <div aria-hidden="true" className="h-10 rounded-lg border border-dashed border-steel @wide/page:h-14" />}
      <p className="type-bm">{monthWords(month, test, say)}</p>
    </Pane>
  );
}
