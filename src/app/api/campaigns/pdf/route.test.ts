import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  requireUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  buildBriefHTML: vi.fn(),
  tenantFor: vi.fn(),
  getCampaign: vi.fn(),
  getBriefVersion: vi.fn(),
  getBriefVersions: vi.fn(),
}));

vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.enforceRateLimit }));
vi.mock("@/lib/brief-html-template", () => ({ buildBriefHTML: m.buildBriefHTML }));
vi.mock("@/modules/campaigns/repository", () => ({ tenantFor: m.tenantFor, getCampaign: m.getCampaign, getBriefVersion: m.getBriefVersion, getBriefVersions: m.getBriefVersions }));

import { POST } from "./route";

const CAMPAIGN = "00000000-0000-4000-8000-0000000000c1";
const VERSION = "00000000-0000-4000-8000-0000000000f1";
const TENANT = { userId: "user-1", workspaceId: "ws-1" };
const HOOK = { angle: "Problem / Friction", visual_cue: "v", on_screen_text: "saved hook", primary_text_hook: "o" };
const DOUBT = { line: "primaryText", quote: "saved text", kind: "contradicts_photo", certain: "no", why: "The photo shows another colour." };
const version = (doubts: unknown[] = [], data: Record<string, unknown> = {}) => ({
  id: VERSION, is_selected: true, headline: "saved headline", primary_text: "The saved text. More of it.", description: "saved description", copywriter_note: null,
  brief_data: { creative_hooks: [HOOK], corrections: { read: { version: 2, photo: true, removed: [], doubts } }, ...data },
});

const valid = {
  campaignId: CAMPAIGN,
  versionId: VERSION,
  brandName: "Acme",
  productName: "Tee",
  campaignGoal: "Drive Website Sales",
  copy: { headline: "h", primaryText: "p", description: "d", cta: "Shop Now", copywriterNote: "n" },
  budget: { currency: "USD", recommended_daily: 20 },
  timing: { peak_days: ["Friday"] },
  warnings: [],
  generatedAt: "2026-11-08T01:00:00.000Z",
};

const post = (body: string, contentType = "application/json", query = "?embed=1") =>
  POST(
    new Request(`https://app.test/api/campaigns/pdf${query}`, {
      method: "POST",
      headers: { "content-type": contentType },
      body,
    }),
  );

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.requireUser.mockResolvedValue({ ok: true, userId: "user-1" });
  m.enforceRateLimit.mockResolvedValue({ ok: true });
  m.buildBriefHTML.mockResolvedValue("<!DOCTYPE html><html></html>");
  m.tenantFor.mockResolvedValue(TENANT);
  m.getCampaign.mockResolvedValue({ id: CAMPAIGN, headline: "campaign headline", brief_data: {} });
  m.getBriefVersion.mockResolvedValue(version());
  m.getBriefVersions.mockResolvedValue([version()]);
});

describe("POST /api/campaigns/pdf (SEC-06)", () => {
  it("refuses non-JSON bodies (cross-site form posts) before rendering", async () => {
    const res = await post(JSON.stringify(valid), "text/plain");
    expect(res.status).toBe(415);
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });

  it("refuses oversized bodies", async () => {
    const res = await post(JSON.stringify({ ...valid, filler: "x".repeat(600 * 1024) }));
    expect(res.status).toBe(413);
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });

  it("refuses payloads that fail validation and never renders them", async () => {
    const res = await post(JSON.stringify({ ...valid, budget: { currency_symbol: "<script>" } }));
    expect(res.status).toBe(400);
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });

  it("renders valid payloads as no-store UTF-8 HTML", async () => {
    const res = await post(JSON.stringify(valid));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(m.buildBriefHTML).toHaveBeenCalledWith(expect.objectContaining({ brandName: "Acme" }));
  });

  it("does not leak internal error details", async () => {
    m.buildBriefHTML.mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:5432 password=hunter2"));
    const res = await post(JSON.stringify(valid));
    expect(res.status).toBe(500);
    const body = await res.text();
    expect(body).not.toContain("hunter2");
    expect(body).not.toContain("10.0.0.5");
  });

  it("requires authentication", async () => {
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    const res = await post(JSON.stringify(valid));
    expect(res.status).toBe(401);
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });
});

describe("the ad in the export is the saved one, and only once its photo questions are answered (D24)", () => {
  const send = (change: Record<string, unknown> = {}, query?: string) => post(JSON.stringify({ ...valid, ...change }), undefined, query);
  const rendered = () => m.buildBriefHTML.mock.calls[0][0];

  it("takes the text, the hooks and the offer's end from the version, whatever the browser sends", async () => {
    m.getBriefVersion.mockResolvedValue(version([], { evidence: { offerValidUntil: "2027-01-31T00:00:00.000Z" } }));
    expect((await send({ creative_hooks: [{ ...HOOK, on_screen_text: "sent hook" }], offerValidUntil: null })).status).toBe(200);
    expect(m.getBriefVersion).toHaveBeenCalledWith(TENANT, CAMPAIGN, VERSION);
    expect(rendered()).toMatchObject({ brandName: "Acme", offerValidUntil: "2027-01-31T00:00:00.000Z", creative_hooks: [{ on_screen_text: "saved hook" }],
      copy: { headline: "saved headline", primaryText: "The saved text. More of it.", description: "saved description", cta: "Shop Now", copywriterNote: null } });
  });

  it("takes the ad's picture and the answer about Meta's rules from the saved brief, whatever the browser sends", async () => {
    m.getBriefVersion.mockResolvedValue(version([], { policy: { decision: "allow_with_constraints", assessed_at: "2026-12-27T10:00:00.000Z" } }));
    await send({ policy: { decision: "allow", assessed_at: null }, adPicture: "https://elsewhere.example/x.jpg" });
    expect(rendered().policy).toEqual({ decision: "allow_with_constraints", assessed_at: "2026-12-27T10:00:00.000Z" });
    expect(rendered().adPicture).not.toBe("https://elsewhere.example/x.jpg");
  });

  it("adds no hooks that the page does not show", async () => {
    await send();
    expect(rendered().creative_hooks).toEqual([]);
  });

  it.each(["", "?embed=1", "?format=pdf"])("refuses an open question in the form %j, and renders nothing", async (query) => {
    m.getBriefVersion.mockResolvedValue(version([DOUBT]));
    const res = await send({}, query);
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ code: "photo_review_needed", error: expect.stringContaining("Keep, edit or remove") });
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });

  it("is given out again once every question has an answer, and is never held back by another kind of doubt", async () => {
    const kept = { finding: DOUBT, decision: "keep", field: "primaryText", original: "The saved text.", text: null };
    for (const one of [version([DOUBT], { photo_review: { decisions: [kept] } }), version([{ ...DOUBT, kind: "customer_opinion" }]), version([{ ...DOUBT, certain: "yes" }])]) {
      m.getBriefVersion.mockResolvedValue(one);
      expect((await send()).status).toBe(200);
    }
    m.getBriefVersion.mockResolvedValue(version([DOUBT, { ...DOUBT, line: "headline", quote: "saved headline" }], { photo_review: { decisions: [kept] } }));
    expect((await send()).status).toBe(409);
  });

  it("without a version, is the chosen one or a brief from before versions", async () => {
    m.getBriefVersions.mockResolvedValue([{ ...version(), is_selected: false, headline: "another" }, version([DOUBT])]);
    expect((await send({ versionId: null })).status).toBe(409);
    m.getBriefVersions.mockResolvedValue([]);
    m.getCampaign.mockResolvedValue({ id: CAMPAIGN, headline: "campaign headline", primary_text: "p", description: "d", brief_data: null });
    expect((await send({ versionId: undefined })).status).toBe(200);
    expect(rendered().copy.headline).toBe("campaign headline");
  });

  it("is refused when no saved brief of this merchant is named, and when it cannot be read", async () => {
    for (const change of [{ campaignId: undefined }, { campaignId: "c-1" }, { versionId: "v-1" }, { versionId: 7 }]) expect((await send(change)).status).toBe(404);
    m.getBriefVersion.mockResolvedValue(null);
    expect((await send()).status).toBe(404);
    m.getCampaign.mockResolvedValue(null);
    expect((await send()).status).toBe(404);
    m.tenantFor.mockResolvedValue(null);
    expect((await send()).status).toBe(404);
    m.tenantFor.mockRejectedValue(new Error("connection lost"));
    const res = await send();
    expect([res.status, (await res.text()).includes("connection lost")]).toEqual([503, false]);
    expect(m.buildBriefHTML).not.toHaveBeenCalled();
  });
});
