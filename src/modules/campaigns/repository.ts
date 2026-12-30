import "server-only";
import { supabaseAdmin } from "@/platform/supabase";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import type { CreativeHook } from "@/lib/brief-pdf-types";
import type { CommitPolicy } from "@/modules/meta-gate/gate";

/**
 * Campaign and brief data access (Phase 1, task 7). Campaigns stay
 * creator-only inside their workspace: every query requires both the session
 * user and the workspace they are working in, as resolved by the database
 * from the server-side session. A browser-supplied workspace, shop or user id
 * is never used.
 */

export interface TenantContext {
  userId: string;
  workspaceId: string;
}

/** The session user's current workspace, or null when they have none. */
export async function tenantFor(userId: string): Promise<TenantContext | null> {
  const workspace = await currentWorkspaceFor(userId);
  return workspace ? { userId, workspaceId: workspace.workspace_id } : null;
}

/** One campaign of this creator in this workspace; null when it is not theirs. */
export async function getCampaign(ctx: TenantContext, campaignId: string) {
  const { data, error } = await supabaseAdmin.from("campaigns").select("*").eq("id", campaignId).eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).maybeSingle();
  if (error) throw new Error("Could not load the campaign.");
  return data;
}

/** Launched campaigns for the dashboard, newest first, at most 100 (DATA-07), without the large brief blob. */
export async function listActiveCampaigns(ctx: TenantContext) {
  const { data, error } = await supabaseAdmin.from("campaigns")
    .select("id, brand_name, product_name, product_description, product_price, media_url, campaign_goal, headline, primary_text, description, cta, copywriter_note, status, created_at, launched_at")
    .eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId)
    .in("status", ["active", "paused", "stopped"]).order("launched_at", { ascending: false }).limit(100);
  if (error) throw new Error("Could not load campaigns.");
  return data ?? [];
}

/** Saved briefs, newest first, each with its number of generation attempts. */
export async function listBriefCampaigns(ctx: TenantContext, limit = 100) {
  const { data, error } = await supabaseAdmin.from("campaigns").select("id, brand_name, product_name, product_description, product_price, media_url, headline, cta, status, created_at").eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).not("brief_data", "is", null).order("created_at", { ascending: false }).limit(limit);
  if (error) throw new Error("Could not load saved briefs.");
  const rows = data ?? [];
  if (rows.length === 0) return rows.map((row) => ({ ...row, variation_count: 0 }));

  const { data: versions, error: versionError } = await supabaseAdmin.from("campaign_brief_versions").select("campaign_id").eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).in("campaign_id", rows.map((row) => row.id));
  if (versionError) return rows.map((row) => ({ ...row, variation_count: 1 }));
  const counts = new Map<string, number>();
  for (const version of versions ?? []) counts.set(version.campaign_id, (counts.get(version.campaign_id) ?? 0) + 1);
  return rows.map((row) => ({ ...row, variation_count: counts.get(row.id) ?? 0 }));
}

/** Every generation attempt of one campaign, oldest first. */
export async function getBriefVersions(ctx: TenantContext, campaignId: string) {
  const { data, error } = await supabaseAdmin.from("campaign_brief_versions").select("*").eq("campaign_id", campaignId).eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).order("attempt_number", { ascending: true });
  if (error) throw new Error("Could not load the brief versions.");
  return data ?? [];
}

/**
 * One version with `xmin`, the revision Postgres gives a row each time it is written, for `changeBriefVersion`. Null when it is
 * not this creator's.
 */
export async function getBriefVersion(ctx: TenantContext, campaignId: string, versionId: string) {
  const { data, error } = await supabaseAdmin.from("campaign_brief_versions").select("*, xmin").eq("id", versionId).eq("campaign_id", campaignId).eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).maybeSingle();
  if (error) throw new Error("Could not load the brief version.");
  return data;
}

/** The text of a version after the merchant changed it, with the brief's record of that (lib/photo-review.ts). */
export interface VersionChange { headline: string; primary_text: string; description: string; copywriter_note: string | null; brief_data: Record<string, unknown> }

/** Writes a change of the version as it was read. False, and nothing written, when anything has been saved on it since. */
export async function changeBriefVersion(ctx: TenantContext, version: { id: string; campaign_id: string; xmin: string }, change: Partial<VersionChange>): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("campaign_brief_versions").update(change)
    .eq("id", version.id).eq("campaign_id", version.campaign_id).eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).eq("xmin", version.xmin).select("id");
  if (error) throw new Error("Could not save the brief version.");
  return (data ?? []).length === 1;
}

/**
 * The figures of a version after its test was changed (Phase 7). `finalize_brief_version` lets a save change the merchant's own choices and
 * nothing the server worked out, so new figures are put in the version first; the save that follows takes them over to the campaign.
 */
export async function saveVersionFigures(ctx: TenantContext, campaignId: string, versionId: string, figures: { economics: unknown; assessment: unknown }, now: Date): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const version = await getBriefVersion(ctx, campaignId, versionId);
    if (!version) throw new Error("version_not_found");
    const data = version.brief_data && typeof version.brief_data === "object" ? version.brief_data as Record<string, unknown> : {};
    if (await changeBriefVersion(ctx, version as { id: string; campaign_id: string; xmin: string }, { brief_data: { ...data, ...figures, figures_saved_at: now.toISOString() } })) return;
  }
  throw new Error("The brief kept changing while its figures were saved.");
}

/**
 * The campaign's own copy of its chosen version, written again from that version. `finalize_brief_version` waits for any save of
 * the campaign that is under way, so what a version says after this call is what stays.
 */
export async function refreshChosenVersion(ctx: TenantContext, campaignId: string): Promise<void> {
  const { data, error } = await supabaseAdmin.from("campaign_brief_versions").select("id").eq("campaign_id", campaignId).eq("workspace_id", ctx.workspaceId).eq("clerk_user_id", ctx.userId).eq("is_selected", true).maybeSingle();
  if (error) throw new Error("Could not load the chosen version.");
  if (data) await finalizeBriefVersion(ctx, campaignId, data.id, {}, {});
}

async function readReceipt(ctx: TenantContext, requestId: string) {
  const { data, error } = await supabaseAdmin.from("brief_generation_receipts")
    .select("request_hash, response, workspace_id").eq("clerk_user_id", ctx.userId).eq("request_id", requestId).maybeSingle();
  if (error) throw new Error("Could not check the generation receipt.");
  // A receipt from another of the user's workspaces is not this workspace's result.
  if (data?.workspace_id && data.workspace_id !== ctx.workspaceId) return null;
  return data;
}

/** A completed generation for this request, before repeating any model call. */
export async function getGenerationReceipt(ctx: TenantContext, requestId: string, requestHash: string) {
  const receipt = await readReceipt(ctx, requestId);
  if (receipt && receipt.request_hash !== requestHash) throw new Error("idempotency_conflict");
  return receipt?.response ?? null;
}

/** A completed generation after the browser lost the response. */
export async function getGenerationReceiptById(ctx: TenantContext, requestId: string): Promise<Record<string, unknown> | null> {
  const response = (await readReceipt(ctx, requestId))?.response;
  return response && typeof response === "object" && !Array.isArray(response) ? (response as Record<string, unknown>) : null;
}

/** The request hash of a stopped generation. A real one is 64 hex digits, so no request can ever match it. */
const CANCELLED = "cancelled";

/**
 * Stops a generation, by taking the one receipt its request may have. `commit_brief_generation` writes that receipt in the same
 * transaction that saves the brief and takes the credit, and the table's primary key (creator, request) allows one. So
 * exactly one of the two happens: with "cancelled", no save or charge for this request can succeed any more; with "saved",
 * the brief was there first. While the commit is under way, this waits for it.
 */
export async function cancelGeneration(ctx: TenantContext, requestId: string): Promise<"cancelled" | "saved"> {
  const { error } = await supabaseAdmin.from("brief_generation_receipts").insert({
    clerk_user_id: ctx.userId, request_id: requestId, request_hash: CANCELLED, response: { status: CANCELLED }, workspace_id: ctx.workspaceId,
  });
  if (!error) return "cancelled";
  if (error.code !== "23505") throw new Error("Could not stop the generation.");
  return (await isGenerationCancelled(ctx, requestId)) ? "cancelled" : "saved";
}

/** Whether a stop was recorded for this request, whichever workspace its creator was in at the time. */
export async function isGenerationCancelled(ctx: Pick<TenantContext, "userId">, requestId: string): Promise<boolean> {
  const { data, error } = await supabaseAdmin.from("brief_generation_receipts")
    .select("request_hash").eq("clerk_user_id", ctx.userId).eq("request_id", requestId).maybeSingle();
  if (error) throw new Error("Could not check the generation receipt.");
  return data?.request_hash === CANCELLED;
}

/** Keeps the chosen variation and the user's selections, through the atomic database function. */
export async function finalizeBriefVersion(ctx: TenantContext, campaignId: string, versionId: string, context: unknown, copy: unknown, status?: string) {
  if (!(await getCampaign(ctx, campaignId))) throw new Error("campaign_not_found");
  const { error } = await supabaseAdmin.rpc("finalize_brief_version", {
    p_user_id: ctx.userId, p_campaign_id: campaignId, p_version_id: versionId,
    p_context: context ?? {}, p_copy: copy ?? {}, p_status: status ?? null,
  });
  if (error) throw new Error(error.message);
}

/**
 * Attaches hooks recovered later, with the evidence their claims rest on, under the commit's locks and its check of the
 * policy assessment (save_recovered_hooks, 0072). The generation's own evidence is not rewritten. A refusal's code is the
 * error's message.
 */
// META_POLICY_GATE_PAUSED (0076): accepts `{ paused: true }` while the brief-generation Meta policy gate is paused.
export async function saveRecoveredCreativeHooks(ctx: TenantContext, campaignId: string, versionId: string, hooks: CreativeHook[], evidence: Record<string, unknown>, policy: CommitPolicy | { readonly paused: true }) {
  const { error } = await supabaseAdmin.rpc("save_recovered_hooks", {
    p_workspace: ctx.workspaceId, p_user_id: ctx.userId, p_campaign_id: campaignId, p_version_id: versionId, p_hooks: hooks, p_evidence: evidence, p_policy: policy,
  });
  if (error) throw new Error(error.code === "55P03" ? "policy_gate_busy" : error.message);
}

/** Records that the brief's creator confirmed the rules no computer checked (acknowledge_brief_rules, 0072; RA-5). */
export async function acknowledgeBriefRules(ctx: TenantContext, campaignId: string, versionId: string): Promise<unknown> {
  const { data, error } = await supabaseAdmin.rpc("acknowledge_brief_rules", {
    p_workspace: ctx.workspaceId, p_user_id: ctx.userId, p_campaign_id: campaignId, p_version_id: versionId,
  });
  if (error) throw new Error(error.message);
  return data;
}
