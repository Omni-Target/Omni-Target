/**
 * What a product's page may say about its money and its shop checks (Phase 7). The server works it out from the same engines a brief uses
 * and records nothing; the page only words it. Client-safe.
 */

/** A part of the sum that is not known yet, and so keeps us from saying what a sale leaves. */
export type MissingPart = "price" | "cost" | "import" | "delivery" | "fees" | "returns" | "discounts" | "tax";
/** What Shopify's unit cost lacks: nothing, all of it, some variants, or it says zero or is in another currency. */
export type CostState = "known" | "missing" | "partial" | "zero" | "other_currency";

/** An average order holding this product, in the shop's currency. Each part is null when it is not known, never zero in its place. */
export interface ProductMoney {
  currency: string;
  units_per_order: number;
  /** What the buyer pays, delivery included. The parts below and `kept` add up to it. */
  taken: number | null;
  product: number | null;
  delivery: number | null;
  fees: number | null;
  /** Discounts, refunds, tax inside the price, and handling what comes back. */
  given_back: number | null;
  kept: number | null;
  /** With parts missing: what stays at most. */
  at_most: number | null;
  /** What an ad may cost for each sale before it loses money. */
  ad_limit: number | null;
  /** The engine expects ads for it to lose money. The merchant decides (D22). */
  loses: boolean;
  /** Some of it rests on the shop's average or the merchant's own estimate, not on this product's orders. */
  estimated: boolean;
  orders_read: boolean;
  cost: CostState;
  missing: MissingPart[];
}

export interface ShopCheck { key: string; status: "pass" | "attention" | "fail" | "unknown"; blocking: boolean; evidence: string }
export interface ProductShop {
  status: "READY" | "NEEDS_ATTENTION" | "NOT_READY";
  launch: "blocked" | "unconfirmed" | null;
  /** The country the ads would run in, as a two-letter code. */
  country: string | null;
  checks: ShopCheck[];
}

export interface ProductCheck {
  product_id: number;
  checked_at: string;
  /** The product in the merchant's own Shopify admin. */
  shopify_url: string;
  /** Null when the shop's currency is not known: nothing can be worked out then. */
  money: ProductMoney | null;
  shop: ProductShop | null;
}
