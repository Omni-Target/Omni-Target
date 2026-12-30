import type { TipName } from "@/components/ui/help-tip";
import type { ProductMoney } from "@/lib/product-check";
import type { StoreProduct } from "@/lib/store-data";

/**
 * The merchant's costs, expected rates and advertising limits (Phase 4, task 8; Claude Design, file 07 S05 to S08). None is a default
 * and none is needed to write a brief. An empty field is unknown, "Doesn't apply" is the merchant's word that a cost is zero, and an
 * expected rate only counts while the shop has no history of its own. PUT /api/economics/inputs and the database check them again.
 */
export type InputState = "merchant_entered" | "confirmed_none" | "merchant_estimate";
export interface StoredInput { key: string; value: number; state: InputState; entered_at: string }
export interface StoredInputs { currency: string | null; inputs: StoredInput[] }
export interface Field { key: string; label: string; kind: "money" | "percent" | "choice"; none?: string; estimate?: true; hint?: string; tip?: TipName; /** The largest share the database takes. */ most?: number }
export interface Entry { text: string; none: boolean }
export type Entries = Record<string, Entry>;

export const COST_GROUPS: Array<{ title: string; lead?: string; fields: Field[] }> = [
  { title: "Fees", fields: [
    { key: "payment_rate", label: "Payment processing rate", kind: "percent", none: "Doesn’t apply", tip: "fees", most: 20 },
    { key: "payment_fixed_fee", label: "Fixed payment fee per order", kind: "money", none: "Doesn’t apply" },
    { key: "selling_fee_rate", label: "Other selling fees", kind: "percent", none: "Doesn’t apply", tip: "selling", most: 50 },
  ] },
  { title: "Getting it to the buyer", fields: [
    { key: "shipping_cost_per_order", label: "Shipping cost per order", kind: "money", none: "Doesn’t apply" },
    { key: "fulfilment_cost_per_order", label: "Fulfilment cost per order", kind: "money", none: "Doesn’t apply", tip: "fulfil" },
    { key: "fulfilment_cost_per_unit", label: "Fulfilment cost per unit", kind: "money", none: "Doesn’t apply" },
    { key: "landed_cost_rate", label: "Landed costs not in your Shopify unit cost", kind: "percent", none: "Already in unit cost", tip: "landed", most: 500 },
    { key: "return_handling_cost", label: "Cost of handling one return", kind: "money", none: "Doesn’t apply" },
  ] },
  { title: "What usually happens", lead: "We go by your orders first, and only use these numbers when your orders don’t show it.", fields: [
    { key: "expected_discount_rate", label: "Expected discount", kind: "percent", estimate: true, hint: "Of the price", most: 100 },
    { key: "expected_refund_rate", label: "Expected refunds", kind: "percent", estimate: true, hint: "Of what you earn", most: 100 },
    { key: "expected_return_rate", label: "Expected returns", kind: "percent", estimate: true, hint: "Out of 100 orders", most: 100 },
    { key: "price_tax_rate", label: "Tax included in your prices", kind: "percent", none: "No tax", hint: "Your VAT or GST rate", most: 100 },
  ] },
];
export const COST_FIELDS = COST_GROUPS.flatMap((group) => group.fields);

export const LIMIT_FIELDS: Field[] = [
  { key: "ad_monthly_limit", label: "Total advertising per month", kind: "money" },
  { key: "ad_test_limit", label: "Most for one product test", kind: "money" },
  { key: "ad_daily_limit", label: "Most per day for one product", kind: "money" },
  { key: "ad_max_loss", label: "Most you will lose on one test", kind: "money", hint: "Leave it empty if you haven’t decided yet." },
];
/** Stored as a number: 0 when the order is placed, 1 when it is paid. */
export const PURCHASE_FIELD: Field = { key: "purchase_event_basis", label: "When does Meta count a purchase?", kind: "choice" };

export function entriesOf(fields: readonly Field[], inputs: readonly StoredInput[]): Entries {
  return Object.fromEntries(fields.map((field) => {
    const saved = inputs.find((input) => input.key === field.key);
    if (!saved || saved.state === "confirmed_none") return [field.key, { text: "", none: Boolean(saved) }];
    const value = Number(saved.value), text = field.kind === "percent" ? String(Math.round(value * 1e6) / 1e4) : field.kind === "money" && /^\d+\.\d$/.test(String(value)) ? value.toFixed(2) : String(value);
    return [field.key, { text, none: false }];
  }));
}

/** A number as people write it: "1,000.50", "1 000" and "2,9" alike. Null when it is none. */
export function numberIn(text: string): number | null {
  const tidy = text.replace(/\s/g, ""), plain = /^\d*,\d{1,2}$/.test(tidy) ? tidy.replace(",", ".") : tidy.replace(/,(?=\d{3}(\D|$))/g, "");
  return /^(\d+\.?\d*|\.\d+)$/.test(plain) ? Number(plain) : null;
}

/** What is wrong with an entry, in the merchant's words, or null. */
export function wrongWith(field: Field, entry: Entry): string | null {
  if (entry.none || !entry.text.trim()) return null;
  const n = numberIn(entry.text);
  if (n === null) return "Write this as a number, like 2.9.";
  if (field.most === undefined || n <= field.most) return null;
  const tenth = Math.round(n * 10) / 100;
  return field.most <= 50 ? `${n}% is very high.${tenth <= field.most ? ` Did you mean ${tenth}?` : ""}` : `This can’t be more than ${field.most}%.`;
}

export type InputChange = { key: string; state: "cleared" } | { key: string; value: number; state: InputState };
/** What to send: every field that says something, and the ones that were emptied. Only for entries nothing is wrong with. */
export function changesOf(fields: readonly Field[], entries: Entries, stored: readonly StoredInput[]): InputChange[] {
  return fields.flatMap((field): InputChange[] => {
    const entry = entries[field.key]!, n = numberIn(entry.text);
    if (entry.none) return [{ key: field.key, value: 0, state: "confirmed_none" }];
    if (n === null) return stored.some((input) => input.key === field.key) ? [{ key: field.key, state: "cleared" }] : [];
    return [{ key: field.key, value: field.kind === "percent" ? n / 100 : n, state: field.estimate ? "merchant_estimate" : "merchant_entered" }];
  });
}

/** One sale of a product with the numbers in the form, by the engine's own sum (modules/economics/contribution.ts) for one unit and no order history. */
export function exampleSale(product: Pick<StoreProduct, "price" | "unit_cost">, entries: Entries, currency: string): ProductMoney {
  const cents = (n: number) => Math.round(n * 100) / 100;
  const of = (key: string): number | null => { const entry = entries[key], n = entry ? numberIn(entry.text) : null; return entry?.none ? 0 : n; };
  const share = (key: string) => { const n = of(key); return n === null ? null : n / 100; };
  const missing = new Set<ProductMoney["missing"][number]>(), need = (value: number | null, part: ProductMoney["missing"][number]) => { if (value === null) missing.add(part); return value ?? 0; };
  const price = product.price, cost = product.unit_cost ?? 0, tax = share("price_tax_rate") ?? 0, returns = share("expected_return_rate") ?? 0;
  const asked = price * (1 - (share("expected_discount_rate") ?? 0)), refunded = asked * (share("expected_refund_rate") ?? 0), taxed = (asked - refunded) * (tax / (1 + tax)), net = asked - refunded - taxed;
  const goods = cents(cost + cost * need(share("landed_cost_rate"), "import"));
  const rate = share("payment_rate"), fixed = of("payment_fixed_fee"), selling = share("selling_fee_rate");
  const fees = cents(asked * need(rate, "fees") + need(fixed, "fees") + net * need(selling, "fees"));
  const parts = ["shipping_cost_per_order", "fulfilment_cost_per_order", "fulfilment_cost_per_unit"].map(of), delivery = cents(parts.reduce<number>((sum, part) => sum + need(part, "delivery"), 0));
  const handling = returns > 0 ? returns * need(of("return_handling_cost"), "returns") : 0, back = cents(price - asked + refunded + taxed + handling);
  const left = cents(price - goods - fees - delivery - back), known = missing.size === 0;
  return {
    currency, units_per_order: 1, taken: price, product: goods, delivery: parts.every((part) => part === null) ? null : delivery, fees: rate === null && fixed === null && selling === null ? null : fees, given_back: back,
    kept: known ? left : null, at_most: known ? null : left, ad_limit: null, loses: left <= 0, estimated: false, orders_read: false, cost: "known", missing: [...missing],
  };
}
