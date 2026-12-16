/**
 * Phase 6.5, task 6 close-out (PR 2; owner decision D3): client-side envelope encryption of the private staging-sample
 * report before it reaches the evidence bucket.
 *
 * The envelope (`omnitarget.policy.evidence-envelope.v1`, canonical JSON):
 *   - a fresh 256-bit data-encryption key (DEK) and a fresh 96-bit IV for every envelope, from the operating system's
 *     random source; the DEK exists only in memory, is never written or printed, and is zeroed after use;
 *   - the content (the canonical report bytes) sealed with AES-256-GCM under the DEK; the additional authenticated data
 *     is the canonical header (the content's schema, SHA-256 and size, the cipher and IV, and every recipient entry with
 *     its wrapped key), so no header field can change without decryption failing;
 *   - the DEK wrapped separately for each authorised reader with age (X25519 or an age plugin recipient, such as a
 *     hardware key): recipient-specific key wrapping, using the tool the backups already use
 *     (scripts/ops/runbooks/backups.md). Each reader decrypts with their own age identity, independently of the others.
 *
 * Who can read. The recipients come from a reviewed file on origin/staging, architecture/policy-approvals/
 * evidence-recipients.json, which holds public age recipients only, never a private key. The rule owner and the P22
 * second reviewer must each have at least one; a named auditor is added there only when authorised. A recipient is
 * never an SSH key, so a signing key (trusted-signers.json) can never also be an encryption key.
 *
 * What is never here. No identity (private key) is read by this code: the recipient an identity holds is derived with
 * `age-keygen -y`, and the DEK is unwrapped by `age -d -i <identity>`, the identity staying in the operator's file (or
 * hardware key). The DEK crosses to age only through a pipe. Integrity of the evidence does not rest on the envelope
 * alone: the caller checks the decrypted bytes against the canonical plaintext SHA-256 and size that the signed
 * authority record carries, then their canonical form and the full report validation. AEAD success is not validation.
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { samePerson } from "./authority";

export const ENVELOPE_SCHEMA = "omnitarget.policy.evidence-envelope.v1";
export const RECIPIENTS_SCHEMA = "omnitarget.policy.evidence-recipients.v1";
export const RECIPIENTS_PATH = "architecture/policy-approvals/evidence-recipients.json";
export const RECIPIENT_ROLES = Object.freeze(["rule_owner", "p22_second_reviewer", "auditor"] as const);
export type RecipientRole = (typeof RECIPIENT_ROLES)[number];
/** The largest report the archive accepts (1 MiB). */
export const MAX_PLAINTEXT_BYTES = 1_048_576;
/** The largest envelope: the base64 report and its header. */
export const MAX_ENVELOPE_BYTES = 2 * 1_048_576;

const BECH32 = "[qpzry9x8gf2tvdw0s3jn54khce6mua7l]";
/** A native age X25519 recipient, or an age plugin recipient (age1<plugin>1...), such as a hardware key's. */
export const AGE_RECIPIENT = new RegExp(`^(?:age1${BECH32}{58}|age1[a-z0-9-]{1,32}1${BECH32}{20,500})$`);
const SHA = /^[0-9a-f]{64}$/;
const sha256 = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

// ------------------------------------------------------------------------------------------------- the recipients

const person = z.string().trim().min(1).max(200);
const recipientEntry = z.strictObject({ person, role: z.enum(RECIPIENT_ROLES), recipient: z.string().regex(AGE_RECIPIENT, "not an age recipient (age1...); SSH keys are refused") });
export type Recipient = z.infer<typeof recipientEntry>;
const recipientsFile = z.strictObject({ schema: z.literal(RECIPIENTS_SCHEMA), note: z.string().max(4000), recipients: z.array(recipientEntry).max(32) });

/**
 * The reviewed recipients file: who may decrypt the evidence. Refused: a malformed entry, a recipient listed twice, a
 * person with two roles, no rule-owner or no P22 recipient, two people in either of those roles, or the rule owner and the
 * P22 reviewer being one person. A person may hold more than one recipient (a spare key).
 */
export function parseRecipients(json: unknown): { ok: true; recipients: Recipient[] } | { ok: false; problems: string[] } {
  const parsed = recipientsFile.safeParse(json);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.slice(0, 10).map((issue) => `evidence recipients: ${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const problems: string[] = [];
  const list = parsed.data.recipients;
  const seen = new Set<string>();
  for (const r of list) {
    if (seen.has(r.recipient)) problems.push(`evidence recipients: ${r.recipient.slice(0, 16)}... is listed twice`);
    seen.add(r.recipient);
  }
  const roleOf = new Map<string, RecipientRole>();
  for (const r of list) {
    const other = [...roleOf].find(([p]) => samePerson(p, r.person));
    if (other && other[1] !== r.role) problems.push(`evidence recipients: ${r.person} holds two roles`);
    if (!other) roleOf.set(r.person, r.role);
  }
  for (const role of ["rule_owner", "p22_second_reviewer"] as const) {
    const people = [...new Set(list.filter((r) => r.role === role).map((r) => r.person))];
    if (people.length === 0) problems.push(`evidence recipients: no ${role} recipient: the ${role === "rule_owner" ? "rule owner" : "P22 second reviewer"} must be able to decrypt the evidence`);
    if (people.length > 1) problems.push(`evidence recipients: more than one person in the ${role} role`);
  }
  const owner = list.find((r) => r.role === "rule_owner")?.person;
  const p22 = list.find((r) => r.role === "p22_second_reviewer")?.person;
  if (owner && p22 && samePerson(owner, p22)) problems.push("evidence recipients: the rule owner and the P22 second reviewer are the same person");
  return problems.length > 0 ? { ok: false, problems } : { ok: true, recipients: list };
}

/** The recipients for this sample: the rule owner and the P22 reviewer must be the people the ruleset and trust root name. */
export function recipientProblems(recipients: readonly Recipient[], people: { ruleOwner: string; secondReviewer: string }): string[] {
  const problems: string[] = [];
  for (const r of recipients) {
    if (r.role === "rule_owner" && r.person !== people.ruleOwner) problems.push(`evidence recipients: the rule_owner recipient is ${r.person}, not the rule owner ${people.ruleOwner}`);
    if (r.role === "p22_second_reviewer" && r.person !== people.secondReviewer) problems.push(`evidence recipients: the P22 recipient is ${r.person}, not the trust root's P22 reviewer ${people.secondReviewer}`);
  }
  return problems;
}

// ----------------------------------------------------------------------------------------------- the key wrapping

/** Recipient-specific wrapping of the DEK. The age implementation is ageKem; tests may stand in another. */
export interface Kem {
  wrap(recipient: string, dek: Buffer): Buffer;
  /** The recipients the identity file holds, derived without the caller reading the identity. */
  recipientsOf(identityPath: string): string[];
  /** The DEK, unwrapped with the identity; throws if it cannot be. */
  unwrap(identityPath: string, wrapped: Buffer): Buffer;
}

const AGE_HEADER = "age-encryption.org/v1\n";
/** age's environment: the PATH only (plugins are found on it); nothing else from the operator's environment. */
const ageEnv = () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin" }) as unknown as NodeJS.ProcessEnv;
const firstLine = (error: unknown) => String((error as { stderr?: Buffer | string })?.stderr ?? (error as Error)?.message ?? error).split("\n").find((line) => line.trim()) ?? "unknown error";

export const ageKem: Kem = {
  wrap(recipient, dek) {
    if (!AGE_RECIPIENT.test(recipient)) throw new Error("not an age recipient");
    try {
      const out = execFileSync("age", ["--encrypt", "--recipient", recipient], { input: dek, stdio: ["pipe", "pipe", "pipe"], env: ageEnv(), maxBuffer: 1 << 20 });
      if (!out.subarray(0, AGE_HEADER.length).equals(Buffer.from(AGE_HEADER))) throw new Error("age did not write an age file");
      return out;
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT") throw new Error("age is not available: install age (the backups use it too)");
      throw new Error(`age could not wrap the key: ${firstLine(error)}`);
    }
  },
  recipientsOf(identityPath) {
    try {
      const out = execFileSync("age-keygen", ["-y", identityPath], { stdio: ["ignore", "pipe", "pipe"], env: ageEnv(), encoding: "utf8" });
      const found = out.split("\n").map((line) => line.trim()).filter((line) => AGE_RECIPIENT.test(line));
      if (found.length === 0) throw new Error("age-keygen -y printed no recipient");
      return found;
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT") throw new Error("age-keygen is not available: install age");
      throw new Error(`the identity's recipient could not be derived (age-keygen -y): ${firstLine(error)}`);
    }
  },
  unwrap(identityPath, wrapped) {
    try {
      // stderr is the terminal's, so a hardware key's prompt (PIN, touch) is seen; the key comes back through the pipe.
      return execFileSync("age", ["--decrypt", "--identity", identityPath], { input: wrapped, stdio: ["pipe", "pipe", "inherit"], env: ageEnv(), maxBuffer: 1 << 16 });
    } catch (error) {
      if ((error as { code?: unknown }).code === "ENOENT") throw new Error("age is not available: install age");
      throw new Error("age could not unwrap the data key with this identity (see its message above)");
    }
  },
};

/**
 * The recipients an identity holds. A native age identity's are derived (age-keygen -y). A plugin identity (a hardware
 * key) cannot be converted that way, so its holder states their own public recipient (`--as age1...`); possession is
 * still proved, because only that identity can unwrap the key wrapped for it.
 */
export function heldRecipients(kem: Kem, identityPath: string, stated?: string): string[] {
  if (stated === undefined) return kem.recipientsOf(identityPath);
  if (!AGE_RECIPIENT.test(stated)) throw new Error("the stated recipient is not an age recipient (age1...)");
  return [stated];
}

// ---------------------------------------------------------------------------------------------------- the envelope

const b64 = (bytes: number) => z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/).refine((s) => Buffer.from(s, "base64").length === bytes && Buffer.from(s, "base64").toString("base64") === s, `not ${bytes} bytes of base64`);
const base64 = z.string().regex(/^[A-Za-z0-9+/]*={0,2}$/).refine((s) => Buffer.from(s, "base64").toString("base64") === s, "not canonical base64");

export const envelopeSchema = z.strictObject({
  schema: z.literal(ENVELOPE_SCHEMA),
  content: z.strictObject({ schema: z.string().regex(/^omnitarget\.[a-z0-9.-]{1,100}\.v[0-9]{1,4}$/), sha256: z.string().regex(SHA), size: z.number().int().min(1).max(MAX_PLAINTEXT_BYTES) }),
  cipher: z.strictObject({ alg: z.literal("A256GCM"), iv: b64(12), tag: b64(16) }),
  recipients: z.array(z.strictObject({ person, role: z.enum(RECIPIENT_ROLES), recipient: z.string().regex(AGE_RECIPIENT), wrapped_key: base64.refine((s) => s.length <= 8192, "wrapped key too long") })).min(1).max(32),
  ciphertext: base64,
});
export type Envelope = z.infer<typeof envelopeSchema>;

/** The authenticated header: everything but the tag and the ciphertext. */
const aad = (e: Pick<Envelope, "schema" | "content" | "recipients"> & { cipher: { alg: "A256GCM"; iv: string } }) =>
  Buffer.from(canonicalJson({ schema: e.schema, content: e.content, cipher: { alg: e.cipher.alg, iv: e.cipher.iv }, recipients: e.recipients }), "utf8");

export interface Sealed {
  /** The envelope's exact bytes (canonical JSON, UTF-8): what is uploaded, retried byte for byte, and hashed. */
  bytes: Buffer;
  sha256: string;
  size: number;
}

/** Encrypts `plaintext` for every recipient, with a fresh DEK and IV. */
export function seal(params: { plaintext: Buffer; contentSchema: string; recipients: readonly Recipient[]; kem: Kem; random?: (n: number) => Buffer }): Sealed {
  const { plaintext, kem } = params;
  const random = params.random ?? randomBytes;
  if (plaintext.length === 0 || plaintext.length > MAX_PLAINTEXT_BYTES) throw new Error(`the content is ${plaintext.length} bytes; the archive takes 1 to ${MAX_PLAINTEXT_BYTES}`);
  if (params.recipients.length === 0) throw new Error("no recipient: nobody could decrypt the evidence");
  const dek = random(32);
  const iv = random(12);
  try {
    const recipients = params.recipients.map((r) => ({ person: r.person, role: r.role, recipient: r.recipient, wrapped_key: kem.wrap(r.recipient, dek).toString("base64") }));
    const header = { schema: ENVELOPE_SCHEMA as typeof ENVELOPE_SCHEMA, content: { schema: params.contentSchema, sha256: sha256(plaintext), size: plaintext.length }, cipher: { alg: "A256GCM" as const, iv: iv.toString("base64") }, recipients };
    const cipher = createCipheriv("aes-256-gcm", dek, iv, { authTagLength: 16 });
    cipher.setAAD(aad(header));
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    const envelope: Envelope = { ...header, cipher: { ...header.cipher, tag: cipher.getAuthTag().toString("base64") }, ciphertext: ciphertext.toString("base64") };
    const parsed = envelopeSchema.safeParse(envelope);
    if (!parsed.success) throw new Error(`the envelope does not parse: ${parsed.error.issues[0]?.message}`);
    const bytes = Buffer.from(canonicalJson(envelope), "utf8");
    if (bytes.length > MAX_ENVELOPE_BYTES) throw new Error(`the envelope is ${bytes.length} bytes, over ${MAX_ENVELOPE_BYTES}`);
    return { bytes, sha256: sha256(bytes), size: bytes.length };
  } finally {
    dek.fill(0);
  }
}

export type Opened =
  | { ok: true; plaintext: Buffer; envelope: Envelope; recipient: Omit<Recipient, never> }
  | { ok: false; kind: "malformed" | "identity" | "not_a_recipient" | "integrity"; problem: string };

/**
 * Parses an envelope's exact bytes (canonical JSON, at most MAX_ENVELOPE_BYTES) and decrypts it with the identity, using
 * the wrapped key of a recipient the identity holds. Refused: malformed or non-canonical bytes; an identity that is no
 * recipient; a key that does not unwrap or is not 32 bytes; an authentication failure (any header or ciphertext change);
 * a plaintext whose size or SHA-256 is not the header's. The caller still checks the plaintext against the signed record.
 */
export function open(params: { bytes: Buffer; identityPath: string; kem: Kem; recipient?: string }): Opened {
  const { bytes, kem } = params;
  if (bytes.length > MAX_ENVELOPE_BYTES) return { ok: false, kind: "malformed", problem: `the envelope is ${bytes.length} bytes, over ${MAX_ENVELOPE_BYTES}` };
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) return { ok: false, kind: "malformed", problem: "the envelope is not UTF-8" };
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, kind: "malformed", problem: "the envelope is not JSON" };
  }
  const parsed = envelopeSchema.safeParse(json);
  if (!parsed.success) return { ok: false, kind: "malformed", problem: `the envelope does not parse: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}` };
  const envelope = parsed.data;
  if (canonicalJson(envelope) !== text) return { ok: false, kind: "malformed", problem: "the envelope is not in canonical form" };
  let held: Set<string>;
  try {
    held = new Set(heldRecipients(kem, params.identityPath, params.recipient));
  } catch (error) {
    return { ok: false, kind: "identity", problem: (error as Error).message };
  }
  const entry = envelope.recipients.find((r) => held.has(r.recipient));
  if (!entry) return { ok: false, kind: "not_a_recipient", problem: "this identity is none of the envelope's recipients" };
  let dek: Buffer;
  try {
    dek = kem.unwrap(params.identityPath, Buffer.from(entry.wrapped_key, "base64"));
  } catch (error) {
    return { ok: false, kind: "integrity", problem: (error as Error).message };
  }
  try {
    if (dek.length !== 32) return { ok: false, kind: "integrity", problem: "the unwrapped data key is not 256 bits" };
    const decipher = createDecipheriv("aes-256-gcm", dek, Buffer.from(envelope.cipher.iv, "base64"), { authTagLength: 16 });
    decipher.setAAD(aad(envelope));
    decipher.setAuthTag(Buffer.from(envelope.cipher.tag, "base64"));
    let plaintext: Buffer;
    try {
      plaintext = Buffer.concat([decipher.update(Buffer.from(envelope.ciphertext, "base64")), decipher.final()]);
    } catch {
      return { ok: false, kind: "integrity", problem: "authenticated decryption failed: the header or the ciphertext was changed" };
    }
    if (plaintext.length !== envelope.content.size || sha256(plaintext) !== envelope.content.sha256) {
      return { ok: false, kind: "integrity", problem: "the decrypted content is not the size and SHA-256 its header states" };
    }
    return { ok: true, plaintext, envelope, recipient: { person: entry.person, role: entry.role, recipient: entry.recipient } };
  } finally {
    dek.fill(0);
  }
}
