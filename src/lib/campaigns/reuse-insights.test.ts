import { describe, expect, it } from "vitest";
import { reusableRecommendationsFromVersions } from "./reuse-insights";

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

  it("falls back when product context or saved insights are missing", () => {
    expect(reusableRecommendationsFromVersions([
      { brief_data: { productName: "Other Product", goal: "Drive Website Sales", aiInsights: insights } },
    ], "Ego Pants", "Drive Website Sales")).toBeNull();
    expect(reusableRecommendationsFromVersions([
      { brief_data: { productName: "Ego Pants", goal: "Drive Website Sales", aiInsights: { targeting: {} } } },
    ], "Ego Pants", "Drive Website Sales")).toBeNull();
  });
});
