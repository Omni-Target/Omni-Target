/**
 * Phase 6.5, task 6 close-out (PR 2; owner decisions D2 and D3): the private evidence archive for the staging-sample
 * report. The report is encrypted on the operator's machine (evidence-envelope.ts) and stored once, under a key derived
 * from its canonical plaintext SHA-256, in a private Cloudflare R2 bucket whose lock keeps every object for the approved
 * two years. Nothing here is reachable from the application: scripts/ops is imported by no application source.
 *
 * The protocol (the corrected PR 2 design, section 3), run by the rule owner (sample.ts archive, fetch, close):
 *   1. preflight: the canonical report validates in full and is at most 1 MiB; a receipt already present is only
 *      re-verified, never written again;
 *   2. a write journal: before the first request, the sealed envelope and a fresh write ID are written create-only
 *      (mode 0600, flushed), so a crash or rerun resends exactly the same encrypted bytes with the same write ID;
 *   3. a create-only conditional write (If-None-Match: *), SDK retries off, an explicit request timeout, at most six
 *      attempts at least a second apart with exponential backoff; 200 is verified, 412 and 409 are reconciled, 429 and
 *      every uncertain answer (5xx, reset, timeout, no response) is retried with the same bytes and write ID, and a 403 or
 *      other 4xx is a definite failure;
 *   4. reconciliation after 412 or 409: the object's metadata; our write ID means our write committed; another writer's
 *      object is accepted only if it decrypts to exactly our report; a 404 settles nothing (the write is repeated and the
 *      anomaly recorded); an uncertain read is retried;
 *   5. verification: the object is downloaded (with the read credential when one is given), its length checked against
 *      Content-Length, its bytes, hash and metadata against what was written, then decrypted with the operator's own age
 *      identity and checked against the canonical plaintext SHA-256 and size, its canonical form and the full report
 *      validation; a 404 here contradicts read-after-write consistency and raises object_missing;
 *   6. the lock probe: an unconditional write of the stored object's exact bytes and metadata must be refused with 409
 *      ObjectLockedByBucketPolicy; a 200 means no lock protects the key (the content is unchanged, the bytes being
 *      identical) and no receipt is written;
 *   7. the receipt, create-only, mode 0600, flushed; the journal is removed only after it.
 * Failing closed: integrity_alarm (wrong bytes, hash, size, metadata or plaintext under the key), object_missing,
 * lock_missing or lock_unconfirmed write no receipt and keep every local file; unresolved keeps the journal so a rerun
 * resumes with the same write ID; definite_failure wrote nothing.
 *
 * Credentials (D3). Only the file named by --write-env, --read-env or --probe-env, outside the repository, mode 0600,
 * owned by the operator, holding only the POLICY_EVIDENCE_R2_* names; never the process environment (a
 * POLICY_EVIDENCE_ variable set there is refused, so nothing falls back to it). No value is printed. The application, Vercel, Trigger.dev, CI and agents hold
 * none of these credentials. --store-dir is a local test stand-in with the same create-only and lock behaviour; its
 * receipts say so, and an authority record accepts only an R2 archive.
 */
import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, statSync, unlinkSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Readable } from "node:stream";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { z } from "zod";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { ENVELOPE_SCHEMA, heldRecipients, MAX_ENVELOPE_BYTES, MAX_PLAINTEXT_BYTES, open, RECIPIENT_ROLES, seal, type Kem, type Recipient } from "./evidence-envelope";

export class EvidenceRefused extends Error {}

const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");
const SHA = /^[0-9a-f]{64}$/;

/** The evidence key of a report: derived from its canonical plaintext SHA-256, so one report has one object. */
export const evidenceKey = (plaintextSha256: string) => `sample-reports/${plaintextSha256}.envelope.json`;
export const EVIDENCE_KEY = /^sample-reports\/([0-9a-f]{64})\.envelope\.json$/;
/** The error code R2 gives when a bucket lock refuses an overwrite (documented code 10069). */
export const LOCK_CODE = "ObjectLockedByBucketPolicy";
export const MAX_ATTEMPTS = 6;
export const RECEIPT_SCHEMA = "omnitarget.policy.evidence-archive-receipt.v1";
export const JOURNAL_SCHEMA = "omnitarget.policy.evidence-archive-journal.v1";
export const CLOSED_SCHEMA = "omnitarget.policy.evidence-run-closed.v1";
/** The run folder's files this module reads and writes (sample.ts writes the rest). */
export const RUN_FILES = Object.freeze({
  report: "sample-report.json",
  envelope: "sample-report.envelope.json",
  journal: "archive-pending.json",
  receipt: "archive-receipt.json",
  summary: "sample-summary.json",
  closed: "closed.json",
});
/** What close keeps: the receipt and the public summary, and its own record. Everything else in the run folder is removed. */
const KEPT_AT_CLOSE: readonly string[] = [RUN_FILES.receipt, RUN_FILES.summary, RUN_FILES.closed];

// ---------------------------------------------------------------------------------------------- local files

/** Writes a new file only (never replaces one), mode 0600, and flushes it and its directory to disk. */
export function writeCreateOnly(path: string, data: Buffer | string): void {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  const fd = openSync(path, "wx", 0o600);
  try {
    let offset = 0;
    while (offset < bytes.length) offset += writeSync(fd, bytes, offset);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  try {
    const dir = openSync(dirname(path), "r");
    try {
      fsyncSync(dir);
    } finally {
      closeSync(dir);
    }
  } catch {
    // A directory that cannot be flushed (some filesystems): the file itself is.
  }
}

/**
 * A secret-bearing file the operator names (an evidence env file, an age identity): it must exist, be a regular file
 * outside the repository (symbolic links resolved), be readable by its owner only, and belong to the operator.
 */
export function operatorFile(path: string, repoRoot: string, what: string): string {
  const full = resolve(path);
  if (!existsSync(full)) throw new EvidenceRefused(`${what} does not exist`);
  const real = realpathSync(full);
  const rel = relative(realpathSync(repoRoot), real);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) throw new EvidenceRefused(`${what} is inside the repository: keep it outside, in a file only you can read`);
  const st = statSync(real);
  if (!st.isFile()) throw new EvidenceRefused(`${what} is not a regular file`);
  if ((st.mode & 0o077) !== 0) throw new EvidenceRefused(`${what} can be read by others (mode ${(st.mode & 0o777).toString(8)}): chmod 600 it`);
  if (typeof process.getuid === "function" && st.uid !== process.getuid()) throw new EvidenceRefused(`${what} is not owned by you`);
  return real;
}

// -------------------------------------------------------------------------------------------------- credentials

export const EVIDENCE_ENV_NAMES = Object.freeze([
  "POLICY_EVIDENCE_R2_ENDPOINT", "POLICY_EVIDENCE_R2_BUCKET", "POLICY_EVIDENCE_R2_ACCESS_KEY_ID", "POLICY_EVIDENCE_R2_SECRET_ACCESS_KEY",
] as const);
/** Present only for a temporary (prefix-scoped) credential. */
export const EVIDENCE_SESSION_TOKEN = "POLICY_EVIDENCE_R2_SESSION_TOKEN";
const R2_ENDPOINT = /^https:\/\/[0-9a-f]{32}\.(?:eu\.|fedramp\.)?r2\.cloudflarestorage\.com$/;
export const BUCKET_NAME = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export interface EvidenceCredential {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken: string | null;
}

/**
 * The evidence credential in the file --evidence-env names, and nowhere else. Refused: any POLICY_EVIDENCE_ variable in
 * the process environment; a file inside the repository, readable by others or not the operator's; a line that is not
 * NAME=value; any name but the POLICY_EVIDENCE_R2_* five; a name twice or missing; an endpoint other than an R2 account
 * endpoint over HTTPS; a malformed bucket name. Values are never echoed, even in a refusal.
 */
export function loadEvidenceEnv(path: string, o: { repoRoot: string; processEnv?: Readonly<Record<string, string | undefined>> }): EvidenceCredential {
  const env = o.processEnv ?? process.env;
  const inProcess = Object.keys(env).filter((name) => name.startsWith("POLICY_EVIDENCE_")).sort();
  if (inProcess.length > 0) throw new EvidenceRefused(`evidence credential names are set in the process environment (${inProcess.join(", ")}): unset them; the credential is read only from its own env file (--write-env, --read-env or --probe-env)`);
  const real = operatorFile(path, o.repoRoot, "the evidence env file");
  const allowed: readonly string[] = [...EVIDENCE_ENV_NAMES, EVIDENCE_SESSION_TOKEN];
  const values = new Map<string, string>();
  readFileSync(real, "utf8").split("\n").forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith("#")) return;
    const eq = line.indexOf("=");
    if (eq <= 0) throw new EvidenceRefused(`the evidence env file's line ${index + 1} is not NAME=value`);
    const name = line.slice(0, eq).trim().replace(/^export\s+/, "");
    let value = line.slice(eq + 1).trim();
    if (value.length >= 2 && ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))) value = value.slice(1, -1);
    if (!allowed.includes(name)) throw new EvidenceRefused(`the evidence env file names ${name.slice(0, 64)}: it may hold only ${allowed.join(", ")}`);
    if (values.has(name)) throw new EvidenceRefused(`the evidence env file gives ${name} twice`);
    if (!value) throw new EvidenceRefused(`the evidence env file gives ${name} no value`);
    values.set(name, value);
  });
  const missing = EVIDENCE_ENV_NAMES.filter((name) => !values.has(name));
  if (missing.length > 0) throw new EvidenceRefused(`the evidence env file lacks ${missing.join(", ")}`);
  const endpoint = values.get("POLICY_EVIDENCE_R2_ENDPOINT") as string;
  if (!R2_ENDPOINT.test(endpoint.replace(/\/$/, ""))) throw new EvidenceRefused("POLICY_EVIDENCE_R2_ENDPOINT is not an R2 account endpoint (https://<account id>.r2.cloudflarestorage.com)");
  const bucket = values.get("POLICY_EVIDENCE_R2_BUCKET") as string;
  if (!BUCKET_NAME.test(bucket)) throw new EvidenceRefused("POLICY_EVIDENCE_R2_BUCKET is not a bucket name");
  return {
    endpoint: endpoint.replace(/\/$/, ""), bucket,
    accessKeyId: values.get("POLICY_EVIDENCE_R2_ACCESS_KEY_ID") as string, secretAccessKey: values.get("POLICY_EVIDENCE_R2_SECRET_ACCESS_KEY") as string,
    sessionToken: values.get(EVIDENCE_SESSION_TOKEN) ?? null,
  };
}

// ------------------------------------------------------------------------------------------------------- stores

export type PutOutcome =
  | { kind: "created"; etag: string | null }
  | { kind: "exists" }
  | { kind: "locked"; code: string }
  | { kind: "throttled" }
  | { kind: "uncertain"; detail: string }
  | { kind: "rejected"; status: number | null; code: string };
export type HeadOutcome =
  | { kind: "found"; metadata: Record<string, string>; size: number | null; etag: string | null }
  | { kind: "absent" }
  | { kind: "uncertain"; detail: string }
  | { kind: "rejected"; status: number | null; code: string };
export type GetOutcome =
  | { kind: "found"; body: Buffer; contentLength: number | null; metadata: Record<string, string>; etag: string | null }
  | { kind: "absent" }
  | { kind: "too_large"; size: number }
  | { kind: "uncertain"; detail: string }
  | { kind: "rejected"; status: number | null; code: string };

export type StoreLabel = { kind: "r2"; bucket: string } | { kind: "local" };

/** The three object operations the archive uses. One call is one request: nothing retries underneath. */
export interface ObjectStore {
  readonly label: StoreLabel;
  put(key: string, body: Buffer, o: { createOnly: boolean; metadata: Record<string, string> }): Promise<PutOutcome>;
  head(key: string): Promise<HeadOutcome>;
  get(key: string, maxBytes: number): Promise<GetOutcome>;
}

const statusOf = (error: unknown): number | null => (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode ?? null;
const codeOf = (error: unknown): string => String((error as { Code?: unknown })?.Code ?? (error as Error)?.name ?? "Error").slice(0, 100);
/** No status, a 408 or a 5xx: the request may or may not have taken effect. */
const uncertain = (status: number | null) => status === null || status === 408 || status >= 500;

/**
 * The R2 store: an S3 client with the SDK's retries off (maxAttempts 1) and explicit timeouts, so every attempt is one
 * request and every retry is the protocol's own. `requestHandler` stands in for the network in tests only.
 */
export function r2Store(credential: EvidenceCredential, o: { requestTimeoutMs?: number; requestHandler?: unknown } = {}): ObjectStore & { client: S3Client } {
  const client = new S3Client({
    region: "auto",
    endpoint: credential.endpoint,
    credentials: { accessKeyId: credential.accessKeyId, secretAccessKey: credential.secretAccessKey, ...(credential.sessionToken ? { sessionToken: credential.sessionToken } : {}) },
    maxAttempts: 1,
    requestHandler: (o.requestHandler ?? { requestTimeout: o.requestTimeoutMs ?? 30_000, connectionTimeout: 10_000 }) as never,
  });
  const Bucket = credential.bucket;
  return {
    client,
    label: { kind: "r2", bucket: Bucket },
    async put(key, body, { createOnly, metadata }) {
      try {
        const out = await client.send(new PutObjectCommand({
          Bucket, Key: key, Body: body, ContentLength: body.length, ContentType: "application/json", Metadata: metadata, ...(createOnly ? { IfNoneMatch: "*" } : {}),
        }));
        return { kind: "created", etag: out.ETag ?? null };
      } catch (error) {
        const status = statusOf(error);
        if (status === 412) return { kind: "exists" };
        if (status === 409) return { kind: "locked", code: codeOf(error) };
        if (status === 429) return { kind: "throttled" };
        if (uncertain(status)) return { kind: "uncertain", detail: status === null ? codeOf(error) : `HTTP ${status}` };
        return { kind: "rejected", status, code: codeOf(error) };
      }
    },
    async head(key) {
      try {
        const out = await client.send(new HeadObjectCommand({ Bucket, Key: key }));
        return { kind: "found", metadata: { ...(out.Metadata ?? {}) }, size: out.ContentLength ?? null, etag: out.ETag ?? null };
      } catch (error) {
        const status = statusOf(error);
        if (status === 404) return { kind: "absent" };
        if (uncertain(status) || status === 429) return { kind: "uncertain", detail: status === null ? codeOf(error) : `HTTP ${status}` };
        return { kind: "rejected", status, code: codeOf(error) };
      }
    },
    async get(key, maxBytes) {
      try {
        const out = await client.send(new GetObjectCommand({ Bucket, Key: key }));
        const length = out.ContentLength ?? null;
        const stream = out.Body as Readable | undefined;
        if (length !== null && length > maxBytes) {
          stream?.destroy?.();
          return { kind: "too_large", size: length };
        }
        const chunks: Buffer[] = [];
        let total = 0;
        for await (const chunk of stream ?? []) {
          const part = Buffer.from(chunk as Uint8Array);
          total += part.length;
          if (total > maxBytes) {
            stream?.destroy?.();
            return { kind: "too_large", size: total };
          }
          chunks.push(part);
        }
        return { kind: "found", body: Buffer.concat(chunks), contentLength: length, metadata: { ...(out.Metadata ?? {}) }, etag: out.ETag ?? null };
      } catch (error) {
        const status = statusOf(error);
        if (status === 404) return { kind: "absent" };
        if (uncertain(status) || status === 429) return { kind: "uncertain", detail: status === null ? codeOf(error) : `HTTP ${status}` };
        return { kind: "rejected", status, code: codeOf(error) };
      }
    },
  };
}

const LOCAL_KEY = /^[a-z0-9-]{1,64}(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,200})+$/;

/**
 * The local test stand-in for R2 (--store-dir): objects are files under the folder, written create-only, so an existing
 * key answers a create-only write as R2 answers 412, and any overwrite as a locked R2 key answers it (409
 * ObjectLockedByBucketPolicy). Metadata sits beside each object. Its receipts are labelled local.
 */
export function localStore(dir: string): ObjectStore {
  const pathOf = (key: string) => {
    if (!LOCAL_KEY.test(key) || key.split("/").some((part) => part === "." || part === "..")) throw new EvidenceRefused(`not an object key: ${key.slice(0, 80)}`);
    return join(dir, ...key.split("/"));
  };
  const metaOf = (path: string) => `${path}.meta.json`;
  return {
    label: { kind: "local" },
    async put(key, body, { createOnly, metadata }) {
      const path = pathOf(key);
      if (existsSync(path)) return createOnly ? { kind: "exists" } : { kind: "locked", code: LOCK_CODE };
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
      try {
        writeCreateOnly(path, body);
      } catch (error) {
        if ((error as { code?: unknown }).code === "EEXIST") return createOnly ? { kind: "exists" } : { kind: "locked", code: LOCK_CODE };
        throw error;
      }
      writeCreateOnly(metaOf(path), JSON.stringify(metadata));
      return { kind: "created", etag: `"${createHash("md5").update(body).digest("hex")}"` };
    },
    async head(key) {
      const path = pathOf(key);
      if (!existsSync(path)) return { kind: "absent" };
      return { kind: "found", metadata: existsSync(metaOf(path)) ? JSON.parse(readFileSync(metaOf(path), "utf8")) : {}, size: statSync(path).size, etag: null };
    },
    async get(key, maxBytes) {
      const path = pathOf(key);
      if (!existsSync(path)) return { kind: "absent" };
      const size = statSync(path).size;
      if (size > maxBytes) return { kind: "too_large", size };
      const body = readFileSync(path);
      return { kind: "found", body, contentLength: body.length, metadata: existsSync(metaOf(path)) ? JSON.parse(readFileSync(metaOf(path), "utf8")) : {}, etag: null };
    },
  };
}

// ------------------------------------------------------------------------------------------------ the records

export interface Attempt {
  at: string;
  op: "put" | "head" | "get" | "probe";
  result: string;
}

const instant = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
const sha = z.string().regex(SHA);
const label = z.union([z.strictObject({ kind: z.literal("r2"), bucket: z.string().regex(BUCKET_NAME) }), z.strictObject({ kind: z.literal("local") })]);

const journalSchema = z.strictObject({
  schema: z.literal(JOURNAL_SCHEMA),
  key: z.string().regex(EVIDENCE_KEY),
  write_id: z.string().uuid(),
  content: z.strictObject({ sha256: sha, size: z.number().int().positive() }),
  envelope: z.strictObject({ sha256: sha, size: z.number().int().positive() }),
  created_at: instant,
});
type Journal = z.infer<typeof journalSchema>;

export const receiptSchema = z.strictObject({
  schema: z.literal(RECEIPT_SCHEMA),
  store: label,
  key: z.string().regex(EVIDENCE_KEY),
  content: z.strictObject({ schema: z.string(), sha256: sha, size: z.number().int().positive() }),
  envelope: z.strictObject({ schema: z.literal(ENVELOPE_SCHEMA), sha256: sha, size: z.number().int().positive() }),
  etag: z.string().nullable(),
  write_id: z.string().uuid(),
  object_write_id: z.string().nullable(),
  outcome: z.enum(["created", "committed_by_earlier_attempt", "archived_by_other_write"]),
  attempts: z.array(z.strictObject({ at: instant, op: z.enum(["put", "head", "get", "probe"]), result: z.string() })),
  anomalies: z.array(z.string()),
  lock_probe: z.strictObject({ result: z.literal("locked"), code: z.literal(LOCK_CODE) }),
  verified: z.strictObject({
    at: instant, with: z.enum(["read", "write", "local"]),
    recipient: z.strictObject({ person: z.string(), role: z.enum(RECIPIENT_ROLES), recipient: z.string() }),
  }),
});
export type Receipt = z.infer<typeof receiptSchema>;

// --------------------------------------------------------------------------------------------- the protocol

export interface Runtime {
  kem: Kem;
  /** The operator's own age identity file: decryption proves they, a recipient, can read what was stored. */
  identityPath: string;
  /** The operator's own public recipient, stated when the identity is a plugin (hardware) identity age-keygen cannot read. */
  recipient?: string;
  /** The decrypted report's full check: canonical form and the report validation. Problems, or none. */
  validate: (plaintext: Buffer) => string[];
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
  maxAttempts?: number;
}

export type Failure = "integrity_alarm" | "object_missing" | "lock_missing" | "lock_unconfirmed" | "unresolved" | "definite_failure";

export interface Failed {
  status: Failure;
  problem: string;
  /** Validation problems of the decrypted report: written by the command to a local 0600 file, never printed. */
  details?: string[];
}

class Session {
  readonly attempts: Attempt[] = [];
  readonly anomalies: string[] = [];
  readonly max: number;
  constructor(private readonly rt: Runtime) {
    this.max = rt.maxAttempts ?? MAX_ATTEMPTS;
  }
  now = () => (this.rt.now ?? (() => new Date()))();
  log(op: Attempt["op"], result: string) {
    this.attempts.push({ at: this.now().toISOString(), op, result });
  }
  /** Before retry n (1, 2, ...): at least one second, doubling. */
  async pause(n: number) {
    await (this.rt.sleep ?? ((ms: number) => new Promise((done) => setTimeout(done, ms))))(Math.max(1000, 1000 * 2 ** (n - 1)));
  }
}

const describe = (r: PutOutcome | HeadOutcome | GetOutcome): string => {
  switch (r.kind) {
    case "created": return "200 created";
    case "found": return "200 found";
    case "exists": return "412 PreconditionFailed";
    case "locked": return `409 ${r.code}`;
    case "throttled": return "429 throttled";
    case "absent": return "404 absent";
    case "too_large": return `too large (${r.size} bytes)`;
    case "uncertain": return `uncertain: ${r.detail}`;
    case "rejected": return `${r.status ?? "-"} ${r.code}`;
  }
};

type Found = Extract<GetOutcome, { kind: "found" }>;

/** Downloads the object: retried while uncertain; a second 404 is object_missing. */
async function download(store: ObjectStore, key: string, s: Session): Promise<{ ok: true; found: Found } | ({ ok: false } & Failed)> {
  let absent = 0;
  for (let i = 0; i < s.max; i++) {
    if (i > 0) await s.pause(i);
    const r = await store.get(key, MAX_ENVELOPE_BYTES);
    s.log("get", describe(r));
    if (r.kind === "found") return { ok: true, found: r };
    if (r.kind === "too_large") return { ok: false, status: "integrity_alarm", problem: `the stored object is ${r.size} bytes, over the ${MAX_ENVELOPE_BYTES}-byte limit: refused` };
    if (r.kind === "rejected") return { ok: false, status: "definite_failure", problem: `the download was refused (${describe(r)})` };
    if (r.kind === "absent" && ++absent >= 2) return { ok: false, status: "object_missing", problem: "the object is missing after it was confirmed: read-after-write consistency is contradicted; tell the owner" };
  }
  return { ok: false, status: "unresolved", problem: `the object could not be read in ${s.max} attempts` };
}

export interface Expected {
  sha256: string;
  size: number;
  /** The exact plaintext, when the caller holds it (archive, close before deletion). */
  plaintext?: Buffer;
  /** What the stored envelope must be: its exact bytes (our own write), or its SHA-256 and size (a receipt). */
  envelope?: { bytes?: Buffer; sha256?: string; size?: number };
  /** The write ID the stored object must carry. */
  writeId?: string;
}

type Checked = { ok: true; plaintext: Buffer; recipient: Receipt["verified"]["recipient"] } | ({ ok: false } & Failed);

/** Every check on a downloaded object, decryption included; nothing is trusted for having been uploaded. */
export function checkStored(found: Found, expected: Expected, rt: Runtime): Checked {
  const alarm = (problem: string, details?: string[]): Checked => ({ ok: false, status: "integrity_alarm", problem, ...(details ? { details } : {}) });
  const bytes = found.body;
  if (found.contentLength !== null && found.contentLength !== bytes.length) return alarm(`the download is ${bytes.length} bytes but Content-Length is ${found.contentLength}: cut off or altered`);
  const env = expected.envelope;
  if (env?.size !== undefined && bytes.length !== env.size) return alarm(`the stored object is ${bytes.length} bytes, not ${env.size}`);
  if (env?.sha256 !== undefined && sha256(bytes) !== env.sha256) return alarm("the stored object's SHA-256 is not the expected envelope's");
  if (env?.bytes !== undefined && !bytes.equals(env.bytes)) return alarm("the stored object is not, byte for byte, the envelope written");
  if (found.metadata.sha256 !== expected.sha256) return alarm("the stored object's sha256 metadata is not the report's");
  if (found.metadata["envelope-sha256"] !== sha256(bytes)) return alarm("the stored object's envelope-sha256 metadata does not match its bytes");
  if (expected.writeId !== undefined && found.metadata["write-id"] !== expected.writeId) return alarm("the stored object does not carry the write ID expected");
  const opened = open({ bytes, identityPath: rt.identityPath, kem: rt.kem, recipient: rt.recipient });
  if (!opened.ok) return alarm(`the stored envelope cannot be verified with this identity: ${opened.problem}`);
  if (opened.envelope.content.sha256 !== expected.sha256 || opened.envelope.content.size !== expected.size) return alarm("the stored envelope holds another report");
  if (opened.plaintext.length !== expected.size || sha256(opened.plaintext) !== expected.sha256) return alarm("the decrypted report is not the canonical plaintext SHA-256 and size expected");
  if (expected.plaintext !== undefined && !opened.plaintext.equals(expected.plaintext)) return alarm("the decrypted report is not, byte for byte, the local report");
  const problems = rt.validate(opened.plaintext);
  if (problems.length > 0) return alarm(`the decrypted report does not validate (${problems.length} problem(s))`, problems);
  return { ok: true, plaintext: opened.plaintext, recipient: opened.recipient };
}

/**
 * The operator's identity, checked before any request: its age recipients, derived from the identity file (a missing
 * file, or a hardware key not present, refuses here rather than after a write). With `sealTo`, it must be one of them.
 */
function identityProblem(rt: Runtime, sealTo?: readonly Recipient[]): string | null {
  let held: string[];
  try {
    held = heldRecipients(rt.kem, rt.identityPath, rt.recipient);
  } catch (error) {
    return `the age identity cannot be used: ${(error as Error).message}`;
  }
  if (held.length === 0) return "the age identity holds no key";
  if (sealTo && !sealTo.some((r) => held.includes(r.recipient))) return "the age identity is none of the report's recipients: the operator could not verify what is stored";
  return null;
}

/** The lock probe: the stored object's exact bytes and metadata, written unconditionally, must be refused by the lock. */
async function probeLock(store: ObjectStore, key: string, found: Found, s: Session): Promise<{ ok: true } | ({ ok: false } & Failed)> {
  for (let i = 0; i < s.max; i++) {
    if (i > 0) await s.pause(i);
    const r = await store.put(key, found.body, { createOnly: false, metadata: found.metadata });
    s.log("probe", describe(r));
    if (r.kind === "locked") return r.code === LOCK_CODE ? { ok: true } : { ok: false, status: "lock_unconfirmed", problem: `the overwrite was refused with ${r.code}, not ${LOCK_CODE}: the lock is not confirmed` };
    if (r.kind === "created") return { ok: false, status: "lock_missing", problem: "an overwrite of the identical bytes succeeded: no lock protects the key (its content is unchanged); tell the owner" };
    if (r.kind === "exists" || r.kind === "rejected") return { ok: false, status: "lock_unconfirmed", problem: `the overwrite was answered ${describe(r)}: the lock is not confirmed` };
  }
  return { ok: false, status: "unresolved", problem: `the lock probe had no answer in ${s.max} attempts` };
}

const verifiedWith = (store: ObjectStore, read: boolean): Receipt["verified"]["with"] => (store.label.kind === "local" ? "local" : read ? "read" : "write");

export type ArchiveResult =
  | { status: "archived"; receipt: Receipt }
  | { status: "already_archived"; receipt: Receipt; attempts: Attempt[] }
  | { status: "refused"; problem: string; details?: string[] }
  | ({ attempts: Attempt[]; anomalies: string[]; write_id: string | null } & Failed);

/**
 * Archives the run's canonical report (section 3.2). `plaintext` is the exact bytes of the run's sample-report.json,
 * `write` the write credential's store, `read` (optional) the read credential's, used for verification.
 */
export async function archiveReport(p: {
  dir: string; plaintext: Buffer; contentSchema: string; recipients: readonly Recipient[]; write: ObjectStore; read?: ObjectStore; rt: Runtime; newWriteId?: () => string;
}): Promise<ArchiveResult> {
  const { dir, plaintext, rt } = p;
  const s = new Session(rt);
  const paths = { envelope: join(dir, RUN_FILES.envelope), journal: join(dir, RUN_FILES.journal), receipt: join(dir, RUN_FILES.receipt) };
  // 1. Preflight.
  if (plaintext.length === 0 || plaintext.length > MAX_PLAINTEXT_BYTES) return { status: "refused", problem: `the report is ${plaintext.length} bytes; the archive takes 1 to ${MAX_PLAINTEXT_BYTES}` };
  const preflight = rt.validate(plaintext);
  if (preflight.length > 0) return { status: "refused", problem: `the report does not validate (${preflight.length} problem(s)); nothing was written`, details: preflight };
  const identity = identityProblem(rt, p.recipients);
  if (identity) return { status: "refused", problem: `${identity}; nothing was written` };
  const contentSha = sha256(plaintext);
  const key = evidenceKey(contentSha);
  const verifier = p.read ?? p.write;
  if (existsSync(paths.receipt)) {
    const parsed = receiptSchema.safeParse(JSON.parse(readFileSync(paths.receipt, "utf8")));
    if (!parsed.success) return { status: "refused", problem: "the run's archive receipt does not parse" };
    const receipt = parsed.data;
    if (receipt.key !== key || receipt.content.sha256 !== contentSha || receipt.content.size !== plaintext.length) return { status: "refused", problem: "the run's archive receipt is for another report" };
    const dl = await download(verifier, key, s);
    if (!dl.ok) return { ...dl, attempts: s.attempts, anomalies: s.anomalies, write_id: receipt.write_id };
    const checked = checkStored(dl.found, { sha256: contentSha, size: plaintext.length, plaintext, envelope: { sha256: receipt.envelope.sha256, size: receipt.envelope.size } }, rt);
    if (!checked.ok) return { ...checked, attempts: s.attempts, anomalies: s.anomalies, write_id: receipt.write_id };
    return { status: "already_archived", receipt, attempts: s.attempts };
  }

  // 2. The write journal: the same envelope bytes and write ID for every attempt and every rerun.
  let journal: Journal;
  let envelope: Buffer;
  if (existsSync(paths.journal)) {
    const parsed = journalSchema.safeParse(JSON.parse(readFileSync(paths.journal, "utf8")));
    if (!parsed.success) return { status: "refused", problem: "the archive journal does not parse: tell the owner before anything is removed" };
    journal = parsed.data;
    if (journal.content.sha256 !== contentSha || journal.content.size !== plaintext.length || journal.key !== key) {
      return { status: "refused", problem: "the report changed after its archive began: the journal names other bytes; nothing was written" };
    }
    if (!existsSync(paths.envelope)) return { status: "refused", problem: "the journal's envelope file is missing: tell the owner" };
    envelope = readFileSync(paths.envelope);
    if (sha256(envelope) !== journal.envelope.sha256 || envelope.length !== journal.envelope.size) return { status: "refused", problem: "the envelope file changed after its archive began; nothing was written" };
  } else {
    // An envelope with no journal was never sent (the journal precedes every request): it is replaced.
    if (existsSync(paths.envelope)) unlinkSync(paths.envelope);
    const sealed = seal({ plaintext, contentSchema: p.contentSchema, recipients: p.recipients, kem: rt.kem });
    writeCreateOnly(paths.envelope, sealed.bytes);
    envelope = sealed.bytes;
    journal = {
      schema: JOURNAL_SCHEMA, key, write_id: (p.newWriteId ?? randomUUID)(), content: { sha256: contentSha, size: plaintext.length },
      envelope: { sha256: sealed.sha256, size: sealed.size }, created_at: s.now().toISOString(),
    };
    writeCreateOnly(paths.journal, canonicalJson(journal));
  }
  const failed = (f: Failed): ArchiveResult => ({ ...f, attempts: s.attempts, anomalies: s.anomalies, write_id: journal.write_id });

  // 3 and 4. The conditional write, and reconciliation after a 412 or 409.
  const metadata = { sha256: contentSha, "envelope-sha256": journal.envelope.sha256, "write-id": journal.write_id };
  let writes = 0;
  let heads = 0;
  let outcome: Receipt["outcome"] | null = null;
  while (outcome === null) {
    if (writes >= s.max) return failed({ status: "unresolved", problem: `the write's outcome is still unknown after ${writes} attempts: rerun archive to resume with the same write ID; the journal is kept` });
    if (writes > 0) await s.pause(writes);
    writes += 1;
    const w = await p.write.put(key, envelope, { createOnly: true, metadata });
    s.log("put", describe(w));
    if (w.kind === "created") outcome = "created";
    else if (w.kind === "rejected") return failed({ status: "definite_failure", problem: `the write was refused (${describe(w)}); nothing was written; the journal is kept` });
    else if (w.kind === "exists" || w.kind === "locked") {
      for (;;) {
        if (heads >= s.max) return failed({ status: "unresolved", problem: `the object's metadata could not be read in ${heads} attempts: rerun archive to resume; the journal is kept` });
        if (heads > 0) await s.pause(heads);
        heads += 1;
        const h = await p.write.head(key);
        s.log("head", describe(h));
        if (h.kind === "found") {
          outcome = h.metadata["write-id"] === journal.write_id ? "committed_by_earlier_attempt" : "archived_by_other_write";
          break;
        }
        if (h.kind === "absent") {
          // Neither failure nor success: an earlier write may still commit. The same conditional write is repeated.
          s.anomalies.push("negative_read_after_conflict");
          break;
        }
        if (h.kind === "rejected") return failed({ status: "definite_failure", problem: `the metadata read was refused (${describe(h)}); the journal is kept` });
      }
    }
  }

  // 5. Verification: download, decrypt, compare, validate.
  const dl = await download(verifier, key, s);
  if (!dl.ok) return failed(dl);
  const ours = dl.found.metadata["write-id"] === journal.write_id;
  if (outcome !== "archived_by_other_write" && !ours) return failed({ status: "integrity_alarm", problem: "the stored object does not carry this archive's write ID: another object is under the key" });
  if (outcome === "archived_by_other_write" && ours) outcome = "committed_by_earlier_attempt";
  const checked = checkStored(dl.found, {
    sha256: contentSha, size: plaintext.length, plaintext,
    ...(ours ? { envelope: { bytes: envelope, sha256: journal.envelope.sha256, size: journal.envelope.size }, writeId: journal.write_id } : {}),
  }, rt);
  if (!checked.ok) return failed(checked);

  // 6. The lock probe.
  const probe = await probeLock(p.write, key, dl.found, s);
  if (!probe.ok) return failed(probe);

  // 7. The receipt, then the journal's removal.
  const receipt: Receipt = {
    schema: RECEIPT_SCHEMA, store: p.write.label, key,
    content: { schema: p.contentSchema, sha256: contentSha, size: plaintext.length },
    envelope: { schema: ENVELOPE_SCHEMA, sha256: sha256(dl.found.body), size: dl.found.body.length },
    etag: dl.found.etag, write_id: journal.write_id, object_write_id: dl.found.metadata["write-id"] ?? null, outcome,
    attempts: s.attempts, anomalies: s.anomalies, lock_probe: { result: "locked", code: LOCK_CODE },
    verified: { at: s.now().toISOString(), with: verifiedWith(verifier, p.read !== undefined), recipient: checked.recipient },
  };
  receiptSchema.parse(receipt);
  writeCreateOnly(paths.receipt, canonicalJson(receipt));
  unlinkSync(paths.journal);
  return { status: "archived", receipt };
}

export type FetchResult =
  | { status: "fetched"; out: string; envelope: { sha256: string; size: number }; recipient: Receipt["verified"]["recipient"]; attempts: Attempt[] }
  | { status: "refused"; problem: string }
  | ({ attempts: Attempt[] } & Failed);

/**
 * Downloads, decrypts and checks a stored report (its plaintext SHA-256 and size, canonical form and validation), all in
 * memory, and only then writes the plaintext to `out`, create-only, mode 0600.
 */
export async function fetchReport(p: { store: ObjectStore; key: string; sha256: string; size: number; out: string; rt: Runtime }): Promise<FetchResult> {
  const s = new Session(p.rt);
  if (!SHA.test(p.sha256) || p.key !== evidenceKey(p.sha256)) return { status: "refused", problem: "the key is not the evidence key of that SHA-256" };
  if (!Number.isInteger(p.size) || p.size <= 0 || p.size > MAX_PLAINTEXT_BYTES) return { status: "refused", problem: `the size is not 1 to ${MAX_PLAINTEXT_BYTES} bytes` };
  if (existsSync(p.out)) return { status: "refused", problem: "the output file exists: fetch writes a new file only" };
  const identity = identityProblem(p.rt);
  if (identity) return { status: "refused", problem: identity };
  const dl = await download(p.store, p.key, s);
  if (!dl.ok) return { ...dl, attempts: s.attempts };
  const checked = checkStored(dl.found, { sha256: p.sha256, size: p.size }, p.rt);
  if (!checked.ok) return { ...checked, attempts: s.attempts };
  writeCreateOnly(p.out, checked.plaintext);
  return { status: "fetched", out: p.out, envelope: { sha256: sha256(dl.found.body), size: dl.found.body.length }, recipient: checked.recipient, attempts: s.attempts };
}

export type CloseResult =
  | { status: "closed"; removed: string[]; kept: string[]; attempts: Attempt[] }
  | { status: "refused"; problem: string }
  | ({ attempts: Attempt[] } & Failed);

/**
 * Closes a run: refused without a valid receipt, or while an archive is in progress; then the stored report is
 * downloaded, decrypted and verified again (against the receipt, and against the local report while it exists), and the
 * lock probed again with the write credential. Only when both pass are the run's local files removed: everything but the
 * receipt and the public summary.
 */
export async function closeRun(p: { dir: string; write: ObjectStore; read?: ObjectStore; rt: Runtime }): Promise<CloseResult> {
  const s = new Session(p.rt);
  const receiptPath = join(p.dir, RUN_FILES.receipt);
  if (existsSync(join(p.dir, RUN_FILES.journal))) return { status: "refused", problem: "an archive is in progress (archive-pending.json): finish it first" };
  if (!existsSync(receiptPath)) return { status: "refused", problem: "no archive receipt: the run is not archived and verified, so nothing is removed" };
  const parsed = receiptSchema.safeParse(JSON.parse(readFileSync(receiptPath, "utf8")));
  if (!parsed.success) return { status: "refused", problem: "the archive receipt does not parse: nothing is removed" };
  const receipt = parsed.data;
  if (receipt.store.kind !== p.write.label.kind || (receipt.store.kind === "r2" && p.write.label.kind === "r2" && receipt.store.bucket !== p.write.label.bucket)) {
    return { status: "refused", problem: "the receipt is for another store or bucket" };
  }
  const identity = identityProblem(p.rt);
  if (identity) return { status: "refused", problem: `${identity}; nothing is removed` };
  const reportPath = join(p.dir, RUN_FILES.report);
  const local = existsSync(reportPath) ? readFileSync(reportPath) : undefined;
  const dl = await download(p.read ?? p.write, receipt.key, s);
  if (!dl.ok) return { ...dl, attempts: s.attempts };
  const checked = checkStored(dl.found, {
    sha256: receipt.content.sha256, size: receipt.content.size, ...(local ? { plaintext: local } : {}), envelope: { sha256: receipt.envelope.sha256, size: receipt.envelope.size },
  }, p.rt);
  if (!checked.ok) return { ...checked, attempts: s.attempts };
  const probe = await probeLock(p.write, receipt.key, dl.found, s);
  if (!probe.ok) return { ...probe, attempts: s.attempts };
  const removed: string[] = [];
  for (const name of readdirSync(p.dir).sort()) {
    const path = join(p.dir, name);
    if (KEPT_AT_CLOSE.includes(name) || !statSync(path).isFile()) continue;
    unlinkSync(path);
    removed.push(name);
  }
  if (!existsSync(join(p.dir, RUN_FILES.closed))) {
    writeCreateOnly(join(p.dir, RUN_FILES.closed), canonicalJson({
      schema: CLOSED_SCHEMA, closed_at: s.now().toISOString(), store: receipt.store, key: receipt.key, content: receipt.content, envelope: receipt.envelope,
      verified_by: checked.recipient, lock_probe: { result: "locked", code: LOCK_CODE }, removed,
    }));
  }
  return { status: "closed", removed, kept: readdirSync(p.dir).sort(), attempts: s.attempts };
}
