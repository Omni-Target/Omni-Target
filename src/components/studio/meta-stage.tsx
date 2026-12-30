"use client";

import * as React from "react";
import { MetaCheckError } from "@/components/campaigns/use-meta-check";
import { Answers as GivenAnswers, Conditions, Questions, RuleLinks } from "@/components/meta/outcome";
import { gateOf, needsFreshShop, type Step, stepsOf } from "@/components/meta/outcomes";
import { GateScene } from "@/components/meta/scene";
import { Refresh } from "@/components/shop-reading/refresh";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Notice } from "@/components/ui/page-parts";
import { SpendButton } from "@/components/ui/spend-button";
import { useProductMetaCheck } from "@/hooks/useProductMetaCheck";
import type { StoreProduct } from "@/lib/store-data";

/** What Meta's rules say about the product, when there is something to read before the ad is written (file 01, S-conditions and its neighbours). */
export function MetaStage({ product, shop, onWrite, onAnother }: { product: StoreProduct; shop: string; onWrite: () => void; onAnother: () => void }) {
  const id = String(product.id), check = useProductMetaCheck(id), { data } = check, heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [data]);
  const steps: Step[] = data ? stepsOf(data) : ["again"], admin = `https://${shop}/admin`;
  const go = (step: Step, i: number) => {
    const variant = i === 0 ? "primary" as const : "secondary" as const;
    const outside = (href: string, label: string) => <Button key={step} size="lg" variant={variant} asChild><a href={href} target="_blank" rel="noreferrer"><Icon name="arrow-up-right" size={18} />{label}<span className="sr-only"> in a new tab</span></a></Button>;
    switch (step) {
      case "write": return <SpendButton key={step} size="lg" disabled={check.busy} onClick={onWrite}>Write this ad</SpendButton>;
      case "another": case "product": return <Button key={step} size="lg" variant={variant} onClick={onAnother}>Choose another product</Button>;
      case "again": return <Button key={step} size="lg" variant={variant} isLoading={check.busy} onClick={check.again}>{!check.busy && <Icon name="refresh" size={18} />}Check again</Button>;
      case "shopify": return outside(`${admin}/products/${id}`, "Open in Shopify");
      case "category": return outside(`${admin}/products/${id}`, "Set the category in Shopify");
      case "settings": return outside(`${admin}/settings/general`, "Open store settings in Shopify");
    }
  };
  return (
    <div className="flex flex-1 flex-col gap-7 @4xl/stage:flex-row @4xl/stage:items-start @4xl/stage:gap-12">
      <GateScene state={data ? gateOf(data) : "unavailable"} name={product.name} picture={product.image_url} className="h-72 w-full @4xl/stage:sticky @4xl/stage:top-6 @4xl/stage:h-[34rem] @4xl/stage:w-[42%]" />
      <div aria-busy={check.busy} className="flex min-w-0 flex-1 flex-col gap-6">
        <div className="flex flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="type-hl outline-none @4xl/stage:text-[2.125rem] @4xl/stage:leading-[2.5625rem]">{data ? data.title : "We can’t check Meta’s rules right now"}</h1>
          <p className="max-w-[38rem] type-bl text-slate">{data ? data.message : "The check didn’t finish. This is on our side. Nothing was written and no credit was used."}</p>
        </div>
        {data && <>
          <Conditions check={data} />
          {data.next && data.outcome !== "needs_answer" && <div className="flex flex-col gap-3 rounded-2xl bg-lagoon-50 px-4.5 py-3.5"><div className="flex gap-3"><Icon name="arrow-right" size={20} className="mt-0.5 text-lagoon-800" /><p className="flex-1 type-bl">{data.next}</p></div>{needsFreshShop(steps) && <div className="sm:pl-8"><Refresh>Refresh from Shopify</Refresh></div>}</div>}
          <Questions key={data.questions.map((q) => `${q.question_id}${q.current.join()}${q.note ?? ""}`).join("|")} check={data} busy={check.busy} onAnswer={(answers) => check.answer(data, answers)} />
          <GivenAnswers check={data} busy={check.busy} onWithdraw={check.withdraw} />
        </>}
        {check.problem && <Notice tone="stop" role="alert" title="That didn’t work">{check.problem instanceof MetaCheckError ? check.problem.message : "We couldn’t reach Omnitarget. Check your connection and try again."}</Notice>}
        {steps.length > 0 && <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">{steps.map(go)}</div>}
        {data && <RuleLinks rules={data.rules} />}
      </div>
    </div>
  );
}
