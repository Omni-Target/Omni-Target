import "server-only";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { storeDraftPackage } from "@/modules/briefs/evidence-package/capture";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { shopAssessmentContext } from "@/modules/intelligence/repository";
import { assessProductPolicy, defaultPolicyServiceDeps, policyChannelReadiness, type ChannelReadiness, type PolicyServiceResult } from "@/modules/policy/service";
import { targetingFor } from "@/modules/policy/engine";
import type { FailureCode } from "@/platform/ai/failures";
import { createLogger } from "@/platform/logger";
import { CHECKED_META_RULES, META_WORDING_RULES_VERSION, type MetaAdRules } from "@/modules/creative/meta-wording";
import { minimumAge, type BriefPolicyRecord, type PolicyChanges } from "./constraints";
import { limitsSupport, textRulesOf, type PolicyConstraint } from "./limits";
import { uncheckedRules, withheldWords } from "./outcome";

/**
 * The gate in front of every model call that writes a Meta brief (OT-ONEOFF-01, PR F; amendment A1; Revision 2 section
 * 2.6). Only a recorded policy assessment of the brief's own evidence package that says `allow`, or
 * `allow_with_constraints` with limits this code can apply, lets a brief through. Everything else is a coded refusal,
 * and a failure is never a pass. The database checks the assessment again when the brief is saved (0071, 0072).
 *
 * It says nothing about whether the product should be advertised: a manual brief needs no recommendation (R3-8).
 */
const log = createLogger({ module: "meta-gate" });

export type AssessedPolicy = Extract<PolicyServiceResult, { kind: "assessed" }>;
export interface GateRefusal {
  code: FailureCode;
  /** For the log. The merchant is told why by the check before a brief (eligibility.ts, OA-5). */
  problems: string[];
  /** The reason in the merchant's words, where the code alone does not tell it. */
  message?: string;
}
type Outcome<T> = ({ ok: true } & T) | { ok: false; refusal: GateRefusal };
const refuse = (code: FailureCode, ...problems: string[]): { ok: false; refusal: GateRefusal } => ({ ok: false, refusal: { code, problems } });

export interface GateDeps {
  readiness(): Promise<ChannelReadiness>;
  assess(productId: number, packageSha256: string): Promise<PolicyServiceResult>;
  /** Stores the exact draft. Null when the product is not in the session's workspace and shop. */
  store(draft: EvidencePackage): Promise<{ sha256: string } | null>;
  /** The shop's home market, as Phase 5 reads it for a product's target market. */
  shopCountry(shopKey: number): Promise<string | null>;
}

/** Bound to the session's own workspace and user, resolved on the server. */
export function metaGateDeps(session: { workspaceId: string; userId: string }): GateDeps {
  const policy = defaultPolicyServiceDeps();
  return {
    readiness: () => policyChannelReadiness("meta", policy),
    assess: (productId, packageSha256) => assessProductPolicy({ workspaceId: session.workspaceId, actorId: session.userId, productId, channel: "meta", packageSha256 }, policy),
    store: (draft) => storeDraftPackage(session.workspaceId, session.userId, draft),
    shopCountry: async (shopKey) => (await shopAssessmentContext(shopKey)).context?.shop_country ?? null,
  };
}

/** Whether Meta briefs can be written at all now. Reads the ruleset chain only and writes nothing. */
async function channelRefusal(deps: GateDeps): Promise<GateRefusal | null> {
  const readiness = await deps.readiness();
  if (readiness.kind === "ready") return null;
  if (readiness.kind !== "refused") return { code: "policy_unavailable", problems: [`the meta channel is ${readiness.kind}`] };
  return { code: readiness.code === "policy_channel_unknown" ? "policy_unavailable" : readiness.code, problems: readiness.problems };
}

const LIMIT_REFUSALS = {
  constraint_unsupported: "policy_constraint_unsupported",
  no_permitted_country: "policy_no_permitted_country",
  permitted_geography_unknown: "policy_no_permitted_country",
  target_market_excluded: "policy_target_market_excluded",
} as const;

export interface GatePass {
  policy: AssessedPolicy;
  packageSha256: string;
  targetCountry: string | null;
}

/** The market, unless the limits rule it out: the merchant then shows the ad elsewhere, and every permitted country counts. */
const permittedTarget = (constraints: readonly PolicyConstraint[], country: string | null) => (country && targetingFor(constraints, country.trim().toUpperCase()).excluded ? null : country);

interface Target { productId: number; packageSha256: string; shopKey: number }

/** A positive assessment of one stored package, with limits that can be applied in the product's target market. */
async function assessStored(input: Target, deps: GateDeps): Promise<Outcome<{ pass: GatePass }>> {
  const result = await deps.assess(input.productId, input.packageSha256);
  if (result.kind === "refused") {
    if (inconsistent(result)) return refuse("product_changed_since_brief", ...result.problems);
    return refuse(result.code === "policy_channel_unknown" ? "policy_unavailable" : result.code, ...result.problems);
  }
  if (result.kind !== "assessed") return refuse("policy_unavailable", `policy result ${result.kind}`);
  const { decision, primary_reason, decision_reasons, route_code, assessment } = result.result;
  if (decision !== "allow" && decision !== "allow_with_constraints") {
    // The engine's own order: a stale ruleset is the reason only when no product step withheld first.
    return route_code === "policy_ruleset_stale" ? refuse("policy_ruleset_stale")
      : { ok: false, refusal: { ...refuse("policy_withheld", `assessment ${result.assessment.id}`, primary_reason, ...decision_reasons).refusal, message: withheldWords(primary_reason, assessment.category) } };
  }
  if (result.ruleset_stale) return refuse("policy_ruleset_stale");
  const targetCountry = await deps.shopCountry(input.shopKey);
  const support = limitsSupport(assessment, targetCountry);
  if (!support.ok) return refuse(LIMIT_REFUSALS[support.reason], support.reason);
  return { ok: true, pass: { policy: result, packageSha256: input.packageSha256, targetCountry: permittedTarget(assessment.constraints, targetCountry) } };
}

/** The product's synced data is no longer what the package was captured from. */
const inconsistent = (result: PolicyServiceResult) => result.kind === "refused" && result.code === "policy_unavailable" && result.problems[0] === "evidence_inconsistent";

/** Whatever fails inside the gate refuses the brief: it never passes, and it is never an uncoded error. */
async function closed<T>(context: Record<string, unknown>, run: () => Promise<Outcome<T>>): Promise<Outcome<T>> {
  try {
    return await run();
  } catch (error) {
    log.error("the policy gate could not run", context, error);
    return refuse("policy_unavailable", "the gate could not run");
  }
}

/**
 * The gate for a brief. Stores the draft and assesses exactly that package, once the channel is ready. When the product
 * synced while the draft was built, a new brief is drafted again once from the catalogue as it is now (E1). A variation
 * cannot be: it is of the original package.
 */
export function passMetaGate(input: { draft: EvidencePackage; rebuild: (() => Promise<EvidencePackage | null>) | null }, deps: GateDeps): Promise<Outcome<{ pass: GatePass; draft: EvidencePackage }>> {
  return closed<{ pass: GatePass; draft: EvidencePackage }>({ productId: input.draft.product.shopify_id }, async () => {
    const notReady = await channelRefusal(deps);
    if (notReady) return { ok: false, refusal: notReady };
    const attempt = async (draft: EvidencePackage) => {
      const stored = await deps.store(draft);
      if (!stored) return refuse("product_not_found");
      const assessed = await assessStored({ productId: draft.product.shopify_id, packageSha256: stored.sha256, shopKey: draft.shop.shop_key }, deps);
      return assessed.ok ? { ...assessed, draft } : assessed;
    };
    const first = await attempt(input.draft);
    if (first.ok || first.refusal.code !== "product_changed_since_brief" || !input.rebuild) return first;
    const again = await input.rebuild();
    if (!again) return refuse("product_not_found");
    const second = await attempt(again);
    return !second.ok && second.refusal.code === "product_changed_since_brief" ? refuse("policy_unavailable", ...second.refusal.problems) : second;
  });
}

/**
 * The gate for new hooks on a saved brief: its own package must pass now, with the limits the brief was written under.
 * A brief that records no assessment was saved before the gate, so what it says was never checked.
 */
export function passMetaGateForVersion(input: Target & { policyAssessmentKey: string | null; policy: Pick<BriefPolicyRecord, "constraints"> | null }, deps: GateDeps): Promise<Outcome<{ pass: GatePass }>> {
  return closed<{ pass: GatePass }>({ productId: input.productId }, async () => {
    if (!input.policyAssessmentKey || !input.policy) return refuse("policy_brief_predates_checks", "the version records no assessment");
    const notReady = await channelRefusal(deps);
    if (notReady) return { ok: false, refusal: notReady };
    const assessed = await assessStored(input, deps);
    if (assessed.ok && canonicalJson(assessed.pass.policy.result.assessment.constraints) !== canonicalJson(input.policy.constraints)) {
      return refuse("policy_brief_predates_checks", "the limits are not the ones the brief was written under");
    }
    return assessed;
  });
}

/**
 * After the model calls: the same package, assessed again, must give the same decision and limits, and they must still
 * allow the target market the brief was written for, which can have changed too.
 */
export function confirmPass(pass: GatePass, target: { productId: number; targetCountry: string | null }, deps: GateDeps): Promise<Outcome<{ pass: GatePass }>> {
  const changed = (...problems: string[]) => refuse("policy_changed_during_generation", ...problems);
  return closed<{ pass: GatePass }>({ productId: target.productId }, async () => {
    const result = await deps.assess(target.productId, pass.packageSha256);
    // An outage is not a change.
    if (result.kind === "refused" && result.code === "policy_unavailable" && !inconsistent(result)) return refuse("policy_unavailable", ...result.problems);
    if (result.kind !== "assessed") return changed(...(result.kind === "refused" ? [result.code, ...result.problems] : [result.kind]));
    if (result.ruleset_stale) return changed("policy_ruleset_stale");
    if (result.result.decision !== pass.policy.result.decision) return changed(`the decision is now ${result.result.decision}`);
    if (canonicalJson(result.result.assessment.constraints) !== canonicalJson(pass.policy.result.assessment.constraints)) return changed("the constraints changed");
    const support = limitsSupport(result.result.assessment, target.targetCountry);
    if (!support.ok) return changed(`the target market is now ${target.targetCountry ?? "unknown"}`, support.reason);
    return { ok: true, pass: { ...pass, policy: result, targetCountry: permittedTarget(result.result.assessment.constraints, target.targetCountry) } };
  });
}

/** What the ad's text is held to: the wording rules, told to the model and checked where code can, and the youngest it is shown to. */
export function adRules({ policy, targetCountry }: GatePass): MetaAdRules {
  const { constraints } = policy.result.assessment;
  return { textRules: textRulesOf(constraints), minimumAge: minimumAge(constraints, targetCountry ? [targetCountry] : null)?.age ?? null };
}

/** What the database compares when the brief is saved (policy_gate_check, 0071). */
export interface CommitPolicy { assessment_id: string; assessment_key: string; constraints: AssessedPolicy["result"]["assessment"]["constraints"]; answer_ids: string[]; authorisation_ids: string[] }
export const commitPolicy = ({ policy }: GatePass): CommitPolicy => ({
  assessment_id: policy.assessment.id, assessment_key: policy.assessment.assessment_key, constraints: policy.result.assessment.constraints, ...policy.inputs,
});

/** What the brief records about its assessment. Never a recommendation, and never Meta's own approval. */
export function policyRecord({ policy, packageSha256 }: GatePass, changes: PolicyChanges): BriefPolicyRecord {
  return {
    version: 1, channel: "meta", assessment_id: policy.assessment.id, assessment_key: policy.assessment.assessment_key, assessed_at: policy.assessment.assessed_at,
    decision: policy.result.decision as BriefPolicyRecord["decision"], constraints: policy.result.assessment.constraints,
    ruleset: { version: policy.result.ruleset.version, sha256: policy.result.ruleset.sha256 }, evidence_package_sha256: packageSha256,
    inputs: { ...policy.inputs }, ...changes,
    wording: { rules_version: META_WORDING_RULES_VERSION, checked: textRulesOf(policy.result.assessment.constraints).filter((rule) => CHECKED_META_RULES.includes(rule)) },
    merchant_checks: uncheckedRules(policy.result.assessment.constraints),
  };
}
