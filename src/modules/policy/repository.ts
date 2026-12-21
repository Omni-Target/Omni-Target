import "server-only";
import { parseStoredPackage } from "@/modules/briefs/evidence-package/build";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { supabaseAdmin } from "@/platform/supabase";

/**
 * The policy module's database operations (Phase 6.5, tasks 6.5-4 and 6.5-5), as service_role. Reads: the workspace's
 * bound shop (the Task 4 ownership pattern), the product's stored Task 4 packages, the channel's active ruleset and its
 * oldest source review, and the shop's answer and authorisation records. Writes: only through the 0067/0068 functions,
 * each of which checks the workspace, actor and shop again: policy_record_evidence_extension and policy_record_assessment
 * (the assessment service), and policy_record_answer, policy_revoke_answer and policy_record_authorisation (the owner
 * endpoints, task 6.5-5). Mirror tables are read only by extension.ts. No ruleset operation (register, approve,
 * activate, retire, review) is reachable from here.
 */

export interface StoredPackage {
  sha256: string;
  captured_at: string;
  pkg: EvidencePackage;
}

export interface ActiveRulesetRow {
  id: number;
  channel: string;
  version: number;
  status: string;
  content: string;
  content_sha256: string;
  commit_sha: string;
  path: string;
  taxonomy_sha256: string;
}

export interface AnswerRow {
  id: string;
  question_id: string;
  question_version: number;
  action: "answer" | "revocation";
  supersedes: string | null;
  fact_fingerprint: string | null;
  evidence_package_sha256: string | null;
  answer: unknown;
  answered_at: string;
  valid_until: string | null;
}

export interface AuthorisationRow {
  id: string;
  supersedes: string | null;
  requirement_type: string;
  issuer: string | null;
  holder_type: string;
  holder_reference: string | null;
  activity_scope: string[];
  product_scope: string[];
  jurisdiction_scope: string[];
  campaign_scope: unknown;
  valid_from: string | null;
  valid_until: string | null;
  state: string;
  recorded_at: string;
}

export interface RecordedAssessment {
  id: string;
  assessment_key: string;
  assessed_at: string;
  created: boolean;
}

/** A database refusal with the code the function raised (for example workspace_access_denied, policy_product_not_found). */
export class PolicyDatabaseError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "PolicyDatabaseError";
  }
}

export interface PolicyRepository {
  /** The service's clock, in milliseconds: the only clock the policy module reads. */
  now(): number;
  /** The shop bound to the actor's own active workspace; null when there is none. */
  ownedShop(workspaceId: string, actorId: string): Promise<number | null>;
  /**
   * The product's most recent stored Task 4 package for this workspace and shop; null when none is stored. With sha256
   * (a package the caller names), that package, only when it is this product's in this workspace and shop.
   */
  latestPackage(workspaceId: string, shopKey: number, productId: number, sha256?: string | null): Promise<StoredPackage | null>;
  /** The channel's active rulesets (at most one, by a unique index). */
  activeRulesets(channel: string): Promise<ActiveRulesetRow[]>;
  oldestSourceReview(rulesetId: number): Promise<string | null>;
  /** Every answer row of this product (each question's chain). */
  answers(shopKey: number, productId: number): Promise<AnswerRow[]>;
  /** Every authorisation record of this shop (the chains; the service selects the current ones covering the product). */
  authorisations(shopKey: number): Promise<AuthorisationRow[]>;
  recordExtension(workspaceId: string, actorId: string, productId: number, extension: { sha256: string; canonical: string }): Promise<{ sha256: string; created: boolean }>;
  recordAssessment(workspaceId: string, actorId: string, productId: number, assessment: Record<string, unknown>): Promise<RecordedAssessment>;
}

/** An authorisation record as the owner reads it back: the assessment's columns and the owner's reference. */
export interface StoredAuthorisationRow extends AuthorisationRow {
  reference: string | null;
}

/** An answer for policy_record_answer. The function sets answered_by (the actor) and answered_at (its own clock). */
export interface AnswerToRecord {
  productId: number;
  questionId: string;
  questionVersion: number;
  factKeys: readonly string[];
  factFingerprint: string;
  evidencePackageSha256: string;
  answer: readonly string[];
  validUntil: string;
}

/** A record for policy_record_authorisation. There is no 'verified': V1 refuses it in the function and by a check. */
export interface AuthorisationToRecord {
  requirement_type: string;
  issuer: string | null;
  holder_type: string;
  holder_reference: string | null;
  activity_scope: string[];
  product_scope: string[];
  jurisdiction_scope: string[];
  campaign_scope: null;
  reference: string | null;
  valid_from: string | null;
  valid_until: string | null;
  state: "attested" | "missing" | "revoked";
}

/**
 * The owner endpoints' operations (task 6.5-5): the shop's authorisation history with references, and the three 0067
 * owner functions. Each function checks the workspace, actor and shop again (policy_owner_shop) and appends a row;
 * nothing is updated or deleted.
 */
export interface PolicyOwnerRepository extends PolicyRepository {
  authorisationHistory(shopKey: number): Promise<StoredAuthorisationRow[]>;
  recordAnswer(workspaceId: string, actorId: string, answer: AnswerToRecord): Promise<{ id: string; supersedes: string | null }>;
  revokeAnswer(workspaceId: string, actorId: string, productId: number, questionId: string): Promise<{ id: string; supersedes: string }>;
  recordAuthorisation(workspaceId: string, actorId: string, record: AuthorisationToRecord, supersedes: string | null): Promise<{ id: string; supersedes: string | null }>;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Read ceilings: past them the read is refused rather than cut short, so no chain is judged from part of its rows. */
export const ANSWER_ROW_LIMIT = 5000;
export const AUTHORISATION_ROW_LIMIT = 5000;

const failed = (what: string, error: { message: string }) => new Error(`policy repository (${what}) failed: ${error.message}`);
const RAISED = /\b(workspace_access_denied|policy_[a-z_]+)\b/;

function refusal(what: string, error: { message: string }): Error {
  const code = RAISED.exec(error.message)?.[1];
  return code ? new PolicyDatabaseError(code, `${what}: ${code}`) : failed(what, error);
}

const AUTHORISATION_COLUMNS =
  "id, supersedes, requirement_type, issuer, holder_type, holder_reference, activity_scope, product_scope, jurisdiction_scope, campaign_scope, valid_from, valid_until, state, recorded_at";

async function readAuthorisations<T>(shopKey: number, columns: string): Promise<T[]> {
  const { data, error } = await supabaseAdmin.from("policy_authorisation_records").select(columns)
    .eq("shop_key", shopKey).order("recorded_at").order("id").limit(AUTHORISATION_ROW_LIMIT + 1);
  if (error) throw failed("policy_authorisation_records", error);
  if ((data ?? []).length > AUTHORISATION_ROW_LIMIT) throw new Error("policy repository: too many authorisation records to read in full");
  return (data ?? []) as T[];
}

export function supabasePolicyRepository(): PolicyOwnerRepository {
  return {
    now: () => Date.now(),

    async ownedShop(workspaceId, actorId) {
      if (!UUID.test(workspaceId) || actorId.length === 0) return null;
      const { data: workspace, error: wError } = await supabaseAdmin.from("workspaces").select("id")
        .eq("id", workspaceId).eq("owner_clerk_user_id", actorId).eq("status", "active").maybeSingle();
      if (wError) throw failed("workspaces", wError);
      if (!workspace) return null;
      const { data: binding, error: bError } = await supabaseAdmin.from("shop_bindings").select("shop_id")
        .eq("workspace_id", workspaceId).is("released_at", null).maybeSingle();
      if (bError) throw failed("shop_bindings", bError);
      if (!binding) return null;
      const { data: shop, error: sError } = await supabaseAdmin.from("shops").select("shop_key").eq("id", binding.shop_id as string).maybeSingle();
      if (sError) throw failed("shops", sError);
      return shop ? Number(shop.shop_key) : null;
    },

    async latestPackage(workspaceId, shopKey, productId, sha256 = null) {
      let query = supabaseAdmin.from("brief_evidence_packages").select("sha256, captured_at, canonical")
        .eq("workspace_id", workspaceId).eq("shop_key", shopKey).eq("product_shopify_id", productId);
      if (sha256 !== null) query = query.eq("sha256", sha256);
      const { data, error } = await query.order("captured_at", { ascending: false }).order("sha256", { ascending: true }).limit(1);
      if (error) throw failed("brief_evidence_packages", error);
      const row = (data ?? [])[0] as { sha256: string; captured_at: string; canonical: string } | undefined;
      return row ? { sha256: row.sha256, captured_at: row.captured_at, pkg: parseStoredPackage(row.canonical) } : null;
    },

    async activeRulesets(channel) {
      const { data, error } = await supabaseAdmin.from("policy_rulesets")
        .select("id, channel, version, status, content, content_sha256, commit_sha, path, taxonomy_sha256")
        .eq("channel", channel).eq("status", "active");
      if (error) throw failed("policy_rulesets", error);
      return ((data ?? []) as ActiveRulesetRow[]).map((row) => ({ ...row, id: Number(row.id) }));
    },

    async oldestSourceReview(rulesetId) {
      const { data, error } = await supabaseAdmin.rpc("policy_ruleset_oldest_source_review", { p_ruleset: rulesetId });
      if (error) throw failed("policy_ruleset_oldest_source_review", error);
      return typeof data === "string" ? data : null;
    },

    async answers(shopKey, productId) {
      const { data, error } = await supabaseAdmin.from("policy_review_answers")
        .select("id, question_id, question_version, action, supersedes, fact_fingerprint, evidence_package_sha256, answer, answered_at, valid_until")
        .eq("shop_key", shopKey).eq("product_shopify_id", productId).order("answered_at").order("id").limit(ANSWER_ROW_LIMIT + 1);
      if (error) throw failed("policy_review_answers", error);
      if ((data ?? []).length > ANSWER_ROW_LIMIT) throw new Error("policy repository: too many answer rows to read in full");
      return (data ?? []) as AnswerRow[];
    },

    authorisations: (shopKey) => readAuthorisations<AuthorisationRow>(shopKey, AUTHORISATION_COLUMNS),

    authorisationHistory: (shopKey) => readAuthorisations<StoredAuthorisationRow>(shopKey, `${AUTHORISATION_COLUMNS}, reference`),

    async recordExtension(workspaceId, actorId, productId, extension) {
      const { data, error } = await supabaseAdmin.rpc("policy_record_evidence_extension", {
        p_workspace: workspaceId, p_actor: actorId, p_product: productId, p_extension: extension,
      });
      if (error) throw refusal("policy_record_evidence_extension", error);
      return data as { sha256: string; created: boolean };
    },

    async recordAssessment(workspaceId, actorId, productId, assessment) {
      const { data, error } = await supabaseAdmin.rpc("policy_record_assessment", {
        p_workspace: workspaceId, p_actor: actorId, p_product: productId, p_assessment: assessment,
      });
      if (error) throw refusal("policy_record_assessment", error);
      return data as RecordedAssessment;
    },

    async recordAnswer(workspaceId, actorId, answer) {
      const { data, error } = await supabaseAdmin.rpc("policy_record_answer", {
        p_workspace: workspaceId, p_actor: actorId, p_product: answer.productId, p_question_id: answer.questionId, p_question_version: answer.questionVersion,
        p_fact_keys: [...answer.factKeys], p_fact_fingerprint: answer.factFingerprint, p_evidence_package_sha256: answer.evidencePackageSha256,
        p_answer: [...answer.answer], p_valid_until: answer.validUntil,
      });
      if (error) throw refusal("policy_record_answer", error);
      return data as { id: string; supersedes: string | null };
    },

    async revokeAnswer(workspaceId, actorId, productId, questionId) {
      const { data, error } = await supabaseAdmin.rpc("policy_revoke_answer", {
        p_workspace: workspaceId, p_actor: actorId, p_product: productId, p_question_id: questionId,
      });
      if (error) throw refusal("policy_revoke_answer", error);
      return data as { id: string; supersedes: string };
    },

    async recordAuthorisation(workspaceId, actorId, record, supersedes) {
      const { data, error } = await supabaseAdmin.rpc("policy_record_authorisation", {
        p_workspace: workspaceId, p_actor: actorId, p_record: record, p_supersedes: supersedes,
      });
      if (error) throw refusal("policy_record_authorisation", error);
      return data as { id: string; supersedes: string | null };
    },
  };
}
