import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  NAMESPACES, parsePublicKey, parseTrustRoot, personFor, signersFor, sshKeygenVerifier, TRUST_ROOT_PATH, verifySigned, type TrustRoot,
} from "./authority";
import { signerEntry, testKeys, trustRootJson } from "./test-kit";

/**
 * Phase 6.5, task 6.5-6 (PR #104 remediation): the trust root and the signatures, with real ssh-keygen on throwaway keys
 * made for this run. Nothing here reads a real key or the operator's agent.
 */
const kit = testKeys(["owner", "ceo", "source", "intruder", "owner2"]);
afterAll(() => kit.cleanup());
const { keys } = kit;
const OWNER = "product owner";
const CEO = "chief executive (synthetic P22)";
const root = (signers: unknown[]) => parseTrustRoot(trustRootJson(signers));
const TRUST = (() => {
  const parsed = root([
    signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey),
    signerEntry(CEO, "p22-reviewer", ["p22_second_reviewer"], keys.ceo.publicKey),
    signerEntry("source reviewer (synthetic)", "source-reviewer", ["source_reviewer"], keys.source.publicKey),
  ]);
  if (!parsed.ok) throw new Error(parsed.problems.join("; "));
  return parsed.root;
})();
const MESSAGE = '{"schema":"synthetic record","operation":"approve"}\n';

const check = (o: { root?: TrustRoot; role?: "rule_owner" | "p22_second_reviewer" | "source_reviewer"; person?: string; namespace?: (typeof NAMESPACES)[keyof typeof NAMESPACES]; message?: string; signature?: string | undefined }) =>
  verifySigned({
    root: o.root ?? TRUST, role: o.role ?? "rule_owner", person: "person" in o ? o.person : OWNER, namespace: o.namespace ?? NAMESPACES.authority,
    message: o.message ?? MESSAGE, signature: "signature" in o ? o.signature : kit.sign("owner", NAMESPACES.authority, MESSAGE), verify: sshKeygenVerifier, what: "test",
  });

describe("the committed trust root", () => {
  it("lists the product owner's key as rule_owner and nobody else's, so any other key's signature is refused", () => {
    const committed = parseTrustRoot(JSON.parse(readFileSync(join(process.cwd(), TRUST_ROOT_PATH), "utf8")));
    if (!committed.ok) throw new Error(committed.problems.join("; "));
    expect(committed.root.signers).toMatchObject([
      { person: "product owner", principal: "rule-owner", roles: ["rule_owner"], fingerprint: "SHA256:g+chqUqyUxsDkcvd0Lpf0gMPB0bkFlKZJbqL6pL9teQ" },
    ]);
    // The test's own key signs as the product owner: the committed root doesn't know it.
    expect(check({ root: committed.root })).toMatchObject({ ok: false, problem: expect.stringMatching(/the signature is not rule_owner product owner's/) });
    expect(personFor(committed.root, "p22_second_reviewer")).toBeNull();
    expect(personFor(committed.root, "source_reviewer")).toBeNull();
  });

  it("with no key, fails every signature check closed", () => {
    expect(check({ root: { signers: [] } })).toMatchObject({ ok: false, problem: expect.stringMatching(/names no key for rule_owner product owner; the owner must provision it/) });
  });

  it("refuses a missing, malformed or ambiguous trust root", () => {
    expect(parseTrustRoot(undefined)).toMatchObject({ ok: false, problems: [expect.stringMatching(/no trust root/)] });
    expect(parseTrustRoot({ ...trustRootJson([]), extra: 1 })).toMatchObject({ ok: false });
    const bad = (signers: unknown[], pattern: RegExp) => {
      const parsed = root(signers);
      expect(parsed.ok, JSON.stringify(signers)).toBe(false);
      if (!parsed.ok) expect(parsed.problems.join("; ")).toMatch(pattern);
    };
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], `${keys.owner.publicKey} comment`)], /no comment/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey.replace("ssh-ed25519", "ssh-rsa"))], /not accepted/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey.replace("ssh-ed25519", "sk-ssh-ed25519@openssh.com"))], /does not name its own type/);
    bad([signerEntry(OWNER, "rule-*", ["rule_owner"], keys.owner.publicKey)], /principal/);
    bad([signerEntry(OWNER, "a,b", ["rule_owner"], keys.owner.publicKey)], /principal/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey), signerEntry(CEO, "p22", ["p22_second_reviewer"], keys.owner.publicKey)], /listed twice/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner", "p22_second_reviewer"], keys.owner.publicKey)], /rule owner .* may hold no other role/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey), signerEntry("someone else", "other", ["rule_owner"], keys.owner2.publicKey)], /more than one person holds rule_owner/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey), signerEntry("Product  Owner", "other", ["source_reviewer"], keys.owner2.publicKey)], /two principals/);
    bad([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey), signerEntry(CEO, "rule-owner", ["p22_second_reviewer"], keys.ceo.publicKey)], /names two people/);
  });

  it("allows one person two keys (a spare security key), and reports fingerprints as ssh-keygen does", () => {
    const parsed = root([signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner.publicKey), signerEntry(OWNER, "rule-owner", ["rule_owner"], keys.owner2.publicKey)]);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(signersFor(parsed.root, "rule_owner", OWNER)).toHaveLength(2);
    const key = parsePublicKey(keys.owner.publicKey);
    expect(key).toMatchObject({ type: "ssh-ed25519", fingerprint: expect.stringMatching(/^SHA256:[A-Za-z0-9+/]{43}$/) });
  });
});

describe("signatures: only the right person's trusted key, over exactly this text, for this purpose", () => {
  it("verifies the rule owner's signature over the exact text", () => {
    expect(check({})).toMatchObject({ ok: true, signer: { person: OWNER, roles: ["rule_owner"] } });
    expect(check({ role: "p22_second_reviewer", person: CEO, signature: kit.sign("ceo", NAMESPACES.authority, MESSAGE) })).toMatchObject({ ok: true });
  });

  it("refuses a missing signature, or a name with no signature behind it", () => {
    expect(check({ signature: undefined })).toMatchObject({ ok: false, problem: "test: no signature" });
    expect(check({ signature: "signed_by: product owner" })).toMatchObject({ ok: false, problem: expect.stringMatching(/not an armored SSH signature/) });
  });

  it("refuses an untrusted key, another person's trusted key, and the right key for the wrong role", () => {
    expect(check({ signature: kit.sign("intruder", NAMESPACES.authority, MESSAGE) })).toMatchObject({ ok: false, problem: expect.stringMatching(/is not rule_owner product owner's/) });
    expect(check({ signature: kit.sign("ceo", NAMESPACES.authority, MESSAGE) })).toMatchObject({ ok: false });
    expect(check({ signature: kit.sign("source", NAMESPACES.authority, MESSAGE) })).toMatchObject({ ok: false });
    // The P22 reviewer's own key, presented as the rule owner's: refused.
    expect(check({ role: "rule_owner", person: CEO, signature: kit.sign("ceo", NAMESPACES.authority, MESSAGE) })).toMatchObject({ ok: false, problem: expect.stringMatching(/names no key for rule_owner/) });
  });

  it("refuses a valid signature over other text, and one made for another purpose (namespace)", () => {
    const other = kit.sign("owner", NAMESPACES.authority, MESSAGE.replace("approve", "activate"));
    expect(check({ signature: other })).toMatchObject({ ok: false });
    expect(check({ message: `${MESSAGE} ` })).toMatchObject({ ok: false });
    for (const namespace of [NAMESPACES.operator, NAMESPACES.source_review]) {
      expect(check({ signature: kit.sign("owner", namespace, MESSAGE) }), namespace).toMatchObject({ ok: false });
    }
  });
});
