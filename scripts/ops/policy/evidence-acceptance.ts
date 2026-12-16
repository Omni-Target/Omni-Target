/**
 * Phase 6.5, task 6 close-out (PR 2), Stage C: the live acceptance of the private evidence bucket, run by the owner
 * with the evidence credentials (sample.ts evidence-acceptance and evidence-probe), never by an agent and never in CI.
 * It writes only scratch objects under acceptance/ (never sample-reports/), and prints what each check observed, so
 * the owner can record the outcomes (scripts/ops/runbooks/policy-evidence.md).
 *
 * The bucket must have, besides the sample-reports/ rule, a short lock rule on acceptance/locked/ (one day) and none
 * on acceptance/unlocked/. The checks:
 *   - a repeated create-only write to an existing unlocked key: 412;
 *   - an overwrite of a locked key: 409 ObjectLockedByBucketPolicy, and its deletion refused;
 *   - every write with the read credential: 403;
 *   - a bucket-configuration change with either credential: 403 (DeleteBucketCors, harmless on a bucket with no CORS);
 *   - the write credential on each of the application's other buckets: 403, never 404 (a 404 means it can read them);
 *   - whether the write credential can delete an unlocked object: recorded, not judged (Cloudflare's documentation is
 *     silent; the lock is the control either way);
 *   - evidence-probe: another credential (the application's, the backups', the brief archive's) on the evidence
 *     bucket: every read and write 403.
 */
import { randomUUID } from "node:crypto";
import { DeleteBucketCorsCommand, DeleteObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { LOCK_CODE, type GetOutcome, type HeadOutcome, type ObjectStore, type PutOutcome } from "./evidence-store";

export type R2Store = ObjectStore & { client: S3Client };

export interface AcceptanceCheck {
  id: string;
  what: string;
  expected: string;
  observed: string;
  /** true or false against the expectation; null when the outcome is only recorded. */
  ok: boolean | null;
}

const statusOf = (error: unknown): number | null => (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode ?? null;
const codeOf = (error: unknown): string => String((error as { Code?: unknown })?.Code ?? (error as Error)?.name ?? "Error").slice(0, 100);

const putText = (r: PutOutcome) => (r.kind === "rejected" ? `${r.status ?? "no status"} ${r.code}` : r.kind === "locked" ? `409 ${r.code}` : r.kind === "exists" ? "412" : r.kind === "created" ? "200 created" : r.kind);
const readText = (r: HeadOutcome | GetOutcome) => (r.kind === "rejected" ? `${r.status ?? "no status"} ${r.code}` : r.kind === "absent" ? "404" : r.kind === "found" ? "200 found" : r.kind);
const refused = (r: PutOutcome | HeadOutcome | GetOutcome) => r.kind === "rejected" && r.status === 403;

/** A raw call the object store does not offer (deletion, bucket configuration): its HTTP outcome, as text. */
async function raw(client: S3Client, command: DeleteObjectCommand | DeleteBucketCorsCommand): Promise<{ status: number | null; text: string }> {
  try {
    const out = await client.send(command as never) as { $metadata?: { httpStatusCode?: number } };
    const status = out.$metadata?.httpStatusCode ?? 200;
    return { status, text: `${status} accepted` };
  } catch (error) {
    const status = statusOf(error);
    return { status, text: `${status ?? "no status"} ${codeOf(error)}` };
  }
}

/** The write and read credentials' acceptance on the evidence bucket, and the write credential's on other buckets. */
export async function evidenceAcceptance(p: { write: R2Store; read: R2Store; others?: readonly R2Store[]; id?: string }): Promise<{ passed: boolean; checks: AcceptanceCheck[] }> {
  if (p.write.label.kind !== "r2" || p.read.label.kind !== "r2" || p.write.label.bucket !== p.read.label.bucket) throw new Error("the write and read credentials must name the same evidence bucket");
  const bucket = p.write.label.bucket;
  const id = p.id ?? randomUUID();
  const unlocked = `acceptance/unlocked/${id}.txt`;
  const locked = `acceptance/locked/${id}.txt`;
  const body = Buffer.from(`omnitarget evidence acceptance ${id}\n`, "utf8");
  const checks: AcceptanceCheck[] = [];
  const check = (c: AcceptanceCheck) => checks.push(c);

  const first = await p.write.put(unlocked, body, { createOnly: true, metadata: { acceptance: id } });
  check({ id: "write-create", what: "write credential, create-only write of a new unlocked key", expected: "200 created", observed: putText(first), ok: first.kind === "created" });
  const again = await p.write.put(unlocked, body, { createOnly: true, metadata: { acceptance: id } });
  check({ id: "write-create-again", what: "write credential, create-only write of the same existing unlocked key", expected: "412", observed: putText(again), ok: again.kind === "exists" });
  const fetched = await p.read.get(unlocked, 4096);
  check({
    id: "read-get", what: "read credential, download of the unlocked key", expected: "200 found, the bytes written", observed: readText(fetched),
    ok: fetched.kind === "found" && fetched.body.equals(body),
  });
  const readCreate = await p.read.put(`acceptance/unlocked/${id}-read.txt`, body, { createOnly: true, metadata: {} });
  check({ id: "read-create", what: "read credential, create-only write of a new key", expected: "403", observed: putText(readCreate), ok: refused(readCreate) });
  const readOverwrite = await p.read.put(unlocked, body, { createOnly: false, metadata: {} });
  check({ id: "read-overwrite", what: "read credential, overwrite of the unlocked key", expected: "403", observed: putText(readOverwrite), ok: refused(readOverwrite) });

  const lockedFirst = await p.write.put(locked, body, { createOnly: true, metadata: { acceptance: id } });
  check({ id: "write-locked-create", what: "write credential, create-only write of a key under acceptance/locked/", expected: "200 created", observed: putText(lockedFirst), ok: lockedFirst.kind === "created" });
  const overwrite = await p.write.put(locked, body, { createOnly: false, metadata: { acceptance: id } });
  check({ id: "write-locked-overwrite", what: "write credential, overwrite of the locked key", expected: `409 ${LOCK_CODE}`, observed: putText(overwrite), ok: overwrite.kind === "locked" && overwrite.code === LOCK_CODE });
  const deleteLocked = await raw(p.write.client, new DeleteObjectCommand({ Bucket: bucket, Key: locked }));
  const stillThere = await p.read.head(locked);
  check({
    id: "write-locked-delete", what: "write credential, deletion of the locked key", expected: "refused, and the object still there",
    observed: `${deleteLocked.text}; then ${readText(stillThere)}`, ok: (deleteLocked.status === null || deleteLocked.status >= 400) && stillThere.kind === "found",
  });
  const deleteUnlocked = await raw(p.write.client, new DeleteObjectCommand({ Bucket: bucket, Key: unlocked }));
  const afterDelete = await p.read.head(unlocked);
  check({
    id: "write-unlocked-delete", what: "write credential, deletion of the unlocked scratch key (recorded: can Object Read & Write delete?)", expected: "recorded only",
    observed: `${deleteUnlocked.text}; then ${readText(afterDelete)}`, ok: null,
  });

  for (const [who, store] of [["write", p.write], ["read", p.read]] as const) {
    const cors = await raw(store.client, new DeleteBucketCorsCommand({ Bucket: bucket }));
    check({ id: `${who}-bucket-config`, what: `${who} credential, a bucket-configuration change (DeleteBucketCors)`, expected: "403", observed: cors.text, ok: cors.status === 403 });
  }
  for (const other of p.others ?? []) {
    if (other.label.kind !== "r2") continue;
    const probe = await other.head(`acceptance/${id}-probe.txt`);
    check({ id: `write-other-bucket:${other.label.bucket}`, what: `write credential on the application bucket ${other.label.bucket}`, expected: "403 (a 404 means it can read the bucket)", observed: readText(probe), ok: refused(probe) });
  }
  return { passed: checks.every((c) => c.ok !== false), checks };
}

/** Another credential (the application's, the backups', the brief archive's) on the evidence bucket: every read and write refused. */
export async function evidenceProbe(p: { store: R2Store; id?: string }): Promise<{ passed: boolean; checks: AcceptanceCheck[] }> {
  const id = p.id ?? randomUUID();
  const bucket = p.store.label.kind === "r2" ? p.store.label.bucket : "local";
  const head = await p.store.head(`acceptance/${id}-probe.txt`);
  const get = await p.store.get(`acceptance/${id}-probe.txt`, 4096);
  const put = await p.store.put(`acceptance/unlocked/${id}-probe.txt`, Buffer.from("probe\n"), { createOnly: true, metadata: {} });
  const checks: AcceptanceCheck[] = [
    { id: "probe-head", what: `the probed credential, metadata read in ${bucket}`, expected: "403", observed: readText(head), ok: refused(head) },
    { id: "probe-get", what: `the probed credential, download in ${bucket}`, expected: "403", observed: readText(get), ok: refused(get) },
    { id: "probe-put", what: `the probed credential, create-only write in ${bucket}`, expected: "403", observed: putText(put), ok: refused(put) },
  ];
  return { passed: checks.every((c) => c.ok !== false), checks };
}
