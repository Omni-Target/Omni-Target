// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ShopMarketContext } from "@/modules/intelligence/serviceability";
import { buildScenario, HEALTHY_80, type Scenario } from "./__fixtures__/scenario";
import { POLICY_V3 } from "./__fixtures__/policy-v3";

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

import { parseBriefEconomics } from "@/lib/brief-economics";
import { economicsForBrief } from "./brief-run";
import { recomputeGuidance } from "./guidance";
import { readEconomics, runAndRecordEconomics } from "./service";

const { evidence, policy } = buildScenario(HEALTHY_80);
const AS_OF = new Date("2026-12-27T10:00:00Z");
const READS = [db.economicsPolicy, db.economicsInputs, db.productEconomicsEvidence, db.adCampaignsWithResults, market];
const inputs = (at: string) => ({ currency: "USD", inputs: Object.entries({ payment_rate: 0.025, payment_fixed_fee: 0.3, shipping_cost_per_order: 7, fulfilment_cost_per_order: 2, return_handling_cost: 16, ad_test_limit: 500 })
  .map(([key, value]) => ({ product_id: 0, key, value, state: "merchant_entered", currency: "USD", entered_by: "user_test", entered_at: at })) });
const start = () => ({ shopKey: 7, economics: readEconomics({ shopKey: 7, productIds: [1], asOf: AS_OF }) });
const brief = (extra: Partial<Parameters<typeof economicsForBrief>[0]> = {}) => economicsForBrief({ userId: "user_test", productId: "1", testDays: 14, ...extra });

beforeEach(() => {
  vi.useFakeTimers({ now: AS_OF, toFake: ["Date"] });
  db.campaignReconciliationEvidence.mockReset().mockResolvedValue(null);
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

  it("say which type of recommendation they are, decided and recorded with the run, at every stage of a merchant's business", async () => {
    const stage = async (scenario: Scenario, campaigns: unknown[] = [], extra: Parameters<typeof brief>[0] = {}) => {
      const built = buildScenario({ ...scenario, policy: POLICY_V3.settings });
      db.economicsPolicy.mockResolvedValue({ version: 3, settings: built.policy });
      db.productEconomicsEvidence.mockResolvedValue({ ...built.evidence, as_of: AS_OF.toISOString() });
      db.economicsInputs.mockResolvedValue({ currency: "USD", inputs: Object.values(built.inputs).filter((i) => i && i.state !== "missing").map((i) => ({ product_id: 0, key: i!.key, value: i!.value, state: i!.state, currency: "USD", entered_by: "user_test", entered_at: "2026-12-01T00:00:00Z" })) });
      db.adCampaignsWithResults.mockResolvedValue(campaigns);
      db.recordEconomicsRun.mockClear();
      const economics = await brief(extra);
      expect(parseBriefEconomics(JSON.parse(JSON.stringify(economics)))).toEqual(economics);
      const [row] = JSON.parse(JSON.stringify(db.recordEconomicsRun.mock.calls[0][2]));
      expect(recomputeGuidance(row.inputs)).toEqual(row.outputs.guidance);
      return { economics, row };
    };
    const newStore: Scenario = { variants: [{ price: 80, cost: null, available: 50 }] };
    const opened = await stage(newStore);
    expect(opened.economics).toMatchObject({ status: "computed", verdict: "INSUFFICIENT_DATA", recommendation: { type: "starter", plan: { status: "needs_test_limit" } } });
    // No amount is in the run's budget columns: a starter plan is the merchant's own limit, not a recommended budget.
    expect(await stage({ ...newStore, inputs: { ad_test_limit: 300 } }, [], { testDays: 7 })).toMatchObject({ economics: { recommendation: { plan: { total: 300, daily: 42.85, days: 7 } } }, row: { verdict: "INSUFFICIENT_DATA", test_budget: null, daily_budget: null } });
    expect((await stage(HEALTHY_80)).economics.recommendation).toMatchObject({ type: "profitability_aware" });
    // As the database returns them: numbers as text.
    const results = Array.from({ length: 30 }, (_, i) => ({ day: new Date(Date.parse("2026-12-26T00:00:00Z") - i * 86_400_000).toISOString().slice(0, 10), spend: "34.00", conversions: "2", conversion_value: "160.00", clicks: "40", impressions: "2000", fx_to_shop: "1", fx_source: "same currency" }));
    const tracked = [{ id: "c-1", name: "Autumn test", product_ids: ["1"], status: "active", currency: "USD", daily_budget: "34", authorised_budget: "2000", max_loss: "600", purpose: "test", results }];
    expect((await stage({ ...HEALTHY_80, variants: [{ price: 80, cost: null, units: 100, available: 500 }] }, tracked)).economics).toMatchObject({ verdict: "INSUFFICIENT_DATA", recommendation: { type: "performance_scaling", costs_complete: false, performance: { action: "maintain", figures: { purchases: 48 } } } });
    db.campaignReconciliationEvidence.mockRejectedValueOnce(new Error("away"));   // unread evidence raises nothing, and stops nothing
    expect((await stage(HEALTHY_80, tracked)).economics.recommendation).toMatchObject({ type: "performance_scaling", costs_complete: true, performance: { attribution: { code: "ATTRIBUTION_UNRECONCILABLE" } } });
  });

  it("only a brief's run holds a type: the portfolio's and the check's records are as they were", async () => {
    for (const trigger of ["portfolio", "check"] as const) {
      const { result } = await runAndRecordEconomics({ shopKey: 7, productIds: [1], trigger, requestedBy: null, asOf: AS_OF });
      expect(result.recommendations[0]).not.toHaveProperty("guidance");
    }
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
