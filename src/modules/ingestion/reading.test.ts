import { describe, expect, it } from "vitest";
import { confirmedBefore, confirmedBlocks, openedSince, partRead, partsToRead, shopReading, type AccessRecord, type ImportRecord } from "./reading";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const ok = { status: "succeeded" };
const failed = { status: "failed", reason: "result_unavailable" };
const closed = { status: "skipped", reason: "inaccessible" };
const outOfScope = { status: "skipped", reason: "not_in_scope" };
const record = (status: string, domains: Record<string, { status: string; reason?: string }> = {}, extra: Partial<ImportRecord> & { facts?: boolean } = {}): ImportRecord => {
  const { facts, ...rest } = extra;
  const active = ["requested", "dispatched", "running"].includes(status);
  return {
    id: "i1", status, requestedAt: ago(3), heartbeatAt: active ? ago(1) : ago(2), finishedAt: active ? null : ago(2), scope: null,
    coverage: { domains, ...(facts ? { customer_facts: { updated: 4 } } : {}) }, ...rest,
  };
};
const read = (records: ImportRecord[], access: AccessRecord = null, contextSyncedAt: string | null = null, now = NOW) => shopReading(records, access, contextSyncedAt, now);
const ALL = { catalog: ok, inventory: ok, customers: ok, orders: ok, returns: ok };

describe("what a first import has confirmed", () => {
  it("ticks each part as its own entry arrives, and says which one is being read", () => {
    expect(read([record("requested")]).blocks).toEqual({ products: "waiting", stock: "waiting", orders: "waiting", customers: "waiting", shop: "waiting" });
    expect(read([record("running")]).blocks).toMatchObject({ products: "reading", stock: "waiting", orders: "waiting" });
    expect(read([record("running", { catalog: ok })]).blocks).toMatchObject({ products: "done", stock: "reading", orders: "waiting", customers: "waiting" });
    expect(read([record("running", { catalog: ok, inventory: ok })])).toMatchObject({ first: true, phase: "reading", blocks: { products: "done", stock: "done", customers: "reading", orders: "waiting" } });
  });

  it("holds customers until the import has ended: who came back is worked out after the orders", () => {
    expect(read([record("running", { catalog: ok, inventory: ok, customers: ok })]).blocks).toMatchObject({ orders: "reading", customers: "waiting" });
    expect(read([record("running", ALL)]).blocks).toMatchObject({ orders: "done", customers: "reading" });
    expect(read([record("succeeded", ALL, { facts: true })]).blocks).toMatchObject({ orders: "done", customers: "done" });
    expect(read([record("partial", ALL)]).blocks.customers).toBe("unread"); // it stopped before the calculation
  });

  it("does not tick customers when the orders are missing, even though the calculation ran", () => {
    const blocks = read([record("partial", { ...ALL, orders: failed }, { facts: true })]).blocks;
    expect(blocks).toMatchObject({ products: "done", stock: "done", orders: "unread", customers: "unread" });
  });

  it("never takes an import's own success for a part's: a part without permission is skipped, not failed", () => {
    const access: AccessRecord = { inventory: { status: "inaccessible", reasons: ["missing_scope:read_inventory"] }, customers: { status: "inaccessible", reasons: ["access_denied"] } };
    const { blocks } = read([record("succeeded", { catalog: ok, inventory: closed, customers: closed, orders: ok }, { facts: true })], access);
    expect(blocks).toMatchObject({ products: "done", stock: "needs_permission", customers: "withheld", orders: "done" });
  });

  it("knows no returning buyers when Shopify hides who placed the orders", () => {
    const access: AccessRecord = { orders: { status: "partial", reasons: ["withheld:Order.customer"] } };
    expect(read([record("succeeded", ALL, { facts: true })], access).blocks).toMatchObject({ orders: "done", customers: "withheld" });
  });

  it("cannot tell once the import has been quiet for 15 minutes, keeps what was confirmed, and recovers with news", () => {
    const silent = record("running", { catalog: ok }, { heartbeatAt: ago(16) });
    expect(read([silent])).toMatchObject({ phase: "quiet", lastNewsAt: ago(16), blocks: { products: "done", stock: "unknown", orders: "unknown", customers: "unknown", shop: "unknown" } });
    expect(read([{ ...silent, heartbeatAt: ago(0) }])).toMatchObject({ phase: "reading", blocks: { products: "done", stock: "reading" } });
    // Asked for, and never picked up.
    expect(read([record("requested", {}, { heartbeatAt: null, requestedAt: ago(16) })]).phase).toBe("quiet");
    // An hour is not a failure while there is news.
    expect(read([record("running", { catalog: ok }, { requestedAt: ago(70) })]).phase).toBe("reading");
  });

  it("keeps a tick when the import is started again and its record begins from empty", () => {
    const again = record("running", {}, { coverage: { confirmed: { catalog: true } } });
    expect(read([again]).blocks).toMatchObject({ products: "done" });
    expect(partRead([again], "catalog")).toBe(true);
  });

  it("reads the shop's own settings from where they are stored, and lets them fail in the open", () => {
    expect(read([record("running", { catalog: ok })], null, ago(1)).blocks.shop).toBe("done");
    expect(read([record("succeeded", ALL, { facts: true })]).blocks.shop).toBe("reading");
    expect(read([record("succeeded", ALL, { facts: true, finishedAt: ago(16) })]).blocks.shop).toBe("unread");
  });

  it("ends without anything when the import failed, and says so of every part it never reached", () => {
    expect(read([record("failed")])).toMatchObject({ first: true, phase: "ended", blocks: { products: "unread", stock: "unread", orders: "unread", customers: "unread" } });
    expect(read([])).toMatchObject({ importId: null, phase: "none", first: true, blocks: { products: "waiting" } });
  });

  it("knows the import that opened the shop from every later one, so that a repair is not announced as a first look", () => {
    const first = record("succeeded", ALL, { facts: true }), repair = record("succeeded", { orders: ok }, { id: "i2", scope: ["orders"] });
    expect(read([first]).opening).toBe(true);
    expect(read([first, record("failed", {}, { id: "i0" })]).opening).toBe(true);
    expect(read([repair, first]).opening).toBe(false);
    expect(read([record("running", {}, { id: "i2", scope: ["orders"] }), first]).opening).toBe(false);
  });
});

describe("later imports", () => {
  const full = record("succeeded", ALL, { facts: true, finishedAt: ago(600), id: "old" });

  it("lets a scoped import decide only its own parts", () => {
    const scoped = record("succeeded", { catalog: outOfScope, inventory: ok, customers: outOfScope, orders: outOfScope }, { scope: ["inventory"], facts: true, id: "new" });
    const before = record("partial", { ...ALL, inventory: failed }, { facts: true, id: "old", finishedAt: ago(60) });
    expect(read([before]).blocks).toMatchObject({ stock: "unread", customers: "done" });
    expect(read([scoped, before]).blocks).toMatchObject({ products: "done", stock: "done", orders: "done", customers: "done" });
  });

  it("keeps a good shop as it is while it is read again, and takes the later failure over the earlier success", () => {
    expect(confirmedBlocks(read([record("running", {}, { id: "new" }), full]))).toEqual({ products: true, stock: true, orders: true, customers: true });
    expect(read([record("running", {}, { id: "new" }), full]).first).toBe(false);
    expect(read([record("partial", { ...ALL, orders: failed }, { facts: true, id: "new" }), full]).blocks.orders).toBe("unread");
  });

  it("counts comebacks again after orders arrive late, and only ticks them when that is done", () => {
    const without = record("partial", { ...ALL, orders: failed }, { facts: true, id: "old", finishedAt: ago(60) });
    const reading = record("running", { orders: ok }, { scope: ["orders"], id: "new" });
    expect(read([reading, without]).blocks).toMatchObject({ orders: "done", customers: "reading" });
    expect(read([{ ...reading, status: "succeeded", finishedAt: ago(0), coverage: { domains: { orders: ok }, customer_facts: {} } }, without]).blocks.customers).toBe("done");
  });
});

describe("what to read again", () => {
  it("asks for the missing part only", () => {
    const partial = record("partial", { ...ALL, inventory: failed }, { facts: true });
    expect(partsToRead([partial])).toEqual(["inventory"]);
    expect(partsToRead([partial], "stock")).toEqual(["inventory"]);
    expect(partsToRead([partial], "orders")).toEqual([]);
    expect(partsToRead([record("succeeded", ALL, { facts: true })])).toEqual([]);
  });

  it("brings what depends on it: returns with orders, and orders read while customers were closed", () => {
    expect(partsToRead([record("partial", { ...ALL, orders: closed, returns: closed }, { facts: true })], "orders")).toEqual(["orders", "returns"]);
    expect(partsToRead([record("succeeded", { ...ALL, customers: closed }, { facts: true })], "customers").sort()).toEqual(["customers", "orders"]);
    // Customers failed on their own: the orders already say who placed them.
    expect(partsToRead([record("partial", { ...ALL, customers: failed }, { facts: true })], "customers")).toEqual(["customers"]);
    // Everything is in, but the import stopped before the calculation: it runs at the end of any import.
    expect(partsToRead([record("partial", ALL)], "customers")).toEqual(["customers"]);
  });

  it("finds what the shop opened while its import was running", () => {
    const coverage = { domains: { catalog: ok, inventory: closed, customers: closed, orders: outOfScope } };
    expect(openedSince(coverage, { inventory: { status: "available" }, customers: { status: "inaccessible" }, orders: { status: "available" } })).toEqual(["inventory"]);
    expect(openedSince(coverage, null)).toEqual([]);
    expect(read([record("running", { catalog: ok, inventory: closed })], { inventory: { status: "available" } }).blocks.stock).toBe("waiting");
  });
});

describe("an import that is started again after it died", () => {
  it("keeps what its earlier runs finished, over any number of starts", () => {
    const second = { domains: { catalog: ok, inventory: failed }, confirmed: {} };
    expect(confirmedBefore(second)).toEqual({ catalog: true });
    const third = { domains: { inventory: ok }, confirmed: confirmedBefore(second) };
    expect(confirmedBefore(third)).toEqual({ catalog: true, inventory: true });
    expect(confirmedBefore(null)).toEqual({});
    // So the products stay confirmed while the new run reads them again.
    expect(read([{ ...record("running"), coverage: { domains: {}, confirmed: { catalog: true } } }]).blocks).toMatchObject({ products: "done", stock: "waiting" });
  });
});
