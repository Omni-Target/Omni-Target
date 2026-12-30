import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ workspace: vi.fn(), shopKey: vi.fn(), records: vi.fn(), stored: vi.fn(), dispatch: vi.fn(), request: vi.fn() }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: m.workspace }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: m.shopKey }));
vi.mock("@/modules/ingestion/reading-repository", async () => {
  const { shopReading } = await import("@/modules/ingestion/reading");
  return { readingRecords: m.records, readingOf: (r: { imports: never[]; access: null; contextSyncedAt: string | null }) => shopReading(r.imports, r.access, r.contextSyncedAt, Date.now()) };
});
vi.mock("@/modules/jobs/trigger", () => ({ dispatchShopInsights: m.dispatch, requestShopImport: m.request, insightsWindow: (kind: string) => kind }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: m.stored }) }) }) } }));

import { readAgain, storeImportStatus } from "./import-status";

const SHOP = "s.myshopify.com";
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const ok = { status: "succeeded" };
const running = (domains: Record<string, { status: string; reason?: string }>, over = {}) => ({
  id: "i-1", status: "running", requestedAt: ago(20), heartbeatAt: ago(1), finishedAt: null, scope: null, coverage: { domains }, ...over,
});
const ended = (domains: Record<string, { status: string; reason?: string }>, over = {}) => ({
  id: "i-1", status: "partial", requestedAt: ago(60), heartbeatAt: ago(30), finishedAt: ago(30), scope: null, coverage: { domains, customer_facts: {} }, ...over,
});
const whole = { catalog: ok, inventory: ok, customers: ok, orders: ok, returns: ok };
const having = (...imports: unknown[]) => m.records.mockResolvedValue({ shopId: "s", imports, access: null, contextSyncedAt: ago(5) });

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.workspace.mockResolvedValue({ status: "active", shop_domain: SHOP });
  m.shopKey.mockResolvedValue(2);
  m.stored.mockResolvedValue({ data: null, error: null });
  m.request.mockResolvedValue({ importId: "i-2", runId: "run", outcome: "created" });
  m.dispatch.mockResolvedValue("run");
});

describe("how the reading of a shop is going", () => {
  it("asks for figures once the products are in, long before the import ends, and not before", async () => {
    having(running({}));
    expect(await storeImportStatus("u")).toMatchObject({ status: { reading: { phase: "reading", first: true }, calculating: false }, ask: null });
    having(running({ catalog: ok }));
    expect(await storeImportStatus("u")).toMatchObject({ status: { reading: { blocks: { products: "done", stock: "reading", orders: "waiting" } }, calculating: true }, ask: { shopDomain: SHOP, reason: "parts-i-1-products" } });
    // Stock alone gives nothing to show.
    having(running({ catalog: { status: "failed" }, inventory: ok }));
    expect((await storeImportStatus("u")).ask).toBeNull();
  });

  it("asks again when another part is in, and rests when the figures have them all", async () => {
    m.stored.mockResolvedValue({ data: { computed_at: ago(3), confirmed: { products: true, stock: false, orders: false, customers: false }, complete: false }, error: null });
    having(running({ catalog: ok }));
    expect(await storeImportStatus("u")).toMatchObject({ status: { calculating: false }, ask: null });
    having(running({ catalog: ok, inventory: ok }));
    expect((await storeImportStatus("u")).ask).toEqual({ shopDomain: SHOP, reason: "parts-i-1-products-stock" });
  });

  it("takes a snapshot from before the parts were recorded as complete when its import was", async () => {
    m.stored.mockResolvedValue({ data: { computed_at: ago(3), confirmed: null, complete: true }, error: null });
    having(ended(whole, { status: "succeeded" }));
    expect((await storeImportStatus("u")).status).toMatchObject({ calculating: false, reading: { phase: "ended", first: false } });
  });

  it("answers for the user's own active workspace only, and keeps what failed out of the answer", async () => {
    m.workspace.mockResolvedValue({ status: "uninstalled", shop_domain: SHOP });
    expect((await storeImportStatus("u")).status).toEqual({ connected: false, reading: null, snapshotAt: null, calculating: false });
    expect(m.records).not.toHaveBeenCalled();
    m.workspace.mockResolvedValue({ status: "active", shop_domain: SHOP });
    having(ended({ ...whole, orders: { status: "failed", reason: "relation secret_table does not exist" } }));
    const { status } = await storeImportStatus("u");
    expect(status.reading?.blocks).toMatchObject({ products: "done", orders: "unread", customers: "unread" });
    expect(JSON.stringify(status)).not.toContain("secret_table");
  });
});

describe("reading a part again", () => {
  it("requests that part alone and leaves the parts that are in", async () => {
    having(ended({ ...whole, inventory: { status: "failed" } }));
    expect(await readAgain("u", "stock")).toBe("requested");
    expect(m.request).toHaveBeenCalledWith(2, SHOP, ["inventory"]);
    expect(await readAgain("u", "products")).toBe("nothing_missing");
    expect(m.request).toHaveBeenCalledTimes(1);
  });

  it("requests everything that is missing at once, and still not the parts that are in", async () => {
    having(ended({ ...whole, orders: { status: "failed" }, customers: { status: "failed" } }));
    expect(await readAgain("u", "missing")).toBe("requested");
    expect(m.request.mock.calls[0]).toEqual([2, SHOP, expect.arrayContaining(["orders", "customers"])]);
    expect(m.request.mock.calls[0]![2]).not.toContain("catalog");
    expect(m.request.mock.calls[0]![2]).not.toContain("inventory");
  });

  it("never starts a second import beside an open one, however slow or quiet it is", async () => {
    having(running({ catalog: { status: "failed" } }));
    expect(await readAgain("u", "products")).toBe("already_reading");
    having(running({ catalog: ok }, { heartbeatAt: ago(50) }));
    expect(await readAgain("u", "orders")).toBe("already_reading");
    expect(m.request).not.toHaveBeenCalled();
    // One that another tab had just requested.
    having(ended({ ...whole, orders: { status: "failed" } }));
    m.request.mockResolvedValue({ importId: "i-2", runId: null, outcome: "already_running" });
    expect(await readAgain("u", "orders")).toBe("already_reading");
  });

  it("reads a shop that was never read whole, and its settings without an import", async () => {
    having();
    expect(await readAgain("u", "orders")).toBe("requested");
    expect(m.request).toHaveBeenCalledWith(2, SHOP);
    m.request.mockClear();
    m.records.mockResolvedValue({ shopId: "s", imports: [ended(whole, { status: "succeeded" })], access: null, contextSyncedAt: null });
    expect(await readAgain("u", "shop")).toBe("requested");
    expect(m.request).not.toHaveBeenCalled();
    expect(m.dispatch).toHaveBeenCalledWith(SHOP, "shop-settings");
  });

  it("does not claim a request that was refused", async () => {
    having(ended({ ...whole, orders: { status: "failed" } }));
    m.request.mockResolvedValue({ importId: null, runId: null, outcome: "closed" });
    await expect(readAgain("u", "orders")).rejects.toThrow("closed");
  });
});
