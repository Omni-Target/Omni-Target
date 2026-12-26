// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// /api/generate-brief is retired for good (Phase 6, task 5; SEC-08): 410 whatever the legacy flag says. That it holds no
// way to call a model is checked in src/platform/boundaries.test.ts.
const auth = vi.hoisted(() => ({ requireUser: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: auth.requireUser }));

import { POST } from "./route";

const hit = () => POST(new Request("https://app.test/api/generate-brief", { method: "POST", body: JSON.stringify({ productName: "Tee" }) }));

beforeEach(() => {
  auth.requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the retired /api/generate-brief", () => {
  it.each([undefined, "false", "true"])("answers 410 and logs the hit with LEGACY_AI_ENDPOINTS_ENABLED=%s", async (flag) => {
    vi.stubEnv("LEGACY_AI_ENDPOINTS_ENABLED", flag);
    const response = await hit();
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({ error: "This endpoint has been retired.", code: "endpoint_retired" });
    expect(console.warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(vi.mocked(console.warn).mock.calls[0][0])).toMatchObject({ endpoint: "/api/generate-brief", user: "user-1" });
  });

  it("still asks for a signed-in user first", async () => {
    auth.requireUser.mockResolvedValue({ ok: false, response: Response.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await hit()).status).toBe(401);
    expect(console.warn).not.toHaveBeenCalled();
  });
});
