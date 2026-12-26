/**
 * The buttons a brief may use and Meta's name for each (Phase 6, task 5; I4). Which of them suit one product is decided
 * from its evidence, before the model is called (briefs/evidence-package/cta-eligibility.ts). Raise the version when the
 * mapping, or a rule there, changes.
 */
export const CTA_MAP_VERSION = 1;

/** Meta's `call_to_action.type` for each button, in the order the model is offered them. */
export const META_CTA_TYPES = Object.freeze({
  "Shop Now": "SHOP_NOW",
  "Learn More": "LEARN_MORE",
  "Order Now": "ORDER_NOW",
  "Get Offer": "GET_OFFER",
  "Sign Up": "SIGN_UP",
  "Book Now": "BOOK_NOW",
  "Contact Us": "CONTACT_US",
} as const);

export type CtaLabel = keyof typeof META_CTA_TYPES;
export const CTA_LABELS: readonly CtaLabel[] = Object.freeze(Object.keys(META_CTA_TYPES) as CtaLabel[]);

/**
 * The check of these values against Meta's reference for the pinned API version: read from Meta's own page, the `type`
 * enum of Ad Creative Link Data Call To Action. A value not in `confirmed` is never offered. cta.test.ts fails when the
 * pinned version moves on without a new check.
 */
export const META_CTA_CHECK = Object.freeze({
  apiVersion: "v25.0",
  checkedOn: "2026-12-26",
  source: "https://developers.facebook.com/docs/marketing-api/reference/ad-creative-link-data-call-to-action/v25.0",
  confirmed: Object.freeze(["SHOP_NOW", "LEARN_MORE", "ORDER_NOW", "GET_OFFER", "SIGN_UP", "BOOK_NOW", "CONTACT_US"]) as readonly string[],
});

/** The given buttons that Meta's reference confirms, in the fixed order. */
export function confirmedCtas(suitable: ReadonlySet<CtaLabel>, confirmed: readonly string[] = META_CTA_CHECK.confirmed): CtaLabel[] {
  return CTA_LABELS.filter((label) => suitable.has(label) && confirmed.includes(META_CTA_TYPES[label]));
}
