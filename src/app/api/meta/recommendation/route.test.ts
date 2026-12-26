import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { requireUser, enforceRateLimit, currentWorkspaceFor, shopKeyFor, readShopInsights, metaRecommendationDeps } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  currentWorkspaceFor: vi.fn(),
  shopKeyFor: vi.fn(),
  readShopInsights: vi.fn(),
  metaRecommendationDeps: vi.fn(),
}));
vi.mock("@/lib/api/require-user", () => ({ requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor }));
vi.mock("@/modules/ingestion/repository", () => ({ shopKeyFor }));
vi.mock("@/modules/insights/repository", () => ({ readShopInsights }));
vi.mock("@/modules/meta-recommendation/deps", () => ({ metaRecommendationDeps }));

import { NextResponse } from "next/server";
import { GATEWAY_RULE_VERSION } from "@/lib/gateway-decision";
import * as routeModule from "./route";
import { POST } from "./route";

/**
 * OT-ONEOFF-01, PR D: POST /api/meta/recommendation. The session decides the workspace and shop; the body is strict
 * `{ cursor?: string }`, so no browser-supplied product, shop or workspace ID reaches the orchestrator; refusals keep
 * their status and code and carry no internal detail. The orchestrator itself is orchestrator.test.ts.
 *
 * The endpoint is off unless META_RECOMMENDATION_ENABLED is exactly "true"; the main group below turns it on.
 */
beforeAll(() => {
  process.env.SHOPIFY_CLIENT_SECRET = "meta-recommendation-route-test-secret";
});

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const gateway = (id: string, score: number) => ({ id, in_stock: true, revenue: 100, gateway_classification: "Gateway", product_decision: {
  logic_version: GATEWAY_RULE_VERSION, role: "Gateway", role_confidence: "strong", test_readiness: "planning_candidate", readiness_reasons: [],
  election_score: { total: score, breakdown: { entry_lift: 1, retention_ltv: 1, momentum: 1, basket_economics: 1, operational_readiness: 1 } } } });
const SNAPSHOT = { products: [gateway("3001", 90), gateway("3002", 80)], generated_at: "2026-12-21T09:00:00.000Z" };

const READY = { kind: "ready", channel: "meta", ruleset: { version: 1, sha256: "a".repeat(64) }, freshness: { status: "fresh" } };
const deps = (readiness: unknown = READY) => ({
  channelReadiness: vi.fn().mockResolvedValue(readiness),
  captureAvailable: vi.fn().mockResolvedValue(true),
  runEconomics: vi.fn(async (ids: number[]) => ({ runId: "run-1", recommendations: ids.map((id) => ({ product_id: id, output: { verdict: "GO", reasons: [] } })) })),
  assessProduct: vi.fn(async (id: number) => ({ id: `asmt-${id}`, assessment: { readiness: { status: "READY", holds_budget: false, checks: [] }, market: null } })),
  assessPolicy: vi.fn(async (id: number) => ({ kind: "assessed", channel: "meta", ruleset_stale: false,
    result: { decision: "allow", primary_reason: "clear", decision_reasons: [], assessment: { constraints: [] } },
    assessment: { id: `pa-${id}`, provenance: { evidence_package_sha256: `pkg-${id}` } } })),
  capture: vi.fn(),
});

const post = (raw?: string) => POST(new Request("http://localhost/api/meta/recommendation", { method: "POST", body: raw }));

afterEach(() => vi.unstubAllEnvs());

describe("POST /api/meta/recommendation while META_RECOMMENDATION_ENABLED is off (the default)", () => {
  it("answers 503 before sign-in, the rate limit, any read and the orchestrator", async () => {
    const reachable = [requireUser, enforceRateLimit, currentWorkspaceFor, shopKeyFor, readShopInsights, metaRecommendationDeps];
    for (const fn of reachable) fn.mockReset();
    vi.stubEnv("POLICY_OWNER_API_ENABLED", "true"); // the other family's flag opens nothing here
    for (const value of [undefined, "", "false", "1", "TRUE", " true"]) {
      vi.stubEnv("META_RECOMMENDATION_ENABLED", value);
      for (const raw of [undefined, "{}", "not json"]) {
        const response = await post(raw);
        expect(response.status, `${value} ${raw}`).toBe(503);
        expect(await response.json()).toEqual({ error: "This feature is not available yet.", code: "feature_not_enabled" });
      }
    }
    for (const fn of reachable) expect(fn).not.toHaveBeenCalled();
  });
});

describe("POST /api/meta/recommendation", () => {
  beforeEach(() => {
    vi.stubEnv("META_RECOMMENDATION_ENABLED", "true");
    requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
    enforceRateLimit.mockReset().mockResolvedValue({ ok: true });
    currentWorkspaceFor.mockReset().mockResolvedValue({ workspace_id: WORKSPACE, status: "active", shop_domain: "shop.myshopify.com" });
    shopKeyFor.mockReset().mockResolvedValue(42);
    readShopInsights.mockReset().mockResolvedValue({ data: SNAPSHOT, computedAt: "2026-12-21T09:00:01+00:00", schemaVersion: 10 });
    metaRecommendationDeps.mockReset().mockReturnValue(deps());
  });

  it("exports POST only: nothing runs on a page load or a GET (test 11)", () => {
    expect(Object.keys(routeModule)).toEqual(["POST"]);
  });

  it("checks the session's own shop, with the workspace and shop resolved on the server", async () => {
    const response = await post();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recommendations).toEqual([{ product_id: "3001", rank: 1 }, { product_id: "3002", rank: 2 }]);
    expect(body.channel).toEqual({ channel: "meta", ready: true });
    expect(metaRecommendationDeps).toHaveBeenCalledWith({ workspaceId: WORKSPACE, userId: "user-1", shopKey: 42, shopDomain: "shop.myshopify.com", snapshot: SNAPSHOT });
    expect(enforceRateLimit).toHaveBeenCalledWith({ action: "meta:recommendation", identifier: "user-1", limit: 10, windowSeconds: 3600 });
    expect((await post("{}")).status).toBe(200);
  });

  it("refuses a body with anything but a cursor string, before reading the workspace", async () => {
    for (const raw of [JSON.stringify({ product_id: 3001 }), JSON.stringify({ workspace_id: WORKSPACE }), JSON.stringify({ shop_key: 7 }),
      JSON.stringify({ cursor: 5 }), JSON.stringify({ cursor: "" }), "not json", JSON.stringify({ cursor: "x".repeat(9000) })]) {
      const response = await post(raw);
      expect(response.status, raw.slice(0, 40)).toBe(400);
      expect(await response.json()).toEqual({ error: "Invalid request: body", code: "invalid_request" });
    }
    expect(currentWorkspaceFor).not.toHaveBeenCalled();
    expect(metaRecommendationDeps).not.toHaveBeenCalled();
  });

  it("caps the body at 8 KiB of bytes, not characters, before parsing (review finding)", async () => {
    // 3,000 three-byte characters: 3,014 characters (under 8,192, and a cursor the schema would accept), 9,014 bytes.
    const over = JSON.stringify({ cursor: "€".repeat(3_000) });
    expect(over.length).toBeLessThan(8 * 1024);
    expect(new TextEncoder().encode(over).byteLength).toBeGreaterThan(8 * 1024);
    const refused = await post(over);
    expect(refused.status).toBe(400);
    expect(await refused.json()).toEqual({ error: "Invalid request: body", code: "invalid_request" });
    expect(currentWorkspaceFor).not.toHaveBeenCalled();

    // 2,000 of them: 6,014 bytes, under the cap, so the body is read and the cursor itself is what is refused.
    const under = await post(JSON.stringify({ cursor: "€".repeat(2_000) }));
    expect(await under.json()).toMatchObject({ error: "Invalid request: cursor", code: "invalid_request" });
    expect(currentWorkspaceFor).toHaveBeenCalledTimes(1);

    const invalidUtf8 = await POST(new Request("http://localhost/api/meta/recommendation", { method: "POST", body: new Uint8Array([0x7b, 0xff, 0x7d]) }));
    expect(await invalidUtf8.json()).toEqual({ error: "Invalid request: body", code: "invalid_request" });
  });

  it("passes the sign-in and rate-limit refusals through, doing nothing else", async () => {
    requireUser.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await post()).status).toBe(401);
    enforceRateLimit.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Too many requests" }, { status: 429 }) });
    expect((await post()).status).toBe(429);
    expect(currentWorkspaceFor).not.toHaveBeenCalled();
  });

  it("refuses without a connected shop", async () => {
    const cases = [
      () => currentWorkspaceFor.mockResolvedValueOnce(null),
      () => currentWorkspaceFor.mockResolvedValueOnce({ workspace_id: WORKSPACE, status: "suspended", shop_domain: "shop.myshopify.com" }),
      () => currentWorkspaceFor.mockResolvedValueOnce({ workspace_id: WORKSPACE, status: "active", shop_domain: null }),
      () => shopKeyFor.mockResolvedValueOnce(null),
    ];
    for (const arrange of cases) {
      arrange();
      const response = await post();
      expect(response.status).toBe(404);
      expect(await response.json()).toEqual({ error: "Connect your Shopify store first", code: "shop_not_connected" });
    }
    expect(metaRecommendationDeps).not.toHaveBeenCalled();
  });

  it("answers a channel problem as 503 with the channel not ready and nothing internal", async () => {
    metaRecommendationDeps.mockReturnValue(deps({ kind: "refused", channel: "meta", code: "policy_ruleset_missing", problems: ["internal detail"] }));
    const response = await post();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: expect.any(String), code: "policy_channel_unavailable", channel: { channel: "meta", ready: false } });
  });

  it("enabled without migration 0070: 503 with no economics run, assessment, policy record or capture", async () => {
    for (const arrange of [(d: ReturnType<typeof deps>) => d.captureAvailable.mockResolvedValue(false), (d: ReturnType<typeof deps>) => d.captureAvailable.mockRejectedValue(new Error("PGRST202 internal"))]) {
      const stages = deps();
      arrange(stages);
      metaRecommendationDeps.mockReturnValue(stages);
      const response = await post();
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: expect.not.stringMatching(/0070|PGRST|evidence/), code: "recommendation_unavailable" });
      expect(stages.captureAvailable).toHaveBeenCalledTimes(1);
      for (const stage of [stages.runEconomics, stages.assessProduct, stages.assessPolicy, stages.capture]) expect(stage).not.toHaveBeenCalled();
    }
  });

  it("keeps the cursor refusals' status and code, and hides an unexpected failure", async () => {
    const malformed = await post(JSON.stringify({ cursor: "tampered" }));
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({ code: "invalid_request" });
    readShopInsights.mockRejectedValueOnce(new Error("shop_insights read failed: secret internal detail"));
    const failed = await post();
    expect(failed.status).toBe(500);
    expect(JSON.stringify(await failed.json())).not.toMatch(/secret|shop_insights|stack/);
  });
});
