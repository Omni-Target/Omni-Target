import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { evidenceAcceptance, evidenceProbe } from "./evidence-acceptance";
import { LOCK_CODE, r2Store } from "./evidence-store";

/**
 * Phase 6.5, task 6 close-out (PR 2), Stage C: the acceptance checks' reading of R2's answers, against a scripted
 * stand-in for the network (the SDK runs for real; no request leaves the process and no credential exists).
 */
type Reply = { status: number; body?: string; headers?: Record<string, string> };
const xml = (code: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>synthetic</Message></Error>`;
const err = (status: number, code: string): Reply => ({ status, body: xml(code) });

/** One network for every store: replies in call order, and every request recorded. */
function network(replies: Reply[]) {
  const requests: Array<{ method: string; host: string; path: string; query: Record<string, unknown> }> = [];
  const handler = {
    handle: async (request: { method: string; hostname: string; path: string; query?: Record<string, unknown> }) => {
      requests.push({ method: request.method, host: request.hostname, path: request.path, query: { ...(request.query ?? {}) } });
      const r = replies.shift() ?? { status: 500 };
      return { response: { statusCode: r.status, reason: "", headers: { "content-type": "application/xml", ...(r.headers ?? {}) }, body: Readable.from([Buffer.from(r.body ?? "")]) } };
    },
    updateHttpClientConfig() {},
    httpHandlerConfigs: () => ({}),
    destroy() {},
  };
  const store = (bucket: string, who: string) => r2Store({
    endpoint: `https://${"0".repeat(32)}.r2.cloudflarestorage.com`, bucket, accessKeyId: `${who}-key`, secretAccessKey: `${who}-secret`, sessionToken: null,
  }, { requestHandler: handler });
  return { requests, store };
}
const ID = "11111111-2222-3333-4444-555555555555";
const BODY = `omnitarget evidence acceptance ${ID}\n`;

/** R2 answering as a correctly provisioned bucket does. */
const GOOD: Reply[] = [
  { status: 200, headers: { etag: '"1"' } },
  err(412, "PreconditionFailed"),
  { status: 200, body: BODY, headers: { "content-length": String(Buffer.byteLength(BODY)) } },
  err(403, "AccessDenied"),
  err(403, "AccessDenied"),
  { status: 200, headers: { etag: '"2"' } },
  err(409, LOCK_CODE),
  err(409, LOCK_CODE),
  { status: 200, headers: { "content-length": "10" } },
  { status: 204 },
  { status: 404 },
  err(403, "AccessDenied"),
  err(403, "AccessDenied"),
  err(403, "AccessDenied"),
];

describe("evidence-acceptance", () => {
  it("passes on a correctly provisioned bucket, writing only scratch keys under acceptance/", async () => {
    const net = network([...GOOD]);
    const result = await evidenceAcceptance({
      write: net.store("omnitarget-policy-evidence", "write"), read: net.store("omnitarget-policy-evidence", "read"), others: [net.store("omnitarget-app-staging", "write")], id: ID,
    });
    expect(result.checks.filter((c) => c.ok === false)).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.checks.map((c) => [c.id, c.observed])).toEqual([
      ["write-create", "200 created"],
      ["write-create-again", "412"],
      ["read-get", "200 found"],
      ["read-create", "403 AccessDenied"],
      ["read-overwrite", "403 AccessDenied"],
      ["write-locked-create", "200 created"],
      ["write-locked-overwrite", `409 ${LOCK_CODE}`],
      ["write-locked-delete", `409 ${LOCK_CODE}; then 200 found`],
      ["write-unlocked-delete", "204 accepted; then 404"],
      ["write-bucket-config", "403 AccessDenied"],
      ["read-bucket-config", "403 AccessDenied"],
      ["write-other-bucket:omnitarget-app-staging", "403 AccessDenied"],
    ]);
    expect(result.checks.find((c) => c.id === "write-unlocked-delete")?.ok).toBeNull();
    // Every object request was a scratch key under acceptance/, never sample-reports/.
    const objectPaths = net.requests.filter((r) => !("cors" in r.query)).map((r) => r.path);
    expect(objectPaths.every((path) => path.startsWith("/acceptance/"))).toBe(true);
    expect(net.requests.filter((r) => "cors" in r.query).map((r) => r.method)).toEqual(["DELETE", "DELETE"]);
  });

  it("fails on a read credential that can write, a lock that does not hold, a configuration change accepted, or an application bucket it can read", async () => {
    const replies = [...GOOD];
    replies[3] = { status: 200, headers: { etag: '"3"' } }; // the read credential writes
    replies[6] = { status: 200, headers: { etag: '"4"' } }; // the overwrite is accepted: no lock
    replies[7] = { status: 204 }; // the locked object is deleted
    replies[8] = { status: 404 };
    replies[11] = { status: 204 }; // DeleteBucketCors accepted
    replies[13] = { status: 404 }; // the application bucket is readable
    const net = network(replies);
    const result = await evidenceAcceptance({
      write: net.store("omnitarget-policy-evidence", "write"), read: net.store("omnitarget-policy-evidence", "read"), others: [net.store("omnitarget-app-staging", "write")], id: ID,
    });
    expect(result.passed).toBe(false);
    expect(result.checks.filter((c) => c.ok === false).map((c) => c.id)).toEqual([
      "read-create", "write-locked-overwrite", "write-locked-delete", "write-bucket-config", "write-other-bucket:omnitarget-app-staging",
    ]);
  });

  it("refuses credentials that name different buckets", async () => {
    const net = network([]);
    await expect(evidenceAcceptance({ write: net.store("bucket-one", "write"), read: net.store("bucket-two", "read") })).rejects.toThrow(/same evidence bucket/);
  });
});

describe("evidence-probe", () => {
  it("passes only when every read and write of the other credential is refused with 403", async () => {
    const refused = network([err(403, "AccessDenied"), err(403, "AccessDenied"), err(403, "AccessDenied")]);
    expect((await evidenceProbe({ store: refused.store("omnitarget-policy-evidence", "app"), id: ID })).passed).toBe(true);
    const readable = network([{ status: 404 }, { status: 404 }, err(403, "AccessDenied")]);
    const result = await evidenceProbe({ store: readable.store("omnitarget-policy-evidence", "app"), id: ID });
    expect(result.passed).toBe(false);
    expect(result.checks.filter((c) => c.ok === false).map((c) => c.id)).toEqual(["probe-head", "probe-get"]);
  });
});
