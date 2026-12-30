import { describe, expect, it } from "vitest";
import { audienceOf, briefFromRows, buttonsOf, type CampaignRow, heldBack, testOf, versionFromAnswer, type VersionRow, versionsLeft, withChoice } from "./brief-model";

const CAMPAIGN: CampaignRow = { id: "c1", brand_name: "Tansy", product_name: "Candle", campaign_goal: "Drive Website Sales", headline: "Old", primary_text: "Old text.", description: null, cta: "Shop Now", copywriter_note: null, brief_data: null, media_url: null, status: "draft", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-01T10:00:00Z" };
const HOOK = { angle: "A moment", on_screen_text: "Evening.", primary_text_hook: "This is my evening.", visual_cue: "A match." };
const ECONOMICS = { version: 1, status: "computed", currency: "USD", verdict: "PILOT", unit: {}, budget: { status: "recommended", test_budget: 140, daily_budget: 10, test_days: 14, ceilings: { merchant: 140 } } };
const NOT_READY = { version: 1, status: "assessed", verdict: "PILOT", readiness: { status: "NOT_READY", holds_budget: true, explanation: "", checks: [] } };
const row = (n: number, data: Record<string, unknown> = {}, more: Partial<VersionRow> = {}): VersionRow => ({ id: `v${n}`, attempt_number: n, headline: `Headline ${n}`, primary_text: "One line.\n\nIn a glass jar.", description: null, cta: "Shop Now", copywriter_note: null, is_selected: false, brief_data: { productShopifyId: 9000, ...data }, policy_acknowledgement: null, ...more });
const only = (data: Record<string, unknown>) => briefFromRows(CAMPAIGN, [row(1, data)]).versions[0];
const DOUBT = { corrections: { read: { version: 2, photo: true, removed: [], doubts: [{ line: "primaryText", quote: "glass jar", kind: "contradicts_photo", certain: "no", why: "It is a tin." }] } } };
const POINT = { policy: { merchant_checks: [{ text: "Only show it to adults." }] } };

describe("a saved brief", () => {
  it("opens at the version the merchant finished with, or else the newest", () => {
    expect(briefFromRows(CAMPAIGN, [row(1), row(2), row(3)])).toMatchObject({ chosen: 2, productId: "9000", finished: false });
    expect(briefFromRows({ ...CAMPAIGN, status: "complete" }, [row(1), row(2, {}, { is_selected: true }), row(3)])).toMatchObject({ chosen: 1, finished: true });
  });

  it("can be read when it is older than versions, and has nothing that could be changed", () => {
    const brief = briefFromRows(CAMPAIGN, []);
    expect(brief.versions).toHaveLength(1);
    expect(brief.versions[0]).toMatchObject({ id: null, ad: { headline: "Old" } });
  });

  it("allows three versions after the first, and never less than none", () => {
    expect([1, 3, 4, 5].map((n) => versionsLeft(briefFromRows(CAMPAIGN, Array.from({ length: n }, (_, i) => row(i + 1)))))).toEqual([3, 1, 0, 0]);
  });

  it("is the same whether the writer just answered or the page was loaded again", () => {
    const data = { productShopifyId: 9000, brandVoice: { tone: "Bold & Direct" }, aiInsights: { creative_hooks: [HOOK] } };
    const answered = versionFromAnswer({ campaignId: "c1", versionId: "v1", headline: "Headline 1", primaryText: "One line.\n\nIn a glass jar.", description: "", cta: "Shop Now", creative_hooks: [HOOK], briefData: data }, 1);
    const { ad, id, number, cta, tone, confirmed } = briefFromRows(CAMPAIGN, [row(1, data)]).versions[0];
    expect(answered).toMatchObject({ ad, id, number, cta, tone, confirmed });
  });
});

describe("what a brief does not hold", () => {
  it("is not known, and nothing stands in for it", () => {
    const version = only({});
    expect(audienceOf(version)).toMatchObject({ age: null, gender: null, places: null, interests: [], noInterests: "This brief doesn’t say", noPlaces: "This brief doesn’t say" });
    expect(testOf(version)).toMatchObject({ days: 14, most: null, daily: null, total: null });
    expect(buttonsOf(version)).toEqual(["Shop Now"]);
  });

  it("gives no amount while the shop is not ready for ads", () => {
    expect(testOf(only({ economics: ECONOMICS }))).toMatchObject({ most: 140, daily: 10, total: 140 });
    expect(testOf(only({ economics: ECONOMICS, assessment: NOT_READY }))).toMatchObject({ most: 140, daily: null, total: null });
  });
});

describe("what waits for the merchant", () => {
  it("is the question about the photo first, then Meta's points, then nothing", () => {
    expect(heldBack(only({ ...DOUBT, ...POINT }))).toEqual({ why: "photo", questions: 1 });
    expect(heldBack(only(POINT))).toEqual({ why: "conditions", points: 1 });
    expect(heldBack({ ...only(POINT), confirmed: true })).toBeNull();
    expect(heldBack(only({}))).toBeNull();
  });
});

describe("a choice", () => {
  it("offers only the buttons this product qualified for", () => {
    expect(buttonsOf(only({ selectedCta: "Get Yours", creativeRules: { eligibleCtas: ["Shop Now", "Get Yours"] } }))).toEqual(["Get Yours", "Shop Now"]);
  });

  it("changes the choice and no word of the ad", () => {
    const before = only({ economics: ECONOMICS }), after = withChoice(before, { cta: "Learn More", days: 7 });
    expect(after).toMatchObject({ cta: "Learn More", data: { selectedCta: "Learn More", selectedDuration: 7 } });
    expect(after.ad).toEqual(before.ad);
    expect(testOf(withChoice(before, { most: null }, { economics: { ...ECONOMICS, budget: { ...ECONOMICS.budget, ceilings: { merchant: null } } } })).most).toBeNull();
  });
});
