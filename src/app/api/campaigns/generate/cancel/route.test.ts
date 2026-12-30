import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), enforceRateLimit: vi.fn(), tenantFor: vi.fn(), cancelGeneration: vi.fn(), getGenerationReceiptById: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.enforceRateLimit }));
vi.mock("@/modules/campaigns/repository", () => ({ tenantFor: m.tenantFor, cancelGeneration: m.cancelGeneration, getGenerationReceiptById: m.getGenerationReceiptById }));

import { POST } from "./route";

const requestId = "1b292510-9536-4c32-9964-6dca4adfcad1";
const stop = async (body: unknown = { requestId }) => {
  const response = await POST(new Request("http://localhost/api/campaigns/generate/cancel", { method: "POST", body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json().catch(() => null) };
};

describe("stopping a brief", () => {
  beforeEach(() => {
    Object.values(m).forEach((mock) => mock.mockReset());
    m.requireUser.mockResolvedValue({ ok: true, userId: "user-1" });
    m.enforceRateLimit.mockResolvedValue({ ok: true });
    m.tenantFor.mockResolvedValue({ userId: "user-1", workspaceId: "ws-1" });
    m.cancelGeneration.mockResolvedValue("cancelled");
  });

  it("promises that nothing is saved or charged only when the stop came first, and only for the session's own request", async () => {
    expect(await stop({ requestId, userId: "user-2", workspaceId: "ws-2" })).toEqual({ status: 200, body: { status: "cancelled", charged: false, requestId } });
    expect(m.cancelGeneration).toHaveBeenCalledWith({ userId: "user-1", workspaceId: "ws-1" }, requestId);
  });

  it("gives the saved brief when that came first, and says nothing about the credit", async () => {
    m.cancelGeneration.mockResolvedValue("saved");
    m.getGenerationReceiptById.mockResolvedValue({ campaignId: "c-1" });
    expect(await stop()).toEqual({ status: 409, body: { status: "complete", requestId, receipt: { campaignId: "c-1" } } });
  });

  it("does not claim a stop it could not record", async () => {
    m.cancelGeneration.mockRejectedValue(new Error("database unavailable"));
    const result = await stop();
    expect(result).toMatchObject({ status: 503, body: { status: "unknown" } });
    expect(result.body).not.toHaveProperty("charged");
  });

  it("needs a session, a request ID and a workspace, and is limited", async () => {
    expect((await stop({ requestId: "1" })).status).toBe(400);
    expect((await stop(null)).status).toBe(400);
    m.tenantFor.mockResolvedValue(null);
    expect((await stop()).status).toBe(409);
    m.enforceRateLimit.mockResolvedValue({ ok: false, response: new Response(null, { status: 429 }) });
    expect((await stop()).status).toBe(429);
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await stop()).status).toBe(401);
    expect(m.cancelGeneration).not.toHaveBeenCalled();
  });
});
