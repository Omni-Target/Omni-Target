import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ trigger: vi.fn(), shopKey: vi.fn(), records: vi.fn(), removed: vi.fn(), request: vi.fn(), access: vi.fn() }));
vi.mock("@trigger.dev/sdk", () => ({ tasks: { trigger: m.trigger }, idempotencyKeys: { create: async (key: string) => key } }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: m.shopKey }));
vi.mock("@/modules/ingestion/reading-repository", () => ({ readingRecords: m.records, removedSince: m.removed }));
vi.mock("@/modules/ingestion/access-check", () => ({ checkShopAccess: m.access }));
vi.mock("@/modules/ingestion/imports", () => ({ requestImport: m.request, markImportDispatched: vi.fn() }));

import { requestPartsOpenedSince, requestShopImportForDomain } from "./trigger";

const SHOP = "s.myshopify.com";
const ok = { status: "succeeded" };
const closed = { status: "skipped", reason: "inaccessible" };
const ended = (domains: Record<string, unknown>) => ({
  id: "i-1", status: "succeeded", requestedAt: "2026-12-30T00:00:00Z", heartbeatAt: null, finishedAt: "2026-12-30T01:00:00Z", scope: null, coverage: { domains, customer_facts: {} },
});
const whole = { catalog: ok, inventory: ok, customers: ok, orders: ok, returns: ok };
const having = (...imports: unknown[]) => m.records.mockResolvedValue({ shopId: "s", imports });

beforeEach(() => {
  vi.stubEnv("TRIGGER_SECRET_KEY", "tr_dev_test");
  Object.values(m).forEach((fn) => fn.mockReset());
  m.trigger.mockResolvedValue({ id: "run" });
  m.shopKey.mockResolvedValue(2);
  m.removed.mockResolvedValue(false);
  m.request.mockResolvedValue({ import_id: "i-2", outcome: "created", dispatch_attempts: 0 });
});

describe("after a connection (Phase 7)", () => {
  it("reads the whole shop the first time, and after the app had been removed", async () => {
    having();
    await requestShopImportForDomain(SHOP);
    having(ended(whole));
    m.removed.mockResolvedValue(true);
    await requestShopImportForDomain(SHOP);
    expect(m.request.mock.calls).toEqual([[2, null], [2, null]]);
  });

  it("reads only what a new permission opened, and nothing when nothing is missing", async () => {
    having(ended({ ...whole, inventory: closed }));
    await requestShopImportForDomain(SHOP);
    expect(m.request.mock.calls).toEqual([[2, ["inventory"]]]);
    m.request.mockClear();
    having(ended(whole));
    expect(await requestShopImportForDomain(SHOP)).toMatchObject({ importId: null, outcome: "nothing_missing" });
    expect(m.request).not.toHaveBeenCalled();
    expect(m.trigger.mock.calls.at(-1)?.[0]).toBe("shop-access-check");
  });
});

describe("a yes that came while the import was running (Phase 7)", () => {
  const coverage = { domains: { ...whole, inventory: closed } };

  it("is followed by the skipped part alone", async () => {
    having(ended(coverage.domains));
    m.access.mockResolvedValue({ outcome: "checked", report: { domains: { inventory: { status: "accessible" } } } });
    expect(await requestPartsOpenedSince(SHOP, coverage)).toEqual({ outcome: "created", domains: ["inventory"] });
    expect(m.request.mock.calls).toEqual([[2, ["inventory"]]]);
  });

  it("brings the orders again when customers were closed: they do not say who placed them", async () => {
    const domains = { ...whole, customers: closed };
    having(ended(domains));
    m.access.mockResolvedValue({ outcome: "checked", report: { domains: { customers: { status: "accessible" } } } });
    expect((await requestPartsOpenedSince(SHOP, { domains })).domains.sort()).toEqual(["customers", "orders"]);
  });

  it("asks Shopify nothing when nothing was skipped, and reads nothing that is still closed", async () => {
    expect(await requestPartsOpenedSince(SHOP, { domains: whole })).toEqual({ outcome: "nothing_skipped", domains: [] });
    expect(m.access).not.toHaveBeenCalled();
    m.access.mockResolvedValue({ outcome: "checked", report: { domains: { inventory: { status: "inaccessible" } } } });
    expect(await requestPartsOpenedSince(SHOP, coverage)).toEqual({ outcome: "still_closed", domains: [] });
    expect(m.request).not.toHaveBeenCalled();
  });
});
