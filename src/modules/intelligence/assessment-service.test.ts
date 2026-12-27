// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BriefEconomics } from "@/lib/brief-economics";
import { budgetHeld, describeBriefAssessment, parseBriefAssessment, type BriefAssessment } from "@/lib/brief-assessment";
import { paidEligibility } from "@/lib/campaigns/paid-eligibility";
import { assessmentRecomputes, type AssessmentInputs, type ProductAssessment, type RecordedRecommendation } from "./assessment";
import type { ChannelEvidence } from "./channels";
import type { GeographyEvidence } from "./geography";

/**
 * The order of one assessment (Phase 6, task 6): the verdict and the readiness are settled first, then the guidance is
 * worked out, then the assessment is recorded. The rules run as they are; the database and Meta are replaced. ILLUSTRATIVE.
 */
const repo = vi.hoisted(() => ({
  recordedRecommendation: vi.fn(), productPageFacts: vi.fn(), shopAssessmentContext: vi.fn(), productGeographyEvidence: vi.fn(), productChannelEvidence: vi.fn(),
  recordProductAssessment: vi.fn(), interestResearchPorts: () => ({}),
}));
const research = vi.hoisted(() => vi.fn());
vi.mock("./repository", () => repo);
vi.mock("./interest-research", () => ({ researchProductInterests: research }));
vi.mock("@/modules/credentials/meta", () => ({ getMetaAccessForShop: async () => ({ pixelId: "pixel" }) }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor: async () => 7 }));
vi.mock("@/modules/insights/repository", () => ({ readShopInsights: async () => null }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: async () => ({ status: "active", shop_domain: "kasa.myshopify.com" }) }));

import { assessAndRecordProduct, AssessmentIncompleteError, assessmentForBrief } from "./assessment-service";

const RECOMMENDATION: RecordedRecommendation = {
  run_id: "economics-run-1", verdict: "PILOT", reasons: [], notes: [], economics: { purchase_event_basis: "placed" }, budget: { inventory: { units_for_ads: 40 } },
  market: { rules_version: 1, target_country: "NG", status: "serviced", synced_at: null, explanation: "Sold and delivered to NG.",
    checks: { market: { state: "pass", evidence: "Active market Nigeria" }, shipping: { state: "pass", evidence: "Zone Domestic" } } },
};
const PAGE = { product: { product_id: 42, status: "active", online_store_url: "https://shop.example/products/mug" }, requires_shipping: true };
const place = { orders: 40, with_country: 40, countries: [{ country: "NG", orders: 40 }], regions: [{ country: "NG", province: "Lagos", orders: 25 }], cities: [{ country: "NG", city: "Lagos", orders: 22 }] };
const GEOGRAPHY: GeographyEvidence = { as_of: "2026-12-27T00:00:00Z", window_days: 365, store: place, products: [{ product_id: 42, category_key: null, category: null, product: place }] };
const visits = { orders: 40, journey_known: 30, groups: [{ referrer_host: "www.google.com", utm_source: null, utm_medium: null, visit_source: null, source_name: "web", journey_known: true, orders: 30, first_orders: 20 }] };
const CHANNELS: ChannelEvidence = { as_of: "2026-12-27T00:00:00Z", window_days: 365, store: visits, products: [{ product_id: 42, channels: visits }] };
const ECONOMICS = { version: 1, status: "computed", run_id: "economics-run-1", currency: "NGN", verdict: "PILOT", reasons: [] } as unknown as BriefEconomics;

type Recorded = { inputs: AssessmentInputs; output: ProductAssessment; readiness: string; guidance_given: boolean };
const recorded = () => repo.recordProductAssessment.mock.calls.map(([, record]) => record as Recorded);

/** The brief's assessment, and what was reported as soon as the readiness was settled. */
async function assess(): Promise<{ early: BriefAssessment[]; final: BriefAssessment }> {
  const early: BriefAssessment[] = [];
  const final = await assessmentForBrief({ userId: "user_test", productId: 42, economics: ECONOMICS, onReadiness: (assessment) => early.push(assessment) });
  return { early, final };
}
const fails = (message: string) => async () => { throw new Error(message); };

beforeEach(() => {
  for (const mock of [repo.recordedRecommendation, repo.productPageFacts, repo.shopAssessmentContext, repo.productGeographyEvidence, repo.productChannelEvidence, repo.recordProductAssessment, research]) mock.mockReset();
  repo.recordedRecommendation.mockResolvedValue(RECOMMENDATION);
  repo.productPageFacts.mockResolvedValue(PAGE);
  repo.shopAssessmentContext.mockResolvedValue({ context: null, policies: [{ type: "REFUND_POLICY", title: "Refund policy" }] });
  repo.productGeographyEvidence.mockResolvedValue(GEOGRAPHY);
  repo.productChannelEvidence.mockResolvedValue(CHANNELS);
  repo.recordProductAssessment.mockResolvedValue("assessment-1");
  research.mockResolvedValue([]);
  for (const level of ["log", "info", "warn", "error"] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

describe("an assessment whose readiness is settled", () => {
  it("is whole when the guidance and the recording succeed", async () => {
    const { early, final } = await assess();
    expect(early).toHaveLength(1);
    expect(final).toMatchObject({ status: "assessed", assessment_id: "assessment-1", economics_run_id: "economics-run-1", verdict: "PILOT", guidance: { given: true, reason: null } });
    expect(final).not.toHaveProperty("failed_steps");
    expect(final.guidance?.geography?.cities).toMatchObject([{ name: "Lagos" }]);
    expect(final.readiness).toEqual(early[0].readiness);
    expect(recorded()).toMatchObject([{ readiness: final.readiness!.status, guidance_given: true }]);
  });

  it.each([
    ["the places cannot be read", () => repo.productGeographyEvidence.mockImplementation(fails("the database is away"))],
    ["the channels cannot be read", () => repo.productChannelEvidence.mockImplementation(fails("the database is away"))],
    ["the interest research fails", () => research.mockImplementation(fails("Meta is away"))],
    ["what was read cannot be used", () => repo.productChannelEvidence.mockResolvedValue({ products: null })],
  ])("keeps the readiness and its record when %s, and says that the guidance failed", async (_when, arrange) => {
    const whole = (await assess()).final;
    repo.recordProductAssessment.mockClear();
    arrange();
    const { early, final } = await assess();
    expect(final).toMatchObject({ status: "assessed", assessment_id: "assessment-1", economics_run_id: "economics-run-1", verdict: "PILOT", failed_steps: ["guidance"] });
    expect(final.readiness).toEqual(whole.readiness);
    expect(final.readiness).toEqual(early[0].readiness);
    expect(final.market).toEqual(whole.market);
    // No guidance is claimed, and the merchant reads why.
    expect(final.guidance).toEqual({ given: false, reason: expect.stringContaining("could not be worked out just now"), geography: null, channels: null, interests: null });
    expect(describeBriefAssessment(final)).toMatchObject({ available: true, note: expect.stringContaining("readiness is not affected"), readiness: { status: whole.readiness!.status } });
    // The readiness is recorded for audit without the guidance, and recomputes from its record.
    expect(recorded()).toMatchObject([{ readiness: whole.readiness!.status, guidance_given: false, inputs: { guidance_failed: true } }]);
    expect(assessmentRecomputes(JSON.parse(JSON.stringify(recorded()[0])))).toBe(true);
  });

  it("keeps the readiness and the guidance when the recording fails, and names no record", async () => {
    const whole = (await assess()).final;
    repo.recordProductAssessment.mockImplementation(fails("record_product_assessment failed"));
    const { final } = await assess();
    expect(final).toMatchObject({ status: "assessed", failed_steps: ["recording"], economics_run_id: "economics-run-1" });
    expect(final).not.toHaveProperty("assessment_id");
    expect([final.readiness, final.guidance]).toEqual([whole.readiness, whole.guidance]);
  });

  it("names both when both fail, and logs each cause", async () => {
    research.mockImplementation(fails("Meta is away"));
    repo.recordProductAssessment.mockImplementation(fails("the database is away"));
    const { early, final } = await assess();
    expect(final).toMatchObject({ status: "assessed", failed_steps: ["guidance", "recording"], guidance: { given: false } });
    expect(final.readiness).toEqual(early[0].readiness);
    const logged = JSON.stringify(vi.mocked(console.error).mock.calls.concat(vi.mocked(console.log).mock.calls));
    for (const cause of ["Meta is away", "the database is away"]) expect(logged).toContain(cause);
  });

  it("does not change what the product may do: a ready one stays eligible, and one that is not ready stays held", async () => {
    const outcomes = async () => {
      const { final } = await assess();
      return [paidEligibility(ECONOMICS, parseBriefAssessment(JSON.parse(JSON.stringify(final)))).eligible, budgetHeld(final)];
    };
    const failures = [() => {}, () => research.mockImplementation(fails("Meta is away")), () => repo.recordProductAssessment.mockImplementation(fails("the database is away"))];
    for (const arrange of failures) { arrange(); expect(await outcomes()).toEqual([true, false]); }
    // The product has no page to advertise: a later failure must not release its budget either.
    repo.productPageFacts.mockResolvedValue({ ...PAGE, product: { ...PAGE.product, status: "draft", online_store_url: null } });
    research.mockResolvedValue([]);
    repo.recordProductAssessment.mockResolvedValue("assessment-1");
    for (const arrange of failures) { arrange(); expect(await outcomes()).toEqual([false, true]); }
  });
});

describe("how long the interest research took (generation performance, step 1)", () => {
  const timed = async () => {
    const timings: unknown[] = [];
    const final = await assessmentForBrief({ userId: "user_test", productId: 42, economics: ECONOMICS, onInterestResearch: (timing) => timings.push(timing) });
    return { timings, final };
  };

  const INPUTS = { rules_version: 1, product_id: 42, not_researched: null, seeds: [], gender: { value: null, evidence: null }, price_tier: { tier: "unknown", price: null, store_median_price: null } };

  it("is reported once, with why the research was made or reused, and changes nothing in the assessment", async () => {
    research.mockResolvedValue([{ product_id: 42, reason: "unavailable", inputs: INPUTS, research: null, unavailable: "Meta's interest search did not answer." }]);
    const { final: untimed } = await assess();
    expect(await timed()).toEqual({ timings: [{ ms: expect.any(Number), reason: "unavailable" }], final: { ...untimed, assessed_at: expect.any(String) } });
  });

  it("is reported without a reason when the research fails, and the failure stays what it was", async () => {
    research.mockImplementation(fails("Meta is away"));
    const { timings, final } = await timed();
    expect(timings).toEqual([{ ms: expect.any(Number), reason: null }]);
    expect(final).toMatchObject({ status: "assessed", failed_steps: ["guidance"] });
  });
});

describe("a failure is never taken for a success", () => {
  it("a caller that needs the whole assessment gets an error that names what failed", async () => {
    const params = { shopKey: 7, shopDomain: "kasa.myshopify.com", productId: 42, economicsRunId: "economics-run-1", requestedBy: "user_test" };
    await expect(assessAndRecordProduct(params)).resolves.toMatchObject({ id: "assessment-1" });
    research.mockImplementation(fails("Meta is away"));
    const error = await assessAndRecordProduct(params).catch((thrown: unknown) => thrown);
    expect(error).toBeInstanceOf(AssessmentIncompleteError);
    expect(error).toMatchObject({ failed: ["guidance"], id: "assessment-1", assessment: { verdict: "PILOT" } });
  });

  it("before the readiness is settled there is none to keep: the assessment is unavailable", async () => {
    repo.productPageFacts.mockImplementation(fails("the database is away"));
    const { early, final } = await assess();
    expect(early).toEqual([]);
    expect(final).toEqual({ version: 1, status: "unavailable", unavailable_reason: "assessment_error" });
    expect(repo.recordProductAssessment).not.toHaveBeenCalled();
  });
});
