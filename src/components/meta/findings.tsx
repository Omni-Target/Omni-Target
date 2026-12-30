"use client";

import type { useProductMetaCheck } from "@/hooks/useProductMetaCheck";
import { MetaCheckError } from "@/components/campaigns/use-meta-check";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page-parts";
import type { MetaEligibility } from "@/lib/meta-eligibility";
import { Answers, Conditions } from "./outcome";
import { Permissions } from "./permissions";
import { CategoryName, Questionnaire } from "./questionnaire";

/** What one check found and what the merchant can do about it, the same in Brief Studio and on the page about Meta's rules. */
export function Findings({ data, check, productId }: { data: MetaEligibility; check: ReturnType<typeof useProductMetaCheck>; productId: string }) {
  return (
    <>
      <Conditions check={data} />
      {data.next && data.outcome !== "needs_answer" && <div className="flex max-w-[48rem] gap-3 rounded-2xl bg-lagoon-50 px-4.5 py-3.5"><Icon name="arrow-right" size={20} className="mt-0.5 text-lagoon-800" /><p className="flex-1 type-bl">{data.next}</p></div>}
      <Questionnaire check={data} busy={check.busy} onSave={(answer) => check.save(data, answer)} onAnswer={(answers) => check.answer(data, answers)} />
      {data.category_name && <CategoryName key={data.category_name.fact_fingerprint} asked={data.category_name} onSave={(answer) => check.save(data, answer)} />}
      <Permissions check={data} productId={productId} />
      <Answers check={data} busy={check.busy} onWithdraw={check.withdraw} />
    </>
  );
}

export const CheckProblem = ({ problem }: { problem: Error | null }) => (problem ? <Notice tone="stop" role="alert" title="That didn’t work">{problem instanceof MetaCheckError ? problem.message : "We couldn’t reach Omnitarget. Check your connection and try again."}</Notice> : null);
