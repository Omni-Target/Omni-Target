import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), limit: vi.fn(), status: vi.fn(), readAgain: vi.fn(), dispatch: vi.fn(), after: vi.fn(), token: vi.fn() }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: m.after }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.limit }));
vi.mock("@/lib/shopify-token", () => ({ getValidShopifyToken: m.token }));
vi.mock("@/modules/insights/import-status", () => ({ storeImportStatus: m.status, readAgain: m.readAgain }));
vi.mock("@/modules/jobs/trigger", () => ({ dispatchShopInsights: m.dispatch }));

import { GET } from "./route";
import { POST } from "./retry/route";

const again = async (body: unknown) => {
  const res = await POST(new Request("http://localhost/api/store/import/retry", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const afterwards = async () => { for (const [fn] of m.after.mock.calls) await fn(); m.after.mockClear(); };

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.requireUser.mockResolvedValue({ ok: true, userId: "user-1" });
  m.limit.mockResolvedValue({ ok: true });
  m.token.mockResolvedValue({ status: "ok" });
  m.dispatch.mockResolvedValue("run");
});

describe("GET /api/store/import", () => {
  const status = { connected: true, reading: { phase: "reading" }, snapshotAt: null, calculating: true };

  it("asks the worker once for each step, however often the page asks", async () => {
    m.status.mockResolvedValue({ status, ask: { shopDomain: "a.myshopify.com", reason: "one" } });
    const res = await GET();
    expect(res.headers.get("cache-control")).toBe("private, no-store");
    expect(await res.json()).toEqual(status);
    await GET();
    await afterwards();
    expect(m.dispatch.mock.calls).toEqual([["a.myshopify.com", "one"]]);
    m.status.mockResolvedValue({ status, ask: { shopDomain: "a.myshopify.com", reason: "two" } });
    m.dispatch.mockResolvedValueOnce(null);
    await GET();
    await afterwards();
    // The worker could not be reached: the next look asks again.
    await GET();
    await afterwards();
    expect(m.dispatch.mock.calls.map((c) => c[1])).toEqual(["one", "two", "two"]);
  });

  it("says that it could not look, never that the import failed", async () => {
    m.status.mockRejectedValue(new Error("database unavailable"));
    const res = await GET();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "We couldn’t check on your shop just now.", code: "status_unavailable" });
  });
});

describe("POST /api/store/import/retry", () => {
  it("reads one known part again for the session's own shop", async () => {
    m.readAgain.mockResolvedValue("requested");
    expect(await again({ block: "stock", shop: "other.myshopify.com" })).toEqual({ status: 202, body: { outcome: "requested" } });
    expect(m.readAgain).toHaveBeenCalledWith("user-1", "stock");
    m.readAgain.mockResolvedValue("nothing_missing");
    expect(await again({ block: "stock" })).toEqual({ status: 200, body: { outcome: "nothing_missing" } });
    expect((await again({ block: "returns" })).status).toBe(400);
    expect((await again(null)).status).toBe(400);
  });

  it("asks for a reconnection only when Shopify refused the shop's session", async () => {
    m.token.mockResolvedValueOnce({ status: "reauth_required" });
    expect(await again({ block: "stock" })).toMatchObject({ status: 409, body: { code: "reconnect" } });
    m.token.mockResolvedValueOnce({ status: "temporarily_unavailable" });
    expect(await again({ block: "stock" })).toMatchObject({ status: 503, body: { code: "shopify_unavailable" } });
    expect(m.readAgain).not.toHaveBeenCalled();
  });
});
