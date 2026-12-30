import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiError } from "@/lib/api/response";

const m = vi.hoisted(() => ({ requireUser: vi.fn(), limit: vi.fn(), check: vi.fn() }));
vi.mock("@/lib/api/require-user", () => ({ requireUser: m.requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit: m.limit }));
vi.mock("@/modules/product-check/service", () => ({ checkProduct: m.check }));

import { GET } from "./route";

const get = async (id = "123") => {
  const res = await GET(new Request("http://localhost/api/store/products/x/check"), { params: Promise.resolve({ id }) });
  return { status: res.status, cache: res.headers.get("cache-control"), body: await res.json() };
};

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.requireUser.mockResolvedValue({ ok: true, userId: "user-1" });
  m.limit.mockResolvedValue({ ok: true });
  m.check.mockResolvedValue({ ok: true, check: { product_id: 123 } });
});

describe("GET /api/store/products/:id/check", () => {
  it("answers the signed-in merchant, and is never kept by anyone in between", async () => {
    expect(await get()).toEqual({ status: 200, cache: "private, no-store", body: { product_id: 123 } });
    expect(m.check).toHaveBeenCalledWith({ userId: "user-1", productId: 123 });
  });

  it("refuses before it looks: signed out, not a product number, too often", async () => {
    m.requireUser.mockResolvedValueOnce({ ok: false, response: apiError("Unauthorized", 401) });
    expect((await get()).status).toBe(401);
    for (const id of ["0", "-1", "1e3", "abc", "99999999999999999999"]) expect((await get(id)).status).toBe(404);
    m.limit.mockResolvedValueOnce({ ok: false, response: apiError("Too many requests", 429) });
    expect((await get()).status).toBe(429);
    expect(m.check).not.toHaveBeenCalled();
  });

  it("says what went wrong without the reason inside", async () => {
    m.check.mockResolvedValueOnce({ ok: false, reason: "shop_not_connected" });
    expect(await get()).toMatchObject({ status: 409, body: { code: "shop_not_connected" } });
    m.check.mockResolvedValueOnce({ ok: false, reason: "product_not_found" });
    expect(await get()).toMatchObject({ status: 404, body: { code: "product_not_found" } });
    m.check.mockRejectedValueOnce(new Error("relation shops does not exist"));
    expect(await get()).toMatchObject({ status: 503, body: { error: "We couldn’t check this product just now.", code: "check_unavailable" } });
  });
});
