import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { ChannelReadiness, PolicyServiceResult } from "@/modules/policy/service";

vi.mock("@/lib/supabase", () => ({ supabaseAdmin: new Proxy({}, { get: () => { throw new Error("the check must use its injected ports only"); } }) }));

import { checkMetaEligibility, type EligibilityDeps } from "./eligibility";

/** The order and the endings of the merchant's check. What each outcome says is outcome.test.ts. */
const ruleset = JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy/rulesets/meta/v3.json"), "utf8"));
const fresh = { status: "fresh", review_warning_at: "2027-02-05T00:00:00.000Z", hard_limit_at: "2027-03-07T00:00:00.000Z" };
const READY = { kind: "ready", ruleset: { version: 3 }, freshness: fresh } as unknown as ChannelReadiness;
const refusedReadiness = (code: string) => ({ kind: "refused", code, problems: ["x"] }) as unknown as ChannelReadiness;
const refused = (code: string, problem = "x") => ({ kind: "refused", code, problems: [problem] }) as unknown as PolicyServiceResult;
const assessed = (over: { decision?: string; primary_reason?: string; stale?: boolean; answers?: string[]; sha?: string; constraints?: unknown[] } = {}) => ({
  kind: "assessed", ruleset_stale: over.stale ?? false,
  result: {
    decision: over.decision ?? "allow", primary_reason: over.primary_reason ?? "clear", ruleset: { path: "meta/v3.json" },
    assessment: { category: "resolved", areas: {}, reasons: [], constraints: over.constraints ?? [], constraint_rules: [], creative_warnings: [], requirements: [] },
  },
  inputs: { answer_ids: over.answers ?? [], authorisation_ids: [] },
  assessment: { id: "pa-1", provenance: { evidence_package_sha256: over.sha ?? "stored" } },
}) as unknown as PolicyServiceResult;

function world(over: Partial<EligibilityDeps> = {}) {
  const calls: string[] = [];
  const deps: EligibilityDeps = {
    readiness: async () => { calls.push("readiness"); return READY; },
    assess: async (id, sha) => { calls.push(sha ? `assess:${id}:${sha}` : `assess:${id}`); return assessed({ sha }); },
    capture: async (id) => { calls.push(`capture:${id}`); return { sha256: "captured" }; },
    questions: async (id) => {
      calls.push(`questions:${id}`);
      return { ok: true, value: { product_id: id, channel: "meta", ruleset: { version: 3, sha256: "r" }, evidence_package_sha256: "stored", category: "resolved", not_asked: [], questions: [], other_answers: [] } } as never;
    },
    shopCountry: async () => { calls.push("country"); return "GB"; },
    rulesetContent: async (path) => { calls.push(path); return ruleset; },
    ...over,
  };
  return { calls, run: () => checkMetaEligibility(2001, deps) };
}
const outcomeOf = async (over: Partial<EligibilityDeps>) => { const result = await world(over).run(); return result.ok ? result.eligibility.outcome : result.code; };

describe("the merchant's check of one product", () => {
  it("asks about the rules first: expired or unusable rules end the check before any product is read", async () => {
    for (const [readiness, outcome] of [
      [refusedReadiness("policy_ruleset_stale"), "rules_expired"], [refusedReadiness("policy_ruleset_missing"), "unavailable"], [refusedReadiness("policy_ruleset_invalid"), "unavailable"],
      [refusedReadiness("policy_unavailable"), "unavailable"],
    ] as const) {
      const w = world({ readiness: async () => readiness });
      expect(await w.run()).toMatchObject({ ok: true, eligibility: { outcome } });
      expect(w.calls).toEqual([]);
    }
  });

  it("still checks while the rules are only due for review", async () => {
    const due = { ...READY, freshness: { ...fresh, status: "review_due" } } as ChannelReadiness;
    expect(await outcomeOf({ readiness: async () => due })).toBe("allowed");
  });

  it("stores the product's evidence once when there is none, or when the product changed, and assesses exactly that", async () => {
    for (const problem of ["evidence_package_missing", "evidence_inconsistent"]) {
      const assess = vi.fn<EligibilityDeps["assess"]>(async (_id, sha) => (sha ? assessed({ sha }) : refused("policy_unavailable", problem)));
      const w = world({ assess });
      const result = await w.run();
      expect(assess.mock.calls).toEqual([[2001], [2001, "captured"]]);
      expect(w.calls.filter((c) => c.startsWith("capture"))).toEqual(["capture:2001"]);
      expect(result).toMatchObject({ ok: true, eligibility: { outcome: "allowed", evidence_package_sha256: "captured" } });
    }
  });

  it("does not store evidence for any other failure, and tries only once", async () => {
    const w = world({ assess: async () => refused("policy_unavailable", "the database is away") });
    expect(await w.run()).toMatchObject({ ok: true, eligibility: { outcome: "unavailable" } });
    expect(w.calls.some((c) => c.startsWith("capture"))).toBe(false);
    const again = world({ assess: async () => refused("policy_unavailable", "evidence_inconsistent") });
    expect(await again.run()).toMatchObject({ ok: true, eligibility: { outcome: "unavailable" } });
    expect(again.calls.filter((c) => c.startsWith("capture"))).toHaveLength(1);
  });

  it("says a product is unknown when it is not the workspace's own", async () => {
    expect(await outcomeOf({ assess: async () => refused("product_not_found") })).toBe("product_not_found");
    expect(await outcomeOf({ assess: async () => refused("policy_unavailable", "evidence_package_missing"), capture: async () => null })).toBe("product_not_found");
  });

  it("reads the questions only when an answer can matter: a held product that is unclear, or one already answered", async () => {
    const quiet = world();
    await quiet.run();
    expect(quiet.calls).toEqual(["readiness", "assess:2001", "meta/v3.json"]);
    for (const result of [assessed({ decision: "withhold", primary_reason: "unresolved" }), assessed({ answers: ["a1"] })]) {
      const w = world({ assess: async () => result });
      await w.run();
      expect(w.calls).toContain("questions:2001");
    }
  });

  it("reads the shop's country only for a product allowed with conditions, and holds it where Meta doesn't allow the product", async () => {
    const limited = assessed({ decision: "allow_with_constraints", primary_reason: "restricted", constraints: [{ rule: "r", constraint: { type: "excluded_countries", countries: ["NO"] } }] });
    expect(await outcomeOf({ assess: async () => limited })).toBe("allowed_with_limits");
    expect(await outcomeOf({ assess: async () => limited, shopCountry: async () => "NO" })).toBe("market_not_allowed");
    expect(await outcomeOf({ assess: async () => limited, shopCountry: async () => null })).toBe("market_not_allowed");
  });

  it("never lets a brief through when any part of it fails: every error, and a decision made against rules that expired meanwhile, holds the product", async () => {
    const boom = async () => { throw new Error("away"); };
    const unresolved = async () => assessed({ decision: "withhold", primary_reason: "unresolved" });
    for (const over of [{ readiness: boom }, { assess: boom }, { rulesetContent: boom }, { rulesetContent: async () => ({}) }, { assess: unresolved, questions: boom },
      { assess: unresolved, questions: async () => ({ ok: false, code: "policy_unavailable", message: "x" }) as never }] as Array<Partial<EligibilityDeps>>) {
      expect(await outcomeOf(over)).toBe("unavailable");
    }
    expect(await outcomeOf({ assess: async () => assessed({ stale: true }) })).toBe("rules_expired");
  });
});
