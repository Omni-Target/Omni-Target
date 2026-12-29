// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), tenantFor: vi.fn(), savePhotoDecision: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/modules/campaigns/repository", () => ({ tenantFor: m.tenantFor }));
vi.mock("@/modules/campaigns/photo-review", () => ({ savePhotoDecision: m.savePhotoDecision }));

import { POST } from "./route";

const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const VERSION = "00000000-0000-4000-8000-0000000000f1";
const TENANT = { userId: "user-1", workspaceId: "ws-1" };
const FINDING = { line: "primaryText", quote: "Your tee meets your waistband", why: "The photo shows bare skin." };
const BODY = { versionId: VERSION, finding: FINDING, decision: "edit", place: { field: "primaryText", text: "Your tee meets your waistband." }, text: "Your tee has a hem." };
const post = (body: unknown, id = CAMPAIGN) => POST(new Request(`http://localhost/api/campaigns/${id}/photo-review`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  m.requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
  m.tenantFor.mockReset().mockResolvedValue(TENANT);
  m.savePhotoDecision.mockReset().mockResolvedValue({ ok: true, saved: { photo_review: { decisions: [] } } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** The saving itself, with the rules and the record, is modules/campaigns/photo-review.db.test.ts, on a real database. */
describe("the merchant's answer about the photo (D24)", () => {
  it("is saved for the signed-in creator, and nothing else in the request counts", async () => {
    const response = await post({ ...BODY, by: "someone", kind: "customer_opinion", finding: { ...FINDING, certain: "yes" } });
    expect([response.status, await response.json()]).toEqual([200, { ok: true, saved: { photo_review: { decisions: [] } } }]);
    const { finding, decision, place, text } = BODY;
    expect(m.savePhotoDecision).toHaveBeenCalledWith(TENANT, CAMPAIGN, VERSION, { finding, decision, place, text }, expect.any(Date));
  });

  it("has to be one of the three, and complete", async () => {
    for (const body of [null, "not json", {}, { ...BODY, decision: undefined }, { ...BODY, decision: "seen" }, { ...BODY, versionId: "v-1" }, { ...BODY, finding: { line: "headline" } }, { ...BODY, place: undefined }, { ...BODY, text: "a".repeat(5000) }]) {
      expect((await post(body)).status).toBe(400);
    }
    expect((await post(BODY, "c-1")).status).toBe(400);
    expect(m.savePhotoDecision).not.toHaveBeenCalled();
  });

  it("needs a session and a workspace", async () => {
    m.tenantFor.mockResolvedValue(null);
    expect((await post(BODY)).status).toBe(404);
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await post(BODY)).status).toBe(401);
    expect(m.savePhotoDecision).not.toHaveBeenCalled();
  });

  it.each([["not_found", 404], ["not_open", 409], ["text_changed", 409], ["rules_unavailable", 409], ["words_still_there", 422], ["wording_refused", 422]])("answers %s with %i and the reasons", async (code, status) => {
    m.savePhotoDecision.mockResolvedValue({ ok: false, code, messages: ["One.", "Two."] });
    const response = await post(BODY);
    expect([response.status, await response.json()]).toEqual([status, { error: "One.", messages: ["One.", "Two."], code }]);
  });

  it("never shows the database's words", async () => {
    m.savePhotoDecision.mockRejectedValue(new Error("connection lost"));
    const response = await post(BODY);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain("connection lost");
  });
});
