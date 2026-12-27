import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ requireUser: vi.fn(), enforceRateLimit: vi.fn(), currentWorkspaceFor: vi.fn(), saveBrandVoice: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: h.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: h.enforceRateLimit }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor: h.currentWorkspaceFor }));
vi.mock("@/modules/workspaces/brand-voice", () => ({ saveBrandVoice: h.saveBrandVoice }));

import { PUT } from "./route";

const VOICE = { emDashesAllowed: false, avoidedWords: ["cheap"], defaultTone: "Bold & Direct" };
const put = (body: unknown) => PUT(new Request("http://localhost/api/workspaces/brand-voice", { method: "PUT", body: typeof body === "string" ? body : JSON.stringify(body) }));

describe("PUT /api/workspaces/brand-voice (task 9)", () => {
  beforeEach(() => {
    h.requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user_1" });
    h.enforceRateLimit.mockReset().mockResolvedValue({ ok: true });
    h.currentWorkspaceFor.mockReset().mockResolvedValue({ workspace_id: "ws-1", status: "active", shop_domain: "shop.myshopify.com" });
    h.saveBrandVoice.mockReset().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("saves to the user's own current workspace, whatever workspace the browser names", async () => {
    const response = await put({ ...VOICE, avoidedWords: [" cheap ", "Cheap"], workspaceId: "ws-2" });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(VOICE);
    expect(h.saveBrandVoice.mock.calls).toEqual([["ws-1", "user_1", VOICE]]);
  });

  it("refuses a visitor, too many requests, invalid settings and a workspace that is not active", async () => {
    h.requireUser.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await put(VOICE)).status).toBe(401);
    h.enforceRateLimit.mockResolvedValueOnce({ ok: false, response: new Response(null, { status: 429 }) });
    expect((await put(VOICE)).status).toBe(429);
    for (const body of ["{", { ...VOICE, defaultTone: "Loud" }, { ...VOICE, avoidedWords: ["x".repeat(41)] }]) expect((await put(body)).status).toBe(400);
    for (const workspace of [null, { workspace_id: "ws-1", status: "disconnected", shop_domain: null }]) {
      h.currentWorkspaceFor.mockResolvedValueOnce(workspace);
      expect((await put(VOICE)).status).toBe(409);
    }
    expect(h.saveBrandVoice).not.toHaveBeenCalled();
  });

  it("says that nothing was saved when the database refuses, without its words", async () => {
    h.saveBrandVoice.mockRejectedValue(new Error("save_brand_voice failed (P0001)"));
    const response = await put(VOICE);
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Your brand voice could not be saved. Please retry." });
  });
});
