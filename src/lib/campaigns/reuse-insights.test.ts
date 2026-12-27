import { describe, expect, it } from "vitest";
import { reusableRecommendationsFromVersions, wellFormedHooks } from "./reuse-insights";

const insights = {
  creative_hooks: [],
  targeting: { locations: [] },
  budget: { recommended_daily: 100 },
  advantage_plus_guidance: { campaign_type: "Sales" },
};

describe("reusableRecommendationsFromVersions", () => {
  it("reuses saved targeting for a voice variation", () => {
    expect(reusableRecommendationsFromVersions([
      { brief_data: { productName: "Ego Pants", goal: "Drive Website Sales", aiInsights: insights } },
    ], "Ego Pants", "Drive Website Sales")).toEqual({ ...insights, targeting: { locations: [], interests: [] } });
  });

  it("carries no AI-written locations or interests into a new brief (Phase 5, task 8)", () => {
    const older = { ...insights,
      targeting: { locations: [{ name: "London", source: "recommended" }], international_locations: [{ name: "Accra" }], overseas_demand: ["Accra"],
        interests: ["Online Shopping"], age_min: 25, age_max: 44, gender: "All" },
      advantage_plus_guidance: { campaign_type: "Sales", seed_audience_suggestions: { age_min: 25, age_max: 44, gender: "All", seed_interests: ["Online Shopping"] } } };
    const reused = reusableRecommendationsFromVersions([{ brief_data: { productName: "Ego Pants", goal: "Drive Website Sales", aiInsights: older } }],
      "Ego Pants", "Drive Website Sales")!;
    expect(reused.targeting).toEqual({ locations: [], interests: [], age_min: 25, age_max: 44, gender: "All" });
    expect(reused.advantage_plus_guidance.seed_audience_suggestions).toEqual({ age_min: 25, age_max: 44, gender: "All", seed_interests: [] });
    expect(reused.creative_hooks).toBe(older.creative_hooks);
  });

  it("reuses the hooks the merchant recovered for a version, as the brief page shows them", () => {
    const recovered = [1, 2, 3].map((n) => ({ on_screen_text: `Hook ${n}` }));
    const from = (recovered_creative_hooks: unknown) => reusableRecommendationsFromVersions([
      { brief_data: { productName: "Ego Pants", goal: "Drive Website Sales", aiInsights: { ...insights, creative_hooks_status: "fallback" }, recovered_creative_hooks } },
    ], "Ego Pants", "Drive Website Sales")!;
    expect(from(recovered)).toMatchObject({ creative_hooks: recovered, creative_hooks_status: "generated" });
    // A correction can leave fewer than three: the ones it kept are the recovered set.
    expect(from(recovered.slice(0, 2))).toMatchObject({ creative_hooks: recovered.slice(0, 2), creative_hooks_status: "generated" });
    for (const none of [undefined, null, []]) expect(from(none)).toMatchObject({ creative_hooks: [], creative_hooks_status: "fallback" });
  });

  it("falls back when product context or saved insights are missing", () => {
    expect(reusableRecommendationsFromVersions([
      { brief_data: { productName: "Other Product", goal: "Drive Website Sales", aiInsights: insights } },
    ], "Ego Pants", "Drive Website Sales")).toBeNull();
    expect(reusableRecommendationsFromVersions([
      { brief_data: { productName: "Ego Pants", goal: "Drive Website Sales", aiInsights: { targeting: {} } } },
    ], "Ego Pants", "Drive Website Sales")).toBeNull();
  });
});

describe("wellFormedHooks (Phase 6, tasks 5 and 6)", () => {
  const hook = (angle: string, changes: Record<string, unknown> = {}) =>
    ({ angle, visual_cue: "Close-up of the weave.", on_screen_text: "Room in every step.", primary_text_hook: "See the cut move.", ...changes });
  const SAVED = [hook("Problem / Friction"), hook("Identity / Status"), hook("Material / Craftsmanship")];

  it("keeps every hook of today's shape, however many there are: the rules judge what they say", () => {
    for (const hooks of [SAVED, SAVED.slice(0, 1), [...SAVED, hook("Offer / Risk Reversal")], [hook("Problem / Friction", { on_screen_text: "" })]]) {
      expect(wellFormedHooks(hooks)).toEqual(hooks);
    }
  });

  it.each<[string, unknown]>([
    ["a missing text", hook("Problem / Friction", { visual_cue: undefined })],
    ["an angle outside the list", hook("Scarcity")],
    ["something that is no hook", null],
  ])("drops only the one with %s, and never touches what was saved", (_label, bad) => {
    const saved = [bad, SAVED[1], SAVED[2]];
    const before = JSON.stringify(saved);
    expect(wellFormedHooks(saved)).toEqual(SAVED.slice(1));
    expect(JSON.stringify(saved)).toBe(before);
  });

  it("is empty for nothing saved, or something that is no list", () => {
    for (const saved of [undefined, null, "hooks", {}]) expect(wellFormedHooks(saved)).toEqual([]);
  });
});
