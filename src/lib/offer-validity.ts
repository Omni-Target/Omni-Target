/**
 * When the offers a brief states end (Phase 6, task 6). The brief's saved claim records hold the earliest end date of the
 * offers they rest on; the page, the PDF and the copied text show it, so the ads stop before the offer does. So does the record
 * of the merchant's own edits (`photo_review`, `line_edits`).
 */
export function savedOfferValidUntil(briefData: { evidence?: unknown; recovered_hooks_evidence?: unknown; photo_review?: unknown; line_edits?: unknown } | null | undefined): string | null {
  return [briefData?.evidence, briefData?.recovered_hooks_evidence, briefData?.photo_review, briefData?.line_edits]
    .map((record) => (record as { offerValidUntil?: unknown } | null | undefined)?.offerValidUntil)
    .filter((value): value is string => typeof value === "string" && !Number.isNaN(Date.parse(value)))
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0] ?? null;
}

const FORMAT = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" });

/** One line for the brief, or null when its copy states no offer. */
export function offerValidityText(validUntil: string | null | undefined): string | null {
  if (!validUntil || Number.isNaN(Date.parse(validUntil))) return null;
  return `Offer valid until ${FORMAT.format(new Date(validUntil))} UTC, from your Shopify discount. Stop these ads before then.`;
}
