import { describe, expect, it } from "vitest";
import v3 from "@/modules/policy/rulesets/meta/v3.json";
import { CHECKED_META_RULES, metaWordingProblems, uncheckedMetaRules } from "./meta-wording";

const problems = (rule: string, text: string) => metaWordingProblems([{ surface: "primary_text" as const, text }], [rule]).map((problem) => problem.rule);

describe("Meta's word-checkable wording rules (task 6; A3-b)", () => {
  it("uses the ruleset's own rule IDs, and names the rules words cannot check", () => {
    const all = Object.keys(v3.constraint_catalogue.text_rules);
    expect(all).toEqual(expect.arrayContaining([...CHECKED_META_RULES]));
    expect(uncheckedMetaRules(all).sort()).toEqual(["health_focus_not_pleasure", "no_inferiority_statements", "no_pinching_fat_directions"]);
    expect(uncheckedMetaRules(["a_rule_added_later"])).toEqual(["a_rule_added_later"]);
  });

  it.each([
    ["no_cure_claims_11_diseases", "Cures diabetes in weeks.", "Does not cure diabetes."],
    ["no_cure_claims_11_diseases", "Say goodbye to psoriasis, healed naturally.", "A gentle cream for dry skin."],
    ["no_wearable_only_weight_claims", "Lose weight just by wearing this belt.", "Wear these leggings to your next workout."],
    ["no_wearable_only_weight_claims", "This waist trainer burns fat with no diet or exercise.", "A slim belt that only comes in black."],
    ["no_health_claims_cannabis", "CBD oil that relieves anxiety.", "CBD oil in a 30 ml dropper bottle."],
    ["no_weapon_offered", "Shop our new rifles today.", "Shop our rifle cases today."],
    ["no_weapon_offered", "Handguns for sale.", "A holster for your pistol."],
    ["no_alcohol_depiction", "Friends sharing cocktails at the bar.", "A non-alcoholic wine for slow evenings."],
    ["no_alcohol_depiction", "Tastes like real whiskey.", "Alcohol-free gin, poured over ice."],
  ])("%s refuses %j and passes %j", (rule, refused, passed) => {
    expect(problems(rule, refused)).toEqual([rule]);
    expect(problems(rule, passed)).toEqual([]);
  });

  it("checks only the rules a product was given, on every surface", () => {
    const texts = [{ surface: "hook_visual_direction" as const, text: "A glass of beer on the bar." }];
    expect(metaWordingProblems(texts, [])).toEqual([]);
    expect(metaWordingProblems(texts, ["no_alcohol_depiction"])).toEqual([{ rule: "no_alcohol_depiction", surface: "hook_visual_direction", text: "beer" }]);
  });
});
