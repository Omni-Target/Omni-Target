import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { requireUser, enforceRateLimit, currentWorkspaceFor, owner, eligibility } = vi.hoisted(() => ({
  requireUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  currentWorkspaceFor: vi.fn(),
  owner: {
    policyQuestions: vi.fn(),
    recordPolicyAnswer: vi.fn(),
    revokePolicyAnswer: vi.fn(),
    policyAuthorisations: vi.fn(),
    recordPolicyAuthorisation: vi.fn(),
    revokePolicyAuthorisation: vi.fn(),
  },
  eligibility: { checkMetaEligibility: vi.fn(), eligibilityDeps: vi.fn((session: unknown) => ({ session })) },
}));
vi.mock("@/lib/api/require-user", () => ({ requireUser }));
vi.mock("@/lib/api/rate-limit", () => ({ enforceRateLimit }));
vi.mock("@/modules/workspaces/current", () => ({ currentWorkspaceFor }));
vi.mock("@/modules/policy/owner", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/modules/policy/owner")>()), ...owner }));

vi.mock("@/modules/meta-gate/eligibility", () => eligibility);

import { NextResponse } from "next/server";
import { POST as revokeAnswer } from "./answers/revoke/route";
import { POST as recordAnswer } from "./answers/route";
import { POST as revokeAuthorisation } from "./authorisations/revoke/route";
import { GET as listAuthorisations, POST as recordAuthorisation } from "./authorisations/route";
import { POST as checkEligibility } from "./eligibility/route";
import { GET as questions } from "./questions/route";

/**
 * Phase 6.5, task 6.5-5: the owner endpoints. The session decides the workspace (the user's own current workspace, with
 * a connected shop); request bodies are strict, so no browser-supplied workspace or shop ID can reach the module; and
 * each refusal keeps its status and code. The module itself (owner.test.ts) and the database functions
 * (owner.db.test.ts) check the owner again.
 *
 * The family is off unless POLICY_OWNER_API_ENABLED is exactly "true"; the first group below turns it on.
 */
const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const SESSION = { workspaceId: WORKSPACE, actorId: "user-1" };
const HEX = "a".repeat(64);
const post = (handler: (r: Request) => Promise<Response>, body: unknown, raw?: string) =>
  handler(new Request("http://localhost/api/policy", { method: "POST", body: raw ?? JSON.stringify(body) }));
const get = (query: string) => questions(new Request(`http://localhost/api/policy/questions${query}`));

const ANSWER = { product_id: 2001, channel: "meta", question_id: "composition_origin", question_version: 1, answer: ["none"], evidence_package_sha256: HEX, fact_fingerprint: HEX };
const RECORD = { channel: "meta", record: { requirement_type: "meta_authorisation", holder_type: "meta_ad_account", state: "missing" } };

const endpoints: Array<[string, () => Promise<Response>, keyof typeof owner]> = [
  ["GET questions", () => get("?product=2001&channel=meta"), "policyQuestions"],
  ["POST answers", () => post(recordAnswer, ANSWER), "recordPolicyAnswer"],
  ["POST answers/revoke", () => post(revokeAnswer, { product_id: 2001, question_id: "composition_origin" }), "revokePolicyAnswer"],
  ["GET authorisations", () => listAuthorisations(), "policyAuthorisations"],
  ["POST authorisations", () => post(recordAuthorisation, RECORD), "recordPolicyAuthorisation"],
  ["POST authorisations/revoke", () => post(revokeAuthorisation, { id: WORKSPACE }), "revokePolicyAuthorisation"],
];

/** The merchant's check (OA-5) reaches the policy module through meta-gate/eligibility.ts, not owner.ts, so it is listed apart. */
const eligibilityEndpoint: [string, () => Promise<Response>] = ["POST eligibility", () => post(checkEligibility, { product_id: 2001 })];

/** Everything an endpoint could reach: all must stay untouched while the family is off. */
const reached = () => [requireUser, enforceRateLimit, currentWorkspaceFor, ...Object.values(owner), ...Object.values(eligibility)].reduce((n, fn) => n + fn.mock.calls.length, 0);

afterEach(() => vi.unstubAllEnvs());

describe("/api/policy while POLICY_OWNER_API_ENABLED is off (the default)", () => {
  beforeEach(() => {
    requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
    enforceRateLimit.mockReset().mockResolvedValue({ ok: true });
    currentWorkspaceFor.mockReset().mockResolvedValue({ workspace_id: WORKSPACE, status: "active", shop_domain: "shop.myshopify.com" });
    for (const fn of Object.values(owner)) fn.mockReset().mockResolvedValue({ ok: true, value: { done: true } });
  });

  it.each<[string, () => Promise<Response>]>([...endpoints.map(([label, call]): [string, () => Promise<Response>] => [label, call]), eligibilityEndpoint])("%s answers 503 before sign-in, the rate limit, the workspace and the module", async (_label, call) => {
    vi.stubEnv("META_RECOMMENDATION_ENABLED", "true"); // the other family's flag opens nothing here
    for (const value of [undefined, "", "false", "1", "TRUE", " true"]) {
      vi.stubEnv("POLICY_OWNER_API_ENABLED", value);
      const response = await call();
      expect(response.status, String(value)).toBe(503);
      expect(await response.json()).toEqual({ error: "This feature is not available yet.", code: "feature_not_enabled" });
    }
    expect(reached()).toBe(0);
  });

  it("refuses a malformed request the same way, so nothing about the input is examined", async () => {
    vi.stubEnv("POLICY_OWNER_API_ENABLED", undefined);
    for (const response of [await post(recordAnswer, null, "{not json"), await post(recordAuthorisation, { workspace_id: "x" }), await get("?product=abc")]) {
      expect(response.status).toBe(503);
    }
    expect(reached()).toBe(0);
  });

  it("covers every handler under /api/policy: these seven, each asking ownerSession first", () => {
    const root = join(process.cwd(), "src/app/api/policy");
    const routes = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? routes(path) : name === "route.ts" ? [path] : [];
    });
    const handlers = routes(root).flatMap((path) => {
      const text = readFileSync(path, "utf8");
      const bodies = [...text.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{\s*([^\n]*)/g)];
      expect(bodies.length, path).toBe([...text.matchAll(/^export /gm)].length);
      for (const [, method, first] of bodies) expect(first, `${path} ${method}`).toMatch(/await ownerSession\(/);
      return bodies.map(([, method]) => `${method} ${path.slice(root.length + 1, -"/route.ts".length)}`);
    });
    expect(handlers.sort()).toEqual([...endpoints, eligibilityEndpoint].map(([label]) => label).sort());
  });
});

describe("/api/policy owner endpoints", () => {
  beforeEach(() => {
    vi.stubEnv("POLICY_OWNER_API_ENABLED", "true");
    requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
    enforceRateLimit.mockReset().mockResolvedValue({ ok: true });
    currentWorkspaceFor.mockReset().mockResolvedValue({ workspace_id: WORKSPACE, status: "active", shop_domain: "shop.myshopify.com" });
    for (const fn of Object.values(owner)) fn.mockReset().mockResolvedValue({ ok: true, value: { done: true } });
  });

  it("serves the session's own workspace: the actor is the authenticated user and the workspace is theirs, chosen on the server", async () => {
    for (const [label, call, fn] of endpoints) {
      const response = await call();
      expect(response.status, label).toBe(label.startsWith("GET") ? 200 : 201);
      expect(await response.json(), label).toEqual({ done: true });
      expect(owner[fn].mock.calls[0][0], label).toEqual(SESSION);
    }
    expect(currentWorkspaceFor.mock.calls.every((args) => args.length === 1 && args[0] === "user-1")).toBe(true);
    expect(owner.recordPolicyAnswer.mock.calls[0][1]).toEqual({
      productId: 2001, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"], evidencePackageSha256: HEX, factFingerprint: HEX,
    });
    expect(owner.recordPolicyAuthorisation.mock.calls[0][1]).toEqual({ channel: "meta", record: RECORD.record, supersedes: null });
  });

  it("refuses an unauthenticated request, a rate-limited one and a user without an active connected shop, before any policy work", async () => {
    for (const [label, call] of endpoints) {
      requireUser.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
      expect((await call()).status, label).toBe(401);
      enforceRateLimit.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "slow down", code: "rate_limited" }, { status: 429 }) });
      expect((await call()).status, label).toBe(429);
      for (const workspace of [null, { workspace_id: WORKSPACE, status: "deleting", shop_domain: "shop.myshopify.com" }, { workspace_id: WORKSPACE, status: "active", shop_domain: null }]) {
        currentWorkspaceFor.mockResolvedValueOnce(workspace);
        const response = await call();
        expect(response.status, label).toBe(409);
        expect(await response.json()).toMatchObject({ code: "shop_not_connected" });
      }
      currentWorkspaceFor.mockRejectedValueOnce(new Error("current_workspace_for_actor failed (XX000)"));
      const failed = await call();
      expect(failed.status, label).toBe(503);
      expect(JSON.stringify(await failed.json())).not.toMatch(/XX000|current_workspace/);
    }
    for (const fn of Object.values(owner)) expect(fn).not.toHaveBeenCalled();
  });

  it("never accepts a browser-supplied workspace, shop or owner: request bodies are strict and the query takes only product and channel", async () => {
    for (const extra of [{ workspace_id: "22222222-2222-4222-8222-222222222222" }, { shop_id: "x" }, { shop_key: 8 }, { owner: true }, { actor_id: "user-2" }]) {
      const label = JSON.stringify(extra);
      for (const [handler, body] of [
        [recordAnswer, ANSWER], [revokeAnswer, { product_id: 2001, question_id: "composition_origin" }], [recordAuthorisation, RECORD], [revokeAuthorisation, { id: WORKSPACE }],
      ] as const) {
        const response = await post(handler, { ...body, ...extra });
        expect(response.status, label).toBe(400);
        expect(await response.json()).toMatchObject({ code: "invalid_request" });
      }
    }
    for (const query of ["?product=2001&channel=meta&workspace=22222222-2222-4222-8222-222222222222", "?product=2001&channel=meta&shop=8"]) {
      expect((await get(query)).status, query).toBe(400);
    }
    for (const fn of Object.values(owner)) expect(fn).not.toHaveBeenCalled();
  });

  it("refuses malformed payloads with 400 before calling the module", async () => {
    const withoutFingerprint = Object.fromEntries(Object.entries(ANSWER).filter(([key]) => key !== "fact_fingerprint"));
    const answers: unknown[] = [
      { ...ANSWER, product_id: "2001" }, { ...ANSWER, product_id: 1.5 }, { ...ANSWER, product_id: -1 }, { ...ANSWER, product_id: 2 ** 53 },
      { ...ANSWER, question_version: "1" }, { ...ANSWER, answer: "none" }, { ...ANSWER, answer: [] }, { ...ANSWER, answer: [1] },
      { ...ANSWER, answer: Array(65).fill("none") }, { ...ANSWER, fact_fingerprint: "a".repeat(65) }, withoutFingerprint, [], null, "text",
    ];
    for (const body of answers) expect((await post(recordAnswer, body)).status, JSON.stringify(body)).toBe(400);
    expect((await post(recordAnswer, null, "{not json")).status).toBe(400);
    expect((await post(recordAnswer, null, JSON.stringify({ ...ANSWER, padding: "x".repeat(70_000) }))).status).toBe(400);
    for (const body of [{ product_id: 2001 }, { question_id: "composition_origin" }, { product_id: "2001", question_id: "x" }]) {
      expect((await post(revokeAnswer, body)).status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [{ channel: "meta" }, { channel: "meta", record: "attested" }, { channel: "meta", record: [] }, { ...RECORD, supersedes: 5 }, { record: RECORD.record }]) {
      expect((await post(recordAuthorisation, body)).status, JSON.stringify(body)).toBe(400);
    }
    for (const body of [{}, { id: 5 }, { id: "x".repeat(37) }]) expect((await post(revokeAuthorisation, body)).status, JSON.stringify(body)).toBe(400);
    for (const query of ["", "?product=2001", "?channel=meta", "?product=abc&channel=meta", "?product=2001&product=2002&channel=meta", "?product=12345678901234567&channel=meta"]) {
      expect((await get(query)).status, query).toBe(400);
    }
    for (const fn of Object.values(owner)) expect(fn).not.toHaveBeenCalled();
  });

  it("returns each refusal with its status and code, and a client-safe message", async () => {
    const cases: Array<[keyof typeof owner, () => Promise<Response>, string, number]> = [
      ["recordPolicyAuthorisation", () => post(recordAuthorisation, { ...RECORD, record: { state: "verified" } }), "policy_authorisation_verified_not_accepted_v1", 422],
      ["policyQuestions", () => get("?product=2001&channel=meta"), "product_not_found", 404],
      ["policyQuestions", () => get("?product=2001&channel=meta"), "policy_ruleset_missing", 503],
      ["recordPolicyAnswer", () => post(recordAnswer, ANSWER), "policy_evidence_changed", 409],
      ["recordPolicyAnswer", () => post(recordAnswer, ANSWER), "policy_question_version_invalid", 409],
      ["recordPolicyAnswer", () => post(recordAnswer, ANSWER), "policy_answer_invalid", 400],
      ["revokePolicyAnswer", () => post(revokeAnswer, { product_id: 2001, question_id: "composition_origin" }), "policy_answer_already_revoked", 409],
      ["revokePolicyAuthorisation", () => post(revokeAuthorisation, { id: WORKSPACE }), "policy_authorisation_not_found", 404],
      ["policyAuthorisations", () => listAuthorisations(), "shop_not_connected", 409],
    ];
    for (const [fn, call, code, status] of cases) {
      owner[fn].mockResolvedValueOnce({ ok: false, code, message: `Refused (${code})` });
      const response = await call();
      expect(response.status, code).toBe(status);
      expect(await response.json(), code).toEqual({ error: `Refused (${code})`, code });
    }
  });
});

describe("POST /api/policy/eligibility", () => {
  beforeEach(() => {
    vi.stubEnv("POLICY_OWNER_API_ENABLED", "true");
    requireUser.mockReset().mockResolvedValue({ ok: true, userId: "user-1" });
    enforceRateLimit.mockReset().mockResolvedValue({ ok: true });
    currentWorkspaceFor.mockReset().mockResolvedValue({ workspace_id: WORKSPACE, status: "active", shop_domain: "shop.myshopify.com" });
    eligibility.eligibilityDeps.mockClear();
    eligibility.checkMetaEligibility.mockReset().mockResolvedValue({ ok: true, eligibility: { outcome: "needs_answer" } });
  });

  it("checks the product for the session's own workspace, and returns every outcome as an answer rather than an error", async () => {
    const response = await eligibilityEndpoint[1]();
    expect([response.status, await response.json()]).toEqual([200, { outcome: "needs_answer" }]);
    expect(eligibility.checkMetaEligibility.mock.calls).toEqual([[2001, { session: SESSION }]]);
  });

  it("answers 404 for a product that is not the workspace's own", async () => {
    eligibility.checkMetaEligibility.mockResolvedValueOnce({ ok: false, code: "product_not_found" });
    const response = await eligibilityEndpoint[1]();
    expect([response.status, await response.json()]).toEqual([404, { error: "Product not found", code: "product_not_found" }]);
  });

  it("refuses a browser-supplied workspace, a malformed body and an unauthenticated user before the check", async () => {
    for (const body of [{ product_id: 2001, workspace_id: WORKSPACE }, { product_id: "2001" }, { product_id: 0 }, {}]) expect((await post(checkEligibility, body)).status).toBe(400);
    requireUser.mockResolvedValueOnce({ ok: false, response: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) });
    expect((await eligibilityEndpoint[1]()).status).toBe(401);
    expect(eligibility.checkMetaEligibility).not.toHaveBeenCalled();
  });
});
