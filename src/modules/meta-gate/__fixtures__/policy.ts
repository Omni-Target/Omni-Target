import type { BriefAssessment, BriefPlace } from "@/lib/brief-assessment";
import type { MetaRecommendations } from "@/lib/insights-engine";
import type { AssessedPolicy } from "../gate";
import type { PolicyConstraint } from "../limits";

/** Synthetic policy results and brief parts for the gate's tests. No real rule, product or shop. */
const limit = (constraint: Record<string, unknown>, rule = "fixture.rule"): PolicyConstraint => ({ rule, area: "restricted", constraint }) as unknown as PolicyConstraint;
export const minAge = (age: number, country?: string) => limit({ type: "min_age", scope: country ? "country" : "global", ...(country ? { country } : {}), age }, country ? `fixture.age_${country}` : "fixture.age");
export const excluded = (...countries: string[]) => limit({ type: "excluded_countries", countries, reason: "fixture" }, "fixture.excluded");
export const allowedOnly = (...countries: string[]) => limit({ type: "allowed_countries_only", countries, reason: "fixture" }, "fixture.allowed");
/** A wording rule of the catalogue, or one that no code knows. */
export const textRule = (rule = "a_rule_added_later") => limit({ type: "text_rule", rule }, "fixture.text");

/** What the policy service returns for one assessment. */
export function assessed(options: { decision?: "allow" | "allow_with_constraints" | "withhold"; constraints?: PolicyConstraint[]; stale?: boolean; reasons?: string[]; routeCode?: string; id?: string } = {}): AssessedPolicy {
  const constraints = options.constraints ?? [];
  const decision = options.decision ?? (constraints.length > 0 ? "allow_with_constraints" : "allow");
  const id = options.id ?? "00000000-0000-4000-8000-0000000000a1";
  return {
    kind: "assessed", channel: "meta",
    result: { kind: "assessed", decision, primary_reason: decision === "withhold" ? "prohibited" : decision, decision_reasons: decision === "withhold" ? ["prohibited", "fixture.reason"] : [],
      route_code: options.routeCode ?? (decision === "withhold" ? "policy_withheld" : null), ruleset: { version: 1, sha256: "d".repeat(64) }, assessment: { constraints, reasons: options.reasons ?? [] } },
    assessment: { id, assessment_key: "e".repeat(64), assessed_at: "2026-12-22T09:00:00.000Z", created: true },
    ruleset_stale: options.stale ?? false, stale_code: options.stale ? "policy_ruleset_stale" : null,
    inputs: { answer_ids: ["answer-1"], authorisation_ids: [] },
  } as unknown as AssessedPolicy;
}

type Place = MetaRecommendations["targeting"]["locations"][number];
export const location = (name: string, country?: string) => ({ name, source: "fixture", market_type: "domestic", ...(country ? { country } : {}) }) as unknown as Place;
export function recommendations(ages: [number, number], targeting: Partial<MetaRecommendations["targeting"]> = {}, seedAges: [number, number] = ages): MetaRecommendations {
  return {
    creative_hooks: [], budget: { recommended_duration_days: 14, reasoning: "", currency: "USD" },
    targeting: { locations: [], age_min: ages[0], age_max: ages[1], age_reasoning: "Core buyers.", gender: "All", interests: [], ...targeting },
    advantage_plus_guidance: { seed_audience_suggestions: { age_min: seedAges[0], age_max: seedAges[1], gender: "All", demographic_justification: "Broad.", seed_interests: [] } },
  } as unknown as MetaRecommendations;
}

const place = (name: string, country: string) => ({ name, country, orders: 5, share: 0.5 }) as unknown as BriefPlace;
/** A Phase 5 assessment that suggests these cities, `name:CC`. */
export function assessmentIn(target: string | null, cities: string[], crossBorder: string[] = []): BriefAssessment {
  return {
    version: 1, status: "assessed", verdict: "GO", market: { target_country: target },
    readiness: { status: "READY", holds_budget: false, checks: [] },
    guidance: {
      given: true, reason: null, channels: null, interests: null,
      geography: {
        scope: "product", scope_orders: 20, window_days: 365, target_country: target, explanation: "Most buyers are in Oslo.", regions: [],
        cities: cities.map((city) => place(city.split(":")[0], city.split(":")[1])),
        cross_border: crossBorder.map((country) => ({ country, orders: 3, share: 0.1, recommended: true, serviceability: "serviced" })),
      },
    },
  } as unknown as BriefAssessment;
}
