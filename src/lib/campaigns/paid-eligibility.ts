import type { BriefAssessment } from "@/lib/brief-assessment";
import { describeBriefEconomics, type BriefEconomics, type BriefVerdict } from "@/lib/brief-economics";

/**
 * Whether a paid-ad brief may be written for a product (Phase 6, task 6; owner decision 2026-12-27). It reads what Phases 4
 * and 5 have already decided and decides nothing itself: only GO and PILOT allow a test (architecture/phase-4-economics.md),
 * and NOT_READY is a failed blocking check (architecture/phase-5-intelligence.md, "Readiness"). NEEDS_ATTENTION goes on.
 *
 * It is asked before any model is called, and it fails closed: a verdict or a readiness that is not there allows nothing.
 * No amount is in a message. Every brief goal is a paid Meta ad; a workflow that is not one does not ask here.
 */
export type PaidEligibility =
  | { eligible: true }
  | { eligible: false; code: "product_not_eligible" | "eligibility_unavailable"; message: string };

const BLOCKING_VERDICTS: Readonly<Record<Exclude<BriefVerdict, "GO" | "PILOT">, string>> = {
  DO_NOT_LAUNCH: "Its economics do not support paid advertising.",
  INSUFFICIENT_DATA: "Its economics cannot be worked out yet.",
  BLOCKED: "It cannot be advertised as it is.",
};
const MAX_REASONS = 3;

const refused = (why: string): PaidEligibility => ({
  eligible: false, code: "product_not_eligible", message: `This product is not ready for a paid ad, so nothing was written for it. ${why} No credit was charged.`,
});
const UNKNOWN: PaidEligibility = {
  eligible: false, code: "eligibility_unavailable",
  message: "Omnitarget could not check whether this product is ready for a paid ad, so nothing was written for it. Please try again in a moment. No credit was charged.",
};

export function paidEligibility(economics: BriefEconomics | null | undefined, assessment: BriefAssessment | null | undefined): PaidEligibility {
  if (!economics) return UNKNOWN;
  if (economics.status !== "computed" || !economics.verdict) {
    // The engine failing is worth another try. A product or a store it has no data for is not.
    return (economics.unavailable_reason ?? "engine_error") === "engine_error" ? UNKNOWN : refused(describeBriefEconomics(economics).explanation);
  }
  const { verdict } = economics;
  if (verdict !== "GO" && verdict !== "PILOT") {
    return refused([BLOCKING_VERDICTS[verdict], ...(economics.reasons ?? []).slice(0, MAX_REASONS).map((reason) => reason.text)].filter(Boolean).join(" "));
  }
  if (assessment?.status !== "assessed" || !assessment.readiness) return UNKNOWN;
  if (assessment.readiness.status === "NOT_READY") {
    const failed = assessment.readiness.checks.filter((check) => check.blocking).slice(0, MAX_REASONS);
    return refused(failed.map((check) => `${check.evidence}${check.fix ? ` ${check.fix}` : ""}`).join(" ") || assessment.readiness.explanation);
  }
  return { eligible: true };
}
