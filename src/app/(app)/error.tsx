"use client";

import * as React from "react";
import * as Sentry from "@sentry/nextjs";
import Link from "next/link";
import { PageContainer } from "@/components/layout/page-container";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Stopped } from "@/components/ui/page-parts";

/** A signed-in page that broke. The navigation stays, and Next 16 passes `unstable_retry` to draw the page again. */
export default function AppError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  React.useEffect(() => {
    console.error("[app] route error", error);
    Sentry.captureException(error);
  }, [error]);
  return (
    <PageContainer>
      <Stopped icon="caution" title="This page didn’t load" text="Something went wrong on our side. Your briefs and your shop are safe. If it keeps happening, write to us.">
        <Button size="lg" onClick={() => unstable_retry()}><Icon name="refresh" size={20} />Try again</Button>
        <Button size="lg" variant="secondary" asChild><Link href="/dashboard">Go to Home</Link></Button>
      </Stopped>
    </PageContainer>
  );
}
