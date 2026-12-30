import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { rpc: vi.fn(), from: vi.fn() } }));

import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import type { ChannelReadiness, PolicyServiceResult } from "@/modules/policy/service";
import { allowedOnly, assessed, excluded, minAge, textRule } from "./__fixtures__/policy";
import { applyPolicyConstraints } from "./constraints";
import { adRules, commitPolicy, confirmPass, passMetaGate, passMetaGateForVersion, policyRecord, type GateDeps, type GatePass } from "./gate";
import { recommendations } from "./__fixtures__/policy";

const draft = (tag = "a") => ({ product: { shopify_id: 1001 }, shop: { shop_key: 7 }, tag }) as unknown as EvidencePackage;
const refused = (code: string, ...problems: string[]) => ({ kind: "refused", channel: "meta", code, problems }) as PolicyServiceResult;
const INCONSISTENT = refused("policy_unavailable", "evidence_inconsistent", "product: updated_at changed");
const READY = { kind: "ready" } as unknown as ChannelReadiness;

let steps: string[];
let results: Array<PolicyServiceResult | Error>;
let target: string | null | Error;
let readiness: ChannelReadiness | Error;
let known: boolean;
const deps: GateDeps = {
  readiness: async () => { steps.push("readiness"); if (readiness instanceof Error) throw readiness; return readiness; },
  store: async (pkg) => { steps.push(`store:${(pkg as unknown as { tag: string }).tag}`); return known ? { sha256: `sha-${(pkg as unknown as { tag: string }).tag}` } : null; },
  assess: async (productId, sha) => { steps.push(`assess:${productId}:${sha}`); const next = results.shift(); if (!next || next instanceof Error) throw next ?? new Error("no result"); return next; },
  shopCountry: async () => { if (target instanceof Error) throw target; return target; },
};
beforeEach(() => {
  [steps, results, target, readiness, known] = [[], [], "GB", READY, true];
  vi.spyOn(console, "error").mockImplementation(() => {});
});
const code = (outcome: { ok: true } | { ok: false; refusal: { code: string } }) => (outcome.ok ? "ok" : outcome.refusal.code);
const gate = (...next: Array<PolicyServiceResult | Error>) => { results = next; return passMetaGate({ draft: draft(), rebuild: null }, deps); };

describe("the gate for a brief", () => {
  it("passes allow and supported limits, from an assessment of exactly the stored draft", async () => {
    for (const result of [assessed(), assessed({ constraints: [minAge(18), excluded("NO")] })]) {
      steps = [];
      expect(await gate(result)).toMatchObject({ ok: true, pass: { packageSha256: "sha-a", targetCountry: "GB" } });
      expect(steps).toEqual(["readiness", "store:a", "assess:1001:sha-a"]);
    }
  });

  it.each([
    ["policy_ruleset_missing", "policy_ruleset_missing"], ["policy_ruleset_invalid", "policy_ruleset_invalid"], ["policy_ruleset_stale", "policy_ruleset_stale"],
    ["policy_unavailable", "policy_unavailable"], ["policy_channel_unknown", "policy_unavailable"],
  ])("stores nothing while the channel is not ready: %s", async (reason, expected) => {
    readiness = { kind: "refused", channel: "meta", code: reason, problems: [] } as unknown as ChannelReadiness;
    expect(code(await gate(assessed()))).toBe(expected);
    expect(steps).toEqual(["readiness"]);
  });

  it("refuses a channel with no policy decision, and any failure to read it", async () => {
    for (const state of [{ kind: "no_policy_decision" }, { kind: "not_assessed" }, new Error("down")]) {
      readiness = state as ChannelReadiness | Error;
      expect(code(await gate(assessed()))).toBe("policy_unavailable");
    }
    expect(steps).toEqual(["readiness", "readiness", "readiness"]);
  });

  it("refuses a withheld product with its reasons", async () => {
    const outcome = await gate(assessed({ decision: "withhold" }));
    expect(outcome).toMatchObject({ ok: false, refusal: { code: "policy_withheld", problems: [expect.stringMatching(/^assessment [0-9a-f-]{36}$/), "prohibited", "prohibited", "fixture.reason"] } });
  });

  it("follows the engine's order when the ruleset goes stale after the precheck: the product's own reason comes first", async () => {
    expect(code(await gate(assessed({ decision: "withhold", stale: true })))).toBe("policy_withheld");
    expect(code(await gate(assessed({ decision: "withhold", stale: true, routeCode: "policy_ruleset_stale" })))).toBe("policy_ruleset_stale");
  });

  it("refuses everything that is not a positive, applicable assessment", async () => {
    expect(code(await gate(assessed({ stale: true })))).toBe("policy_ruleset_stale");
    expect(code(await gate(refused("product_not_found")))).toBe("product_not_found");
    expect(code(await gate(refused("policy_unavailable", "evidence_package_missing")))).toBe("policy_unavailable");
    expect(code(await gate({ kind: "not_assessed" } as unknown as PolicyServiceResult))).toBe("policy_unavailable");
    expect(code(await gate(new Error("down")))).toBe("policy_unavailable");
    expect(code(await gate(assessed({ constraints: [textRule()] })))).toBe("policy_constraint_unsupported");
    expect(code(await gate(assessed({ constraints: [excluded("GB")] })))).toBe("policy_target_market_excluded");
    expect(code(await gate(assessed({ constraints: [excluded("GB")], reasons: ["audience_countries_confirmed"] })))).toBe("ok");
    expect(code(await gate(assessed({ constraints: [allowedOnly("US"), excluded("US")] })))).toBe("policy_no_permitted_country");
    expect(code(await gate(assessed({ constraints: [allowedOnly("US"), excluded("US")], reasons: ["audience_countries_confirmed"] })))).toBe("policy_no_permitted_country");
    known = false;
    expect(code(await gate(assessed()))).toBe("product_not_found");
  });

  it("passes a wording rule that code checks or the merchant confirms, and only those (RA-5)", async () => {
    expect(code(await gate(assessed({ constraints: [textRule("no_weapon_offered"), textRule("no_inferiority_statements")] })))).toBe("ok");
    expect(code(await gate(assessed({ constraints: [textRule("no_weapon_offered"), textRule()] })))).toBe("policy_constraint_unsupported");
  });

  it("with exclusions only, needs a known home market (D-1), and never guesses one it could not read", async () => {
    target = null;
    expect(code(await gate(assessed({ constraints: [excluded("NO")] })))).toBe("policy_no_permitted_country");
    // The merchant will show the ad only where Meta allows it (ruleset v4): an unknown market is no longer a reason to refuse.
    expect(code(await gate(assessed({ constraints: [excluded("NO")], reasons: ["audience_countries_confirmed"] })))).toBe("ok");
    expect(code(await gate(assessed({ constraints: [minAge(18)] })))).toBe("ok");
    target = new Error("down");
    expect(code(await gate(assessed()))).toBe("policy_unavailable");
  });

  it("drafts a new brief again once when the product synced meanwhile (E1), and assesses the new draft", async () => {
    results = [INCONSISTENT, assessed()];
    const outcome = await passMetaGate({ draft: draft("a"), rebuild: async () => draft("b") }, deps);
    expect(outcome).toMatchObject({ ok: true, draft: { tag: "b" }, pass: { packageSha256: "sha-b" } });
    expect(steps).toEqual(["readiness", "store:a", "assess:1001:sha-a", "store:b", "assess:1001:sha-b"]);
  });

  it("gives up after a second change, or when the product has gone", async () => {
    results = [INCONSISTENT, INCONSISTENT];
    const rebuild = vi.fn(async () => draft("b"));
    expect(code(await passMetaGate({ draft: draft(), rebuild }, deps))).toBe("policy_unavailable");
    expect(rebuild).toHaveBeenCalledTimes(1);
    results = [INCONSISTENT];
    expect(code(await passMetaGate({ draft: draft(), rebuild: async () => null }, deps))).toBe("product_not_found");
  });

  it("never drafts a variation again: its product changed since the brief", async () => {
    expect(code(await gate(INCONSISTENT))).toBe("product_changed_since_brief");
  });
});

describe("the gate for new hooks on a saved brief", () => {
  const constraints = [minAge(18), excluded("NO")];
  const version = { productId: 1001, packageSha256: "sha-v", shopKey: 7, policyAssessmentKey: "e".repeat(64), policy: { constraints } };

  it("passes when the brief's own package passes now under the same limits, and stores nothing", async () => {
    results = [assessed({ constraints })];
    expect(code(await passMetaGateForVersion(version, deps))).toBe("ok");
    expect(steps).toEqual(["readiness", "assess:1001:sha-v"]);
  });

  it("refuses a brief that records no assessment before reading anything", async () => {
    expect(code(await passMetaGateForVersion({ ...version, policyAssessmentKey: null }, deps))).toBe("policy_brief_predates_checks");
    expect(code(await passMetaGateForVersion({ ...version, policy: null }, deps))).toBe("policy_brief_predates_checks");
    expect(steps).toEqual([]);
  });

  it("refuses limits that are no longer the brief's, a changed product and a withheld one", async () => {
    for (const [result, expected] of [
      [assessed({ constraints: [minAge(21), excluded("NO")] }), "policy_brief_predates_checks"], [assessed(), "policy_brief_predates_checks"],
      [INCONSISTENT, "product_changed_since_brief"], [assessed({ decision: "withhold" }), "policy_withheld"],
    ] as const) {
      results = [result];
      expect(code(await passMetaGateForVersion(version, deps))).toBe(expected);
    }
  });
});

describe("the assessment made again after the model calls", () => {
  const constraints = [minAge(18), excluded("NO")];
  const pass: GatePass = { policy: assessed({ constraints }), packageSha256: "sha-a", targetCountry: "GB" };
  const confirm = (result: PolicyServiceResult | Error, targetCountry: string | null = "GB") => { results = [result]; return confirmPass(pass, { productId: 1001, targetCountry }, deps); };

  it("passes the same decision and limits, and the commit gets the new assessment's identity", async () => {
    const outcome = await confirm(assessed({ constraints: structuredClone(constraints), id: "00000000-0000-4000-8000-0000000000b2" }));
    if (!outcome.ok) throw new Error(outcome.refusal.code);
    expect(steps).toEqual(["assess:1001:sha-a"]);
    expect(commitPolicy(outcome.pass)).toEqual({
      assessment_id: "00000000-0000-4000-8000-0000000000b2", assessment_key: "e".repeat(64), constraints, answer_ids: ["answer-1"], authorisation_ids: [],
    });
  });

  it("refuses any change since the gate", async () => {
    for (const result of [
      INCONSISTENT, assessed(), assessed({ decision: "withhold", constraints }), assessed({ constraints: [minAge(21), excluded("NO")] }), assessed({ constraints, stale: true }),
      refused("policy_ruleset_missing"), refused("product_not_found"),
    ]) expect(code(await confirm(result))).toBe("policy_changed_during_generation");
    expect(code(await confirm(assessed({ constraints }), "NO"))).toBe("policy_changed_during_generation");
  });

  it("says an outage is an outage, not a change", async () => {
    expect(code(await confirm(refused("policy_unavailable", "the workspace could not be read")))).toBe("policy_unavailable");
    expect(code(await confirm(new Error("down")))).toBe("policy_unavailable");
  });
});

describe("what a brief records", () => {
  it("is the assessment, its limits and what they changed; it recommends nothing and claims nothing of Meta's", () => {
    const constraints = [minAge(21), excluded("NO")];
    const applied = applyPolicyConstraints({ constraints, targetCountry: "GB", recommendations: recommendations([18, 65]), assessment: null });
    if (!applied.ok) throw new Error(applied.code);
    const record = policyRecord({ policy: assessed({ constraints }), packageSha256: "sha-a", targetCountry: "GB" }, applied.changes);
    expect(record).toEqual({
      version: 1, channel: "meta", assessment_id: expect.any(String), assessment_key: "e".repeat(64), assessed_at: "2026-12-22T09:00:00.000Z",
      decision: "allow_with_constraints", constraints, ruleset: { version: 1, sha256: "d".repeat(64) }, evidence_package_sha256: "sha-a",
      inputs: { answer_ids: ["answer-1"], authorisation_ids: [] },
      age: { age: 21, rule: "fixture.age", country: null, raised: true }, location_scope: { mode: "all_except", countries: ["NO"] },
      location_outcome: "absent_evidence", locations: { removed_excluded: 0, removed_unresolvable: 0, kept: 0 },
      wording: { rules_version: 1, checked: [] }, merchant_checks: [],
    });
    expect(JSON.stringify(record)).not.toMatch(/recommend|approved/i);
  });

  it("names the wording rules code checked apart from the ones it did not, which the merchant confirms (RA-5)", () => {
    const constraints = [textRule("no_cure_claims_11_diseases"), textRule("no_inferiority_statements"), textRule("no_cure_claims_11_diseases")];
    const record = policyRecord({ policy: assessed({ constraints }), packageSha256: "sha-a", targetCountry: "GB" }, { age: null, location_scope: null, location_outcome: null, locations: null });
    expect(record.wording).toEqual({ rules_version: 1, checked: ["no_cure_claims_11_diseases"] });
    expect(record.merchant_checks).toEqual([{ rule: "no_inferiority_statements", text: "Nothing in the ad makes people feel bad about their body, looks or hygiene." }]);
  });
});

describe("what the ad's text is held to", () => {
  it("is every wording rule once, and the minimum age where the ad is shown", () => {
    const constraints = [textRule("no_weapon_offered"), minAge(18), minAge(21, "US"), textRule("no_weapon_offered"), textRule("no_pinching_fat_directions")];
    const rules = (targetCountry: string | null) => adRules({ policy: assessed({ constraints }), packageSha256: "sha-a", targetCountry });
    expect(rules("GB")).toEqual({ textRules: ["no_weapon_offered", "no_pinching_fat_directions"], minimumAge: 18 });
    expect(rules("US").minimumAge).toBe(21);
    // An unknown market counts every permitted country.
    expect(rules(null).minimumAge).toBe(21);
    expect(adRules({ policy: assessed(), packageSha256: "sha-a", targetCountry: "GB" })).toEqual({ textRules: [], minimumAge: null });
  });
});
