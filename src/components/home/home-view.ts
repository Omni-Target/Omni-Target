import { confirmedParts } from "@/lib/store-confirmed";
import { listGatewayTestCandidates } from "@/lib/gateway-decision";
import type { StoreConfirmedParts, StoreData, StoreProduct } from "@/lib/store-data";
import type { StoreImportStatus } from "@/modules/insights/import-status";

/**
 * What Home may say (Phase 7). Pure: the stored snapshot and the server's word about the import go in. Each figure stands on its own
 * parts of the shop: it is there when those are confirmed, and otherwise null, which the page says in words. Never zero in its place.
 */
export type Snapshot = Pick<StoreData, "store" | "orders" | "products" | "customers"> & Partial<StoreData>;

export type HomeState =
  | "wait" // nothing known yet
  | "first-look" // the first reading goes on, and no product is in
  | "arriving" // products are in, orders are on their way
  | "home" // orders are in
  | "partial" // the reading ended without the orders
  | "not-read" // the reading ended without the products
  | "no-products" | "no-shop" | "reconnect" | "trouble";

export interface HomeQuestion {
  store: { connected: boolean; reauthRequired?: boolean; refreshing?: boolean; data?: unknown } | undefined;
  storeFailed: boolean;
  status: StoreImportStatus | undefined;
  statusFailed: boolean;
}

export function homeState({ store, storeFailed, status, statusFailed }: HomeQuestion): HomeState {
  if (store && !store.connected) return store.reauthRequired ? "reconnect" : "no-shop";
  const snapshot = (store?.data ?? null) as Snapshot | null, parts = snapshot ? confirmedParts(snapshot) : null;
  const reading = status?.reading ?? null, open = Boolean(reading && reading.phase !== "ended");
  // Orders that are read again count as on their way too; orders that were in stay in. Orders the server has read ("done") while the
  // figures held here lack them are a moment away: the page is fetching them, or the server is working them out. That is no failure.
  const ordersComing = Boolean(reading && ["waiting", "reading", "unknown", "done"].includes(reading.blocks.orders));
  if (snapshot && parts?.orders) return parts.products && !snapshot.products.length ? "no-products" : "home";
  if (snapshot && parts?.products) return !snapshot.products.length && !open ? "no-products" : ordersComing ? "arriving" : "partial";
  // Figures exist, and are being fetched: they are here in a moment, so nothing else is shown first.
  if (!store && !storeFailed && status?.snapshotAt) return "wait";
  if (status?.connected && (open || status.calculating)) return "first-look";
  if (store?.refreshing) return "wait";
  if (reading?.phase === "ended" && reading.blocks.products !== "done") return "not-read";
  if (storeFailed || (statusFailed && store)) return "trouble";
  return "wait";
}

export interface ShelfItem { id: string; name: string; picture: string | null; count: number }
export interface Todo { key: "tracking" | "costs" | "sold-out"; title: string; text: string; action: string; href: string }

const many = (count: number, one: string, more: string) => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
/** A Shopify title can be very long; a heading keeps its first words. */
export function shortName(name: string, most = 48): string {
  if (name.length <= most) return name;
  const cut = name.slice(0, most), space = cut.lastIndexOf(" ");
  return `${(space > most / 2 ? cut.slice(0, space) : cut).replace(/[\s,:;–-]+$/, "")}…`;
}

/** "3 January 2025", in the shop's own calendar as Shopify gave it. */
export function dayWords(iso: string | null | undefined): string | null {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : null;
}

const firstBuyers = (product: StoreProduct) => product.product_decision?.first_order_count ?? product.first_time_buyer_count ?? 0;

/** What people bought first, tallest first. Null while who bought what is not known. */
export function shelfOf(snapshot: Snapshot, parts: StoreConfirmedParts, most = 5): { items: ShelfItem[]; buyers: number | null } | null {
  if (!parts.products || !parts.orders || !parts.customers) return null;
  const items = snapshot.products.map((product) => ({ id: product.id, name: product.name, picture: product.image_url || null, count: firstBuyers(product) }))
    .filter((item) => item.count > 0).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, most);
  const decided = snapshot.products.find((product) => product.product_decision)?.product_decision?.identified_first_orders;
  return items.length ? { items, buyers: decided ?? snapshot.customers.total_count ?? null } : null;
}

/** The few products a page shows large: what can be bought and has a picture comes first, otherwise in the shop's own order. */
export function shownFirst(products: readonly StoreProduct[], most: number): StoreProduct[] {
  const later = (product: StoreProduct) => (product.in_stock === false ? 2 : 0) + (product.image_url ? 0 : 1);
  return [...products].sort((a, b) => later(a) - later(b)).slice(0, most);
}

/** Fewer orders than this, and nothing is said about what works. The same number the buying days need. */
export const ENOUGH_ORDERS = 20;

export interface Story { lines: string[]; lead: string | null; /** Too little to draw a conclusion from. */ early: boolean }

export interface HomeModel {
  parts: StoreConfirmedParts;
  shop: string;
  story: Story;
  since: string | null;
  shelf: { items: ShelfItem[]; buyers: number | null } | null;
  best: { product: StoreProduct; count: number; most: boolean; check: boolean } | null;
  products: { known: boolean; total: number; looked: number; inStock: number | null; soldOut: number | null };
  average: { value: number; orders30: number; few: boolean; prices: number[] } | null;
  returning: { rate: number; came: number; buyers: number; days: number | null } | null;
  orders: number | null;
  todos: Todo[];
  channels: Array<{ name: string; count: number }>;
  countries: Array<{ name: string; count: number }>;
}

const strong = (product: StoreProduct) => product.product_decision?.role_confidence !== "insufficient";

export function homeModel(snapshot: Snapshot, options: { trackingConfirmed: boolean | null }): HomeModel {
  const parts = confirmedParts(snapshot), { products, orders, customers } = snapshot;
  const shelf = shelfOf(snapshot, parts), count = orders.order_count;

  const list = listGatewayTestCandidates(products);
  const gateway = list.candidates[0] ?? null;
  // An emerging one may be written about first, but only a Gateway Product is said to bring new people in.
  const opens = [...list.candidates, ...list.held].find(({ product }) => (product.product_decision?.role ?? product.gateway_classification) === "Gateway")?.product ?? null;
  const returns = products.filter((product) => product.product_decision?.role === "Consideration" && strong(product) && product.id !== opens?.id)
    .sort((a, b) => b.product_decision!.later_order_count - a.product_decision!.later_order_count)[0] ?? null;

  const soldOut = parts.stock ? products.filter((product) => product.in_stock === false).length : null;
  const total = Math.max(snapshot.store.total_products ?? 0, products.length);
  const costless = products.filter((product) => product.unit_cost_coverage === "missing" || (product.unit_cost_coverage === undefined && product.unit_cost == null)).length;
  const orders30 = orders.orders_last_30_days ?? 0;
  const tallest = shelf?.items[0]?.count ?? 0;

  return {
    parts, shop: snapshot.store.name || snapshot.store.domain, since: dayWords(orders.oldest_order_date), shelf, orders: count,
    story: storyOf({ parts, count, opens, returns, shelf }),
    best: gateway ? { product: gateway.product, count: firstBuyers(gateway.product), most: firstBuyers(gateway.product) >= tallest && tallest > 0, check: gateway.readiness !== "planning_candidate" } : null,
    products: { known: parts.products, total, looked: products.length, soldOut, inStock: soldOut === null ? null : products.length - soldOut },
    average: parts.orders && count && orders.average_order_value ? {
      value: orders.average_order_value, orders30, few: orders30 < 10, // with none in 30 days the server uses its latest ones, and does not say how many
      prices: [...new Set(products.map((product) => product.price).filter((price) => price > 0))].sort((a, b) => a - b),
    } : null,
    returning: customers.total_count && customers.returning_count !== null ? {
      rate: customers.returning_count / customers.total_count, came: customers.returning_count, buyers: customers.total_count, days: orders.median_days_to_second_order ?? null,
    } : null,
    todos: [
      ...(options.trackingConfirmed === false ? [{ key: "tracking" as const, title: "We can’t tell if Meta is counting your sales", text: "If it isn’t, your ads can’t aim for purchases or report them.", action: "Set it", href: "/settings/costs" }] : []),
      ...(parts.products && costless ? [{ key: "costs" as const, title: `${many(costless, "product has", "products have")} no cost`, text: "Add it in Shopify and we can tell you what a sale earns.", action: "Show them", href: "/products?show=no-cost" }] : []),
      ...(soldOut ? [{ key: "sold-out" as const, title: `${many(soldOut, "product is", "products are")} sold out`, text: "An ad would send people to a page they can’t buy from.", action: "Show them", href: "/products?show=sold-out" }] : []),
    ],
    channels: (orders.acquisition_channels ?? []).filter((c) => c.source !== "recommended" && c.order_count > 0).map((c) => ({ name: c.channel, count: c.order_count })).slice(0, 4),
    countries: (orders.top_order_countries ?? []).filter((c) => c.order_count > 0).map((c) => ({ name: countryName(c.country), count: c.order_count })).slice(0, 4),
  };
}

function storyOf({ parts, count, opens, returns, shelf }: { parts: StoreConfirmedParts; count: number | null; opens: StoreProduct | null; returns: StoreProduct | null; shelf: HomeModel["shelf"] }): Story {
  if (count === 0) return { lines: ["You haven’t had any orders yet."], lead: "Once people start buying, we’ll show you what they choose first. You can already write a brief for any product.", early: true };
  if (opens || returns) return { lines: [...(opens ? [`New people start with ${shortName(opens.name)}.`] : []), ...(returns ? [opens ? `They come back for ${shortName(returns.name)}.` : `People come back for ${shortName(returns.name)}.`] : [])], lead: null, early: false };
  if (!parts.customers) return { lines: ["Your orders are in."], lead: "We can’t tell yet who is new and who came back, so we won’t name a product that brings new people in.", early: false };
  if (count !== null && count < ENOUGH_ORDERS) return { lines: ["It’s too early to say what brings people in."], lead: `You’ve had ${many(count, "order", "orders")} so far. That’s enough to show you, but not enough to give advice on.`, early: true };
  const [first, second] = shelf?.items ?? [];
  if (first && first.count >= 3 && first.count > (second?.count ?? 0)) return { lines: [`More new people start with ${shortName(first.name)} than with anything else.`], lead: null, early: false };
  return { lines: ["No single product brings new people in yet."], lead: "New people start with many different products, so we can’t name one.", early: false };
}

/** Shopify gives a name or a two-letter code. */
export function countryName(value: string): string {
  if (!/^[A-Z]{2}$/.test(value)) return value;
  try { return new Intl.DisplayNames(["en"], { type: "region" }).of(value) ?? value; } catch { return value; }
}
