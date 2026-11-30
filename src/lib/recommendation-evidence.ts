import type { StoreData } from "./store-data";
import type { TargetingProfile } from "./insights-engine";

/**
 * The AI cannot certify historical timing: launch timing comes from the store's recorded peak order days. Since Phase 5
 * (task 8) the AI proposes no locations either; a brief's locations come from its recorded product assessment.
 */
export function groundTargetingProfile(profile: TargetingProfile, store: StoreData): TargetingProfile {
  return {
    ...profile,
    timing: {
      peak_days: store.orders.peak_days,
      launch_recommendation: store.orders.peak_days.length
        ? `Consider launching at the start of ${store.orders.peak_days[0]} in your ad account timezone.`
        : "No historical peak day is available. Launch when your store and creative are ready.",
      reasoning: "Historical order days describe past purchases, not predicted ad performance. Keep a consistent test schedule.",
    },
  };
}
