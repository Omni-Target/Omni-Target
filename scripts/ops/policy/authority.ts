/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): who may authorise a ruleset operation or attest a staging-sample review.
 *
 * Identity is proven by OpenSSH signatures (`ssh-keygen -Y sign` / `-Y verify`, the mechanism git itself uses for SSH
 * commit signing), checked against a committed trust root: architecture/policy-approvals/trusted-signers.json, read from
 * the current origin/staging tip. A name in a JSON field is never evidence of who acted; only a signature that verifies
 * under a key the trust root assigns to that person and role is.
 *
 *   - The trust root maps each role (rule_owner, p22_second_reviewer, source_reviewer) to a person, a principal and
 *     public keys. It ships with no keys: until the owner provisions them, every signature check fails closed, so no
 *     lifecycle operation can run and no review attestation verifies. Nothing here invents a key or an identity.
 *   - Each kind of signature has its own namespace (NAMESPACES), so a signature made for one purpose (an operator's
 *     execution challenge, a review attestation) never verifies as another (an authority record).
 *   - Verification shells out to ssh-keygen with a temporary allowed-signers file holding only the candidate keys of the
 *     required role and person, and never reads a private key. Signing is done by ssh-keygen on the key the operator names
 *     (a private key file, or a public key whose private half is in ssh-agent or on a security key); this code never sees
 *     the private key. A hardware security key (the sk- key types) needs a physical touch for every signature, which no
 *     process on the machine (including an AI agent) can supply; ssh-keygen -Y verify requires that touch flag by default.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const TRUST_ROOT_PATH = "architecture/policy-approvals/trusted-signers.json";
export const TRUST_ROOT_SCHEMA = "omnitarget.policy.trusted-signers.v1";

/** rule_owner: approves and runs every lifecycle operation. p22_second_reviewer: the P22 second reviewer of the staging
 * sample (the CEO). source_reviewer: re-reads the ruleset's sources for a freshness review (never the rule owner). */
export const ROLES = ["rule_owner", "p22_second_reviewer", "source_reviewer"] as const;
export type Role = (typeof ROLES)[number];

/** One namespace per kind of signature. */
export const NAMESPACES = Object.freeze({
  /** The rule owner's signature over an authority record's exact committed bytes (<record>.sig). */
  authority: "omnitarget-policy-authority-v1",
  /** A source reviewer's co-signature over a freshness-review record's exact bytes (<record>.reviewer.sig). */
  source_review: "omnitarget-policy-source-review-v1",
  /** The operator's signature over the execution challenge the command builds immediately before --execute. */
  operator: "omnitarget-policy-operator-v1",
  /** A sample reviewer's attestation of their own completed, blind labels. */
  sample_labels: "omnitarget-policy-sample-labels-v1",
  /** Both reviewers' signatures over the sample report's body (the report is private: PR 2, D2). */
  sample_report: "omnitarget-policy-sample-report-v1",
});
export type Namespace = (typeof NAMESPACES)[keyof typeof NAMESPACES];

/** Accepted key types. sk- types are hardware security keys (touch required for each signature). */
export const KEY_TYPES = Object.freeze({
  "ssh-ed25519": { hardware: false },
  "sk-ssh-ed25519@openssh.com": { hardware: true },
  "sk-ecdsa-sha2-nistp256@openssh.com": { hardware: true },
} as const);
export type KeyType = keyof typeof KEY_TYPES;

/** A principal for ssh-keygen's allowed-signers file: no pattern characters (*, ?, !), commas, spaces or quotes. */
const PRINCIPAL = /^[a-z0-9][a-z0-9._@+-]{1,99}$/;
/** An armored SSH signature, as ssh-keygen -Y sign writes it. */
export const ARMORED = /^-----BEGIN SSH SIGNATURE-----\n(?:[A-Za-z0-9+/=]{1,80}\n){1,80}-----END SSH SIGNATURE-----\n?$/;

/** One person or two: trimmed, NFKC, whitespace collapsed and case-folded, so a respelling cannot pass as another person. */
export const samePerson = (a: string, b: string) => {
  const norm = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
};

// ------------------------------------------------------------------------------------------------------ the trust root

export interface Signer {
  person: string;
  principal: string;
  roles: readonly Role[];
  /** `<type> <base64>`, exactly as the allowed-signers file needs it. */
  public_key: string;
  key_type: KeyType;
  /** SHA256:<base64>, as `ssh-keygen -l` prints it. */
  fingerprint: string;
  hardware_backed: boolean;
}

export interface TrustRoot {
  signers: readonly Signer[];
}

const signerSchema = z.strictObject({
  person: z.string().trim().min(1).max(200),
  principal: z.string().regex(PRINCIPAL),
  roles: z.array(z.enum(ROLES)).min(1).max(ROLES.length),
  public_key: z.string().max(2000),
});

const trustRootSchema = z.strictObject({
  schema: z.literal(TRUST_ROOT_SCHEMA),
  note: z.string().max(4000),
  signers: z.array(signerSchema).max(32),
});

/** The key's type and wire blob, or why it is not an accepted OpenSSH public key. Comments are refused. */
export function parsePublicKey(text: string): { type: KeyType; blob: Buffer; fingerprint: string } | { problem: string } {
  const parts = text.split(" ");
  if (parts.length !== 2) return { problem: "a public key is exactly '<type> <base64>', with no comment" };
  const [type, b64] = parts;
  if (!Object.prototype.hasOwnProperty.call(KEY_TYPES, type)) return { problem: `key type ${type} is not accepted (${Object.keys(KEY_TYPES).join(", ")})` };
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return { problem: "the key is not base64" };
  const blob = Buffer.from(b64, "base64");
  if (blob.toString("base64") !== b64) return { problem: "the key's base64 is not canonical" };
  if (blob.length < 4) return { problem: "the key blob is truncated" };
  const length = blob.readUInt32BE(0);
  if (blob.length < 4 + length || blob.subarray(4, 4 + length).toString("latin1") !== type) return { problem: "the key blob does not name its own type" };
  return { type: type as KeyType, blob, fingerprint: `SHA256:${createHash("sha256").update(blob).digest("base64").replace(/=+$/, "")}` };
}

/**
 * The trust root, or every reason it cannot be used. One person per principal; no key listed twice; at most one person
 * holds rule_owner and at most one p22_second_reviewer; and the rule owner holds no other role (the second reviewer and a
 * source reviewer must be other people). An empty signer list parses, and trusts nobody.
 */
export function parseTrustRoot(raw: unknown): { ok: true; root: TrustRoot } | { ok: false; problems: string[] } {
  if (raw === undefined) return { ok: false, problems: [`no trust root at ${TRUST_ROOT_PATH} on origin/staging`] };
  const parsed = trustRootSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, problems: parsed.error.issues.slice(0, 20).map((issue) => `trust root: ${issue.path.join(".") || "(root)"}: ${issue.message}`) };
  const problems: string[] = [];
  const signers: Signer[] = [];
  const keys = new Set<string>();
  for (const [i, entry] of parsed.data.signers.entries()) {
    const key = parsePublicKey(entry.public_key);
    if ("problem" in key) {
      problems.push(`trust root: signers.${i}: ${key.problem}`);
      continue;
    }
    if (keys.has(key.fingerprint)) problems.push(`trust root: signers.${i}: key ${key.fingerprint} is listed twice`);
    keys.add(key.fingerprint);
    if (new Set(entry.roles).size !== entry.roles.length) problems.push(`trust root: signers.${i}: a role is repeated`);
    signers.push({
      person: entry.person, principal: entry.principal, roles: [...entry.roles].sort(), public_key: entry.public_key, key_type: key.type,
      fingerprint: key.fingerprint, hardware_backed: KEY_TYPES[key.type].hardware,
    });
  }
  for (const a of signers) {
    for (const b of signers) {
      if (a === b) continue;
      if (a.principal === b.principal && (a.person !== b.person || a.roles.join() !== b.roles.join())) problems.push(`trust root: principal ${a.principal} names two people or two role sets`);
      if (a.principal !== b.principal && samePerson(a.person, b.person)) problems.push(`trust root: ${a.person} appears under two principals`);
    }
  }
  for (const role of ["rule_owner", "p22_second_reviewer"] as const) {
    const people = new Set(signers.filter((s) => s.roles.includes(role)).map((s) => s.principal));
    if (people.size > 1) problems.push(`trust root: more than one person holds ${role}`);
  }
  for (const owner of signers.filter((s) => s.roles.includes("rule_owner"))) {
    if (owner.roles.length > 1) problems.push(`trust root: the rule owner ${owner.person} may hold no other role`);
  }
  return problems.length > 0 ? { ok: false, problems: [...new Set(problems)] } : { ok: true, root: { signers } };
}

/** The trusted keys of a role, for one named person when given (an exact match to the trust root's spelling). */
export const signersFor = (root: TrustRoot, role: Role, person?: string): Signer[] =>
  root.signers.filter((s) => s.roles.includes(role) && (person === undefined || s.person === person));

/** The one person the trust root names for a role, or null when none or the trust root is ambiguous. */
export function personFor(root: TrustRoot, role: Role): string | null {
  const people = [...new Set(signersFor(root, role).map((s) => s.person))];
  return people.length === 1 ? people[0] : null;
}

/** What a dry run shows the operator: whom the trust root trusts, by role. No key material beyond the fingerprint. */
export const trustSummary = (root: TrustRoot) => root.signers.map((s) => ({ person: s.person, roles: s.roles, fingerprint: s.fingerprint, hardware_backed: s.hardware_backed }));

// ---------------------------------------------------------------------------------------------------------- signatures

export interface SignatureRequest {
  namespace: Namespace;
  /** The exact signed text (UTF-8). */
  message: string;
  /** The armored signature. */
  signature: string;
  /** The candidate keys: the role's (and person's) trusted keys only. */
  signers: readonly Signer[];
}
export type Verification = { ok: true; signer: Signer } | { ok: false; reason: string };
export type Verifier = (request: SignatureRequest) => Verification;

/** A minimal environment for ssh-keygen: no agent socket, so verification never consults an agent. */
const verifyEnv = (): NodeJS.ProcessEnv => ({ PATH: process.env.PATH ?? "/usr/bin:/bin", LANG: "C" }) as unknown as NodeJS.ProcessEnv;

/** ssh-keygen -Y verify against each candidate key in turn; the first that verifies is the signer. */
export const sshKeygenVerifier: Verifier = ({ namespace, message, signature, signers }) => {
  if (typeof signature !== "string" || !ARMORED.test(signature)) return { ok: false, reason: "not an armored SSH signature" };
  if (signers.length === 0) return { ok: false, reason: "no trusted key to verify against" };
  const dir = mkdtempSync(join(tmpdir(), "omnitarget-verify-"));
  try {
    const signaturePath = join(dir, "message.sig");
    const allowedPath = join(dir, "allowed_signers");
    writeFileSync(signaturePath, signature.endsWith("\n") ? signature : `${signature}\n`, { mode: 0o600 });
    for (const signer of signers) {
      writeFileSync(allowedPath, `${signer.principal} ${signer.public_key}\n`, { mode: 0o600 });
      try {
        execFileSync("ssh-keygen", ["-Y", "verify", "-f", allowedPath, "-I", signer.principal, "-n", namespace, "-s", signaturePath], {
          input: Buffer.from(message, "utf8"), stdio: ["pipe", "pipe", "pipe"], env: verifyEnv(), timeout: 30_000,
        });
        return { ok: true, signer };
      } catch (error) {
        if ((error as { code?: unknown }).code === "ENOENT") return { ok: false, reason: "ssh-keygen is not available" };
      }
    }
    return { ok: false, reason: "it does not verify under any trusted key of the required role and person" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

/**
 * A signature that must come from `role` (and `person`, when given), or the reason it does not. Fails closed when the
 * trust root names no key for them.
 */
export function verifySigned(params: {
  root: TrustRoot; role: Role; person?: string; namespace: Namespace; message: string; signature: string | undefined; verify: Verifier; what: string;
}): { ok: true; signer: Signer } | { ok: false; problem: string } {
  const candidates = signersFor(params.root, params.role, params.person);
  const who = params.person === undefined ? params.role : `${params.role} ${params.person}`;
  if (candidates.length === 0) {
    return { ok: false, problem: `${params.what}: the trust root names no key for ${who}; the owner must provision it (${TRUST_ROOT_PATH})` };
  }
  if (params.signature === undefined) return { ok: false, problem: `${params.what}: no signature` };
  const result = params.verify({ namespace: params.namespace, message: params.message, signature: params.signature, signers: candidates });
  if (!result.ok) return { ok: false, problem: `${params.what}: the signature is not ${who}'s: ${result.reason}` };
  if (!result.signer.roles.includes(params.role) || (params.person !== undefined && result.signer.person !== params.person)) {
    return { ok: false, problem: `${params.what}: verified under a key outside ${who}` };
  }
  return { ok: true, signer: result.signer };
}

/**
 * Signs `message` with ssh-keygen on the key the operator names. ssh-keygen reads the private key (or asks the agent or
 * the security key) and any passphrase from the terminal; this code never reads the key. `interactive` passes the
 * terminal through for the passphrase prompt or the security key's touch request.
 */
export function sshKeygenSign(keyPath: string, namespace: Namespace, message: string, options: { interactive: boolean; env?: NodeJS.ProcessEnv }): string {
  const dir = mkdtempSync(join(tmpdir(), "omnitarget-sign-"));
  try {
    const messagePath = join(dir, "message");
    writeFileSync(messagePath, message, { encoding: "utf8", mode: 0o600 });
    execFileSync("ssh-keygen", ["-Y", "sign", "-f", keyPath, "-n", namespace, messagePath], {
      stdio: options.interactive ? ["inherit", "ignore", "inherit"] : ["ignore", "ignore", "pipe"],
      env: options.env ?? process.env, timeout: options.interactive ? 300_000 : 30_000,
    });
    const signature = readFileSync(`${messagePath}.sig`, "utf8");
    if (!ARMORED.test(signature)) throw new Error("ssh-keygen did not write an SSH signature");
    return signature;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
