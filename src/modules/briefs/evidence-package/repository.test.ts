import { beforeEach, describe, expect, it, vi } from "vitest";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/platform/supabase", () => ({ supabaseAdmin: { rpc } }));

import { evidenceStoreAvailable } from "./repository";

/**
 * The read-only check that evidence capture (migration 0070) can work, asked before the Meta recommendation records
 * anything. The outcomes below are what PostgREST answers in each situation; that the same call writes nothing in
 * Postgres is supabase/tests/evidence-packages.db.test.mjs.
 */
describe("evidenceStoreAvailable", () => {
  beforeEach(() => {
    rpc.mockReset().mockResolvedValue({ data: null, error: null, status: 200 });
  });

  it("asks once, as a GET (a read-only transaction), for product 0, which the function answers before any table", async () => {
    expect(await evidenceStoreAvailable()).toBe(true);
    expect(rpc.mock.calls).toEqual([["store_evidence_package",
      { p_workspace: "00000000-0000-0000-0000-000000000000", p_actor: "readiness-check", p_product: 0, p_package: "{}" }, { get: true }]]);
  });

  it.each([
    ["the function is missing (0070 not applied)", { data: null, error: { code: "PGRST202", message: "not in the schema cache" }, status: 404 }],
    ["the service role may not execute it", { data: null, error: { code: "42501", message: "permission denied" }, status: 403 }],
    ["the function tried to write", { data: null, error: { code: "25006", message: "read-only transaction" }, status: 405 }],
    ["the API is unavailable", { data: null, error: { code: "", message: "fetch failed" }, status: 0 }],
    ["it answers something else", { data: { sha256: "a", created: true }, error: null, status: 200 }],
    ["it answers nothing at all", { data: undefined, error: null, status: 200 }],
    ["the status is not 200", { data: null, error: null, status: 204 }],
  ])("is false when %s", async (_label, answer) => {
    rpc.mockResolvedValue(answer);
    expect(await evidenceStoreAvailable()).toBe(false);
  });

  it("is false, and does not throw, when the call itself fails", async () => {
    rpc.mockRejectedValue(new Error("network"));
    expect(await evidenceStoreAvailable()).toBe(false);
    rpc.mockImplementation(() => { throw new Error("not configured"); });
    expect(await evidenceStoreAvailable()).toBe(false);
  });
});
