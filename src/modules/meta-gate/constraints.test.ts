import { describe, expect, it } from "vitest";
import { describeBriefAssessment, parseBriefAssessment } from "@/lib/brief-assessment";
import { allowedOnly, assessmentIn, excluded, location, minAge, recommendations } from "./__fixtures__/policy";
import { applyPolicyConstraints, constrainForBrief, validatePolicyConstraints } from "./constraints";
import type { PolicyConstraint } from "./limits";

type Input = Parameters<typeof applyPolicyConstraints>[0];
const applied = (input: Partial<Input> & { constraints: PolicyConstraint[] }) => {
  const result = applyPolicyConstraints({ targetCountry: "US", recommendations: recommendations([18, 65]), assessment: null, ...input });
  if (!result.ok) throw new Error(result.code);
  return result;
};
const ages = (result: ReturnType<typeof applied>) => {
  const seed = result.recommendations.advantage_plus_guidance.seed_audience_suggestions;
  return [[result.recommendations.targeting.age_min, result.recommendations.targeting.age_max], [seed.age_min, seed.age_max]];
};

describe("the minimum age (Revision 3, R3-1)", () => {
  it("raises only the lower end, of both ranges a brief shows, and says which rule did", () => {
    const result = applied({ constraints: [minAge(18), minAge(21, "US")], recommendations: recommendations([18, 44], {}, [16, 60]) });
    expect(ages(result)).toEqual([[21, 44], [21, 60]]);
    const { targeting, advantage_plus_guidance } = result.recommendations;
    expect(targeting.age_reasoning).toBe("Meta's rules set a minimum age of 21 for this product (United States).");
    expect(advantage_plus_guidance.seed_audience_suggestions.demographic_justification).toBe(targeting.age_reasoning);
    expect(result.changes.age).toEqual({ age: 21, rule: "fixture.age_US", country: "US", raised: true });
  });

  it("changes nothing when the range is already above it, or when no limit sets one", () => {
    const original = recommendations([25, 44]);
    const above = applied({ constraints: [minAge(21, "US")], recommendations: original });
    expect(above.recommendations).toEqual(original);
    expect(above.changes.age).toMatchObject({ age: 21, raised: false });
    const none = applied({ constraints: [], recommendations: original });
    expect(none.recommendations).toEqual(original);
    expect(none.changes).toEqual({ age: null, location_scope: null, location_outcome: null, locations: null });
  });

  it("allows a minimum equal to the maximum, and refuses one above it: the maximum is never raised", () => {
    expect(ages(applied({ constraints: [minAge(24)], recommendations: recommendations([18, 24]) }))).toEqual([[24, 24], [24, 24]]);
    for (const range of [recommendations([13, 20]), recommendations([18, 65], {}, [18, 20]), recommendations([Number.NaN, 65]), recommendations([18, undefined as never])]) {
      expect(applyPolicyConstraints({ constraints: [minAge(21)], targetCountry: "US", recommendations: range, assessment: null })).toEqual({ ok: false, code: "policy_age_range_incompatible" });
    }
  });

  it("uses the highest minimum of the target market and every place the brief names", () => {
    const constraints = [minAge(18), minAge(21, "US"), minAge(25, "SE")];
    expect(ages(applied({ constraints, targetCountry: "GB" }))[0][0]).toBe(18);
    expect(ages(applied({ constraints, targetCountry: "GB", assessment: assessmentIn("GB", ["Leeds:GB"], ["SE"]) }))[0][0]).toBe(25);
    expect(ages(applied({ constraints, targetCountry: "GB", recommendations: recommendations([18, 65], { locations: [location("Austin", "US")] }) }))[0][0]).toBe(21);
  });

  it("uses the highest minimum of every permitted country when the market or a place's country is not known", () => {
    const constraints = [minAge(21, "US"), minAge(25, "SE")];
    expect(ages(applied({ constraints, targetCountry: null }))[0][0]).toBe(25);
    expect(ages(applied({ constraints, targetCountry: "GB", recommendations: recommendations([18, 65], { locations: [location("Somewhere")] }) }))[0][0]).toBe(25);
    // Sweden is excluded, so its minimum cannot apply.
    expect(ages(applied({ constraints: [...constraints, allowedOnly("US", "GB")], targetCountry: null }))[0][0]).toBe(21);
  });

  it("does not count a place the limits remove", () => {
    const result = applied({ constraints: [minAge(25, "SE"), excluded("SE")], targetCountry: "GB", assessment: assessmentIn("GB", ["Leeds:GB", "Malmo:SE"]) });
    expect(ages(result)[0][0]).toBe(18);
  });
});

describe("countries (Revision 3, R3-5)", () => {
  it("removes excluded places and places with no known country from every list, and counts them", () => {
    const targeting = {
      locations: [location("Oslo", "NO"), location("Leeds", "gb"), location("Unknown")], domestic_locations: [location("Leeds", "GB")],
      international_locations: [location("Bergen", "NO")], overseas_demand: ["NO", "GB", "Norway"],
    };
    const { recommendations: saved, assessment, changes } = applied({
      constraints: [excluded("NO")], targetCountry: "GB", recommendations: recommendations([18, 65], targeting), assessment: assessmentIn("GB", ["Oslo:NO", "Leeds:GB"], ["NO", "IE"]),
    });
    expect(saved.targeting.locations.map((l) => l.name)).toEqual(["Leeds"]);
    expect(saved.targeting.domestic_locations!.map((l) => l.name)).toEqual(["Leeds"]);
    expect(saved.targeting.international_locations).toEqual([]);
    expect(saved.targeting.overseas_demand).toEqual(["GB"]);
    const geography = assessment!.guidance!.geography!;
    expect([geography.cities.map((c) => c.name), geography.cross_border.map((c) => c.country)]).toEqual([["Leeds"], ["IE"]]);
    expect(geography.explanation).not.toContain("Oslo");
    expect(changes).toMatchObject({ location_scope: { mode: "all_except", countries: ["NO"] }, location_outcome: "partially_kept", locations: { removed_excluded: 5, removed_unresolvable: 2, kept: 5 } });
  });

  it("never adds a place, and says why none is left", () => {
    const outcome = (cities: string[], locations = [] as ReturnType<typeof location>[]) => {
      const result = applied({ constraints: [allowedOnly("US")], recommendations: recommendations([18, 65], { locations }), assessment: assessmentIn("US", cities) });
      expect(result.recommendations.targeting.locations).toEqual([]);
      expect(result.assessment!.guidance!.geography!.cities).toEqual([]);
      return result.changes.location_outcome;
    };
    expect(outcome([])).toBe("absent_evidence");
    expect(outcome(["Oslo:NO"])).toBe("all_excluded");
    expect(outcome([], [location("Somewhere")])).toBe("all_unresolvable");
    expect(outcome(["Oslo:NO"], [location("Somewhere")])).toBe("all_excluded");
  });

  it("combines limits: an allowed-only list is what remains after the exclusions and the other lists", () => {
    expect(applied({ constraints: [allowedOnly("US", "CA", "MX"), allowedOnly("CA", "US"), excluded("CA")] }).changes.location_scope).toEqual({ mode: "allowed_only", countries: ["US"] });
    expect(applied({ constraints: [excluded("NO"), excluded("SE", "NO")] }).changes.location_scope).toEqual({ mode: "all_except", countries: ["NO", "SE"] });
  });

  it("leaves places alone without a country limit", () => {
    const assessment = assessmentIn("GB", ["Oslo:NO"]);
    const result = applied({ constraints: [minAge(18)], targetCountry: "GB", assessment });
    expect(result.assessment).toEqual(assessment);
  });
});

describe("the wording says the limit wherever it says where to advertise", () => {
  const text = (constraints: PolicyConstraint[], assessment = assessmentIn("GB", ["Leeds:GB"])) => describeBriefAssessment(parseBriefAssessment(applied({ constraints, targetCountry: "GB", assessment }).assessment)!);

  it("with places, with none left, and with no geography at all", () => {
    expect(text([excluded("NO", "SE")]).locations).toMatchObject({ places: [expect.stringContaining("Leeds")], explanation: expect.stringContaining("Location limit: do not advertise this product in Norway, Sweden.") });
    expect(text([allowedOnly("GB")], assessmentIn("GB", ["Oslo:NO"])).locations).toMatchObject({ places: [], explanation: expect.stringContaining("Location limit: advertise this product only in United Kingdom.") });
    const bare = assessmentIn("GB", []);
    bare.guidance!.geography = null;
    expect(text([excluded("NO")], bare).locations).toMatchObject({ places: [], explanation: "Location limit: do not advertise this product in Norway." });
  });

  it("with an assessment that could not be made", () => {
    const unavailable = text([excluded("NO")], { version: 1, status: "unavailable", unavailable_reason: "assessment_error" } as never);
    expect(unavailable.note).toContain("Location limit: do not advertise this product in Norway.");
  });

  it("never without a limit", () => {
    expect(JSON.stringify(text([minAge(18)]))).not.toContain("Location limit");
  });
});

describe("an assessment made again for a saved brief", () => {
  it("keeps the brief's recorded limits, and is unchanged for a brief that records none", () => {
    const fresh = assessmentIn("GB", ["Oslo:NO", "Leeds:GB"]);
    const again = constrainForBrief(fresh, { policy: { constraints: [excluded("NO")] } });
    expect(again.guidance!.geography!.cities.map((c) => c.name)).toEqual(["Leeds"]);
    expect(again.location_scope).toEqual({ mode: "all_except", countries: ["NO"] });
    for (const briefData of [null, undefined, {}, { policy: null }, { policy: { constraints: "x" } }]) expect(constrainForBrief(fresh, briefData)).toBe(fresh);
  });
});

describe("the check on the saved objects", () => {
  const constraints = [minAge(21, "US"), excluded("NO")];
  const original = recommendations([18, 65], { locations: [location("Oslo", "NO"), location("Austin", "US")] });
  const saved = () => {
    const result = applied({ constraints, recommendations: original, assessment: assessmentIn("US", ["Oslo:NO", "Austin:US"]) });
    return structuredClone({ aiInsights: result.recommendations, assessment: result.assessment, policy: { constraints, location_scope: result.changes.location_scope } });
  };
  const problems = (change: (brief: ReturnType<typeof saved>) => void) => {
    const brief = saved();
    change(brief);
    return validatePolicyConstraints({ constraints, targetCountry: "US", original, saved: brief });
  };

  it("finds nothing in what the limits produced", () => {
    expect(problems(() => {})).toEqual([]);
  });

  it.each<[string, (brief: ReturnType<typeof saved>) => void]>([
    ["age_min is below 21", (b) => { b.aiInsights.targeting.age_min = 18; }],
    ["seed audience: age_min is below 21", (b) => { b.aiInsights.advantage_plus_guidance.seed_audience_suggestions.age_min = 18; }],
    ["targeting: age_max changed", (b) => { b.aiInsights.targeting.age_max = 64; }],
    ["locations: a location outside the limits", (b) => { b.aiInsights.targeting.locations.push(location("Oslo", "NO")); }],
    ["overseas_demand: a location outside the limits", (b) => { b.aiInsights.targeting.overseas_demand = ["Norway"]; }],
    ["geography: a place outside the limits", (b) => { b.assessment!.guidance!.geography!.cross_border.push({ country: "NO" } as never); }],
    ["assessment: location_scope is missing or wrong", (b) => { delete b.assessment!.location_scope; }],
    ["policy: location_scope is missing or wrong", (b) => { b.policy.location_scope = null; }],
    ["the recorded constraints are not the assessment's", (b) => { b.policy.constraints = [constraints[0]]; }],
  ])("reports %s", (problem, change) => {
    expect(problems(change)).toEqual(expect.arrayContaining([expect.stringContaining(problem)]));
  });
});
