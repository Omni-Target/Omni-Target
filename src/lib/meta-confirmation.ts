/**
 * The rules of Meta's that no computer check covers, which the merchant confirms before using a brief (owner decision RA-5,
 * 2026-12-27). A version records them when it is written (`brief_data.policy.merchant_checks`), and the database records who
 * confirmed them and when. The review step, the brief page, the copied text and the PDF say the same. A confirmation is the
 * merchant's own word: no text may call it a check by Omnitarget, or Meta's approval. Pure; shared by the server and the page.
 */
export const MAX_MERCHANT_CHECKS = 10;
export const MAX_MERCHANT_CHECK = 300;
export const META_CHECKS_HEADING = "Meta's rules that no computer checked";
export const CONFIRM_FIRST = "Please confirm the points our computer check can't read before you use this brief.";

type Fields = Record<string, unknown>;
const fields = (value: unknown): Fields => (value && typeof value === "object" && !Array.isArray(value) ? value as Fields : {});

/** What the merchant is asked to look at, in the words the version recorded. Empty for a product without such a rule. */
export function merchantChecks(brief: unknown): string[] {
  const checks = fields(fields(brief).policy).merchant_checks;
  return Array.isArray(checks)
    ? checks.map((check) => fields(check).text).filter((text): text is string => typeof text === "string" && text !== "").slice(0, MAX_MERCHANT_CHECKS).map((text) => text.slice(0, MAX_MERCHANT_CHECK))
    : [];
}

/** Whether a saved version still waits for its creator's confirmation. */
export const needsConfirmation = (version: { brief_data?: unknown; policy_acknowledgement?: unknown }): boolean =>
  merchantChecks(version.brief_data).length > 0 && !version.policy_acknowledgement;

/** The lines a copied brief and its PDF carry; none when there was nothing to confirm. */
export function confirmationLines(checks: readonly string[], confirmed: boolean): string[] {
  return checks.length ? [...checks, confirmed ? "Confirmed by the person who made this brief. That is not Meta's approval." : "Not confirmed yet."] : [];
}
