import type { StoreData } from "./store-data";
import type { TargetingProfile, TimingOutput } from "./insights-engine";

/** The timing text's version, saved with every brief version (Phase 6, task 5). Raise it on any change to the text or its rule. */
export const TIMING_TEMPLATE_VERSION = 1;

/** Launch timing, written by code from the store's recorded peak order days. The model is not asked for any of it. */
export function timingFromOrders(store: StoreData): TimingOutput {
  const peakDays = store.orders.peak_days;
  return {
    peak_days: peakDays,
    launch_recommendation: peakDays.length
      ? `Consider launching at the start of ${peakDays[0]} in your ad account timezone.`
      : "No historical peak day is available. Launch when your store and creative are ready.",
    reasoning: "Historical order days describe past purchases, not predicted ad performance. Keep a consistent test schedule.",
  };
}

/**
 * The model's profile with the timing code writes. Since Phase 5 (task 8) the AI proposes no locations either; a brief's
 * locations come from its recorded product assessment.
 */
export function groundTargetingProfile(profile: Omit<TargetingProfile, "timing">, store: StoreData): TargetingProfile {
  return { ...profile, timing: timingFromOrders(store) };
}
