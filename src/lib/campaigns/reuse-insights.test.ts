import { describe, expect, it } from "vitest";
import { checkReusedHooks, reusableRecommendationsFromVersions } from "./reuse-insights";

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
    for (const none of [undefined, null, [], recovered.slice(0, 2)]) expect(from(none)).toMatchObject({ creative_hooks: [], creative_hooks_status: "fallback" });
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

describe("checkReusedHooks (Phase 6, task 5)", () => {
  const hook = (angle: string, changes: Record<string, unknown> = {}) =>
    ({ angle, visual_cue: "Close-up of the weave.", on_screen_text: "Room in every step.", primary_text_hook: "See the cut move.", ...changes });
  const SAVED = [hook("Problem / Friction"), hook("Identity / Status"), hook("Material / Craftsmanship")];

  it("passes hooks that meet today's rules, unchanged", () => {
    expect(checkReusedHooks(SAVED)).toEqual({ hooks: SAVED });
  });

  it.each<[string, unknown, string[]]>([
    ["two hooks", SAVED.slice(0, 2), ["hook_count"]],
    ["four hooks", [...SAVED, hook("Offer / Risk Reversal")], ["hook_count"]],
    ["no hooks", [], ["hook_count"]],
    ["a repeated angle", [SAVED[0], SAVED[0], SAVED[2]], ["hook_angles_distinct"]],
    ["an angle repeated in other capitals", [SAVED[0], hook("problem / friction"), SAVED[2]], ["hook_angles_distinct"]],
    ["nine on-screen words", [hook("Problem / Friction", { on_screen_text: "Room in every single step you take all day" }), SAVED[1], SAVED[2]], ["hook_on_screen_words"]],
    ["a visual of 301 characters", [hook("Problem / Friction", { visual_cue: "x".repeat(301) }), SAVED[1], SAVED[2]], ["visual_direction_characters"]],
    ["an empty text", [hook("Problem / Friction", { primary_text_hook: "" }), SAVED[1], SAVED[2]], ["hook_text_missing"]],
    ["a missing text", [hook("Problem / Friction", { visual_cue: undefined }), SAVED[1], SAVED[2]], ["creative_hooks.0.visual_cue: invalid_type"]],
    ["an angle outside the list", [hook("Scarcity"), SAVED[1], SAVED[2]], ["creative_hooks.0.angle: invalid_value"]],
    ["nothing saved", undefined, ["creative_hooks: invalid_type"]],
    ["something that is no list", "hooks", ["creative_hooks: invalid_type"]],
  ])("refuses %s, naming the rule", (_label, saved, broken) => {
    const before = JSON.stringify(saved);
    expect(checkReusedHooks(saved)).toEqual({ hooks: null, broken });
    expect(JSON.stringify(saved)).toBe(before);   // what was saved is never touched
  });
});
