import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), currentWorkspaceFor: vi.fn() }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { from: m.from, rpc: m.rpc } }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: m.currentWorkspaceFor }));

import {
  finalizeBriefVersion,
  getBriefVersions,
  getCampaign,
  getGenerationReceipt,
  getGenerationReceiptById,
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

  it("saves recovered hooks through the database function, for this creator and workspace, with the policy assessment (0072)", async () => {
    const hooks = [{ angle: "Craft", visual_cue: "Seams", on_screen_text: "Hand sewn", primary_text_hook: "See the stitches." }];
    const policy = { assessment_id: "a-1", assessment_key: "e".repeat(64), constraints: [], answer_ids: [], authorisation_ids: [] };
    m.rpc.mockResolvedValue({ data: null, error: null });
    await saveRecoveredCreativeHooks(ctx, "c-1", "v-1", hooks, policy);
    expect(m.rpc).toHaveBeenCalledWith("save_recovered_hooks", {
      p_workspace: ctx.workspaceId, p_user_id: ctx.userId, p_campaign_id: "c-1", p_version_id: "v-1", p_hooks: hooks, p_policy: policy,
    });
    expect(m.from).not.toHaveBeenCalled();
    m.rpc.mockResolvedValue({ data: null, error: { message: "policy_gate_changed", code: "P0001" } });
    await expect(saveRecoveredCreativeHooks(ctx, "c-1", "v-1", hooks, policy)).rejects.toThrow(/^policy_gate_changed$/);
    m.rpc.mockResolvedValue({ data: null, error: { message: "canceling statement due to lock timeout", code: "55P03" } });
    await expect(saveRecoveredCreativeHooks(ctx, "c-1", "v-1", hooks, policy)).rejects.toThrow(/^policy_gate_busy$/);
  });
});
