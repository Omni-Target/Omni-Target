// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), tenantFor: vi.fn(), acknowledgeBriefRules: vi.fn(), getBriefVersion: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/modules/campaigns/repository", () => ({ tenantFor: m.tenantFor, acknowledgeBriefRules: m.acknowledgeBriefRules, getBriefVersion: m.getBriefVersion }));

import { POST } from "./route";

const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const VERSION = "00000000-0000-4000-8000-0000000000f1";
const TENANT = { userId: "user-1", workspaceId: "ws-1" };
const confirm = (body: unknown, id = CAMPAIGN) => POST(new Request(`http://localhost/api/campaigns/${id}/acknowledge`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  m.requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
  m.tenantFor.mockReset().mockResolvedValue(TENANT);
  m.acknowledgeBriefRules.mockReset().mockResolvedValue({ by: "user-1", at: "2026-12-27T10:00:00Z", checks: [] });
  m.getBriefVersion.mockReset().mockResolvedValue({ brief_data: {} });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("the merchant's confirmation of the rules no computer checked (RA-5)", () => {
  it("is recorded for the signed-in creator and the version alone: nothing else in the request counts", async () => {
    const response = await confirm({ versionId: VERSION, checks: ["mine"], userId: "someone" });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ ok: true, confirmation: { by: "user-1" } });
    expect(m.acknowledgeBriefRules).toHaveBeenCalledWith(TENANT, CAMPAIGN, VERSION);
  });

  it("needs a session, a workspace and well-formed IDs", async () => {
    for (const body of [{}, null, "not json", { versionId: 1 }, { versionId: "v-1" }]) expect((await confirm(body)).status).toBe(400);
    expect((await confirm({ versionId: VERSION }, "c-1")).status).toBe(400);
    m.tenantFor.mockResolvedValue(null);
    expect((await confirm({ versionId: VERSION })).status).toBe(404);
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await confirm({ versionId: VERSION })).status).toBe(401);
    expect(m.acknowledgeBriefRules).not.toHaveBeenCalled();
  });

  it("waits for the merchant's answer about the photo, which can still change the text (D24)", async () => {
    const finding = { line: "headline", quote: "a red mug", kind: "contradicts_photo", certain: "no", why: "It is blue." };
    const version = (data: Record<string, unknown> = {}) => ({ headline: "Meet a red mug", brief_data: { corrections: { read: { doubts: [finding] } }, ...data } });
    m.getBriefVersion.mockResolvedValue(version());
    const response = await confirm({ versionId: VERSION });
    expect([response.status, (await response.json()).code]).toEqual([409, "photo_review_needed"]);
    expect(m.acknowledgeBriefRules).not.toHaveBeenCalled();
    m.getBriefVersion.mockResolvedValue(version({ photo_review: { decisions: [{ finding, decision: "keep" }] } }));
    expect((await confirm({ versionId: VERSION })).status).toBe(200);
  });

  it.each([["version_not_found", 404], ["acknowledgement_not_needed", 409], ["connection lost", 503]])("answers %s with %i, and never shows the database's words", async (reason, status) => {
    m.acknowledgeBriefRules.mockRejectedValue(new Error(reason));
    const response = await confirm({ versionId: VERSION });
    expect(response.status).toBe(status);
    expect(JSON.stringify(await response.json())).not.toContain(reason);
  });
});
