import "server-only";
import { parseStoredPackage } from "@/modules/briefs/evidence-package/build";
import type { EvidencePackage } from "@/modules/briefs/evidence-package/types";
import { supabaseAdmin } from "@/platform/supabase";

/**
 * The policy module's database operations (Phase 6.5, task 6.5-4), as service_role. Reads: the workspace's bound shop
 * (the Task 4 ownership pattern), the product's stored Task 4 packages, the channel's active ruleset and its oldest
 * source review, and the shop's answer and authorisation records. Writes: only through the 0067/0068 functions
 * policy_record_evidence_extension and policy_record_assessment, which check the workspace, actor, shop and product
 * again. Mirror tables are read only by extension.ts. No ruleset operation (register, approve, activate, retire, review)
 * is reachable from here.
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
  /** The product's most recent stored Task 4 package for this workspace and shop; null when none is stored. */
  latestPackage(workspaceId: string, shopKey: number, productId: number): Promise<StoredPackage | null>;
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

export function supabasePolicyRepository(): PolicyRepository {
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

    async latestPackage(workspaceId, shopKey, productId) {
      const { data, error } = await supabaseAdmin.from("brief_evidence_packages").select("sha256, captured_at, canonical")
        .eq("workspace_id", workspaceId).eq("shop_key", shopKey).eq("product_shopify_id", productId)
        .order("captured_at", { ascending: false }).order("sha256", { ascending: true }).limit(1);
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

    async authorisations(shopKey) {
      const { data, error } = await supabaseAdmin.from("policy_authorisation_records")
        .select("id, supersedes, requirement_type, issuer, holder_type, holder_reference, activity_scope, product_scope, jurisdiction_scope, campaign_scope, valid_from, valid_until, state, recorded_at")
        .eq("shop_key", shopKey).order("recorded_at").order("id").limit(AUTHORISATION_ROW_LIMIT + 1);
      if (error) throw failed("policy_authorisation_records", error);
      if ((data ?? []).length > AUTHORISATION_ROW_LIMIT) throw new Error("policy repository: too many authorisation records to read in full");
      return (data ?? []) as AuthorisationRow[];
    },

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
  };
}
