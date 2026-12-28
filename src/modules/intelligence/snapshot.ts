/**
 * The bounded snapshot of a recorded product assessment that a brief keeps (Phase 5, task 8). Every statement is the
 * rules' own, copied, not recomputed; the brief's surfaces word it through src/lib/brief-assessment.ts.
 */
import { BRIEF_ASSESSMENT_VERSION, type AssessmentStep, type AssessmentUnavailableReason, type BriefAssessment } from "@/lib/brief-assessment";
import type { ProductAssessment } from "./assessment";

/** `assessmentId` is null when the assessment is not recorded; `failed` names what failed after its readiness was settled. */
export function toBriefAssessment(a: ProductAssessment, assessmentId: string | null, failed: readonly AssessmentStep[] = []): BriefAssessment {
  const g = a.guidance;
  const geo = g.geography;
  const ch = g.channels;
  const it = g.interests;
  return {
    version: BRIEF_ASSESSMENT_VERSION, status: "assessed", ...(assessmentId ? { assessment_id: assessmentId } : {}), ...(failed.length ? { failed_steps: [...failed] } : {}), product_id: a.product_id, assessed_at: a.assessed_at,
    economics_run_id: a.economics_run_id, verdict: a.verdict,
    market: a.market ? { status: a.market.status, target_country: a.market.target_country, explanation: a.market.explanation } : null,
    readiness: { status: a.readiness.status, holds_budget: a.readiness.holds_budget, ...(a.readiness.launch ? { launch: a.readiness.launch } : {}), explanation: a.readiness.explanation,
      checks: a.readiness.checks.map((c) => ({ key: c.key, label: c.label, status: c.status, blocking: c.blocking, evidence: c.evidence, fix: c.fix })) },
    guidance: {
      given: g.given, reason: g.reason,
      geography: geo ? { scope: geo.scope, scope_orders: geo.scope_orders, window_days: geo.window_days, target_country: geo.target_country,
        explanation: geo.explanation, regions: geo.regions, cities: geo.cities,
        cross_border: geo.cross_border.map((c) => ({ country: c.country, orders: c.orders, share: c.share, recommended: c.recommended, serviceability: c.serviceability })) } : null,
      channels: ch ? { status: ch.status, scope: ch.scope, orders: ch.orders, attributed: ch.attributed, coverage: ch.coverage, explanation: ch.explanation,
        channels: ch.channels.map((c) => ({ channel: c.channel, label: c.label, orders: c.orders, share: c.share, first_order_share: c.first_order_share, status: c.status })),
        meta: ch.meta } : null,
      interests: it ? { status: it.status, explanation: it.explanation, researched_at: it.researched_at, token_kind: it.token_kind,
        interests: it.interests.map((i) => ({ meta_id: i.meta_id, name: i.name, display_name: i.display_name, topic: i.topic, audience_lower: i.audience_lower,
          audience_upper: i.audience_upper, found_by: i.found_by, seed_term: i.seed.term, seed_source: i.seed.source, api_version: i.api_version, verified_at: i.verified_at })),
        not_found: it.not_found, unchecked: it.unchecked } : null,
    },
  };
}

export const unavailableAssessment = (reason: AssessmentUnavailableReason): BriefAssessment =>
  ({ version: BRIEF_ASSESSMENT_VERSION, status: "unavailable", unavailable_reason: reason });
