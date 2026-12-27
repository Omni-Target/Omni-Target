import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  requireUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  tenantFor: vi.fn(),
  getCampaign: vi.fn(),
  getBriefVersions: vi.fn(),
  queryUserIntegrationSelect: vi.fn(),
  saveRecoveredCreativeHooks: vi.fn(),
  getUserIntegration: vi.fn(),
  generateCreativeHooksOnly: vi.fn(),
  generateRecommendations: vi.fn(),
}));

vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.enforceRateLimit }));
vi.mock("@/lib/db", () => ({
  queryUserIntegrationSelect: m.queryUserIntegrationSelect,
  getUserIntegration: m.getUserIntegration,
}));
vi.mock("@/modules/campaigns/repository", () => ({
  tenantFor: m.tenantFor,
  getCampaign: m.getCampaign,
  getBriefVersions: m.getBriefVersions,
  saveRecoveredCreativeHooks: m.saveRecoveredCreativeHooks,
}));
vi.mock("@/lib/insights-engine", () => ({
  BriefContentError: class extends Error {},
  generateCreativeHooksOnly: m.generateCreativeHooksOnly,
  generateRecommendations: m.generateRecommendations,
}));

import { logDeprecatedEndpointHit } from "./retired-endpoint";
import { POST as generateBrief } from "@/app/api/generate-brief/route";
import { GET as storeInsights } from "@/app/api/store/insights/route";
import { POST as targeting } from "@/app/api/campaigns/generate/targeting/route";

beforeEach(() => {
  for (const fn of Object.values(m)) fn.mockReset();
  m.requireUser.mockResolvedValue({ ok: true, userId: "user-1" });
  m.enforceRateLimit.mockResolvedValue({ ok: true });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("retired legacy AI endpoints (SEC-08)", () => {
  const routes = [
    ["/api/generate-brief", () => generateBrief(new Request("https://app.test/api/generate-brief", { method: "POST", body: "{}" }))],
    ["/api/store/insights", () => storeInsights(new Request("https://app.test/api/store/insights"))],
  ] as const;

  it.each(routes)("%s answers 410 to a signed-in user, whatever the environment still sets, and logs the hit (OT-ONEOFF-01, PR F)", async (endpoint, call) => {
    for (const flag of ["", "true"]) {
      vi.stubEnv("LEGACY_AI_ENDPOINTS_ENABLED", flag);
      const res = await call();
      expect(res.status).toBe(410);
      await expect(res.json()).resolves.toMatchObject({ code: "endpoint_retired" });
    }
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining(`"retired_endpoint_hit","endpoint":"${endpoint}"`));
    expect(m.generateRecommendations).not.toHaveBeenCalled();
    expect(m.getUserIntegration).not.toHaveBeenCalled();
  });

  it.each(routes)("%s still asks for a session first", async (_endpoint, call) => {
    m.requireUser.mockResolvedValue({ ok: false, response: new Response(null, { status: 401 }) });
    expect((await call()).status).toBe(401);
  });
});

describe("hook recovery requires an owned brief (SEC-08)", () => {
  it("refuses targeting/hooks generation without a campaign and version, before any DB or LLM work", async () => {
    const res = await targeting(
      new Request("https://app.test/api/campaigns/generate/targeting", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productName: "Tee", productDescription: "d", productPrice: "10" }),
      }),
    );
    expect(res.status).toBe(400);
    expect(m.generateCreativeHooksOnly).not.toHaveBeenCalled();
    expect(m.tenantFor).not.toHaveBeenCalled();
    expect(m.getCampaign).not.toHaveBeenCalled();
  });
});

describe("logDeprecatedEndpointHit (SEC-08 observation)", () => {
  it("records endpoint, user, user agent and referer without changing the response", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    logDeprecatedEndpointHit(
      "/api/dashboard/stats",
      new Request("http://localhost/api/dashboard/stats", { headers: { "user-agent": "curl/8", referer: "https://x.test/" } }),
      "user_1",
    );
    const entry = JSON.parse(String(warn.mock.calls[0][0]));
    expect(entry).toMatchObject({
      event: "deprecated_endpoint_hit",
      endpoint: "/api/dashboard/stats",
      user: "user_1",
      user_agent: "curl/8",
      referer: "https://x.test/",
    });
    warn.mockRestore();
  });
});
