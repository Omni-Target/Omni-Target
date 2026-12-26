/** The G2 review page's address, and the headers that keep what is on it in the browser. No imports: next.config.ts reads it. */
export const REVIEW_PATH = "/g2/review";
export const isReviewPath = (pathname: string) => pathname === "/g2" || pathname.startsWith("/g2/");

/**
 * The Clerk host a publishable key names: `pk_test_` or `pk_live_`, then the host and a `$` in base64. The review page has
 * no sign-in, but the app's shared layout loads Clerk on every page.
 */
export function clerkHost(publishableKey: string | undefined): string | null {
  const encoded = /^pk_(?:test|live)_([A-Za-z0-9+/=]+)$/.exec(publishableKey ?? "")?.[1];
  const host = encoded ? atob(encoded).replace(/\$$/, "") : "";
  return /^[a-z0-9.-]+$/i.test(host) ? host : null;
}

/** Replaces the app's Content-Security-Policy on /g2: scripts may connect only to this origin and Clerk, and no form posts elsewhere. */
export function reviewSecurityHeaders(publishableKey: string | undefined) {
  const host = clerkHost(publishableKey);
  return [
    { key: "Content-Security-Policy", value: `frame-ancestors 'self'; connect-src 'self'${host ? ` https://${host}` : ""}; form-action 'self'; base-uri 'self'; object-src 'none'` },
    { key: "Cache-Control", value: "private, no-store" },
    { key: "X-Robots-Tag", value: "noindex, nofollow" },
    { key: "Referrer-Policy", value: "no-referrer" },
  ];
}
