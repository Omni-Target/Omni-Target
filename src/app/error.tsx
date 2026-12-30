"use client";

import * as React from "react";
import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { Wordmark } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";

/**
 * Error boundary for routes outside the authenticated app (marketing,
 * onboarding, auth). Renders a full-screen, branded recovery UI. Next 16 passes
 * `unstable_retry` (not `reset`) to re-render the failed segment.
 */
export default function RootError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  React.useEffect(() => {
    console.error("[root] route error", error);
    Sentry.captureException(error);
  }, [error]);

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-white px-6 text-center">
      <Wordmark />
      <span className="mt-6 flex size-20 items-center justify-center rounded-[26px] bg-caution-soft text-caution"><Icon name="caution" size={36} /></span>
      <h1 className="type-title">Something went wrong</h1>
      <p className="max-w-md type-bl text-slate">We couldn’t open this page. Try it again, and write to us if it keeps happening.</p>
      <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
        <Button onClick={() => unstable_retry()}><Icon name="refresh" size={18} />Try again</Button>
        <Button variant="secondary" asChild><Link href="/">Start over</Link></Button>
      </div>
    </main>
  );
}
