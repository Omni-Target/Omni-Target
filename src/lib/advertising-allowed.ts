/**
 * Whether a product may be advertised, from what is known about its economics (owner decisions 2026-12-28). The merchant has
 * the final say, so only two things say no: a restriction (BLOCKED), and a missing fact no ad can do without (the price, the
 * store's currency). Missing costs, rates or history stop the profit calculation, and nothing else. A product that the
 * evidence says will lose money (DO_NOT_LAUNCH) gets its brief with a plain warning in the budget section
 * (brief-economics.ts), and no recommended budget.
 *
 * The one place that says so: the brief gate, the readiness check and the guidance all ask here.
 */
export type EconomicsVerdict = "GO" | "PILOT" | "DO_NOT_LAUNCH" | "INSUFFICIENT_DATA" | "BLOCKED";

/** Missing facts no ad can do without. Every other missing input is about cost, tax or history. */
export const NEEDED_TO_ADVERTISE: readonly string[] = ["PRICE_UNKNOWN", "SHOP_CURRENCY_UNKNOWN"];

export function advertisingAllowed(verdict: EconomicsVerdict, reasonCodes: readonly string[]): boolean {
  if (verdict === "INSUFFICIENT_DATA") return !reasonCodes.some((code) => NEEDED_TO_ADVERTISE.includes(code));
  return verdict !== "BLOCKED";
}
