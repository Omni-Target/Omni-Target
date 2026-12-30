import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { GATEWAY_RULE_VERSION, listGatewayTestCandidates } from "@/lib/gateway-decision";
import type { MetaRecommendationAnswer, MetaState as MetaStateAsRead } from "@/lib/meta-recommendation";
import { signRecommendationCursor } from "@/lib/shopify-oauth";
import { researchProductInterests, type InterestResearchPorts, type NewInterestResearch } from "@/modules/intelligence/interest-research";
import { canonicalJson, normaliseStoredResearch, type StoredInterestResearch } from "@/modules/intelligence/interests";
import { limitsSupport } from "@/modules/meta-gate/limits";
import { loadRuleset, rulesetContentSha256 } from "@/modules/policy/ruleset";
import type { ChannelReadiness, PolicyServiceResult } from "@/modules/policy/service";
import { prepareTaxonomy } from "@/modules/policy/taxonomy";
import {
  candidatesDigest, recommendMetaCandidates, type MetaRecommendationDeps, type MetaRecommendationResponse, type MetaRecommendationResult,
  type MetaState,
  type PolicyConstraint,
} from "./orchestrator";

/**
 * OT-ONEOFF-01, PR D: the Meta recommendation orchestrator with every stage a local fixture. No database, Meta, model
 * or paid call: Phase 5's interest research runs the real research function over memory ports and a counting fetch
 * stub. Positive policy results exist only here, as fixtures; nothing is fabricated for any live shop.
 */
beforeAll(() => {
  process.env.SHOPIFY_CLIENT_SECRET = "meta-recommendation-test-secret";
});

const SHOP = 42;
const COMPUTED_AT = "2026-12-21T10:00:00.000+00:00";

const decision = (overrides: Record<string, unknown> = {}) => ({
  logic_version: GATEWAY_RULE_VERSION, source: "shopify_accessible_paid_orders_and_catalog", as_of: "2026-12-01T00:00:00.000Z", role: "Gateway",
  role_confidence: "strong", first_order_count: 10, identified_first_orders: 40, first_order_reach: 0.25, later_order_count: 2, identified_later_orders: 20,
  later_order_reach: 0.1, role_reason: "fixture", follow_up_60d: { eligible_first_order_buyers: 10, buyers_with_another_order: 3, repeat_rate: 0.3 },
  election_score: { total: 70, breakdown: { entry_lift: 30, retention_ltv: 15, momentum: 10, basket_economics: 5, operational_readiness: 10 } },
  test_readiness: "planning_candidate", readiness_reasons: [], limitations: [], ...overrides,
});
/** A Gateway product; a higher score ranks earlier. */
const product = (id: string, score: number, decisionOverrides: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) => ({
  id, title: `Product ${id}`, in_stock: true, revenue: 1_000, gateway_classification: "Gateway",
  product_decision: decision({ election_score: { total: score, breakdown: decision().election_score.breakdown }, ...decisionOverrides }), ...overrides,
});
/** Seven planning candidates, ranked 1001 to 1007, and one held out of stock. */
const CATALOGUE = [
  ...["1001", "1002", "1003", "1004", "1005", "1006", "1007"].map((id, i) => product(id, 97 - i)),
  product("1999", 99, {}, { in_stock: false }),
];

const READY: ChannelReadiness = { kind: "ready", channel: "meta", ruleset: { version: 1, sha256: "a".repeat(64) },
  freshness: { status: "fresh", review_warning_at: "2027-03-01T00:00:00Z", hard_limit_at: "2027-06-01T00:00:00Z" } };

type PolicySpec =
  | { decision: "allow" | "allow_with_constraints" | "withhold"; primary: string; constraints?: PolicyConstraint[]; stale?: boolean }
  | "unavailable" | "not_found" | "not_assessed";
const ALLOW: PolicySpec = { decision: "allow", primary: "clear" };
const limit = (constraint: Record<string, unknown>): PolicyConstraint => ({ rule: "fixture_rule", area: "fixture_area", constraint: constraint as PolicyConstraint["constraint"] });

const refused = (code: string, problems: string[]) => ({ kind: "refused", channel: "meta", code, problems }) as PolicyServiceResult;
function policyResult(id: string, spec: PolicySpec, sha: string): PolicyServiceResult {
  if (spec === "unavailable") return refused("policy_unavailable", ["the product could not be read"]);
  if (spec === "not_found") return refused("product_not_found", []);
  if (spec === "not_assessed") return { kind: "not_assessed", channel: "meta", decision: "not_assessed", assessment: {} } as unknown as PolicyServiceResult;
  return {
    kind: "assessed", channel: "meta",
    result: { kind: "assessed", decision: spec.decision, primary_reason: spec.primary, decision_reasons: spec.primary === "clear" ? [] : [spec.primary],
      assessment: { constraints: spec.constraints ?? [], reasons: [] } },
    assessment: { id: `pa-${id}-${sha}`, created: true, provenance: { evidence_package_sha256: sha } },
    ruleset_stale: spec.stale === true, stale_code: spec.stale ? "policy_ruleset_stale" : null, inputs: { answer_ids: [], authorisation_ids: [] },
  } as unknown as PolicyServiceResult;
}

/** Interest research over memory ports; Meta is a stub that counts requests and answers with no interests. */
function researchWorld() {
  let fetches = 0;
  const fetchImpl = (async () => {
    fetches += 1;
    return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  const records: Array<NewInterestResearch & { id: string }> = [];
  const ports: InterestResearchPorts = {
    evidence: async (_shop, ids) => ({ store_median_price: 80, products: ids.map((id) => ({ product_id: id, title: `Freeride Mountain Snowboard ${id}`,
      product_type: "Snowboards", vendor: null, category: null, status: "active", is_gift_card: false, price: 120, specifications: [] })) }),
    latest: async (_shop, ids) => ids.flatMap((id) => {
      const r = records.filter((x) => x.product_id === id).at(-1);
      return r ? [normaliseStoredResearch({ ...JSON.parse(canonicalJson(r)), researched_at: r.researched_at.replace("Z", "+00:00"), answers: null }) as StoredInterestResearch] : [];
    }),
    record: async (_shop, research) => {
      const id = `r${records.length + 1}`;
      records.push({ ...JSON.parse(JSON.stringify(research)), id });
      return id;
    },
    tokens: async () => [{ kind: "app", token: "app-fixture-token" }],
    fetchImpl,
    now: () => new Date("2026-12-21T09:00:00Z"),
  };
  return { ports, records, fetches: () => fetches };
}

interface WorldOptions {
  products?: unknown[];
  computedAt?: string | null;
  shopKey?: number;
  readiness?: ChannelReadiness | "throw";
  /** What the read-only check for evidence capture (0070) answers; available unless stated. */
  captureAvailable?: unknown;
  verdicts?: Record<string, string>;
  economicsThrows?: boolean;
  omitFromRun?: string[];
  phase5?: Record<string, "READY" | "NEEDS_ATTENTION" | "NOT_READY" | "throw">;
  targets?: Record<string, string>;
  policy?: Record<string, PolicySpec>;
  /** No stored package until one is captured. */
  missingPackages?: string[];
  inconsistentAfterCapture?: string[];
  captureThrows?: string[];
  research?: ReturnType<typeof researchWorld>;
}

function world(options: WorldOptions = {}) {
  const calls: string[] = [];
  const stored = new Set<string>();
  let runs = 0;
  const deps: MetaRecommendationDeps = {
    channelReadiness: async () => {
      calls.push("readiness");
      if (options.readiness === "throw") throw new Error("registry read failed");
      return options.readiness ?? READY;
    },
    captureAvailable: async () => {
      calls.push("store-check");
      if (options.captureAvailable === "throw") throw new Error("PGRST202 store_evidence_package");
      return ("captureAvailable" in options ? options.captureAvailable : true) as boolean;
    },
    runEconomics: async (ids) => {
      calls.push(`economics:${ids.join(",")}`);
      if (options.economicsThrows) throw new Error("economics database unavailable");
      runs += 1;
      return { runId: `run-${runs}`, recommendations: ids.filter((id) => !options.omitFromRun?.includes(String(id)))
        .map((id) => ({ product_id: id, output: { verdict: options.verdicts?.[String(id)] ?? "GO", reasons: ["fixture_reason"] } })) };
    },
    assessProduct: async (id, runId) => {
      calls.push(`phase5:${id}:${runId}`);
      const status = options.phase5?.[String(id)] ?? "READY";
      if (status === "throw") throw new Error("the product is not in the synced store data");
      if (options.research) await researchProductInterests(options.research.ports, SHOP, [id], { requestedBy: "user-1" });
      return { id: `asmt-${id}`, assessment: {
        readiness: { status, holds_budget: status === "NOT_READY", checks: status === "NOT_READY" ? [{ key: "product_page", blocking: true }, { key: "pixel", blocking: false }] : [] },
        market: { target_country: options.targets?.[String(id)] ?? null } } };
    },
    assessPolicy: async (id, sha) => {
      calls.push(sha ? `policy:${id}:${sha}` : `policy:${id}`);
      const key = String(id);
      if (options.missingPackages?.includes(key) && !stored.has(key)) return refused("policy_unavailable", ["evidence_package_missing"]);
      if (sha && options.inconsistentAfterCapture?.includes(key)) return refused("policy_unavailable", ["evidence_inconsistent", "product: variants changed"]);
      return policyResult(key, options.policy?.[key] ?? ALLOW, sha ?? `stored-${key}`);
    },
    capture: async (id) => {
      calls.push(`capture:${id}`);
      if (options.captureThrows?.includes(String(id))) throw new Error("store_evidence_package failed");
      stored.add(String(id));
      return { sha256: `captured-${id}` };
    },
  };
  const products = options.products ?? CATALOGUE;
  const run = (cursor?: string, extra: { batchSize?: number; computedAt?: string | null; products?: unknown[]; shopKey?: number } = {}) =>
    recommendMetaCandidates({
      shopKey: extra.shopKey ?? options.shopKey ?? SHOP,
      snapshot: { data: { products: extra.products ?? products, generated_at: "2026-12-21T09:59:00.000Z" } as never,
        computedAt: extra.computedAt !== undefined ? extra.computedAt : options.computedAt !== undefined ? options.computedAt : COMPUTED_AT },
      cursor, batchSize: extra.batchSize,
    }, deps);
  return { calls, run };
}

const ok = (result: MetaRecommendationResult): MetaRecommendationResponse => {
  if (!result.ok) throw new Error(`refused: ${result.code}`);
  return result.response;
};
const byId = (response: MetaRecommendationResponse) => Object.fromEntries(response.products.map((p) => [p.product_id, p]));

const support = (constraints: Parameters<typeof limitsSupport>[0]["constraints"], country: string | null, reasons: string[] = []) => limitsSupport({ constraints, reasons }, country);

describe("channel readiness comes first (test 1)", () => {
  const notReady: Array<[string, ChannelReadiness | "throw"]> = [
    ["missing", { kind: "refused", channel: "meta", code: "policy_ruleset_missing", problems: [] }],
    ["invalid", { kind: "refused", channel: "meta", code: "policy_ruleset_invalid", problems: ["sha mismatch"] }],
    ["unavailable", { kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["registry unreadable"] }],
    ["stale", { kind: "refused", channel: "meta", code: "policy_ruleset_stale", problems: [] }],
    ["not assessed", { kind: "not_assessed", channel: "meta" }],
    ["unreadable", "throw"],
  ];
  it.each(notReady)("refuses at channel level when the ruleset chain is %s, before any Phase 4, Phase 5, capture or policy work", async (_label, readiness) => {
    const w = world({ readiness, missingPackages: ["1001"] });
    const result = await w.run();
    expect(result).toEqual({ ok: false, status: 503, code: "policy_channel_unavailable", message: expect.any(String) });
    expect(w.calls).toEqual(["readiness"]);
    expect(JSON.stringify(result)).not.toMatch(/1001|prohibit|sha mismatch|registry/);
  });
});

describe("evidence capture is checked before anything is recorded (Phase 6.5 close-out)", () => {
  // Without 0070 a product with no usable stored package fails after Phase 4 and Phase 5 have recorded their work. The
  // refusal alone would not show that, so these assert the stages and the research records, not only the status.
  it.each([["unavailable", false], ["failing", "throw"], ["unclear (undefined)", undefined], ["unclear (null)", null], ["unclear (a truthy value that is not true)", 1]])(
    "refuses when it is %s: no economics run, assessment, interest research, policy record or capture", async (_label, captureAvailable) => {
      for (const missingPackages of [["1001"], []]) {
        const research = researchWorld();
        const w = world({ captureAvailable, missingPackages, research });
        const result = await w.run();
        expect(result).toEqual({ ok: false, status: 503, code: "recommendation_unavailable", message: expect.any(String) });
        expect(w.calls).toEqual(["readiness", "store-check"]);
        expect(research.fetches()).toBe(0);
        expect(research.records).toEqual([]);
        expect(JSON.stringify(result)).not.toMatch(/1001|0070|PGRST|store_evidence_package/);
      }
    });

  it("asks once per request, after the channel and before the economics run, and the same world records work when it is available", async () => {
    const research = researchWorld();
    const w = world({ missingPackages: ["1001"], research });
    ok(await w.run());
    expect(w.calls.slice(0, 3)).toEqual(["readiness", "store-check", "economics:1001,1002,1003,1004,1005"]);
    expect(w.calls.filter((c) => c === "store-check")).toHaveLength(1);
    expect(w.calls).toContain("capture:1001");
    expect(research.records.length).toBeGreaterThan(0);
  });
});

describe("the batch: Gateway order, the bound and every pass (tests 2, 3, 4, 5)", () => {
  it("checks at most five candidates, in Gateway order, with one economics run for the batch", async () => {
    const w = world();
    const response = ok(await w.run());
    expect(response.products.map((p) => [p.product_id, p.rank])).toEqual([["1001", 1], ["1002", 2], ["1003", 3], ["1004", 4], ["1005", 5]]);
    expect(w.calls.filter((c) => c.startsWith("economics"))).toEqual(["economics:1001,1002,1003,1004,1005"]);
    expect(response.coverage).toMatchObject({ candidates_total: 7, held_total: 1, checked_through_rank: 5, snapshot_products: 8 });
    expect(response.held).toEqual([{ product_id: "1999", reasons: ["out_of_stock"] }]);
    expect(response.next_cursor).toEqual(expect.any(String));
    expect(w.calls).not.toContain("phase5:1006:run-1");
  });

  it("returns every passing planning candidate of the batch in Gateway order, not only the first", async () => {
    const w = world({ verdicts: { "1005": "DO_NOT_LAUNCH" }, policy: { "1003": { decision: "withhold", primary: "prohibited" } } });
    const response = ok(await w.run());
    expect(response.recommendations).toEqual([{ product_id: "1001", rank: 1 }, { product_id: "1002", rank: 2 }, { product_id: "1004", rank: 4 }]);
    expect(response.products).toHaveLength(5);
    expect(byId(response)["1003"]).toMatchObject({ stopped_at: "policy", meta: { state: "prohibited" } });
  });

  it("stops a product at Phase 4: no Phase 5 or policy for it, and the rest of the batch goes on", async () => {
    const w = world({ verdicts: { "1001": "DO_NOT_LAUNCH", "1002": "INSUFFICIENT_DATA", "1003": "BLOCKED", "1004": "PILOT" }, omitFromRun: ["1005"] });
    const response = ok(await w.run());
    const p = byId(response);
    for (const id of ["1001", "1002", "1003"]) {
      expect(p[id]).toMatchObject({ stopped_at: "economics", economics: { run_id: "run-1", reasons: ["fixture_reason"] }, meta: { state: "not_checked" } });
      expect(p[id].readiness).toBeUndefined();
      expect(w.calls.some((c) => c.startsWith(`phase5:${id}`) || c.startsWith(`policy:${id}`))).toBe(false);
    }
    expect(p["1005"]).toMatchObject({ stopped_at: "economics", economics: { verdict: null, reasons: ["product_not_in_economics_run"] } });
    expect(p["1004"]).toMatchObject({ economics: { verdict: "PILOT" }, meta: { state: "recommendable" } });
    expect(response.recommendations).toEqual([{ product_id: "1004", rank: 4 }]);
  });

  it("stops every product at Phase 4 when the economics run fails, with nothing after it", async () => {
    const w = world({ economicsThrows: true });
    const response = ok(await w.run());
    expect(response.products.every((p) => p.stopped_at === "economics" && p.economics.verdict === null && p.economics.reasons[0] === "economics_unavailable")).toBe(true);
    expect(w.calls).toEqual(["readiness", "store-check", "economics:1001,1002,1003,1004,1005"]);
    expect(response.recommendations).toEqual([]);
  });

  it("stops a product at Phase 5 (not ready, or the assessment failed): no policy for it", async () => {
    const w = world({ phase5: { "1001": "NOT_READY", "1002": "throw", "1003": "NEEDS_ATTENTION" } });
    const response = ok(await w.run());
    const p = byId(response);
    expect(p["1001"]).toMatchObject({ stopped_at: "readiness", readiness: { status: "NOT_READY", holds_budget: true, blocking_checks: ["product_page"] }, meta: { state: "not_checked" } });
    expect(p["1002"]).toMatchObject({ stopped_at: "readiness", readiness: null, meta: { state: "not_checked", reason: "assessment_unavailable" } });
    expect(w.calls.some((c) => c.startsWith("policy:1001") || c.startsWith("policy:1002"))).toBe(false);
    expect(p["1003"]).toMatchObject({ readiness: { status: "NEEDS_ATTENTION" }, meta: { state: "recommendable" } });
  });
});

describe("Meta outcomes stay distinct (test 6)", () => {
  const ageAndCountries = [limit({ type: "min_age", scope: "global", age: 18 }), limit({ type: "excluded_countries", countries: ["NO", "TR"], reason: "fixture" })];
  const policy: Record<string, PolicySpec> = {
    "1001": ALLOW,
    "1002": { decision: "allow_with_constraints", primary: "restricted", constraints: ageAndCountries },
    "1003": { decision: "allow_with_constraints", primary: "restricted", constraints: [limit({ type: "text_rule", rule: "no_alcohol_depiction" })] },
    "1004": { decision: "allow_with_constraints", primary: "restricted",
      constraints: [limit({ type: "allowed_countries_only", countries: ["US"] }), limit({ type: "allowed_countries_only", countries: ["CA"] })] },
    "1005": { decision: "allow_with_constraints", primary: "restricted", constraints: ageAndCountries },
    "1006": { decision: "withhold", primary: "not_covered" },
    "1007": { decision: "withhold", primary: "prohibited" },
    "1008": { decision: "withhold", primary: "unresolved" },
    "1009": { decision: "withhold", primary: "requirement_outstanding" },
    "1010": { decision: "allow_with_constraints", primary: "restricted", constraints: [limit({ type: "text_rule", rule: "a_rule_nobody_checks" })] },
  };
  const ten = [...Object.keys(policy)].map((id, i) => product(id, 90 - i));

  it("maps each policy result to its own state, keeping the recorded assessment and constraints exactly", async () => {
    const w = world({ products: ten, policy, targets: { "1005": "tr", "1002": "GB" } });
    const response = ok(await w.run(undefined, { batchSize: 10 }));
    const p = byId(response);
    expect(Object.fromEntries(response.products.map((x) => [x.product_id, [x.meta.state, x.meta.reason ?? null]]))).toEqual({
      "1001": ["recommendable", null],
      "1002": ["recommendable_with_limits", null],
      "1003": ["recommendable_with_limits", null], // code reads this wording rule (RA-5)
      "1004": ["limits_not_supported", "no_permitted_country"],
      "1005": ["limits_not_supported", "target_market_excluded"],
      "1006": ["not_covered", null],
      "1007": ["prohibited", null],
      "1008": ["needs_information", null],
      "1009": ["requirement_outstanding", null],
      "1010": ["limits_not_supported", "constraint_unsupported"],
    });
    expect(p["1002"].meta).toEqual({ state: "recommendable_with_limits", assessment_id: "pa-1002-stored-1002", evidence_package_sha256: "stored-1002",
      decision: "allow_with_constraints", primary_reason: "restricted", decision_reasons: ["restricted"], constraints: ageAndCountries });
    expect(response.recommendations.map((r) => r.product_id)).toEqual(["1001", "1002", "1003"]);
    expect(response.products.filter((x) => x.stopped_at === "policy").map((x) => x.product_id)).toEqual(["1004", "1005", "1006", "1007", "1008", "1009", "1010"]);
  });

  it("captures a package only when the stored one is missing, and assesses the package it names", async () => {
    const w = world({ missingPackages: ["1002"] });
    const response = ok(await w.run());
    expect(w.calls.filter((c) => /^(policy|capture):1002/.test(c))).toEqual(["policy:1002", "capture:1002", "policy:1002:captured-1002"]);
    expect(byId(response)["1002"].meta).toMatchObject({ state: "recommendable", evidence_package_sha256: "captured-1002", assessment_id: "pa-1002-captured-1002" });
    expect(w.calls.filter((c) => c.startsWith("capture"))).toEqual(["capture:1002"]);
  });

  it("reports a product that left the catalogue as not checked, without failing the batch", async () => {
    const w = world({ policy: { "1002": "not_found" } });
    const response = ok(await w.run());
    expect(byId(response)["1002"]).toMatchObject({ stopped_at: "policy", meta: { state: "not_checked", reason: "product_not_in_catalogue" } });
    expect(response.recommendations.map((r) => r.product_id)).toEqual(["1001", "1003", "1004", "1005"]);
  });

  const failures: Array<[string, WorldOptions]> = [
    ["the policy service refuses", { policy: { "1002": "unavailable" } }],
    ["the result is not an assessment", { policy: { "1002": "not_assessed" } }],
    ["the ruleset went stale", { policy: { "1002": { decision: "withhold", primary: "clear", stale: true } } }],
    ["capture fails", { missingPackages: ["1002"], captureThrows: ["1002"] }],
    ["the captured package is inconsistent too", { missingPackages: ["1002"], inconsistentAfterCapture: ["1002"] }],
  ];
  it.each(failures)("refuses the whole request at channel level when %s, and checks nothing after it", async (_label, options) => {
    const w = world(options);
    const result = await w.run();
    expect(result).toMatchObject({ ok: false, status: 503, code: "policy_channel_unavailable" });
    expect(w.calls.some((c) => /:(1003|1004|1005)\b/.test(c) && !c.startsWith("economics"))).toBe(false);
    expect(JSON.stringify(result)).not.toMatch(/1002|1001|prohibit|variants changed|could not be read/);
  });

  it("supports only age and country limits, and judges an unknown target market as absent evidence", () => {
    expect(support([limit({ type: "min_age", scope: "country", country: "CA", age: 19 })], null)).toEqual({ ok: true });
    expect(support([limit({ type: "excluded_countries", countries: ["NO"], reason: "x" })], "GB")).toEqual({ ok: true });
    expect(support([limit({ type: "allowed_countries_only", countries: ["US", "CA"] }), limit({ type: "excluded_countries", countries: ["US", "CA"], reason: "x" })], null))
      .toEqual({ ok: false, reason: "no_permitted_country" });
    expect(support([limit({ type: "allowed_countries_only", countries: ["US"] })], "us")).toEqual({ ok: true });
    expect(support([limit({ type: "allowed_countries_only", countries: ["US"] })], "GB")).toEqual({ ok: false, reason: "target_market_excluded" });
    expect(support([limit({ type: "external_authorisation", template: "t", issuer: ["i"], holder_type: "h" })], null)).toEqual({ ok: false, reason: "constraint_unsupported" });
    expect(support([limit({ type: "excluded_countries", countries: "NO" })], null)).toEqual({ ok: false, reason: "constraint_unsupported" });
  });
});

describe("permitted geography is established, never assumed (review D-1)", () => {
  // No authoritative country domain exists: the ruleset schema admits any two capital letters (ruleset.ts) and no
  // exclusion list is bounded. So with exclusions only, a country is known to remain only when a known Phase 5 target
  // market lies outside every exclusion. Allowed-only lists give P exactly.
  const policyFile = (path: string) => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
  const v1 = policyFile("rulesets/meta/v1.json");
  type RuleJson = { id: string; constraints: Array<Record<string, unknown> & { type: string }> };
  const realConstraints = (ruleId: string, type: string) =>
    (v1.rules as RuleJson[]).find((rule) => rule.id === ruleId)!.constraints.filter((c) => c.type === type).map((c) => limit(c));
  const alcoholExclusions = realConstraints("alc.restricted", "excluded_countries");
  const age = limit({ type: "min_age", scope: "global", age: 18 });
  const allowA = limit({ type: "allowed_countries_only", countries: ["US", "CA", "MX"] });
  const allowB = limit({ type: "allowed_countries_only", countries: ["CA", "MX", "BR"] });
  const exclude = (...countries: string[]) => limit({ type: "excluded_countries", countries, reason: "fixture" });

  it("keeps an ordinary exclusion-only result when a known target market is outside every exclusion", () => {
    expect(alcoholExclusions.map((c) => (c.constraint.countries as string[]).length)).toEqual([17, 1]);
    expect(support(alcoholExclusions, "GB")).toEqual({ ok: true });
    expect(support([age, ...alcoholExclusions, ...realConstraints("gam.withheld", "excluded_countries")], "ng")).toEqual({ ok: true });
    expect(support([age], null)).toEqual({ ok: true });
  });

  it("fails closed on exclusions only with no known target market, without treating the unknown target as excluded", () => {
    expect(support(alcoholExclusions, null)).toEqual({ ok: false, reason: "permitted_geography_unknown" });
    expect(support([age, exclude("NO")], " ")).toEqual({ ok: false, reason: "permitted_geography_unknown" });
  });

  it("refuses the most restrictive exclusion the real schema admits: every two-letter code", () => {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
    const every = letters.flatMap((a) => letters.map((b) => a + b));
    const content = structuredClone(v1);
    const rule = (content.rules as RuleJson[]).find((r) => r.id === "alc.restricted")!;
    rule.constraints.find((c) => c.type === "excluded_countries")!.countries = every;
    const state = loadRuleset({ kind: "loaded", path: "meta/v1.json", content, recorded_sha256: rulesetContentSha256(content), lifecycle: "draft",
      purpose: "corpus_evaluation" }, prepareTaxonomy(policyFile("taxonomy/2026-08.json")));
    expect(state).toMatchObject({ kind: "ready" });
    const everything = [limit({ type: "excluded_countries", countries: every, reason: "alcohol_ads_not_allowed" })];
    expect(support(everything, null)).toEqual({ ok: false, reason: "permitted_geography_unknown" });
    expect(support(everything, "US")).toEqual({ ok: false, reason: "target_market_excluded" });
  });

  it("computes allowed-only intersections with exclusions exactly; an unknown target market stays absent evidence", () => {
    expect(support([allowA, allowB], null)).toEqual({ ok: true });
    expect(support([allowA, allowB, exclude("CA")], null)).toEqual({ ok: true });
    expect(support([allowA, allowB, exclude("CA", "MX")], null)).toEqual({ ok: false, reason: "no_permitted_country" });
    expect(support([allowA, allowB, exclude("CA")], "mx")).toEqual({ ok: true });
    expect(support([allowA, allowB, exclude("CA")], "CA")).toEqual({ ok: false, reason: "target_market_excluded" });
    expect(support([allowA, allowB], "US")).toEqual({ ok: false, reason: "target_market_excluded" });
    expect(support(realConstraints("drg.rx_withheld", "allowed_countries_only"), null)).toEqual({ ok: true });
  });

  it("keeps an unestablished or excluded geography non-recommendable through the orchestrator", async () => {
    const restricted = (constraints: PolicyConstraint[]): PolicySpec => ({ decision: "allow_with_constraints", primary: "restricted", constraints });
    const w = world({ products: [product("4001", 90), product("4002", 89), product("4003", 88)],
      policy: { "4001": restricted(alcoholExclusions), "4002": restricted(alcoholExclusions), "4003": restricted(alcoholExclusions) },
      targets: { "4002": "NO", "4003": "GB" } });
    const response = ok(await w.run());
    expect(response.products.map((p) => [p.product_id, p.meta.state, p.meta.reason ?? null])).toEqual([
      ["4001", "limits_not_supported", "permitted_geography_unknown"],
      ["4002", "limits_not_supported", "target_market_excluded"],
      ["4003", "recommendable_with_limits", null],
    ]);
    expect(response.recommendations).toEqual([{ product_id: "4003", rank: 3 }]);
  });
});

describe("review candidates are never recommendations (test 7)", () => {
  it("passes a review candidate, or one of unknown readiness, as recommendable after review, with its reasons", async () => {
    const products = [
      product("2001", 95, { test_readiness: "review", readiness_reasons: ["Elevated return risk"] }),
      product("2002", 94),
      product("2003", 93, { test_readiness: undefined }),
      product("2004", 92, { test_readiness: "review", readiness_reasons: ["Core variant stockout"] }),
    ];
    const w = world({ products, policy: { "2004": { decision: "withhold", primary: "prohibited" } } });
    const response = ok(await w.run());
    const p = byId(response);
    expect(response.recommendations).toEqual([{ product_id: "2002", rank: 2 }]);
    expect(p["2001"]).toMatchObject({ gateway_readiness: "review", review_reasons: ["Elevated return risk"], stopped_at: null,
      meta: { state: "recommendable_after_review", decision: "allow" } });
    expect(p["2003"]).toMatchObject({ gateway_readiness: null, review_reasons: [expect.stringContaining("readiness is unknown")], meta: { state: "recommendable_after_review" } });
    expect(p["2004"]).toMatchObject({ gateway_readiness: "review", meta: { state: "prohibited" } });
    expect(p["2002"].review_reasons).toEqual([]);
  });
});

describe("the cursor (tests 8 and 9)", () => {
  const split = (cursor: string) => cursor.split(".") as [string, string];
  const body = (cursor: string) => JSON.parse(Buffer.from(split(cursor)[0], "base64url").toString("utf8"));
  const forge = (payload: object, mac: string) => `${Buffer.from(JSON.stringify(payload)).toString("base64url")}.${mac}`;

  it("continues with the next batch, and ends when no candidate remains", async () => {
    const w = world();
    const first = ok(await w.run());
    expect(body(first.next_cursor!)).toEqual({ v: 1, order_version: 1, shop_key: SHOP,
      snapshot: { computed_at: COMPUTED_AT, candidates_sha256: expect.stringMatching(/^[0-9a-f]{64}$/) }, next_rank: 6 });
    const second = ok(await w.run(first.next_cursor!));
    expect(second.products.map((p) => p.rank)).toEqual([6, 7]);
    expect(second.coverage.checked_through_rank).toBe(7);
    expect(second.next_cursor).toBeNull();
    expect(w.calls.filter((c) => c.startsWith("economics"))).toEqual(["economics:1001,1002,1003,1004,1005", "economics:1006,1007"]);
  });

  it("refuses a cursor once the snapshot or its candidate list changed, doing nothing; the next request starts at rank 1", async () => {
    const w = world();
    const cursor = ok(await w.run()).next_cursor!;
    const before = w.calls.length;
    expect(await w.run(cursor, { computedAt: "2026-12-21T11:00:00.000+00:00" })).toMatchObject({ ok: false, status: 409, code: "snapshot_changed" });
    const relabelled = CATALOGUE.map((p) => (p.id === "1003" ? product("1003", 95, { test_readiness: "review", readiness_reasons: ["Elevated return risk"] }) : p));
    expect(await w.run(cursor, { products: relabelled })).toMatchObject({ ok: false, status: 409, code: "snapshot_changed" });
    expect(w.calls.length).toBe(before);
    const restart = ok(await w.run(undefined, { computedAt: "2026-12-21T11:00:00.000+00:00" }));
    expect(restart.products[0].rank).toBe(1);
  });

  it("refuses an altered, forged or malformed cursor before any work: the browser cannot move the sequence", async () => {
    const w = world();
    const cursor = ok(await w.run()).next_cursor!;
    const before = w.calls.length;
    const [, mac] = split(cursor);
    for (const bad of [forge({ ...body(cursor), next_rank: 2 }, mac), forge({ ...body(cursor), next_rank: 1 }, mac), `${cursor}x`, "not-a-cursor", split(cursor)[0]]) {
      expect(await w.run(bad)).toMatchObject({ ok: false, status: 400, code: "invalid_request" });
    }
    expect(w.calls.length).toBe(before);
  });

  it("refuses another shop's cursor, or another order or cursor version, revealing nothing of that shop", async () => {
    const other = world({ shopKey: 77, products: [product("9001", 90), product("9002", 89)] });
    const foreign = ok(await other.run(undefined, { batchSize: 1 })).next_cursor!;
    const mine = world();
    const result = await mine.run(foreign);
    expect(result).toEqual({ ok: false, status: 409, code: "cursor_incompatible", message: expect.any(String) });
    expect(JSON.stringify(result)).not.toMatch(/77|9001|9002/);
    expect(mine.calls).toEqual([]);

    const digest = candidatesDigest(listGatewayTestCandidates(CATALOGUE as never).candidates as never);
    const signed = (changes: object) => signRecommendationCursor({ v: 1, order_version: 1, shop_key: SHOP, snapshot: { computed_at: COMPUTED_AT, candidates_sha256: digest }, next_rank: 6, ...changes });
    expect(await mine.run(signed({ v: 2 }))).toMatchObject({ code: "cursor_incompatible" });
    expect(await mine.run(signed({ order_version: 2 }))).toMatchObject({ code: "cursor_incompatible" });
    expect(await mine.run(signed({ next_rank: 9 }))).toMatchObject({ status: 400, code: "invalid_request" });
    expect(await mine.run(signed({ next_rank: 0 }))).toMatchObject({ status: 400, code: "invalid_request" });
    expect(ok(await mine.run(signed({ next_rank: 8 }))).products).toEqual([]);
    expect(mine.calls.filter((c) => c.startsWith("economics"))).toEqual([]);
  });

  it("returns only the session shop's snapshot products, and refuses a snapshot whose candidate IDs are not exact", async () => {
    const w = world();
    const response = ok(await w.run(undefined, { batchSize: 7 }));
    const ids = [...response.products.map((p) => p.product_id), ...response.held.map((h) => h.product_id)];
    expect(new Set(ids)).toEqual(new Set(CATALOGUE.map((p) => p.id)));
    for (const products of [[product("1001", 90), product("1001", 80)], [product("90071992547409930", 90)], [{ ...product("1", 90), id: 1.5 }]]) {
      const bad = world({ products });
      expect(await bad.run()).toMatchObject({ ok: false, status: 409, code: "snapshot_ids_unsafe" });
      expect(bad.calls).toEqual([]);
    }
  });
});

describe("Phase 5 research and repeated requests (tests 10 and 12)", () => {
  it("researches GO and PILOT products through the fixture ports only, and reuses that research within 30 days", async () => {
    const research = researchWorld();
    const w = world({ research, verdicts: { "1002": "DO_NOT_LAUNCH", "1003": "PILOT" } });
    ok(await w.run());
    expect(research.records.map((r) => r.product_id).sort()).toEqual([1001, 1003, 1004, 1005]);
    const asked = research.fetches();
    expect(asked).toBeGreaterThan(0);
    ok(await w.run());
    expect(research.fetches()).toBe(asked);
    expect(research.records).toHaveLength(4);
  });

  it("repeats a request without needless work: one economics run per request, and no second capture", async () => {
    const w = world({ missingPackages: ["1001"] });
    const first = ok(await w.run());
    const second = ok(await w.run());
    expect(w.calls.filter((c) => c.startsWith("economics"))).toEqual(["economics:1001,1002,1003,1004,1005", "economics:1001,1002,1003,1004,1005"]);
    expect(w.calls.filter((c) => c.startsWith("capture"))).toEqual(["capture:1001"]);
    expect(second.recommendations).toEqual(first.recommendations);
    expect(second.next_cursor).toBe(first.next_cursor);
  });
});

describe("what the page reads", () => {
  it("is part of the answer, state for state (checked by the type check, which fails here when either side changes)", () => {
    const read = (answer: MetaRecommendationResponse): MetaRecommendationAnswer => answer;
    const states = (state: MetaState): MetaStateAsRead => state, back = (state: MetaStateAsRead): MetaState => state;
    expect([typeof read, typeof states, typeof back]).toEqual(["function", "function", "function"]);
  });
});
