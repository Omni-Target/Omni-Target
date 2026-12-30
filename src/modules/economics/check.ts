import type { CostState, MissingPart, ProductMoney } from "@/lib/product-check";
import { money } from "./money";
import type { ReasonCode } from "./reasons";
import type { ProductRecommendation } from "./recommend";

/** The engine's lines for one product, gathered into the few parts a merchant thinks in. Nothing is worked out again: they are added up. */
const PART: Partial<Record<ReasonCode, MissingPart>> = {
  PRICE_UNKNOWN: "price", UNIT_COST_MISSING: "cost", UNIT_COST_PARTIAL: "cost", UNIT_COST_ZERO: "cost", UNIT_COST_CURRENCY_MISMATCH: "cost",
  LANDED_COST_UNCONFIRMED: "import", SHIPPING_COST_MISSING: "delivery", FULFILMENT_COST_MISSING: "delivery", PAYMENT_FEES_MISSING: "fees",
  SELLING_FEES_UNCONFIRMED: "fees", RETURN_COST_MISSING: "returns", RETURN_RATE_UNVERIFIED: "returns", DISCOUNT_RATE_UNKNOWN: "discounts", TAX_RATE_UNKNOWN: "tax",
};
const COST: Array<[ReasonCode, CostState]> = [["UNIT_COST_MISSING", "missing"], ["UNIT_COST_ZERO", "zero"], ["UNIT_COST_CURRENCY_MISMATCH", "other_currency"], ["UNIT_COST_PARTIAL", "partial"]];

export function productMoney({ verdict, notes, economics }: ProductRecommendation): ProductMoney | null {
  const { currency, lines, missing } = economics;
  if (!currency) return null;
  const m = money(currency);
  const sum = (...keys: Array<keyof typeof lines>) => {
    const amounts = keys.map((key) => lines[key].amount);
    return amounts.some((amount) => amount === null) ? null : m.major(amounts.reduce<number>((total, amount) => total + Math.round((amount as number) * m.scale), 0));
  };
  return {
    currency, units_per_order: economics.units_per_order,
    taken: sum("gross_revenue", "shipping_revenue"), product: sum("product_cost", "landed_cost"), delivery: sum("shipping_cost", "fulfilment_cost"),
    fees: sum("payment_fees", "selling_fees"), given_back: sum("discounts", "refunds", "tax_included", "return_handling"),
    kept: economics.contribution, at_most: economics.contribution === null ? economics.contribution_upper_bound : null, ad_limit: economics.break_even_cpa,
    loses: verdict === "DO_NOT_LAUNCH", orders_read: !notes.includes("ORDERS_NOT_READ"),
    estimated: Object.values(lines).some((line) => line.amount !== null && line.amount !== 0 && (line.provenance === "store_proxy" || line.provenance === "merchant_estimate")),
    cost: COST.find(([code]) => missing.includes(code))?.[1] ?? "known",
    missing: [...new Set(missing.map((code) => PART[code]).filter((part): part is MissingPart => part !== undefined))],
  };
}
