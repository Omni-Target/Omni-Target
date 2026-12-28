"use client";

import { useEffect, useRef } from "react";
import { ArrowLeft, TriangleAlert } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";

export interface LossNoticeProps {
  productName: string;
  /** The server's own words: what the evidence says, and that nothing was charged. */
  message: string;
  onBack: () => void;
  onWriteBrief: () => void;
}

/** Shown before a brief is written for a product that is likely to lose money (owner decision 2026-12-28). It stops nothing: the merchant decides. */
export function LossNotice({ productName, message, onBack, onWriteBrief }: LossNoticeProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  // It takes the place of the form: the reader starts at its heading.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="mx-auto max-w-2xl">
      <button type="button" onClick={onBack} className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
        <ArrowLeft className="size-3.5" aria-hidden /> Back to the brief
      </button>
      <p className="text-sm text-muted-foreground">{productName}</p>
      <h1 ref={heading} tabIndex={-1} className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-foreground outline-none">Before we write this brief</h1>
      <Alert variant="danger" icon={<TriangleAlert className="size-4.5" aria-hidden />} title="This product is likely to lose money" className="mt-6">{message}</Alert>
      <Button size="xl" className="mt-8 w-full" onClick={onWriteBrief}>Write the brief anyway</Button>
    </div>
  );
}
