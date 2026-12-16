import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import {
  AGE_RECIPIENT, ageKem, ENVELOPE_SCHEMA, envelopeSchema, heldRecipients, MAX_ENVELOPE_BYTES, MAX_PLAINTEXT_BYTES, open, parseRecipients, recipientProblems,
  RECIPIENTS_PATH, RECIPIENTS_SCHEMA, seal, type Envelope, type Kem, type Recipient,
} from "./evidence-envelope";
import { fakeKem } from "./test-kit";

/**
 * Phase 6.5, task 6 close-out (PR 2; D3): the evidence envelope. Encryption and decryption, each recipient decrypting
 * independently, a non-recipient refused, key loss and recovery with a spare key, every integrity failure (header,
 * ciphertext, tag, wrapped key, form), a fresh key and IV per envelope, the key zeroed after use, and the reviewed
 * recipients file. The key wrapping is the in-memory stand-in, then age itself where it is installed (it is not in CI).
 */
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest("hex");
const SCHEMA = "omnitarget.policy.sample-report.v2";
const PLAINTEXT = Buffer.from(canonicalJson({ schema: SCHEMA, secret_marker: "private sample content", valid: true }), "utf8");
const fk = fakeKem();
const owner = fk.identity("rule-owner", 2);
const p22 = fk.identity("p22-reviewer");
const outsider = fk.identity("outsider");
const RECIPIENTS: Recipient[] = [
  { person: "product owner", role: "rule_owner", recipient: owner.recipients[0] },
  { person: "product owner", role: "rule_owner", recipient: owner.recipients[1] },
  { person: "synthetic P22 reviewer", role: "p22_second_reviewer", recipient: p22.recipient },
];
const sealed = () => seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem });
const parse = (bytes: Buffer) => JSON.parse(bytes.toString("utf8")) as Envelope;
const bytesOf = (e: unknown) => Buffer.from(canonicalJson(e), "utf8");
const opened = (bytes: Buffer, identityPath = owner.path, kem: Kem = fk.kem) => open({ bytes, identityPath, kem });
const refused = (bytes: Buffer, kind: string, pattern: RegExp, identityPath = owner.path, kem: Kem = fk.kem) => {
  const r = opened(bytes, identityPath, kem);
  expect(r.ok).toBe(false);
  expect(r).toMatchObject({ kind, problem: expect.stringMatching(pattern) });
};
const flipBase64 = (s: string, at = Math.floor(s.length / 2)) => {
  const bytes = Buffer.from(s, "base64");
  bytes[Math.min(at, bytes.length - 1)] ^= 0x01;
  return bytes.toString("base64");
};

describe("seal and open", () => {
  it("seals canonical JSON that parses, holds no plaintext, and states the content's schema, SHA-256 and size", () => {
    const s = sealed();
    const e = parse(s.bytes);
    expect(envelopeSchema.parse(e)).toEqual(e);
    expect(canonicalJson(e)).toBe(s.bytes.toString("utf8"));
    expect(s).toMatchObject({ sha256: sha(s.bytes), size: s.bytes.length });
    expect(e).toMatchObject({ schema: ENVELOPE_SCHEMA, content: { schema: SCHEMA, sha256: sha(PLAINTEXT), size: PLAINTEXT.length }, cipher: { alg: "A256GCM" } });
    expect(e.recipients.map((r) => [r.person, r.role, r.recipient])).toEqual(RECIPIENTS.map((r) => [r.person, r.role, r.recipient]));
    expect(s.bytes.includes(Buffer.from("private sample content"))).toBe(false);
    expect(Buffer.from(e.ciphertext, "base64").includes(Buffer.from("private sample content"))).toBe(false);
  });

  it("each recipient decrypts independently, with their own identity", () => {
    const s = sealed();
    for (const [who, role] of [[owner, "rule_owner"], [p22, "p22_second_reviewer"]] as const) {
      const r = opened(s.bytes, who.path);
      expect(r.ok && r.plaintext.equals(PLAINTEXT)).toBe(true);
      expect(r.ok && r.recipient.role).toBe(role);
    }
  });

  it("refuses an identity that is no recipient, and one that is lost (no key, no decryption)", () => {
    const s = sealed();
    refused(s.bytes, "not_a_recipient", /none of the envelope's recipients/, outsider.path);
    const lost = fk.identity("lost");
    const s2 = seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients: [{ person: "a", role: "rule_owner", recipient: lost.recipient }], kem: fk.kem });
    fk.lose(lost.path);
    refused(s2.bytes, "identity", /could not be derived/, lost.path);
  });

  it("recovery: a spare key of the same person decrypts after the first is lost", () => {
    const person = fk.identity("rule-owner-primary");
    const spare = fk.identity("rule-owner-spare");
    const recipients: Recipient[] = [
      { person: "product owner", role: "rule_owner", recipient: person.recipient },
      { person: "product owner", role: "rule_owner", recipient: spare.recipient },
    ];
    const s = seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients, kem: fk.kem });
    fk.lose(person.path);
    const r = opened(s.bytes, spare.path);
    expect(r.ok && r.plaintext.equals(PLAINTEXT)).toBe(true);
    expect(r.ok && r.recipient.recipient).toBe(spare.recipient);
  });

  it("a stated recipient (a plugin identity) must still unwrap its own key: stating another's recipient fails", () => {
    const s = sealed();
    const mine = open({ bytes: s.bytes, identityPath: p22.path, kem: fk.kem, recipient: p22.recipient });
    expect(mine.ok).toBe(true);
    const claimed = open({ bytes: s.bytes, identityPath: outsider.path, kem: fk.kem, recipient: p22.recipient });
    expect(claimed).toMatchObject({ ok: false, kind: "integrity", problem: expect.stringMatching(/could not unwrap/) });
    expect(() => heldRecipients(fk.kem, outsider.path, "ssh-ed25519 AAAA")).toThrow(/not an age recipient/);
    expect(open({ bytes: s.bytes, identityPath: outsider.path, kem: fk.kem, recipient: "age1nope" })).toMatchObject({ ok: false, kind: "identity" });
  });

  it("uses a fresh data key and IV for every envelope", () => {
    const [a, b] = [sealed(), sealed()].map((s) => parse(s.bytes));
    expect(a.cipher.iv).not.toBe(b.cipher.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.recipients[0].wrapped_key).not.toBe(b.recipients[0].wrapped_key);
    // Under each other's header the keys differ: one envelope's wrapped key does not open the other.
    const mixed = { ...a, recipients: a.recipients.map((r, i) => ({ ...r, wrapped_key: b.recipients[i].wrapped_key })) };
    refused(bytesOf(mixed), "integrity", /authenticated decryption failed/);
  });

  it("zeroes the data key after sealing and after opening", () => {
    const drawn: Buffer[] = [];
    const random = (n: number) => {
      const b = Buffer.alloc(n, 0xab);
      drawn.push(b);
      return b;
    };
    const s = seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem, random });
    const dek = drawn.find((b) => b.length === 32) as Buffer;
    expect(dek.equals(Buffer.alloc(32))).toBe(true);
    const unwrapped: Buffer[] = [];
    const watching: Kem = { ...fk.kem, unwrap: (path, wrapped) => {
      const key = fk.kem.unwrap(path, wrapped);
      unwrapped.push(key);
      return key;
    } };
    expect(opened(s.bytes, owner.path, watching).ok).toBe(true);
    expect(unwrapped).toHaveLength(1);
    expect(unwrapped[0].equals(Buffer.alloc(32))).toBe(true);
  });

  it("refuses to seal nothing, too much, or for nobody", () => {
    expect(() => seal({ plaintext: Buffer.alloc(0), contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem })).toThrow(/1 to/);
    expect(() => seal({ plaintext: Buffer.alloc(MAX_PLAINTEXT_BYTES + 1, 0x20), contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem })).toThrow(/1 to/);
    expect(() => seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients: [], kem: fk.kem })).toThrow(/no recipient/);
    expect(() => seal({ plaintext: PLAINTEXT, contentSchema: "not a schema", recipients: RECIPIENTS, kem: fk.kem })).toThrow(/does not parse/);
    // The largest report still fits the envelope limit.
    const largest = seal({ plaintext: Buffer.alloc(MAX_PLAINTEXT_BYTES, 0x20), contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem });
    expect(largest.size).toBeLessThanOrEqual(MAX_ENVELOPE_BYTES);
  });
});

describe("open: any change to the envelope is refused", () => {
  const e = () => parse(sealed().bytes);

  it("every authenticated header field: the content's schema, SHA-256 and size, the IV, a recipient's name or role", () => {
    const base = e();
    const changes: Array<(x: Envelope) => Envelope> = [
      (x) => ({ ...x, content: { ...x.content, schema: "omnitarget.policy.sample-report.v3" } }),
      (x) => ({ ...x, content: { ...x.content, sha256: "0".repeat(64) } }),
      (x) => ({ ...x, content: { ...x.content, size: x.content.size + 1 } }),
      (x) => ({ ...x, cipher: { ...x.cipher, iv: flipBase64(x.cipher.iv) } }),
      (x) => ({ ...x, recipients: x.recipients.map((r, i) => (i === 2 ? { ...r, person: "someone else" } : r)) }),
      (x) => ({ ...x, recipients: x.recipients.map((r, i) => (i === 2 ? { ...r, role: "auditor" as const } : r)) }),
      (x) => ({ ...x, recipients: x.recipients.slice(0, 2) }),
    ];
    for (const change of changes) refused(bytesOf(change(base)), "integrity", /authenticated decryption failed/);
  });

  it("the ciphertext and the tag", () => {
    const base = e();
    refused(bytesOf({ ...base, ciphertext: flipBase64(base.ciphertext) }), "integrity", /authenticated decryption failed/);
    refused(bytesOf({ ...base, cipher: { ...base.cipher, tag: flipBase64(base.cipher.tag) } }), "integrity", /authenticated decryption failed/);
    refused(bytesOf({ ...base, ciphertext: Buffer.from(base.ciphertext, "base64").subarray(1).toString("base64") }), "integrity", /authenticated decryption failed/);
  });

  it("a wrapped key that is changed, or unwraps to a key that is not 256 bits", () => {
    const base = e();
    refused(bytesOf({ ...base, recipients: base.recipients.map((r) => ({ ...r, wrapped_key: flipBase64(r.wrapped_key, 40) })) }), "integrity", /could not unwrap/);
    const short: Kem = { ...fk.kem, unwrap: () => Buffer.alloc(16, 1) };
    expect(opened(sealed().bytes, owner.path, short)).toMatchObject({ ok: false, kind: "integrity", problem: expect.stringMatching(/not 256 bits/) });
  });

  it("bytes that are not the canonical envelope: whitespace, key order, an unknown field, not JSON, not UTF-8, too large", () => {
    const s = sealed();
    refused(Buffer.concat([s.bytes, Buffer.from("\n")]), "malformed", /canonical form/);
    refused(Buffer.from(JSON.stringify(parse(s.bytes), null, 2)), "malformed", /canonical form/);
    const reordered = parse(s.bytes);
    refused(Buffer.from(JSON.stringify(Object.fromEntries(Object.entries(reordered).reverse()))), "malformed", /canonical form/);
    refused(bytesOf({ ...parse(s.bytes), extra: 1 }), "malformed", /does not parse/);
    refused(bytesOf({ ...parse(s.bytes), schema: "omnitarget.policy.evidence-envelope.v2" }), "malformed", /does not parse/);
    refused(bytesOf({ ...parse(s.bytes), ciphertext: `${parse(s.bytes).ciphertext}=` }), "malformed", /does not parse/);
    refused(Buffer.from("{not json"), "malformed", /not JSON/);
    refused(Buffer.from([0x7b, 0xff, 0x7d]), "malformed", /not UTF-8/);
    refused(Buffer.alloc(MAX_ENVELOPE_BYTES + 1, 0x20), "malformed", /over/);
  });

  it("authenticated decryption is not report validation: a well-formed envelope of other content opens, so callers check the signed digest", () => {
    // Anyone with the public recipients can seal content for them; the signed record's plaintext SHA-256 is the anchor.
    const forged = seal({ plaintext: Buffer.from(canonicalJson({ schema: SCHEMA, forged: true })), contentSchema: SCHEMA, recipients: RECIPIENTS, kem: fk.kem });
    const r = opened(forged.bytes);
    expect(r.ok).toBe(true);
    expect(r.ok && r.envelope.content.sha256).not.toBe(sha(PLAINTEXT));
  });
});

describe("the reviewed recipients file", () => {
  const file = (recipients: unknown[], extra: Record<string, unknown> = {}) => ({ schema: RECIPIENTS_SCHEMA, note: "public age recipients only", recipients, ...extra });
  const ok = [
    { person: "product owner", role: "rule_owner", recipient: owner.recipients[0] },
    { person: "product owner", role: "rule_owner", recipient: owner.recipients[1] },
    { person: "P22 reviewer", role: "p22_second_reviewer", recipient: p22.recipient },
  ];

  it("accepts the rule owner and the P22 reviewer, a spare key, and an auditor", () => {
    const r = parseRecipients(file([...ok, { person: "named auditor", role: "auditor", recipient: outsider.recipient }]));
    expect(r.ok && r.recipients).toHaveLength(4);
  });

  it("refuses an empty list (it fails closed), a missing role, a duplicate, two roles, two owners, and one person as both", () => {
    const problems = (json: unknown) => (parseRecipients(json) as { problems: string[] }).problems ?? [];
    expect(problems(file([]))).toEqual(expect.arrayContaining([expect.stringMatching(/no rule_owner recipient/), expect.stringMatching(/no p22_second_reviewer recipient/)]));
    expect(problems(file([ok[0]]))).toEqual([expect.stringMatching(/no p22_second_reviewer recipient/)]);
    expect(problems(file([...ok, ok[2]]))).toEqual([expect.stringMatching(/listed twice/)]);
    expect(problems(file([...ok, { person: "p22 REVIEWER ", role: "auditor", recipient: outsider.recipient }]))).toEqual([expect.stringMatching(/holds two roles/)]);
    expect(problems(file([...ok, { person: "a second owner", role: "rule_owner", recipient: outsider.recipient }]))).toEqual([expect.stringMatching(/more than one person in the rule_owner role/)]);
    expect(problems(file([ok[0], { person: "Product  Owner", role: "p22_second_reviewer", recipient: p22.recipient }]))).toEqual(
      expect.arrayContaining([expect.stringMatching(/same person|two roles/)]),
    );
  });

  it("refuses an SSH key, a private key, an unknown field and another schema", () => {
    const bad = (entry: Record<string, unknown>) => parseRecipients(file([...ok, entry])).ok;
    expect(bad({ person: "x", role: "auditor", recipient: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl" })).toBe(false);
    expect(bad({ person: "x", role: "auditor", recipient: `AGE-SECRET-KEY-1${"Q".repeat(58)}` })).toBe(false);
    expect(bad({ person: "x", role: "auditor", recipient: outsider.recipient, identity: "x" })).toBe(false);
    expect(bad({ person: "x", role: "witness", recipient: outsider.recipient })).toBe(false);
    expect(parseRecipients({ ...file(ok), schema: "omnitarget.policy.evidence-recipients.v2" }).ok).toBe(false);
    expect(parseRecipients(file(ok, { private_keys: [] })).ok).toBe(false);
    expect(AGE_RECIPIENT.test(`age1yubikey1${"q".repeat(59)}`)).toBe(true);
  });

  it("the committed list names nobody yet, so every archive and fetch fails closed until the owner adds recipients", () => {
    const committed = JSON.parse(readFileSync(join(process.cwd(), RECIPIENTS_PATH), "utf8")) as { schema: string; recipients: unknown[] };
    expect(committed.schema).toBe(RECIPIENTS_SCHEMA);
    expect(committed.recipients).toEqual([]);
    expect(parseRecipients(committed)).toEqual({ ok: false, problems: [expect.stringMatching(/no rule_owner recipient/), expect.stringMatching(/no p22_second_reviewer recipient/)] });
  });

  it("checks the recipients name the ruleset's rule owner and the trust root's P22 reviewer", () => {
    const r = parseRecipients(file(ok));
    const list = r.ok ? r.recipients : [];
    expect(recipientProblems(list, { ruleOwner: "product owner", secondReviewer: "P22 reviewer" })).toEqual([]);
    expect(recipientProblems(list, { ruleOwner: "someone else", secondReviewer: "P22 reviewer" })).toEqual([expect.stringMatching(/not the rule owner/), expect.stringMatching(/not the rule owner/)]);
    expect(recipientProblems(list, { ruleOwner: "product owner", secondReviewer: "another reviewer" })).toEqual([expect.stringMatching(/not the trust root's P22 reviewer/)]);
  });
});

const ageInstalled = (() => {
  try {
    execFileSync("age", ["--version"], { stdio: "ignore" });
    execFileSync("age-keygen", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

// A skipped describe's body still runs at collection, so nothing here touches age until beforeAll (where age is absent,
// as in CI, the block is skipped and beforeAll never runs).
describe.skipIf(!ageInstalled)("with age itself (skipped where age is not installed)", () => {
  type Key = { path: string; recipient: string };
  let dir = "";
  let ownerKey: Key, spareKey: Key, p22Key: Key, outsiderKey: Key;
  let recipients: Recipient[] = [];
  const identity = (name: string): Key => {
    const path = join(dir, `${name}.agekey`);
    execFileSync("age-keygen", ["-o", path], { stdio: "ignore" });
    chmodSync(path, 0o600);
    return { path, recipient: ageKem.recipientsOf(path)[0] };
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "omnitarget-age-"));
    ownerKey = identity("rule-owner");
    spareKey = identity("rule-owner-spare");
    p22Key = identity("p22");
    outsiderKey = identity("outsider");
    recipients = [
      { person: "product owner", role: "rule_owner", recipient: ownerKey.recipient },
      { person: "product owner", role: "rule_owner", recipient: spareKey.recipient },
      { person: "synthetic P22 reviewer", role: "p22_second_reviewer", recipient: p22Key.recipient },
    ];
  });
  afterAll(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });
  const ageSealed = () => seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients, kem: ageKem });

  it("derives a native identity's recipient without this code reading the identity", () => {
    expect(ownerKey.recipient).toMatch(AGE_RECIPIENT);
    expect(() => ageKem.recipientsOf(join(dir, "absent.agekey"))).toThrow(/could not be derived/);
    expect(() => ageKem.wrap("ssh-ed25519 AAAA", Buffer.alloc(32))).toThrow(/not an age recipient/);
  });

  it("wraps for each recipient with age, and each decrypts independently", () => {
    const s = ageSealed();
    const e = parse(s.bytes);
    for (const r of e.recipients) expect(Buffer.from(r.wrapped_key, "base64").subarray(0, 22).toString()).toBe("age-encryption.org/v1\n");
    for (const key of [ownerKey, p22Key]) {
      const r = opened(s.bytes, key.path, ageKem);
      expect(r.ok && r.plaintext.equals(PLAINTEXT)).toBe(true);
    }
    refused(s.bytes, "not_a_recipient", /none of the envelope's recipients/, outsiderKey.path, ageKem);
  });

  it("key loss and recovery: with the primary identity deleted, the spare and the P22 reviewer still decrypt", () => {
    const s = ageSealed();
    const lost = identity("lost-owner");
    const s2 = seal({ plaintext: PLAINTEXT, contentSchema: SCHEMA, recipients: [{ ...recipients[0], recipient: lost.recipient }, recipients[2]], kem: ageKem });
    unlinkSync(lost.path);
    expect(opened(s2.bytes, lost.path, ageKem)).toMatchObject({ ok: false, kind: "identity" });
    expect(opened(s2.bytes, p22Key.path, ageKem).ok).toBe(true);
    expect(opened(s.bytes, spareKey.path, ageKem).ok).toBe(true);
  });

  it("a stated recipient that the identity does not hold cannot unwrap, and a changed age stanza is refused", () => {
    const s = ageSealed();
    expect(open({ bytes: s.bytes, identityPath: outsiderKey.path, kem: ageKem, recipient: p22Key.recipient })).toMatchObject({ ok: false, kind: "integrity" });
    const e = parse(s.bytes);
    const changed = { ...e, recipients: e.recipients.map((r) => ({ ...r, wrapped_key: flipBase64(r.wrapped_key, Buffer.from(r.wrapped_key, "base64").length - 5) })) };
    expect(opened(bytesOf(changed), p22Key.path, ageKem)).toMatchObject({ ok: false, kind: "integrity" });
  });
});
