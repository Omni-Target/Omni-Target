import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { afterAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { seal, type Recipient } from "./evidence-envelope";
import {
  archiveReport, closeRun, evidenceKey, EVIDENCE_ENV_NAMES, fetchReport, loadEvidenceEnv, localStore, LOCK_CODE, MAX_ATTEMPTS, r2Store, receiptSchema, RUN_FILES,
  type ArchiveResult, type Runtime,
} from "./evidence-store";
import { fakeKem, fakeR2, type FakeStep } from "./test-kit";

/**
 * Phase 6.5, task 6 close-out (PR 2): the private evidence archive's protocol, tests T1 to T33 of the corrected design
 * (section 3.4), against a fake R2 that checks the bucket lock before the write condition, commits late and answers 404
 * on cue, and against the local --store-dir stand-in. The envelope's key wrapping is the in-memory stand-in (the real
 * age path is tested in evidence-envelope.test.ts). No network, credential or real evidence: every report is synthetic.
 */
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const SCHEMA = "omnitarget.policy.sample-report.v3";
const fk = fakeKem();
const owner = fk.identity("rule-owner");
const p22 = fk.identity("p22-reviewer");
const outsider = fk.identity("outsider");
const RECIPIENTS: Recipient[] = [
  { person: "product owner", role: "rule_owner", recipient: owner.recipient },
  { person: "synthetic P22 reviewer", role: "p22_second_reviewer", recipient: p22.recipient },
];
const report = (marker: string, valid = true) => Buffer.from(canonicalJson({ schema: SCHEMA, marker, valid }), "utf8");
const REPORT = report("the report");
const OTHER = report("another report");
const KEY = evidenceKey(sha(REPORT));
/** Stands in for canonical form plus validateSampleReport. */
const validate = (plaintext: Buffer): string[] => {
  try {
    const text = plaintext.toString("utf8");
    const json = JSON.parse(text) as { valid?: unknown };
    if (canonicalJson(json) !== text) return ["not canonical JSON"];
    return json.valid === true ? [] : ["sample report: synthetic validation problem"];
  } catch {
    return ["not JSON"];
  }
};
const NOW = new Date("2027-01-10T00:00:00.000Z");
const sleeps: number[] = [];
const rt = (o: Partial<Runtime> = {}): Runtime => ({ kem: fk.kem, identityPath: owner.path, validate, sleep: async (ms) => void sleeps.push(ms), now: () => NOW, ...o });

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));
const runDir = () => {
  const dir = mkdtempSync(join(tmpdir(), "omnitarget-evidence-run-"));
  dirs.push(dir);
  return dir;
};

type Fake = ReturnType<typeof fakeR2>;
const scripted = (o: { locked?: boolean; put?: FakeStep[]; head?: FakeStep[]; get?: FakeStep[] } = {}): Fake => {
  const r2 = fakeR2({ locked: o.locked });
  r2.script.put.push(...(o.put ?? []));
  r2.script.head.push(...(o.head ?? []));
  r2.script.get.push(...(o.get ?? []));
  return r2;
};
const archive = (r2: Fake, o: { dir?: string; plaintext?: Buffer; rt?: Partial<Runtime>; read?: Fake } = {}) => {
  const dir = o.dir ?? runDir();
  return archiveReport({ dir, plaintext: o.plaintext ?? REPORT, contentSchema: SCHEMA, recipients: RECIPIENTS, write: r2.store, read: o.read?.store, rt: rt(o.rt) }).then((result) => ({ dir, result }));
};
/** Another writer's envelope of `plaintext` under KEY, with its own (or no) write ID, claiming `claims` as the report's hash. */
const otherObject = (plaintext: Buffer, writeId: string | null = "another-writer", claims = sha(REPORT)) => {
  const sealed = seal({ plaintext, contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem });
  return { body: sealed.bytes, metadata: { sha256: claims, "envelope-sha256": sealed.sha256, ...(writeId === null ? {} : { "write-id": writeId }) } };
};
const receiptOf = (dir: string) => receiptSchema.parse(JSON.parse(readFileSync(join(dir, RUN_FILES.receipt), "utf8")));
const has = (dir: string, name: string) => existsSync(join(dir, name));
const archived = (result: ArchiveResult) => {
  expect(result.status, JSON.stringify(result).slice(0, 400)).toBe("archived");
  return (result as Extract<ArchiveResult, { status: "archived" }>).receipt;
};
const failure = (result: ArchiveResult, status: string) => {
  expect(result.status, JSON.stringify(result).slice(0, 400)).toBe(status);
  return result as Extract<ArchiveResult, { problem: string; attempts: unknown }>;
};
/** Every write carried the same bytes and the same write ID (section 3.2, step 3). */
const oneWriteId = (r2: Fake) => {
  const puts = r2.puts().filter((c) => c.createOnly);
  expect(new Set(puts.map((c) => c.metadata?.["write-id"])).size).toBe(1);
  expect(new Set(puts.map((c) => sha(c.body as Buffer))).size).toBe(1);
  return puts[0]?.metadata?.["write-id"];
};

describe("the archive: a 200 is verified before anything is accepted (T1 to T4)", () => {
  it("T1: 200, then the download matches: receipt `created`, and the lock probe gets 409", async () => {
    const r2 = scripted();
    const { dir, result } = await archive(r2);
    const receipt = archived(result);
    expect(receipt).toMatchObject({ key: KEY, outcome: "created", content: { schema: SCHEMA, sha256: sha(REPORT), size: REPORT.length }, lock_probe: { result: "locked", code: LOCK_CODE } });
    expect(receipt.verified).toMatchObject({ with: "write", recipient: { role: "rule_owner", recipient: owner.recipient } });
    expect(receipt.attempts.map((a) => `${a.op} ${a.result}`)).toEqual(["put 200 created", "get 200 found", `probe 409 ${LOCK_CODE}`]);
    expect(receipt.object_write_id).toBe(receipt.write_id);
    // The probe wrote the stored object's exact bytes and metadata, unconditionally.
    const [write, probe] = r2.puts();
    expect(probe.createOnly).toBe(false);
    expect(probe.body?.equals(write.body as Buffer)).toBe(true);
    expect(probe.metadata).toEqual(write.metadata);
    // The receipt is the record; the journal is gone; the receipt and envelope are mode 0600.
    expect(receiptOf(dir)).toEqual(receipt);
    expect(has(dir, RUN_FILES.journal)).toBe(false);
    expect(statSync(join(dir, RUN_FILES.receipt)).mode & 0o777).toBe(0o600);
    expect(statSync(join(dir, RUN_FILES.envelope)).mode & 0o777).toBe(0o600);
    // What is stored is ciphertext: the report's text is not in it.
    expect(r2.objects.get(KEY)?.body.includes(Buffer.from("the report"))).toBe(false);
  });

  it("T2: 200, then the downloaded bytes differ: integrity alarm, no receipt, the journal and envelope kept", async () => {
    const r2 = scripted({ get: ["flip"] });
    const { dir, result } = await archive(r2);
    expect(failure(result, "integrity_alarm").problem).toMatch(/SHA-256|byte for byte/);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
    expect(has(dir, RUN_FILES.journal)).toBe(true);
    expect(has(dir, RUN_FILES.envelope)).toBe(true);
  });

  it("T3: 200, then a cut-off download (fewer bytes than Content-Length): alarm, no receipt", async () => {
    const r2 = scripted({ get: ["truncate"] });
    const { dir, result } = await archive(r2);
    expect(failure(result, "integrity_alarm").problem).toMatch(/Content-Length/);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
  });

  it("T4: 200, then the stored hash metadata differs: alarm", async () => {
    const wrongReport = await archive(scripted({ get: [{ meta: { sha256: "0".repeat(64) } }] }));
    expect(failure(wrongReport.result, "integrity_alarm").problem).toMatch(/sha256 metadata/);
    const wrongEnvelope = await archive(scripted({ get: [{ meta: { "envelope-sha256": "0".repeat(64) } }] }));
    expect(failure(wrongEnvelope.result, "integrity_alarm").problem).toMatch(/envelope-sha256 metadata/);
  });
});

describe("the archive: 412 and 409 are reconciled by write ID and by the decrypted report (T5 to T11)", () => {
  it("T5: 412, then our write ID found, then the download matches: `committed_by_earlier_attempt`", async () => {
    const r2 = scripted({ put: ["timeout+commit", "412"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("committed_by_earlier_attempt");
    expect(receipt.attempts.map((a) => a.result).slice(0, 3)).toEqual(["uncertain: TimeoutError", "412 PreconditionFailed", "200 found"]);
    oneWriteId(r2);
  });

  it("T6: 412, then another writer's ID on the same report: `archived_by_other_write`", async () => {
    const r2 = scripted({ put: ["412"] });
    r2.objects.set(KEY, otherObject(REPORT));
    const receipt = archived((await archive(r2)).result);
    expect(receipt).toMatchObject({ outcome: "archived_by_other_write", object_write_id: "another-writer" });
    // The receipt names the stored envelope (the other writer's), not ours.
    expect(receipt.envelope.sha256).toBe(sha(r2.objects.get(KEY)?.body as Buffer));
  });

  it("T7: 412, then another writer's ID on different bytes: alarm", async () => {
    const r2 = scripted({ put: ["412"] });
    r2.objects.set(KEY, otherObject(OTHER));
    expect(failure((await archive(r2)).result, "integrity_alarm").problem).toMatch(/another report/);
  });

  it("T8: 409, then our write ID found: receipt", async () => {
    const r2 = scripted({ put: ["timeout+commit"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("committed_by_earlier_attempt");
    expect(receipt.attempts.map((a) => a.result).slice(0, 3)).toEqual(["uncertain: TimeoutError", `409 ${LOCK_CODE}`, "200 found"]);
  });

  it("T9: 409, then another writer's ID on the same report: `archived_by_other_write`", async () => {
    const r2 = scripted();
    r2.objects.set(KEY, otherObject(REPORT));
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("archived_by_other_write");
    expect(receipt.attempts[0].result).toBe(`409 ${LOCK_CODE}`);
  });

  it("T10: 409, then another writer's ID on different bytes: alarm", async () => {
    const r2 = scripted();
    r2.objects.set(KEY, otherObject(OTHER));
    expect(failure((await archive(r2)).result, "integrity_alarm").problem).toMatch(/another report/);
  });

  it("T11: 409, then the metadata read returns 404, then a repeat write gets 200 and verifies: receipt with an anomaly", async () => {
    const r2 = scripted({ put: ["409"], head: ["404"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt).toMatchObject({ outcome: "created", anomalies: ["negative_read_after_conflict"] });
    oneWriteId(r2);
  });
});

describe("the archive: uncertain answers are retried with the same bytes and write ID, never read as failure (T12 to T21)", () => {
  it("T12: a timeout, then a repeat write gets 200: receipt after two attempts", async () => {
    const r2 = scripted({ put: ["timeout"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("created");
    expect(r2.puts().filter((c) => c.createOnly)).toHaveLength(2);
    oneWriteId(r2);
  });

  it("T13: a timeout while the original commits late; the repeat write gets 412 with our write ID: receipt", async () => {
    const r2 = scripted({ put: ["timeout+late", "412"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("committed_by_earlier_attempt");
    oneWriteId(r2);
  });

  it("T14: a timeout, then the repeat write gets 409 with our write ID: receipt", async () => {
    const r2 = scripted({ put: ["timeout+late"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt.outcome).toBe("committed_by_earlier_attempt");
    expect(receipt.attempts[1].result).toBe(`409 ${LOCK_CODE}`);
  });

  it("T15: a timeout, with every read 404 while the original is still pending: never concludes failure; repeats the write", async () => {
    const r2 = scripted({ put: ["timeout", "412", "412", "412", "412", "412"], head: Array<FakeStep>(MAX_ATTEMPTS).fill("404") });
    const { dir, result } = await archive(r2);
    const failed = failure(result, "unresolved");
    expect(failed.problem).toMatch(/rerun archive to resume with the same write ID/);
    expect(r2.puts()).toHaveLength(MAX_ATTEMPTS);
    oneWriteId(r2);
    expect((result as { anomalies: string[] }).anomalies.length).toBeGreaterThan(0);
    expect(has(dir, RUN_FILES.journal)).toBe(true);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
  });

  it("T16: a timeout, then 412, then the metadata read 404, then a repeat write gets 200: receipt with an anomaly", async () => {
    const r2 = scripted({ put: ["timeout", "412"], head: ["404"] });
    const receipt = archived((await archive(r2)).result);
    expect(receipt).toMatchObject({ outcome: "created", anomalies: ["negative_read_after_conflict"] });
    expect(r2.puts().filter((c) => c.createOnly)).toHaveLength(3);
    oneWriteId(r2);
  });

  it("T17: 500 and 503, then 200: receipt; the same write ID and bytes on every attempt", async () => {
    const r2 = scripted({ put: ["500", "503"] });
    archived((await archive(r2)).result);
    expect(r2.puts().filter((c) => c.createOnly)).toHaveLength(3);
    oneWriteId(r2);
  });

  it("T18: 429, then 200: the retry waits at least a second", async () => {
    sleeps.length = 0;
    const r2 = scripted({ put: ["429"] });
    archived((await archive(r2)).result);
    expect(sleeps).toHaveLength(1);
    expect(sleeps[0]).toBeGreaterThanOrEqual(1000);
  });

  it("backs off exponentially, from one second", async () => {
    sleeps.length = 0;
    await archive(scripted({ put: Array<FakeStep>(MAX_ATTEMPTS).fill("timeout") }));
    expect(sleeps).toEqual([1000, 2000, 4000, 8000, 16000]);
  });

  it("T19: 403 AccessDenied: definite failure, no retry, the journal kept", async () => {
    const r2 = scripted({ put: ["403"] });
    const { dir, result } = await archive(r2);
    expect(failure(result, "definite_failure").problem).toMatch(/403 AccessDenied/);
    expect(r2.puts()).toHaveLength(1);
    expect(has(dir, RUN_FILES.journal)).toBe(true);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
  });

  it("T20 and T21: timeouts until the attempts run out are unresolved (no receipt, close refused); a rerun resumes with the journal's write ID and bytes", async () => {
    const r2 = scripted({ put: Array<FakeStep>(MAX_ATTEMPTS).fill("timeout") });
    const { dir, result } = await archive(r2);
    expect(failure(result, "unresolved").problem).toMatch(/still unknown after 6 attempts/);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
    const journal = JSON.parse(readFileSync(join(dir, RUN_FILES.journal), "utf8")) as { write_id: string };
    expect(await closeRun({ dir, write: r2.store, rt: rt() })).toMatchObject({ status: "refused", problem: expect.stringMatching(/archive is in progress/) });
    // T21: the rerun.
    const rerun = await archive(r2, { dir });
    expect(archived(rerun.result).write_id).toBe(journal.write_id);
    expect(oneWriteId(r2)).toBe(journal.write_id);
  });
});

describe("the archive: local state is never trusted blindly (T22, T23)", () => {
  it("T22: a journal present but the report or the envelope changed: refused, nothing written", async () => {
    const r2 = scripted({ put: Array<FakeStep>(MAX_ATTEMPTS).fill("timeout") });
    const { dir } = await archive(r2);
    const before = r2.calls.length;
    const changed = await archive(r2, { dir, plaintext: report("the report, edited") });
    expect(changed.result).toMatchObject({ status: "refused", problem: expect.stringMatching(/report changed after its archive began/) });
    const envelope = readFileSync(join(dir, RUN_FILES.envelope));
    chmodSync(join(dir, RUN_FILES.envelope), 0o600);
    writeFileSync(join(dir, RUN_FILES.envelope), Buffer.concat([envelope, Buffer.from(" ")]));
    const tampered = await archive(r2, { dir });
    expect(tampered.result).toMatchObject({ status: "refused", problem: expect.stringMatching(/envelope file changed/) });
    expect(r2.calls.length).toBe(before);
  });

  it("T23: a receipt already present: verified only, never written again", async () => {
    const r2 = scripted();
    const { dir } = await archive(r2);
    const puts = r2.puts().length;
    const again = await archive(r2, { dir });
    expect(again.result.status).toBe("already_archived");
    expect(r2.puts()).toHaveLength(puts);
    // A changed stored object is caught on re-verification.
    r2.script.get.push("flip");
    expect((await archive(r2, { dir })).result.status).toBe("integrity_alarm");
  });

  it("refuses a report that does not validate, or is over 1 MiB, before writing anything (T31, upload)", async () => {
    const r2 = scripted();
    const invalid = await archive(r2, { plaintext: report("x", false) });
    expect(invalid.result).toMatchObject({ status: "refused", details: ["sample report: synthetic validation problem"] });
    const huge = await archive(r2, { plaintext: Buffer.alloc(1_048_577, 0x20) });
    expect(huge.result).toMatchObject({ status: "refused", problem: expect.stringMatching(/1 to 1048576/) });
    expect(r2.calls).toHaveLength(0);
    expect(readdirSync(invalid.dir)).toEqual([]);
  });
});

describe("the archive: verification and the lock (T25 to T29)", () => {
  it("T25: the download 404s after a confirmed write: object_missing", async () => {
    const { dir, result } = await archive(scripted({ get: ["404", "404"] }));
    expect(failure(result, "object_missing").problem).toMatch(/read-after-write/);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
  });

  it("T26: download timeouts until the attempts run out: unresolved", async () => {
    const { result } = await archive(scripted({ get: Array<FakeStep>(MAX_ATTEMPTS).fill("timeout") }));
    expect(failure(result, "unresolved").problem).toMatch(/could not be read in 6 attempts/);
  });

  it("T27: the lock probe gets 200: lock_missing, no receipt, files kept, close refused", async () => {
    const r2 = scripted({ locked: false });
    const { dir, result } = await archive(r2);
    expect(failure(result, "lock_missing").problem).toMatch(/no lock protects the key/);
    expect(has(dir, RUN_FILES.receipt)).toBe(false);
    expect(has(dir, RUN_FILES.journal)).toBe(true);
    expect(await closeRun({ dir, write: r2.store, rt: rt() })).toMatchObject({ status: "refused" });
    // The content is unchanged: the probe wrote identical bytes.
    expect(sha(r2.objects.get(KEY)?.body as Buffer)).toBe(sha(r2.puts()[0].body as Buffer));
  });

  it("a 409 with another code does not confirm the lock", async () => {
    const r2 = scripted();
    r2.store.put = ((put) => async (key, body, o) => (o.createOnly ? put(key, body, o) : { kind: "locked", code: "OperationAborted" }))(r2.store.put.bind(r2.store));
    expect(failure((await archive(r2)).result, "lock_unconfirmed").problem).toMatch(/OperationAborted/);
  });

  it("T28: two archives of the same report at once: one `created`, one `archived_by_other_write`", async () => {
    const r2 = scripted();
    const [a, b] = await Promise.all([archive(r2), archive(r2, { rt: { identityPath: p22.path } })]);
    expect([archived(a.result).outcome, archived(b.result).outcome].sort()).toEqual(["archived_by_other_write", "created"]);
    expect(r2.objects.size).toBe(1);
  });

  it("T29: an existing object with no write ID is another writer's: accepted only if it decrypts to the same report", async () => {
    const same = scripted();
    same.objects.set(KEY, otherObject(REPORT, null));
    expect(archived((await archive(same)).result)).toMatchObject({ outcome: "archived_by_other_write", object_write_id: null });
    const different = scripted();
    different.objects.set(KEY, otherObject(OTHER, null));
    expect((await archive(different)).result.status).toBe("integrity_alarm");
  });

  it("verifies with the read credential when one is given, and refuses an object the operator cannot decrypt", async () => {
    const r2 = scripted();
    const reader = { ...r2, store: { ...r2.store, label: r2.store.label } };
    const receipt = archived((await archive(r2, { read: reader })).result);
    expect(receipt.verified.with).toBe("read");
    // An operator who is not a recipient is refused before any request: they could not verify what is stored.
    const r2b = scripted();
    const notMine = await archive(r2b, { rt: { identityPath: outsider.path } });
    expect(notMine.result).toMatchObject({ status: "refused", problem: expect.stringMatching(/none of the report's recipients/) });
    expect(r2b.calls).toHaveLength(0);
    // An object stored by another writer, sealed to other recipients, cannot be verified by the operator: alarm.
    const foreign = scripted();
    const sealed = seal({ plaintext: REPORT, contentSchema: SCHEMA, recipients: [{ person: "someone else", role: "rule_owner", recipient: outsider.recipient }], kem: fk.kem });
    foreign.objects.set(KEY, { body: sealed.bytes, metadata: { sha256: sha(REPORT), "envelope-sha256": sealed.sha256 } });
    expect(failure((await archive(foreign)).result, "integrity_alarm").problem).toMatch(/none of the envelope's recipients/);
  });
});

describe("fetch: checked in memory, then written create-only (T30, T31)", () => {
  const stored = async () => {
    const r2 = scripted();
    archived((await archive(r2)).result);
    return r2;
  };
  const fetchTo = (r2: Fake, o: { sha256?: string; size?: number; key?: string; out?: string; rt?: Partial<Runtime> } = {}) => {
    const out = o.out ?? join(runDir(), "fetched.json");
    const sha256 = o.sha256 ?? sha(REPORT);
    return fetchReport({ store: r2.store, key: o.key ?? evidenceKey(sha256), sha256, size: o.size ?? REPORT.length, out, rt: rt(o.rt) }).then((result) => ({ out, result }));
  };

  it("writes the verified plaintext, mode 0600, for each recipient independently", async () => {
    const r2 = await stored();
    for (const who of [owner, p22]) {
      const { out, result } = await fetchTo(r2, { rt: { identityPath: who.path } });
      expect(result).toMatchObject({ status: "fetched" });
      expect(readFileSync(out).equals(REPORT)).toBe(true);
      expect(statSync(out).mode & 0o777).toBe(0o600);
    }
  });

  it("T30: a mismatch in bytes, hash, size, canonical form or validation writes no file", async () => {
    const r2 = await stored();
    const refused = async (o: Parameters<typeof fetchTo>[1], pattern: RegExp) => {
      const { out, result } = await fetchTo(r2, o);
      expect(JSON.stringify(result)).toMatch(pattern);
      expect(existsSync(out)).toBe(false);
    };
    r2.script.get.push("flip");
    await refused({}, /integrity_alarm/);
    await refused({ size: REPORT.length + 1 }, /another report|SHA-256 and size/);
    await refused({ sha256: "0".repeat(64) }, /absent|object_missing/);
    await refused({ key: evidenceKey("1".repeat(64)) }, /not the evidence key/);
    // Canonical form and validation, checked after decryption: a non-canonical report, and one that does not validate.
    for (const plaintext of [Buffer.from(`${REPORT.toString("utf8")} `), report("x", false)]) {
      const other = scripted();
      other.objects.set(evidenceKey(sha(plaintext)), otherObject(plaintext, "w", sha(plaintext)));
      const { out, result } = await fetchTo(other, { sha256: sha(plaintext), size: plaintext.length });
      expect(result).toMatchObject({ status: "integrity_alarm", problem: expect.stringMatching(/does not validate/) });
      expect(existsSync(out)).toBe(false);
    }
    // Create-only: an existing output file is never replaced.
    const out = join(runDir(), "exists.json");
    writeFileSync(out, "x");
    expect((await fetchTo(r2, { out })).result).toMatchObject({ status: "refused", problem: expect.stringMatching(/output file exists/) });
  });

  it("T31: a stored object over the size limit is refused on download", async () => {
    const r2 = scripted();
    r2.objects.set(KEY, { body: Buffer.alloc(2 * 1_048_576 + 1, 0x20), metadata: {} });
    expect((await fetchTo(r2)).result).toMatchObject({ status: "integrity_alarm", problem: expect.stringMatching(/over the 2097152-byte limit/) });
  });

  it("key loss: a recipient whose identity is lost cannot decrypt, and the other recipient still can", async () => {
    const lostOwner = fk.identity("rule-owner-lost-key");
    const r2 = scripted();
    const recipients: Recipient[] = [{ ...RECIPIENTS[0], recipient: lostOwner.recipient }, RECIPIENTS[1]];
    const dir = runDir();
    archived(await archiveReport({ dir, plaintext: REPORT, contentSchema: SCHEMA, recipients, write: r2.store, rt: rt({ identityPath: lostOwner.path }) }));
    fk.lose(lostOwner.path);
    expect((await fetchTo(r2, { rt: { identityPath: lostOwner.path } })).result).toMatchObject({ status: "refused", problem: expect.stringMatching(/age identity cannot be used/) });
    expect((await fetchTo(r2, { rt: { identityPath: p22.path } })).result.status).toBe("fetched");
    // Closing needs a recipient's identity too: the lost one is refused, nothing removed; the P22 reviewer's verifies.
    expect(await closeRun({ dir, write: r2.store, rt: rt({ identityPath: lostOwner.path }) })).toMatchObject({ status: "refused", problem: expect.stringMatching(/nothing is removed/) });
    expect(existsSync(join(dir, RUN_FILES.envelope))).toBe(true);
    expect((await closeRun({ dir, write: r2.store, rt: rt({ identityPath: p22.path }) })).status).toBe("closed");
  });
});

describe("close: nothing is removed without a receipt, a re-verified download and a confirmed lock (T32)", () => {
  const populated = async (r2: Fake) => {
    const dir = runDir();
    for (const name of ["sample.json", "review-rule_owner.json", "review-second_reviewer.json", "report-body.json", "README.txt"]) writeFileSync(join(dir, name), "{}", { mode: 0o600 });
    writeFileSync(join(dir, RUN_FILES.report), REPORT, { mode: 0o600 });
    writeFileSync(join(dir, RUN_FILES.summary), "{}", { mode: 0o600 });
    await archive(r2, { dir });
    return dir;
  };

  it("T32: a missing receipt, or a failed re-verification: refused, every file kept", async () => {
    const r2 = scripted();
    const empty = runDir();
    writeFileSync(join(empty, "sample.json"), "{}");
    expect(await closeRun({ dir: empty, write: r2.store, rt: rt() })).toMatchObject({ status: "refused", problem: expect.stringMatching(/no archive receipt/) });
    expect(readdirSync(empty)).toEqual(["sample.json"]);
    const dir = await populated(r2);
    const before = readdirSync(dir).sort();
    r2.script.get.push("flip");
    expect((await closeRun({ dir, write: r2.store, rt: rt() })).status).toBe("integrity_alarm");
    expect(readdirSync(dir).sort()).toEqual(before);
    // A local report that differs from the stored one is caught.
    chmodSync(join(dir, RUN_FILES.report), 0o600);
    writeFileSync(join(dir, RUN_FILES.report), OTHER);
    expect((await closeRun({ dir, write: r2.store, rt: rt() })).status).toBe("integrity_alarm");
    expect(readdirSync(dir).sort()).toEqual(before);
  });

  it("removes the run's local files after both checks pass, keeping the receipt and the public summary", async () => {
    const r2 = scripted();
    const dir = await populated(r2);
    const result = await closeRun({ dir, write: r2.store, rt: rt() });
    expect(result).toMatchObject({ status: "closed", kept: [RUN_FILES.receipt, RUN_FILES.closed, RUN_FILES.summary].sort() });
    expect((result as { removed: string[] }).removed).toEqual(expect.arrayContaining(["sample.json", RUN_FILES.report, RUN_FILES.envelope, "review-rule_owner.json", "README.txt"]));
    expect(r2.puts().at(-1)?.createOnly).toBe(false); // the probe ran again
    const closed = JSON.parse(readFileSync(join(dir, RUN_FILES.closed), "utf8")) as { lock_probe: unknown; key: string };
    expect(closed).toMatchObject({ key: KEY, lock_probe: { result: "locked", code: LOCK_CODE } });
  });

  it("refuses a receipt for another bucket, and a store whose lock is gone", async () => {
    const r2 = scripted();
    const dir = await populated(r2);
    const elsewhere = fakeR2({ bucket: "another-bucket" });
    expect(await closeRun({ dir, write: elsewhere.store, rt: rt() })).toMatchObject({ status: "refused", problem: expect.stringMatching(/another store or bucket/) });
    const unlocked = fakeR2({ locked: false });
    unlocked.objects.set(KEY, r2.objects.get(KEY) as { body: Buffer; metadata: Record<string, string> });
    expect((await closeRun({ dir, write: unlocked.store, rt: rt() })).status).toBe("lock_missing");
    expect(existsSync(join(dir, RUN_FILES.report))).toBe(true);
  });
});

describe("the local --store-dir stand-in (T33)", () => {
  it("T33: create-only; an existing file is reconciled like a 412; an overwrite is refused like a locked key", async () => {
    const storeDir = runDir();
    const store = localStore(storeDir);
    const first = runDir();
    const a = await archiveReport({ dir: first, plaintext: REPORT, contentSchema: SCHEMA, recipients: RECIPIENTS, write: store, rt: rt() });
    expect(archived(a)).toMatchObject({ store: { kind: "local" }, outcome: "created", verified: { with: "local" } });
    const b = await archiveReport({ dir: runDir(), plaintext: REPORT, contentSchema: SCHEMA, recipients: RECIPIENTS, write: store, rt: rt() });
    const receipt = archived(b);
    expect(receipt.outcome).toBe("archived_by_other_write");
    expect(receipt.attempts[0].result).toBe("412 PreconditionFailed");
    expect(await store.put(KEY, Buffer.from("x"), { createOnly: false, metadata: {} })).toEqual({ kind: "locked", code: LOCK_CODE });
    await expect(store.head("../outside")).rejects.toThrow(/not an object key/);
    expect((await closeRun({ dir: first, write: store, rt: rt() })).status).toBe("closed");
  });
});

describe("the R2 client: one request per attempt, and R2's answers classified (T24)", () => {
  const credential = { endpoint: `https://${"0".repeat(32)}.r2.cloudflarestorage.com`, bucket: "evidence-test", accessKeyId: "test-access-key", secretAccessKey: "test-secret-key", sessionToken: null };
  const xmlError = (code: string) => `<?xml version="1.0" encoding="UTF-8"?><Error><Code>${code}</Code><Message>synthetic</Message></Error>`;
  const handler = (responses: Array<{ status: number; body?: string; headers?: Record<string, string> }>) => {
    const requests: Array<{ method: string; path: string; headers: Record<string, string> }> = [];
    return {
      requests,
      handle: async (request: { method: string; path: string; headers: Record<string, string> }) => {
        requests.push({ method: request.method, path: request.path, headers: { ...request.headers } });
        const r = responses.shift() ?? { status: 500 };
        return { response: { statusCode: r.status, reason: "", headers: { "content-type": "application/xml", ...(r.headers ?? {}) }, body: Readable.from([Buffer.from(r.body ?? "")]) } };
      },
      updateHttpClientConfig() {},
      httpHandlerConfigs: () => ({}),
      destroy() {},
    };
  };

  it("T24: the SDK makes one attempt, so an uncertain answer is one request, and the protocol does the retrying", async () => {
    const h = handler([{ status: 503, body: xmlError("ServiceUnavailable") }]);
    const store = r2Store(credential, { requestHandler: h });
    expect(await store.client.config.maxAttempts()).toBe(1);
    expect(await store.put(KEY, REPORT, { createOnly: true, metadata: { sha256: sha(REPORT) } })).toMatchObject({ kind: "uncertain" });
    expect(h.requests).toHaveLength(1);
    expect(h.requests[0]).toMatchObject({ method: "PUT", headers: expect.objectContaining({ "if-none-match": "*" }) });
  });

  it("classifies 200, 412, 409, 429, 403 and 404 as the protocol needs, and sends no condition on the lock probe", async () => {
    const h = handler([
      { status: 200, headers: { etag: '"abc"' } },
      { status: 412, body: xmlError("PreconditionFailed") },
      { status: 409, body: xmlError(LOCK_CODE) },
      { status: 429, body: xmlError("TooManyRequests") },
      { status: 403, body: xmlError("AccessDenied") },
      { status: 404 },
      { status: 200, headers: { "x-amz-meta-write-id": "w1", "content-length": "0" } },
    ]);
    const store = r2Store(credential, { requestHandler: h });
    const put = (createOnly = true) => store.put(KEY, REPORT, { createOnly, metadata: {} });
    expect(await put()).toEqual({ kind: "created", etag: '"abc"' });
    expect(await put()).toEqual({ kind: "exists" });
    expect(await put(false)).toEqual({ kind: "locked", code: LOCK_CODE });
    expect(h.requests[2].headers["if-none-match"]).toBeUndefined();
    expect(await put()).toEqual({ kind: "throttled" });
    expect(await put()).toEqual({ kind: "rejected", status: 403, code: "AccessDenied" });
    expect(await store.head(KEY)).toEqual({ kind: "absent" });
    expect(await store.head(KEY)).toMatchObject({ kind: "found", metadata: { "write-id": "w1" } });
    expect(h.requests).toHaveLength(7);
  });
});

describe("the evidence credential: only from its own file, never the process environment (D3)", () => {
  const repo = runDir();
  const outside = runDir();
  const envFile = (text: string, o: { dir?: string; mode?: number } = {}) => {
    const path = join(o.dir ?? outside, `evidence-${Math.random().toString(16).slice(2)}.env`);
    writeFileSync(path, text, { mode: o.mode ?? 0o600 });
    chmodSync(path, o.mode ?? 0o600);
    return path;
  };
  const GOOD = [
    `POLICY_EVIDENCE_R2_ENDPOINT=https://${"a".repeat(32)}.r2.cloudflarestorage.com`, "POLICY_EVIDENCE_R2_BUCKET=omnitarget-policy-evidence",
    "POLICY_EVIDENCE_R2_ACCESS_KEY_ID=synthetic-id", "POLICY_EVIDENCE_R2_SECRET_ACCESS_KEY=synthetic-secret-value",
  ].join("\n");
  const load = (path: string, processEnv: Record<string, string> = {}) => loadEvidenceEnv(path, { repoRoot: repo, processEnv });

  it("reads the four names from a 0600 file outside the repository", () => {
    expect(load(envFile(`# evidence write credential\n${GOOD}\n`))).toEqual({
      endpoint: `https://${"a".repeat(32)}.r2.cloudflarestorage.com`, bucket: "omnitarget-policy-evidence",
      accessKeyId: "synthetic-id", secretAccessKey: "synthetic-secret-value", sessionToken: null,
    });
    expect(load(envFile(`${GOOD}\nPOLICY_EVIDENCE_R2_SESSION_TOKEN=synthetic-session`)).sessionToken).toBe("synthetic-session");
  });

  it("refuses the process environment, a file inside the repository or readable by others, any other name, and a non-R2 endpoint, without echoing a value", () => {
    const refused = (fn: () => unknown, pattern: RegExp) => {
      let message = "";
      try {
        fn();
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).toMatch(pattern);
      expect(message).not.toMatch(/synthetic-secret-value/);
    };
    refused(() => load(envFile(GOOD), { POLICY_EVIDENCE_R2_SECRET_ACCESS_KEY: "synthetic-secret-value" }), /set in the process environment/);
    mkdirSync(join(repo, "config"), { recursive: true });
    refused(() => load(envFile(GOOD, { dir: join(repo, "config") })), /inside the repository/);
    refused(() => load(envFile(GOOD, { mode: 0o644 })), /can be read by others/);
    refused(() => load(envFile(`${GOOD}\nR2_SECRET_ACCESS_KEY=synthetic-secret-value`)), /may hold only/);
    refused(() => load(envFile(`${GOOD}\nPOLICY_EVIDENCE_R2_BUCKET=again`)), /twice/);
    refused(() => load(envFile(GOOD.replace(/POLICY_EVIDENCE_R2_BUCKET=.*\n/, ""))), /lacks POLICY_EVIDENCE_R2_BUCKET/);
    refused(() => load(envFile(GOOD.replace(/ENDPOINT=.*/, "ENDPOINT=https://example.com"))), /not an R2 account endpoint/);
    refused(() => load(envFile(GOOD.replace(/ENDPOINT=https/, "ENDPOINT=http"))), /not an R2 account endpoint/);
    refused(() => load(join(outside, "missing.env")), /does not exist/);
    expect(EVIDENCE_ENV_NAMES).toHaveLength(4);
  });
});
