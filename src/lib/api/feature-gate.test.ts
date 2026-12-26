import { afterEach, describe, expect, it, vi } from "vitest";
import { FEATURE_FLAG, featureDisabledResponse, featureEnabled, type GatedFeature } from "./feature-gate";

/** The gates for built-but-not-offered API families: off unless the family's own variable is exactly "true". */
const FEATURES = Object.keys(FEATURE_FLAG) as GatedFeature[];
const NOT_ENABLED = [undefined, "", " ", "false", "0", "1", "TRUE", "True", " true", "true ", "yes", "on", "enabled"];

afterEach(() => vi.unstubAllEnvs());

describe("feature gates", () => {
  it("names one variable per family", () => {
    expect(FEATURE_FLAG).toEqual({ policy_owner_api: "POLICY_OWNER_API_ENABLED", meta_recommendation: "META_RECOMMENDATION_ENABLED" });
  });

  it.each(FEATURES)("%s: off when unset and for every value but exactly \"true\"", async (feature) => {
    expect(featureEnabled(feature, {})).toBe(false);
    for (const value of NOT_ENABLED) {
      expect(featureEnabled(feature, { [FEATURE_FLAG[feature]]: value }), JSON.stringify(value)).toBe(false);
      vi.stubEnv(FEATURE_FLAG[feature], value);
      const response = featureDisabledResponse(feature);
      expect(response?.status, JSON.stringify(value)).toBe(503);
      expect(await response!.json()).toEqual({ error: "This feature is not available yet.", code: "feature_not_enabled" });
    }
  });

  it.each(FEATURES)("%s: on with \"true\", which opens no other family", (feature) => {
    for (const other of FEATURES) vi.stubEnv(FEATURE_FLAG[other], undefined);
    vi.stubEnv(FEATURE_FLAG[feature], "true");
    expect(FEATURES.filter((f) => featureDisabledResponse(f) === null)).toEqual([feature]);
  });
});
