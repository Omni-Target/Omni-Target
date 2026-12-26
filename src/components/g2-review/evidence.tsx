"use client";

import * as React from "react";
import { Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Product } from "@/modules/g2-review/contract";

function Fact({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-0.5 py-2.5 sm:grid-cols-[9rem_1fr]">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="min-w-0 break-words text-sm text-foreground">{children}</dd>
    </div>
  );
}
const Missing = ({ children = "Not given" }: { children?: React.ReactNode }) => <span className="text-muted-foreground">{children}</span>;

/** Everything the review file says about one product, and nothing else. */
export function Evidence({ product: p, reviewId, number, total, flagged, onFlag, headingRef }: {
  product: Product; reviewId: string; number: number; total: number; flagged: boolean; onFlag: () => void; headingRef: React.Ref<HTMLHeadingElement>;
}) {
  const name = /^\((.*)\)$/.exec(p.category_path.at(-1) ?? "")?.[1];
  const path = name === undefined ? p.category_path : p.category_path.slice(0, -1);
  return (
    <article aria-labelledby="product-title" className="mx-auto w-full max-w-3xl px-5 py-6 sm:px-8 sm:py-8">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <p className="pt-1.5 text-sm tabular-nums text-muted-foreground">Product {number} of {total}</p>
        <Button variant={flagged ? "subtle" : "secondary"} size="sm" aria-pressed={flagged} onClick={onFlag}>
          <Flag className={flagged ? "size-4 fill-warning-400 text-warning-700" : "size-4"} aria-hidden />{flagged ? "Flagged" : "Flag to come back"}
        </Button>
      </div>
      <h1 id="product-title" ref={headingRef} tabIndex={-1} className="mt-1 text-balance text-2xl font-semibold leading-tight tracking-[-0.015em] text-foreground outline-none">{p.title || "Untitled product"}</h1>

      <h2 className="mt-7 text-sm font-semibold text-foreground">Description</h2>
      <p className="mt-2 max-w-[70ch] whitespace-pre-line text-[0.9375rem] leading-relaxed text-foreground">{p.description_excerpt || <Missing>No description</Missing>}</p>
      {p.description_truncated && <p className="mt-2 text-sm text-warning-700">The description is cut short here.</p>}

      <h2 className="mt-7 text-sm font-semibold text-foreground">Details</h2>
      <dl className="mt-1 divide-y divide-border-subtle">
        <Fact name="Type">{p.product_type || <Missing />}</Fact>
        <Fact name="Vendor">{p.vendor || <Missing />}</Fact>
        <Fact name="Category">{p.category_id ? <>{name ?? p.category_id}<span className="mt-0.5 block text-xs text-muted-foreground">Shopify taxonomy {path.join(" / ")}</span></> : <Missing>None set</Missing>}</Fact>
        <Fact name="Tags">{p.tags.length > 0 ? p.tags.join(", ") : <Missing>None</Missing>}</Fact>
        <Fact name="Bundle">{p.is_bundle ? "Yes" : "No"}</Fact>
        {p.combined_listing_role && <Fact name="Combined listing">{p.combined_listing_role}</Fact>}
        <Fact name="Shop">{p.shop}</Fact>
        <Fact name="Reference">{reviewId}</Fact>
      </dl>

      <h2 className="mt-7 text-sm font-semibold text-foreground">Variants <span className="font-normal tabular-nums text-muted-foreground">({p.variants.length})</span></h2>
      <div className="mt-2 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted-foreground"><tr className="border-b border-border">
            <th scope="col" className="py-2 pr-4 font-normal">Variant</th><th scope="col" className="py-2 pr-4 font-normal">Options</th><th scope="col" className="py-2 font-normal">Needs components</th>
          </tr></thead>
          <tbody className="divide-y divide-border-subtle">
            {p.variants.map((v, i) => (
              <tr key={i} className="align-top"><td className="py-2 pr-4">{v.title || <Missing />}</td><td className="py-2 pr-4">{v.options.join(", ") || <Missing>None</Missing>}</td><td className="py-2">{v.requires_components ? "Yes" : "No"}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
    </article>
  );
}
