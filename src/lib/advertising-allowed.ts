/**
 * Whether what is known about a product's economics allows it to be advertised (owner decision 2026-12-28, "useful from
 * day one"). GO and PILOT do. So does INSUFFICIENT_DATA when only costs, rates or history are missing: they stop the profit
 * calculation, and nothing else. A product without a price, or a store without a currency, still cannot be advertised, and a
 * certain loss (DO_NOT_LAUNCH) or a restriction (BLOCKED) is never overridden.
 *
 * The one place that says so: the brief gate, the readiness check and the guidance all ask here.
 */
export type EconomicsVerdict = "GO" | "PILOT" | "DO_NOT_LAUNCH" | "INSUFFICIENT_DATA" | "BLOCKED";

/** Missing facts no ad can do without. Every other missing input is about cost, tax or history. */
export const NEEDED_TO_ADVERTISE: readonly string[] = ["PRICE_UNKNOWN", "SHOP_CURRENCY_UNKNOWN"];

export function advertisingAllowed(verdict: EconomicsVerdict, reasonCodes: readonly string[]): boolean {
  if (verdict === "GO" || verdict === "PILOT") return true;
  return verdict === "INSUFFICIENT_DATA" && !reasonCodes.some((code) => NEEDED_TO_ADVERTISE.includes(code));
}
