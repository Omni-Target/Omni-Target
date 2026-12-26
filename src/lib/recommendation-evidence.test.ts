import { expect, it } from "vitest";
import { groundTargetingProfile, timingFromOrders, TIMING_TEMPLATE_VERSION } from "./recommendation-evidence";
import type { StoreData } from "./store-data";
import type { TargetingProfile } from "./insights-engine";

const profile: TargetingProfile = {
  demographics: { gender: "All", demographic_justification: "Test", age_min: 25, age_max: 44, age_reasoning: "Test" },
  creative_hooks: [],
  optimization_reasoning: "Test",
  timing: { peak_days: ["Saturday"], launch_recommendation: "Launch on Saturday", reasoning: "The AI's own reasoning" },
};

it("takes launch timing from the store's recorded peak days, never from the AI", () => {
  const grounded = groundTargetingProfile(profile, { orders: { top_locations: [], peak_days: ["Tuesday", "Friday"] } } as unknown as StoreData);
  expect(grounded.timing).toEqual({ peak_days: ["Tuesday", "Friday"],
    launch_recommendation: "Consider launching at the start of Tuesday in your ad account timezone.",
    reasoning: "Historical order days describe past purchases, not predicted ad performance. Keep a consistent test schedule." });
  expect(groundTargetingProfile(profile, { orders: { top_locations: [], peak_days: [] } } as unknown as StoreData).timing.launch_recommendation)
    .toBe("No historical peak day is available. Launch when your store and creative are ready.");
});

it("writes the same timing for a profile that is reused, under a recorded version (Phase 6, task 5)", () => {
  const store = { orders: { top_locations: [], peak_days: ["Tuesday", "Friday"] } } as unknown as StoreData;
  expect(TIMING_TEMPLATE_VERSION).toBe(1);
  expect(timingFromOrders(store)).toEqual(groundTargetingProfile(profile, store).timing);
});

it("carries no AI locations or interests (Phase 5, task 8)", () => {
  const grounded = groundTargetingProfile(profile, { orders: { top_locations: [], peak_days: [] } } as unknown as StoreData);
  expect(Object.keys(grounded).sort()).toEqual(["creative_hooks", "demographics", "optimization_reasoning", "timing"]);
});
