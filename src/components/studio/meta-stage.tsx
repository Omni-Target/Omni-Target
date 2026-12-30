"use client";

import * as React from "react";
import { CheckProblem, Findings } from "@/components/meta/findings";
import { RuleLinks } from "@/components/meta/outcome";
import { gateOf, type Step, stepsOf } from "@/components/meta/outcomes";
import { CheckedProduct } from "@/components/meta/scene";
import { Freshness } from "@/components/shop-reading/freshness";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { SpendButton } from "@/components/ui/spend-button";
import { useFreshProduct } from "@/hooks/useFreshProduct";
import { useProductMetaCheck } from "@/hooks/useProductMetaCheck";
import type { StoreProduct } from "@/lib/store-data";

const OFF = { title: "The Meta check is switched off here", message: "We don’t write an ad for a product we haven’t checked. Nothing was written and no credit was used." };
const FAILED = { title: "We can’t check Meta’s rules right now", message: "This is on our side. Nothing was written and no credit was used." };

/** What Meta's rules say about the product, before anything is written (file 01, S-conditions and its neighbours). Writing starts from here only when they allow it. */
export function MetaStage({ product, shop, onWrite, onAnother }: { product: StoreProduct; shop: string; onWrite: () => void; onAnother: () => void }) {
  const id = String(product.id), check = useProductMetaCheck(id), fresh = useFreshProduct(id), { data } = check, heading = React.useRef<HTMLHeadingElement>(null);
  React.useEffect(() => { heading.current?.focus({ preventScroll: true }); }, [data]);
  const steps: Step[] = data ? stepsOf(data) : data === null ? ["product"] : ["again", "product"], admin = `https://${shop}/admin`, { title, message } = data ?? (data === null ? OFF : FAILED);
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
    <div className="flex flex-1 flex-col gap-7 @2xl/stage:flex-row @2xl/stage:items-start @2xl/stage:gap-8 @4xl/stage:gap-12">
      <CheckedProduct state={data ? gateOf(data) : "unavailable"} name={product.name} picture={product.image_url} className="h-[17rem] w-full max-w-[26rem] @2xl/stage:sticky @2xl/stage:top-0 @2xl/stage:h-80 @2xl/stage:w-[32%] @4xl/stage:h-[min(32rem,60dvh)] @4xl/stage:w-[42%] @4xl/stage:max-w-none" />
      <div aria-busy={check.busy} className="flex min-w-0 flex-1 flex-col gap-6">
        <Freshness fresh={fresh} quiet />
        <div className="flex flex-col gap-2">
          <h1 ref={heading} tabIndex={-1} className="type-hl outline-none @4xl/stage:text-[2.125rem] @4xl/stage:leading-[2.5625rem]">{title}</h1>
          <p className="max-w-[38rem] type-bl text-slate">{message}{data && data.next && <span className="md:hidden"> Nothing was written and no credit was used.</span>}</p>
        </div>
        {data && <Findings data={data} check={check} productId={id} />}
        <CheckProblem problem={check.problem} />
        {steps.length > 0 && <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">{steps.map(go)}</div>}
        {data && <RuleLinks rules={data.rules} />}
      </div>
    </div>
  );
}
