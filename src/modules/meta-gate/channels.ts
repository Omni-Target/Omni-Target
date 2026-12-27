/**
 * The channel a brief is written for (OT-ONEOFF-01, PR F; Revision 2 section 2.5). A brief request may name a platform;
 * only Meta briefs can be written. Every other channel of the governed registry (policy/rulesets/channels.json; a test
 * pins the two together) is refused as unsupported, and any other text is an invalid request. Pure.
 */
export const META_PLATFORMS = ["meta", "facebook", "instagram"] as const;
export const UNSUPPORTED_PLATFORMS = ["google", "tiktok", "pinterest", "email", "direct", "referral", "in_person", "shop_app", "other_social"] as const;
export const PLATFORMS = [...META_PLATFORMS, ...UNSUPPORTED_PLATFORMS] as const;
export type Platform = (typeof PLATFORMS)[number];

/** The generation channel for a request's platform; Meta when it names none. Null: a channel no brief is written for. */
export function generationChannel(platform: Platform | undefined): "meta" | null {
  return platform === undefined || (META_PLATFORMS as readonly string[]).includes(platform) ? "meta" : null;
}
