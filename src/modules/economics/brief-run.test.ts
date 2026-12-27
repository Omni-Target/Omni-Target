// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShopMarketContext } from "@/modules/intelligence/serviceability";
import { buildScenario, HEALTHY_80 } from "./__fixtures__/scenario";

/**
 * A brief's economics from reads that were started early (Phase 6, generation performance): the same result as when they are
 * made in turn, from the same shop and product. The engine runs as it is; the database is replaced. ILLUSTRATIVE.
 */
const db = vi.hoisted(() => ({
  economicsPolicy: vi.fn(), economicsInputs: vi.fn(), productEconomicsEvidence: vi.fn(), adCampaignsWithResults: vi.fn(), storeRefundLag: vi.fn(),
  recordEconomicsRun: vi.fn(), refundMaturityDays: () => 60, zeroCostVariantIds: vi.fn(), saveEconomicsInputs: vi.fn(),
  economicsRun: vi.fn(), campaignReconciliationEvidence: vi.fn(), recordAdCampaignEvaluations: vi.fn(),
}));
const market = vi.hoisted(() => vi.fn());
const user = vi.hoisted(() => ({ workspace: vi.fn(), shopKey: vi.fn() }));
vi.mock("./repository", () => db);
vi.mock("@/modules/intelligence/repository", () => ({ shopMarketContext: market }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: user.workspace }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: user.shopKey }));

import { economicsForBrief } from "./brief-run";
import { readEconomics } from "./service";

const { evidence, policy } = buildScenario(HEALTHY_80);
const AS_OF = new Date("2026-12-27T10:00:00Z");
const READS = [db.economicsPolicy, db.economicsInputs, db.productEconomicsEvidence, db.adCampaignsWithResults, market];
const inputs = (at: string) => ({ currency: "USD", inputs: Object.entries({ payment_rate: 0.025, payment_fixed_fee: 0.3, shipping_cost_per_order: 7, fulfilment_cost_per_order: 2, return_handling_cost: 16, ad_test_limit: 500 })
  .map(([key, value]) => ({ product_id: 0, key, value, state: "merchant_entered", currency: "USD", entered_by: "user_test", entered_at: at })) });
const start = () => ({ shopKey: 7, economics: readEconomics({ shopKey: 7, productIds: [1], asOf: AS_OF }) });
const brief = (extra: Partial<Parameters<typeof economicsForBrief>[0]> = {}) => economicsForBrief({ userId: "user_test", productId: "1", testDays: 14, ...extra });

beforeEach(() => {
  vi.useFakeTimers({ now: AS_OF, toFake: ["Date"] });
  for (const mock of [...READS, db.storeRefundLag, db.recordEconomicsRun, db.zeroCostVariantIds, db.saveEconomicsInputs, user.workspace, user.shopKey]) mock.mockReset();
  db.economicsPolicy.mockResolvedValue({ version: 1, settings: policy });
  db.economicsInputs.mockResolvedValue(inputs("2026-12-01T00:00:00Z"));
  db.productEconomicsEvidence.mockResolvedValue(evidence);
  db.adCampaignsWithResults.mockResolvedValue([]);
  db.recordEconomicsRun.mockResolvedValue("run-1");
  db.zeroCostVariantIds.mockResolvedValue([]);
  market.mockResolvedValue(null);
  user.workspace.mockResolvedValue({ workspace_id: "w", status: "active", shop_domain: "kasa.myshopify.com" });
  user.shopKey.mockResolvedValue(7);
  return () => { vi.useRealTimers(); };
});

describe("the economics of a brief", () => {
  it("are the same from reads already started, which are not made again, and are recorded once", async () => {
    const inTurn = await brief();
    expect(inTurn).toMatchObject({ status: "computed", run_id: "run-1", product_id: 1, computed_at: AS_OF.toISOString() });
    const recordedInTurn = db.recordEconomicsRun.mock.calls[0];
    for (const mock of [...READS, db.recordEconomicsRun, user.workspace, user.shopKey]) mock.mockClear();
    const started = start();
    expect(db.recordEconomicsRun).not.toHaveBeenCalled();
    expect(await brief({ started })).toEqual(inTurn);
    expect(READS.map((read) => read.mock.calls.length)).toEqual([1, 1, 1, 1, 1]);
    expect(db.recordEconomicsRun.mock.calls).toEqual([recordedInTurn]);
    expect([user.workspace.mock.calls, user.shopKey.mock.calls]).toEqual([[], []]);
  });

  it("read the evidence under the policy, and everything else without waiting for it", async () => {
    let give: (policy: unknown) => void = () => undefined;
    db.economicsPolicy.mockReturnValue(new Promise((resolve) => { give = resolve; }));
    const { economics } = start();
    await Promise.resolve();
    expect(READS.map((read) => read.mock.calls.length)).toEqual([1, 1, 0, 1, 1]);
    give({ version: 1, settings: policy });
    await economics;
    expect(db.productEconomicsEvidence).toHaveBeenCalledWith(7, [1], AS_OF, { version: 1, settings: policy }, 60);
  });

  it("are read again when the merchant's own answer is saved first: the started ones would not have it", async () => {
    const started = start();
    await started.economics;
    for (const mock of READS) mock.mockClear();
    await brief({ started, testLimit: 100 });
    expect(db.saveEconomicsInputs).toHaveBeenCalledWith(7, [expect.objectContaining({ key: "ad_test_limit", value: 100 })], "user_test");
    expect(db.economicsInputs).toHaveBeenCalledTimes(1);
    for (const mock of READS) mock.mockClear();
    await brief({ started, confirmZeroCost: true });
    expect(db.economicsInputs).toHaveBeenCalledTimes(1);
  });

  it("use the shop's markets when the brief has read them, and do without them when they cannot be read", async () => {
    const context = { country: "NG", markets: [], ships_to: [] } as unknown as ShopMarketContext;
    expect(await readEconomics({ shopKey: 7, productIds: [1], asOf: AS_OF, market: Promise.resolve(context) })).toMatchObject({ market: context });
    expect(market).not.toHaveBeenCalled();
    expect(await readEconomics({ shopKey: 7, productIds: [1], asOf: AS_OF, market: Promise.reject(new Error("away")) })).toMatchObject({ market: null });
  });

  it("that cannot be read allow nothing, and nothing is recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.productEconomicsEvidence.mockRejectedValue(new Error("the database is away"));
    const started = start();
    started.economics.catch(() => undefined);
    expect(await brief({ started })).toEqual({ version: 1, status: "unavailable", unavailable_reason: "engine_error" });
    expect(db.recordEconomicsRun).not.toHaveBeenCalled();
  });
});
