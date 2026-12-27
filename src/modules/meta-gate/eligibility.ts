import "server-only";
import { COPY_SYSTEM } from "@/lib/campaigns/copy-prompt";
import type { MetaEligibility } from "@/lib/meta-eligibility";
import { captureEvidencePackage } from "@/modules/briefs/evidence-package/capture";
import { loadStoreInsights } from "@/modules/insights/read";
import { shopAssessmentContext } from "@/modules/intelligence/repository";
import { policyQuestions, type OwnerQuestions, type OwnerResult, type OwnerSession } from "@/modules/policy/owner";
import {
  assessProductPolicy, committedGovernance, defaultPolicyServiceDeps, policyChannelReadiness, type ChannelReadiness, type PolicyServiceResult,
} from "@/modules/policy/service";
import { promptVersion } from "@/platform/ai/attempts";
import { MODEL_ROUTING_VERSION } from "@/platform/ai/models";
import { createLogger } from "@/platform/logger";
import { assessedOutcome, channelOutcome, rulesetWords } from "./outcome";

/**
 * Whether Meta's rules let one of the owner's products be advertised, in the merchant's words (Phase 6.5, OA-5). It runs
 * the recorded policy assessment on the product's stored evidence, and stores that evidence first when there is none yet or
 * the product has changed since (migration 0070), so a question can be answered before the first brief. It calls no model,
 * writes no brief and touches no credit. A check that cannot be made is an outcome of its own, never a pass.
 */
const log = createLogger({ module: "meta-eligibility" });

type AssessedPolicy = Extract<PolicyServiceResult, { kind: "assessed" }>;

export interface EligibilityDeps {
  readiness(): Promise<ChannelReadiness>;
  assess(productId: number, packageSha256?: string): Promise<PolicyServiceResult>;
  /** Stores the product's evidence now. Null when the product is not in the session's workspace and shop. */
  capture(productId: number): Promise<{ sha256: string } | null>;
  questions(productId: number): Promise<OwnerResult<OwnerQuestions>>;
  /** The home market of the session's shop: where its ads run unless the merchant changes it. */
  shopCountry(): Promise<string | null>;
  /** The committed ruleset at this path, which the assessment has matched with the active one. */
  rulesetContent(path: string): Promise<unknown>;
}

/** Bound to the session's own workspace and user, resolved on the server. */
export function eligibilityDeps(session: OwnerSession): EligibilityDeps {
  const policy = defaultPolicyServiceDeps();
  const insights = () => loadStoreInsights(session.actorId);
  return {
    readiness: () => policyChannelReadiness("meta", policy),
    assess: (productId, packageSha256) => assessProductPolicy({ workspaceId: session.workspaceId, actorId: session.actorId, productId, channel: "meta", packageSha256 }, policy),
    capture: async (productId) => {
      const { shopKey, data } = await insights();
      return captureEvidencePackage({
        workspaceId: session.workspaceId, userId: session.actorId, productId, snapshot: { shopKey, data },
        versions: { copySystemPrompt: promptVersion(COPY_SYSTEM), modelRouting: MODEL_ROUTING_VERSION },
      });
    },
    questions: (productId) => policyQuestions(session, { productId, channel: "meta" }),
    shopCountry: async () => {
      const { shopKey } = await insights();
      return shopKey === null ? null : (await shopAssessmentContext(shopKey)).context?.shop_country ?? null;
    },
    rulesetContent: async (path) => (await committedGovernance()).rulesetFile(path),
  };
}

export type EligibilityResult = { ok: true; eligibility: MetaEligibility } | { ok: false; code: "product_not_found" };

/** Whether Meta products can be checked at all now. Null when they can. Warns us while the rules are due for review. */
export function readinessOutcome(readiness: ChannelReadiness): MetaEligibility | null {
  if (readiness.kind === "ready") {
    if (readiness.freshness.status === "review_due") {
      log.warn("Meta ruleset is due for review", { version: readiness.ruleset.version, hardLimitAt: readiness.freshness.hard_limit_at });
    }
    return null;
  }
  const code = readiness.kind === "refused" ? readiness.code : readiness.kind;
  log.error("Meta products cannot be checked", { code, problems: readiness.kind === "refused" ? readiness.problems.slice(0, 20) : [] });
  return channelOutcome(code === "policy_ruleset_stale" ? "rules_expired" : "unavailable");
}

const needsCapture = (result: PolicyServiceResult) =>
  result.kind === "refused" && result.code === "policy_unavailable" && ["evidence_package_missing", "evidence_inconsistent"].includes(result.problems[0]);

/** The outcome of a recorded assessment, with the questions the owner can answer now and the answers on record. */
export async function describeAssessment(policy: AssessedPolicy, productId: number, deps: Pick<EligibilityDeps, "questions" | "shopCountry" | "rulesetContent">): Promise<MetaEligibility> {
  const { result } = policy;
  const limited = result.decision === "allow_with_constraints";
  const wanted = (result.decision === "withhold" && result.primary_reason === "unresolved") || policy.inputs.answer_ids.length > 0;
  const [content, country, asked] = await Promise.all([
    deps.rulesetContent(result.ruleset.path), limited ? deps.shopCountry() : null, wanted ? deps.questions(productId) : null,
  ]);
  if (asked && !asked.ok) throw new Error(`the questions could not be read: ${asked.code}`);
  return assessedOutcome({
    decision: result.decision, primary_reason: result.primary_reason, assessment: result.assessment,
    evidence_package_sha256: policy.assessment.provenance.evidence_package_sha256,
  }, rulesetWords(content), asked?.value ?? null, country);
}

export async function checkMetaEligibility(productId: number, deps: EligibilityDeps): Promise<EligibilityResult> {
  try {
    const closed = readinessOutcome(await deps.readiness());
    if (closed) return { ok: true, eligibility: closed };
    let policy = await deps.assess(productId);
    if (needsCapture(policy)) {
      const captured = await deps.capture(productId);
      if (!captured) return { ok: false, code: "product_not_found" };
      policy = await deps.assess(productId, captured.sha256);
    }
    if (policy.kind === "refused" && policy.code === "product_not_found") return { ok: false, code: "product_not_found" };
    // The service has logged why it refused.
    if (policy.kind !== "assessed") return { ok: true, eligibility: channelOutcome("unavailable") };
    if (policy.ruleset_stale) return { ok: true, eligibility: channelOutcome("rules_expired") };
    return { ok: true, eligibility: await describeAssessment(policy, productId, deps) };
  } catch (error) {
    log.error("Meta eligibility could not be checked", { productId }, error);
    return { ok: true, eligibility: channelOutcome("unavailable") };
  }
}
