import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), currentWorkspaceFor: vi.fn() }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: m.from, rpc: m.rpc } }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: m.currentWorkspaceFor }));

import {
  acknowledgeBriefRules,
  cancelGeneration,
  finalizeBriefVersion,
  getBriefVersions,
  getCampaign,
  getGenerationReceipt,
  getGenerationReceiptById,
  isGenerationCancelled,
  listActiveCampaigns,
  listBriefCampaigns,
  saveRecoveredCreativeHooks,
  tenantFor,
} from "./repository";

const ctx = { userId: "user-1", workspaceId: "ws-1" };

/** A chainable query that records every filter and resolves to `result`. */
function query(result: { data: unknown; error: unknown }) {
  const q: Record<string, unknown> & { eqs: [string, unknown][] } = { eqs: [] };
  for (const method of ["select", "update", "in", "not", "order", "limit"]) q[method] = vi.fn(() => q);
  q.eq = vi.fn((column: string, value: unknown) => { q.eqs.push([column, value]); return q; });
  q.maybeSingle = vi.fn(async () => result);
  q.single = vi.fn(async () => result);
  q.then = (resolve: (v: unknown) => void) => resolve(result);
  return q;
}
const guarded = (q: { eqs: [string, unknown][] }) =>
  expect(q.eqs).toEqual(expect.arrayContaining([["workspace_id", "ws-1"], ["clerk_user_id", "user-1"]]));

beforeEach(() => {
  m.from.mockReset();
  m.rpc.mockReset();
  m.currentWorkspaceFor.mockReset();
});

describe("tenant guard (Phase 1 task 7)", () => {
  it("derives the tenant from the session user's current workspace, or none", async () => {
    m.currentWorkspaceFor.mockResolvedValueOnce({ workspace_id: "ws-1", status: "active", shop_domain: null }).mockResolvedValueOnce(null);
    await expect(tenantFor("user-1")).resolves.toEqual(ctx);
    await expect(tenantFor("user-1")).resolves.toBeNull();
  });

  it("scopes every campaign read to both the workspace and the creator", async () => {
    const campaign = query({ data: { id: "c-1" }, error: null });
    m.from.mockReturnValueOnce(campaign);
    await getCampaign(ctx, "c-1");
    guarded(campaign);

    const versions = query({ data: [], error: null });
    m.from.mockReturnValueOnce(versions);
    await getBriefVersions(ctx, "c-1");
    guarded(versions);

    const list = query({ data: [{ id: "c-1" }], error: null });
    const counts = query({ data: [{ campaign_id: "c-1" }, { campaign_id: "c-1" }], error: null });
    m.from.mockReturnValueOnce(list).mockReturnValueOnce(counts);
    await expect(listBriefCampaigns(ctx)).resolves.toEqual([{ id: "c-1", variation_count: 2 }]);
    guarded(list);
    guarded(counts);
  });

  it("bounds the dashboard's launched campaigns to the newest 100 of this creator in this workspace (DATA-07)", async () => {
    const active = query({ data: [{ id: "c-1" }], error: null });
    m.from.mockReturnValueOnce(active);
    await expect(listActiveCampaigns(ctx)).resolves.toEqual([{ id: "c-1" }]);
    guarded(active);
    expect(active.limit).toHaveBeenCalledWith(100);
  });

  it("ignores a generation receipt from another of the user's workspaces", async () => {
    m.from.mockReturnValue(query({ data: { request_hash: "h", response: { campaignId: "c-9" }, workspace_id: "ws-other" }, error: null }));
    await expect(getGenerationReceiptById(ctx, "r-1")).resolves.toBeNull();
    await expect(getGenerationReceipt(ctx, "r-1", "h")).resolves.toBeNull();
  });

  it("returns the user's own receipt, rejects a changed request, and never treats a database error as no receipt", async () => {
    m.from.mockReturnValue(query({ data: { request_hash: "h", response: { campaignId: "c-1" }, workspace_id: "ws-1" }, error: null }));
    await expect(getGenerationReceiptById(ctx, "r-1")).resolves.toEqual({ campaignId: "c-1" });
    await expect(getGenerationReceipt(ctx, "r-1", "other")).rejects.toThrow("idempotency_conflict");
    m.from.mockReturnValue(query({ data: null, error: { message: "down" } }));
    await expect(getGenerationReceipt(ctx, "r-1", "h")).rejects.toThrow("Could not check the generation receipt.");
  });

  it("refuses to finalize a campaign outside the workspace, without calling the database function", async () => {
    m.from.mockReturnValue(query({ data: null, error: null }));
    await expect(finalizeBriefVersion(ctx, "c-9", "v-1", {}, {})).rejects.toThrow("campaign_not_found");
    expect(m.rpc).not.toHaveBeenCalled();
  });

  it("saves recovered hooks through the database function that checks the policy assessment, for this creator and workspace only", async () => {
    const hooks = [{ angle: "Craft", visual_cue: "Seams", on_screen_text: "Hand sewn", primary_text_hook: "See the stitches." }];
    const evidence = { claimRulesVersion: 3, mapping: [], currentSources: null, offerValidUntil: null };
    const policy = { assessment_id: "a-1", assessment_key: "e".repeat(64), constraints: [], answer_ids: [], authorisation_ids: [] };
    m.rpc.mockResolvedValueOnce({ data: null, error: null });
    await saveRecoveredCreativeHooks(ctx, "c-1", "v-1", hooks, evidence, policy);
    expect(m.rpc).toHaveBeenCalledWith("save_recovered_hooks", {
      p_workspace: "ws-1", p_user_id: "user-1", p_campaign_id: "c-1", p_version_id: "v-1", p_hooks: hooks, p_evidence: evidence, p_policy: policy,
    });
    expect(m.from).not.toHaveBeenCalled();
    // Its refusals keep their codes; a lock it could not get in time is the gate being busy.
    for (const [error, code] of [[{ code: "P0001", message: "policy_gate_changed" }, "policy_gate_changed"], [{ code: "55P03", message: "canceling statement due to lock timeout" }, "policy_gate_busy"]] as const) {
      m.rpc.mockResolvedValueOnce({ data: null, error });
      await expect(saveRecoveredCreativeHooks(ctx, "c-1", "v-1", hooks, evidence, policy)).rejects.toThrow(code);
    }
  });

  it("records a confirmation for this creator's own version, and passes on the database's refusal (RA-5)", async () => {
    m.rpc.mockResolvedValueOnce({ data: { by: "user-1" }, error: null });
    await expect(acknowledgeBriefRules(ctx, "c-1", "v-1")).resolves.toEqual({ by: "user-1" });
    expect(m.rpc).toHaveBeenCalledWith("acknowledge_brief_rules", { p_workspace: "ws-1", p_user_id: "user-1", p_campaign_id: "c-1", p_version_id: "v-1" });
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: "version_not_found" } });
    await expect(acknowledgeBriefRules(ctx, "c-9", "v-9")).rejects.toThrow("version_not_found");
  });
});

describe("stopping a generation (Phase 7)", () => {
  const REQUEST = "1b292510-9536-4c32-9964-6dca4adfcad1";
  /** What the insert of the stop answers, then the row that was there first. */
  function table(inserted: { error: unknown }, there: { data: unknown; error: unknown } = { data: null, error: null }) {
    const insert = vi.fn(async () => inserted);
    const q = query(there);
    m.from.mockImplementation(() => Object.assign(q, { insert }));
    return { insert, q };
  }

  it("takes the request's one receipt for its creator, with a hash no request can have", async () => {
    const { insert } = table({ error: null });
    await expect(cancelGeneration(ctx, REQUEST)).resolves.toBe("cancelled");
    expect(m.from).toHaveBeenCalledWith("brief_generation_receipts");
    expect(insert).toHaveBeenCalledWith({ clerk_user_id: "user-1", request_id: REQUEST, request_hash: "cancelled", response: { status: "cancelled" }, workspace_id: "ws-1" });
  });

  it("is saved when the brief took it first, cancelled when an earlier stop did, and claims neither when the database fails", async () => {
    table({ error: { code: "23505" } }, { data: { request_hash: "a".repeat(64) }, error: null });
    await expect(cancelGeneration(ctx, REQUEST)).resolves.toBe("saved");
    const { q } = table({ error: { code: "23505" } }, { data: { request_hash: "cancelled" }, error: null });
    await expect(cancelGeneration(ctx, REQUEST)).resolves.toBe("cancelled");
    expect(q.eqs).toEqual([["clerk_user_id", "user-1"], ["request_id", REQUEST]]);
    table({ error: { code: "57014" } });
    await expect(cancelGeneration(ctx, REQUEST)).rejects.toThrow("Could not stop the generation.");
    table({ error: null }, { data: null, error: { code: "57014" } });
    await expect(isGenerationCancelled(ctx, REQUEST)).rejects.toThrow();
  });
});
