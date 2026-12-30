import type { ImportDomain } from "@/modules/capacity/projection";

/**
 * What Omnitarget has really read of a shop (Phase 7). Pure: the import records, the shop's recorded access and the time its
 * settings were stored go in; one word per block comes out. A block is `done` only on the server's own confirmation, and the
 * status of a whole import never confirms a block: an import also ends as "succeeded" when a part was skipped for lack of
 * permission.
 *
 *  - products, stock, orders: their own entry in the import's coverage, written as each part finishes;
 *  - customers: read before the orders, but who came back is worked out after them, when the import ends;
 *  - shop: its settings are stored apart from the import (shop_context).
 *
 * The latest reading of a part decides it. A scoped import (0039) says nothing about the parts it leaves out.
 */
export const BLOCKS = ["products", "stock", "orders", "customers", "shop"] as const;
export type Block = (typeof BLOCKS)[number];

/**
 * waiting: the import has not come to it. reading: it is on it now. done: confirmed. unread: it was tried, or the import ended
 * before it got there. needs_permission: the merchant can allow it in Shopify. withheld: Shopify keeps it closed, whatever the
 * merchant does. unknown: the import has gone quiet, so whether it is still being read cannot be told.
 */
export type BlockState = "waiting" | "reading" | "done" | "unread" | "needs_permission" | "withheld" | "unknown";

export interface ImportRecord {
  id: string;
  status: string;
  requestedAt: string;
  heartbeatAt: string | null;
  finishedAt: string | null;
  /** The parts it covers; null: all of them. */
  scope: string[] | null;
  coverage: { domains?: Record<string, { status?: string; reason?: string } | undefined>; confirmed?: Record<string, unknown>; customer_facts?: unknown } | null;
}
export type AccessRecord = Record<string, { status?: string; reasons?: string[] } | undefined> | null;

export interface ShopReading {
  /** The latest import; null when the shop never had one. */
  importId: string | null;
  /** No import of this shop has ended with something in it yet. */
  first: boolean;
  /** The latest import is the one that opened the shop: no other had brought anything in. A later repair is nothing to announce. */
  opening: boolean;
  /** quiet: still open, but without a sign of life for as long as the server itself allows. */
  phase: "none" | "reading" | "quiet" | "ended";
  blocks: Record<Block, BlockState>;
  startedAt: string | null;
  /** The last time the server heard from the import, or when it ended. */
  lastNewsAt: string | null;
  endedAt: string | null;
}

/** What a snapshot may calculate with. */
export interface ConfirmedBlocks { products: boolean; stock: boolean; orders: boolean; customers: boolean }

/** The reconcile job starts an import again after this long without a sign of life (modules/ingestion/reconcile.ts). */
export const QUIET_AFTER_MS = 900_000;

const ACTIVE = new Set(["requested", "dispatched", "running"]);
const isActive = (record: ImportRecord) => ACTIVE.has(record.status);
const covers = (record: ImportRecord, domain: string) => record.scope === null || record.scope.includes(domain);
const entryOf = (record: ImportRecord, domain: string) => record.coverage?.domains?.[domain];
const readBy = (record: ImportRecord, domain: string) => entryOf(record, domain)?.status === "succeeded" || record.coverage?.confirmed?.[domain] === true;

/** Closed for now: the merchant's to open, or nobody's. A part that has been opened since is simply not read yet. */
function closed(domain: string, access: AccessRecord): "needs_permission" | "withheld" | "unread" {
  const recorded = access?.[domain];
  if (recorded?.status !== "inaccessible") return "unread";
  return (recorded.reasons ?? []).some((reason) => reason.startsWith("missing_scope:")) ? "needs_permission" : "withheld";
}

/** One part, by the imports that have ended (newest first). */
function afterwards(domain: string, ended: ImportRecord[], access: AccessRecord): BlockState {
  for (const record of ended) {
    if (readBy(record, domain)) return "done";
    const entry = entryOf(record, domain);
    if (entry && entry.status !== "skipped") return "unread";
  }
  return closed(domain, access);
}

/** The order in which an import reads its parts (runShopImport). */
const READ_ORDER = ["catalog", "inventory", "customers", "orders"];

/** One part, while an import runs. */
function meanwhile(domain: string, active: ImportRecord, ended: ImportRecord[], access: AccessRecord, quiet: boolean): BlockState {
  const before = afterwards(domain, ended, access);
  if (!covers(active, domain)) return before;
  if (readBy(active, domain)) return "done";
  const entry = entryOf(active, domain);
  if (entry?.status === "skipped") {
    const now = closed(domain, access);
    return now === "unread" ? "waiting" : now; // allowed since: read once this import has ended
  }
  if (entry) return "unread";
  // What an earlier import confirmed stays: the mirror only ever takes newer records over it.
  if (before === "done") return "done";
  if (quiet) return "unknown";
  const next = READ_ORDER.find((part) => covers(active, part) && !entryOf(active, part));
  return active.status === "running" && next === domain ? "reading" : "waiting";
}

/** Whether who came back was worked out from customers and orders that were both in. */
const comebacksKnown = (ended: ImportRecord[]) => ended.some((record, i) => Boolean(record.coverage?.customer_facts)
  && afterwards("customers", ended.slice(i), null) === "done" && afterwards("orders", ended.slice(i), null) === "done");

/** `records`: the shop's imports, newest first. */
export function shopReading(records: ImportRecord[], access: AccessRecord, contextSyncedAt: string | null, now: number): ShopReading {
  const active = records.find(isActive) ?? null;
  const ended = records.filter((record) => !isActive(record));
  const latest = active ?? ended[0] ?? null;
  const lastNewsAt = latest ? (active ? active.heartbeatAt ?? active.requestedAt : latest.finishedAt) : null;
  const quiet = active !== null && now - Date.parse(lastNewsAt!) > QUIET_AFTER_MS;
  const part = (domain: string): BlockState => (active ? meanwhile(domain, active, ended, access, quiet) : latest ? afterwards(domain, ended, access) : "waiting");

  const orders = part("orders");
  let customers = part("customers");
  if ((access?.orders?.reasons ?? []).includes("withheld:Order.customer")) customers = "withheld";
  else if (customers === "done" && orders !== "done") customers = orders === "reading" ? "waiting" : orders === "waiting" || orders === "unknown" ? orders : "unread";
  else if (customers === "done" && !comebacksKnown(ended)) customers = active ? (quiet ? "unknown" : "reading") : "unread";

  let shop: BlockState = "waiting";
  if (contextSyncedAt) shop = "done";
  else if (quiet) shop = "unknown";
  else if (latest && !active) shop = now - Date.parse(latest.finishedAt!) > QUIET_AFTER_MS ? "unread" : "reading";

  const brought = ended.filter((record) => record.status === "succeeded" || record.status === "partial");
  return {
    importId: latest?.id ?? null,
    first: brought.length === 0,
    opening: brought.length === 0 || (brought.length === 1 && brought[0] === latest),
    phase: !latest ? "none" : active ? (quiet ? "quiet" : "reading") : "ended",
    blocks: { products: part("catalog"), stock: part("inventory"), orders, customers, shop },
    startedAt: latest?.requestedAt ?? null,
    lastNewsAt,
    endedAt: active ? null : latest?.finishedAt ?? null,
  };
}

export const confirmedBlocks = ({ blocks }: Pick<ShopReading, "blocks">): ConfirmedBlocks => ({
  products: blocks.products === "done", stock: blocks.stock === "done", orders: blocks.orders === "done", customers: blocks.customers === "done",
});

/** Whether a part outside the five blocks (the returns) was read. */
export const partRead = (records: ImportRecord[], domain: ImportDomain): boolean => {
  const active = records.find(isActive);
  return (active !== undefined && readBy(active, domain)) || afterwards(domain, records.filter((record) => !isActive(record)), null) === "done";
};

const DOMAIN_OF = { products: "catalog", stock: "inventory", orders: "orders", customers: "customers" } as const satisfies Partial<Record<Block, ImportDomain>>;
export type ImportedBlock = keyof typeof DOMAIN_OF;

/**
 * The parts to read again, by the imports that have ended: only what is missing, plus what cannot be right without it.
 *  - Orders bring their returns, when those are missing too.
 *  - Customers bring the orders when these were read while customers were closed: the orders then do not say who placed them.
 * Nothing is left out for lack of permission here: the import asks Shopify itself, and skips what is still closed.
 */
export function partsToRead(records: ImportRecord[], only?: ImportedBlock): ImportDomain[] {
  const ended = records.filter((record) => !isActive(record));
  const missing = (domain: string) => afterwards(domain, ended, null) !== "done";
  const wanted = new Set<ImportDomain>();
  for (const block of only ? [only] : (Object.keys(DOMAIN_OF) as ImportedBlock[])) if (missing(DOMAIN_OF[block])) wanted.add(DOMAIN_OF[block]);
  if ((!only || only === "customers") && !missing("customers") && !missing("orders") && !comebacksKnown(ended)) wanted.add("customers");
  if ((!only || only === "orders") && missing("returns")) wanted.add("returns");
  if (wanted.has("customers") && !missing("orders")) {
    const readOrders = ended.find((record) => readBy(record, "orders"));
    if (readOrders && entryOf(readOrders, "customers")?.reason === "inaccessible") wanted.add("orders");
  }
  return [...wanted];
}

/** The parts an import had to skip for lack of permission, and that the shop has opened since. */
export function openedSince(coverage: ImportRecord["coverage"], access: AccessRecord): ImportDomain[] {
  return (["catalog", "inventory", "customers", "orders", "returns"] as const).filter((domain) => {
    const entry = coverage?.domains?.[domain];
    return entry?.status === "skipped" && entry.reason === "inaccessible" && access?.[domain] !== undefined && access[domain]!.status !== "inaccessible";
  });
}

/** The parts an earlier run of this same import finished: they are in the mirror, and stay confirmed while a new run catches up. */
export function confirmedBefore(coverage: ImportRecord["coverage"] | undefined): Record<string, true> {
  const finished = Object.entries(coverage?.domains ?? {}).filter(([, entry]) => entry?.status === "succeeded").map(([name]) => name);
  return Object.fromEntries([...Object.keys(coverage?.confirmed ?? {}), ...finished].map((name) => [name, true as const]));
}
