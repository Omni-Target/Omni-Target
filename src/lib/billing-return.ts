/** Why a return from Shopify's billing added no credits. The callback names the reason; the Credits page has the words for it. */
export const NO_CREDITS = ["not_paid", "waiting", "review", "already_added", "test", "signed_out", "other_shop", "unverified"] as const;
export type NoCredits = (typeof NO_CREDITS)[number];
export const isNoCredits = (value: unknown): value is NoCredits => NO_CREDITS.includes(value as NoCredits);
