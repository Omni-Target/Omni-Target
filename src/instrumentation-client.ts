import * as Sentry from "@sentry/nextjs";
import { sharedSentryOptions } from "@/lib/observability/sentry-options";
import { isReviewPath } from "@/modules/g2-review/path";

// Nothing about a G2 review may leave the browser, so a page loaded there sends no error, trace or breadcrumb. The review
// page reloads itself if it is reached any other way (components/g2-review/workspace.tsx).
Sentry.init({ ...sharedSentryOptions, enabled: !isReviewPath(window.location.pathname) });

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
