import { ENOUGH_ORDERS, shortName, shownFirst, type Snapshot } from "@/components/home/home-view";
import type { GlyphName } from "@/components/ui/icon";
import type { TipName } from "@/components/ui/help-tip";
import { compareProductsForTest, listGatewayTestCandidates } from "@/lib/gateway-decision";
import type { ProductMoney } from "@/lib/product-check";
import { confirmedParts } from "@/lib/store-confirmed";
import type { StoreProduct } from "@/lib/store-data";

/**
 * What the Products pages may say about a product (Phase 7; Claude Design, file 03). Pure: the stored snapshot goes in, plain words come
 * out. What rests on a part of the shop that is not confirmed is null here, and the page says so.
 */
export const SHOWS = { all: "All", "in-stock": "In stock", "sold-out": "Sold out", gateway: "Gateway", "no-cost": "No cost yet" } as const;
export type Show = keyof typeof SHOWS;
export const SORTS = { best: "Best for new customers", "price-high": "Price: high to low", "price-low": "Price: low to high", left: "After product cost: high to low", name: "Name: A to Z" } as const;
export type Sort = keyof typeof SORTS;
export const isShow = (value: string | null): value is Show => value !== null && Object.hasOwn(SHOWS, value);
export const isSort = (value: string | null): value is Sort => value !== null && Object.hasOwn(SORTS, value);

export interface RoleWords { name: string; short: string; glyph: GlyphName; tip: TipName }
const ROLES: Record<string, RoleWords> = {
  Gateway: { name: "Gateway Product", short: "Gateway Product", glyph: "role/gateway", tip: "gateway" },
  Hybrid: { name: "Sells to New and Returning Customers", short: "New and returning", glyph: "role/both", tip: "both" },
  Consideration: { name: "Repeat Favorite", short: "Repeat Favorite", glyph: "role/repeat", tip: "repeat" },
  "Insufficient Data": { name: "Insufficient Data", short: "Insufficient Data", glyph: "role/few", tip: "few" },
};
const roleOf = (product: StoreProduct) => product.product_decision?.role ?? product.gateway_classification;
export const roleWords = (product: StoreProduct): RoleWords | null => { const role = roleOf(product); return role ? ROLES[role] ?? null : null; };

/** People whose first order had it. Null: who bought what is not known. */
export const firstOrders = (product: StoreProduct): number | null => product.product_decision?.first_order_count ?? product.first_time_buyer_count ?? null;

const costless = (product: StoreProduct) => product.unit_cost_coverage === "missing" || (product.unit_cost_coverage === undefined && product.unit_cost == null);

/** What Shopify itself is missing for an ad, from the stored product alone; the product's own page runs all nine checks. */
export interface Lacks { sold: "out" | "unknown" | null; missing: string[] }
export function lacks(product: StoreProduct): Lacks {
  const flag = (field: string) => product.quality?.flags[field], missing: string[] = [];
  const images = flag("images"), description = flag("description");
  if (images ? images.state === "empty" || images.state === "missing" : !product.image_url) missing.push(images?.reason === "no_featured" ? "No main picture" : "No picture");
  if (description ? description.state === "empty" : !product.description) missing.push("No description");
  if (flag("price")?.reason === "zero_price") missing.push("No price on some options");
  if (costless(product)) missing.push("No cost yet");
  if (flag("compare_at_price")?.reason === "not_above_price") missing.push("Old price isn’t higher");
  return { sold: product.in_stock === false ? "out" : product.in_stock === null ? "unknown" : null, missing };
}

/** What a list shows of a product. The rest of it is read when the product itself is opened. */
export type ListedProduct = Pick<StoreProduct, "id" | "name" | "price" | "image_url" | "in_stock">;
export interface Row {
  product: ListedProduct;
  first: number | null;
  role: RoleWords | null;
  /** The price less what the product costs. Delivery and fees are not in it, so it is never called what a merchant keeps. */
  left: number | null;
  lacks: Lacks;
}
const listed = ({ id, name, price, image_url, in_stock }: StoreProduct): ListedProduct => ({ id, name, price, image_url, in_stock });
const rowOf = (product: StoreProduct): Row => ({ product: listed(product), first: firstOrders(product), role: roleWords(product), left: product.price_less_unit_cost ?? null, lacks: lacks(product) });

const FITS: Record<Show, (product: StoreProduct) => boolean> = {
  all: () => true, "in-stock": (p) => p.in_stock === true, "sold-out": (p) => p.in_stock === false, gateway: (p) => roleOf(p) === "Gateway", "no-cost": costless,
};
const byName = (a: StoreProduct, b: StoreProduct) => a.name.localeCompare(b.name);
const lastWhenUnknown = (a: number | null | undefined, b: number | null | undefined) => (b ?? -Infinity) - (a ?? -Infinity) || 0;
const ORDER: Record<Sort, (a: StoreProduct, b: StoreProduct) => number> = {
  best: (a, b) => compareProductsForTest(a, b) || (firstOrders(b) ?? 0) - (firstOrders(a) ?? 0),
  "price-high": (a, b) => b.price - a.price, "price-low": (a, b) => a.price - b.price,
  left: (a, b) => lastWhenUnknown(a.price_less_unit_cost, b.price_less_unit_cost), name: byName,
};

/** What is true of the whole shop, worked out where the whole shop is: on the server. */
export interface CatalogueSummary {
  /** Every product of the shop, and how many of them were compared (a very large shop: the first 1,000). */
  total: number;
  stored: number;
  /** How many each filter holds. A filter whose answer is not known yet is left out. */
  counts: Partial<Record<Show, number>>;
  /** The most first orders of any product: what the bars are drawn against. */
  most: number;
  /** Few orders, or who bought what is not known: large pictures instead of columns with nothing in them. */
  large: boolean;
  /** Every price in the shop once, lowest first. */
  prices: number[];
  /** The products worth advertising to new people, best first, and how many are held back. */
  queue: string[];
  held: number;
}
const QUEUE = 200;

export function summarise(snapshot: Snapshot): CatalogueSummary {
  const { products } = snapshot, parts = confirmedParts(snapshot), whoIsKnown = products.some((product) => firstOrders(product) !== null);
  const count = (key: Show) => products.filter(FITS[key]).length, list = listGatewayTestCandidates(products);
  return {
    total: Math.max(snapshot.store.total_products ?? 0, products.length), stored: products.length,
    counts: { all: products.length, ...(parts.stock ? { "in-stock": count("in-stock"), "sold-out": count("sold-out") } : {}), ...(whoIsKnown ? { gateway: count("gateway") } : {}), "no-cost": count("no-cost") },
    most: Math.max(0, ...products.map((product) => firstOrders(product) ?? 0)),
    large: !whoIsKnown || (snapshot.orders.order_count ?? 0) < ENOUGH_ORDERS || products.length <= 6,
    prices: [...new Set(products.map((product) => product.price).filter((price) => price > 0))].sort((a, b) => a - b),
    queue: list.candidates.slice(0, QUEUE).map((one) => String(one.product.id)), held: list.held.length,
  };
}
export const summaryOf = (snapshot: Snapshot): CatalogueSummary => snapshot.catalogue ?? summarise(snapshot);

export interface CatalogueQuestion { search: string; show: Show; sort: Sort }

/** Every product that fits, in order. */
export function rowsOf(products: readonly StoreProduct[], { search, show, sort }: CatalogueQuestion): Row[] {
  const words = search.trim().toLowerCase();
  return products.filter((product) => FITS[show](product) && (!words || [product.name, product.product_type, product.collection].some((text) => text?.toLowerCase().includes(words))))
    .sort((a, b) => ORDER[sort](a, b) || byName(a, b)).map(rowOf);
}

/** One page of the products that fit: all that a page of the app asks for. */
export interface CataloguePage { rows: Row[]; /** How many fit, over all pages. */ matches: number; page: number; pages: number }
export function pageOf(products: readonly StoreProduct[], question: CatalogueQuestion, page: number, size: number): CataloguePage {
  const rows = rowsOf(products, question), pages = Math.max(1, Math.ceil(rows.length / size)), at = Math.min(Math.max(1, page), pages);
  return { rows: rows.slice((at - 1) * size, at * size), matches: rows.length, page: at, pages };
}

/** The products the pages lead with: Home's shelf and story, the studio's first choice, the queue for Meta's check and the example in Settings. */
export function leadingProducts(snapshot: Snapshot): StoreProduct[] {
  const { products } = snapshot, list = listGatewayTestCandidates(products), best = [...products].sort((a, b) => ORDER.best(a, b) || byName(a, b)), { currency } = snapshot.store;
  const first = products.filter((product) => (firstOrders(product) ?? 0) > 0).sort((a, b) => firstOrders(b)! - firstOrders(a)! || byName(a, b));
  const back = products.filter((product) => product.product_decision?.role === "Consideration" && product.product_decision.role_confidence !== "insufficient")
    .sort((a, b) => b.product_decision!.later_order_count - a.product_decision!.later_order_count);
  const costed = best.find((one) => one.price > 0 && (one.unit_cost ?? 0) > 0 && (!one.unit_cost_currency || one.unit_cost_currency === currency));
  const kept = new Set<StoreProduct | undefined>([
    ...first.slice(0, 6), ...best.slice(0, 6), ...list.candidates.slice(0, 5).map((one) => one.product), ...list.held.slice(0, 2).map((one) => one.product), ...back.slice(0, 2), ...shownFirst(products, 6), costed,
  ]);
  return products.filter((product) => kept.has(product)); // in the shop's own order, as they stood
}

const SMALL = ["Nobody", "One person", "Two people", "Three people", "Four people", "Five people", "Six people", "Seven people", "Eight people", "Nine people"];
const people = (count: number) => SMALL[count] ?? `${count.toLocaleString("en")} people`;

/** One sentence about the product: what a merchant should know first. `whole`: every product of the shop was compared, not only the first 1,000. */
export function heroSentence(product: StoreProduct, { most, orders, money, whole = true }: { most: number; orders: "known" | "coming" | "unknown"; money: ProductMoney | null; whole?: boolean }): string {
  const first = firstOrders(product), role = roleOf(product), strong = product.product_decision?.role_confidence === "strong";
  if (product.in_stock === false) return "It’s sold out, so an ad would send people to a page where they can’t buy it.";
  if (money?.loses) return money.kept !== null && money.kept <= 0 ? "A sale leaves you nothing, so there’s nothing to pay for an ad with." : "A sale leaves you almost nothing to pay for an ad.";
  const cost = costless(product) ? " Add its cost in Shopify and we can tell you what a sale earns." : "";
  if (orders === "coming") return "Your orders are still on their way, so we can’t say yet who buys it. You can already write a brief.";
  if (orders === "unknown" || first === null) return "We can’t tell who buys it first, so we won’t guess. You can still write a brief.";
  if (first === 0 && !role) return `Nobody has bought it first yet, so it’s too early to say who it’s for.${cost}`;
  if (role === "Gateway") return `${first > 0 && first >= most ? `More new customers start with this product than with ${whole ? "anything else you sell" : "any other product we could compare"}.` : "It turns up more in first orders than in later ones, so it tends to bring new people in."} ${strong ? "We think it’s a solid gateway product." : "It’s an early sign, so start with a small test."}`;
  if (role === "Consideration") return `It turns up more in later orders than in first ones, so it tends to bring people back.${cost}`;
  if (role === "Hybrid") return `New and returning customers both buy this one.${cost}`;
  return `${people(first)} ${first === 0 ? "has started with it yet" : first === 1 ? "has started with it" : "have started with it"}, so it’s too early to say who it’s for. That isn’t a bad sign.`;
}

/** Who bought it first, for the drawing. `back` holds those we saw again within 60 days. */
export interface FirstBuyers { first: number; back: number; all: number }
export function firstBuyersOf(product: StoreProduct): FirstBuyers | null {
  const decision = product.product_decision;
  if (!decision) return null;
  return { first: decision.first_order_count, back: Math.min(decision.first_order_count, decision.follow_up_60d.buyers_with_another_order), all: Math.max(decision.identified_first_orders, decision.first_order_count) };
}

/** How the dots stand: few people are drawn large, and above 1,500 one dot is several of them. */
export function dotsOf({ first, back, all }: FirstBuyers, columns: number): { per: number; dots: { back: number; first: number; all: number }; columns: number } {
  const per = all <= 1_500 ? 1 : [2, 5, 10, 20, 50, 100, 200, 500, 1_000].find((step) => all / step <= 1_500) ?? Math.ceil(all / 1_500);
  const dot = (count: number) => (count === 0 ? 0 : Math.max(1, Math.round(count / per)));
  const dots = { back: dot(back), first: Math.max(dot(first), dot(back)), all: Math.max(1, Math.round(all / per)) };
  return { per, dots: { ...dots, all: Math.max(dots.all, dots.first) }, columns: Math.min(columns, dots.all <= 40 ? 20 : dots.all <= 200 ? Math.ceil(columns / 2) : columns) };
}

export { shortName };
