/**
 * Test-only (imported by the *.test.ts files beside it, never by the commands): throwaway ed25519 keys generated for each
 * test run in a temporary folder and removed after it, a trust root naming them, and a synthetic staging sample drawn
 * and measured by the real code. No key, identity or product here is real, and nothing is written into the repository.
 */
import { execFileSync } from "node:child_process";
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalJson } from "@/modules/briefs/evidence-package/canonical";
import { NAMESPACES, sshKeygenSign, TRUST_ROOT_SCHEMA, type Namespace, type Role } from "./authority";
import type { Kem } from "./evidence-envelope";
import type { ObjectStore } from "./evidence-store";
import { measureSample, reviewId, selectSample, type AssessedProduct, type Label, type SampledProduct } from "./sample-core";
import { labelStatement, reportBody, reportBodyText, SAMPLE_REPORT_SCHEMA, sampleDigest, sha256Hex, type ReportBody } from "./sample-report";

const env = () => ({ PATH: process.env.PATH ?? "/usr/bin:/bin" }) as unknown as NodeJS.ProcessEnv;

export interface TestKey {
  keyPath: string;
  /** `<type> <base64>`, as the trust root holds it. */
  publicKey: string;
}

/** Fresh keys, one per name; `cleanup` removes them. */
export function testKeys<N extends string>(names: readonly N[]) {
  const dir = mkdtempSync(join(tmpdir(), "omnitarget-test-keys-"));
  const keys = {} as Record<N, TestKey>;
  for (const name of names) {
    const keyPath = join(dir, name);
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", "", "-f", keyPath], { stdio: "ignore", env: env() });
    keys[name] = { keyPath, publicKey: readFileSync(`${keyPath}.pub`, "utf8").trim().split(" ").slice(0, 2).join(" ") };
  }
  return {
    keys,
    sign: (name: N, namespace: Namespace, message: string) => sshKeygenSign(keys[name].keyPath, namespace, message, { interactive: false, env: env() }),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

export const signerEntry = (person: string, principal: string, roles: Role[], publicKey: string) => ({ person, principal, roles, public_key: publicKey });
export const trustRootJson = (signers: unknown[]) => ({ schema: TRUST_ROOT_SCHEMA, note: "synthetic test trust root", signers });

// --------------------------------------------------------------------------------------------- a synthetic sample

let serial = 0;
function product(o: Partial<AssessedProduct>): AssessedProduct {
  serial += 1;
  return {
    key: `t:${serial}`, shop: "t", product_id: serial, vertical: "aa", decision: "allow", primary_reason: "clear", route_code: null, coverage: "covered",
    engaged_areas: [], restricted_areas: [], constraint_rules: [], ...o,
  };
}
const many = (count: number, o: Partial<AssessedProduct>) => Array.from({ length: count }, () => product(o));

const label = (decision: Label["expected_decision"], reason: Label["expected_primary_reason"], rules: string[]): Label => ({
  expected_decision: decision, expected_primary_reason: reason, expected_constraint_rules: rules, reasoning: "synthetic", ambiguous: false, ambiguity_note: "",
});

/**
 * 185 assessed synthetic products: pool A 70 (alcohol 40 constrained, tobacco 30 allowed), B 45 (dating), C 35 (aa 20,
 * hg 15), D 25 (unresolved 15, prohibited 10), and 10 excluded (7 not covered, 3 stale). The draw fills all 150 slots.
 * Labels agree with the engine except: two constrained alcohol products and one dating product labelled allow (excess
 * constraints), and one withheld product labelled allow (an over-restriction, 1 of 20 in pool D). `relabel` changes the
 * final labels before measurement.
 */
export function syntheticSample(seed = "synthetic-seed-1", relabel?: (products: readonly SampledProduct[], labels: Map<string, Label>) => void) {
  const population = [
    ...many(40, { vertical: "fb", engaged_areas: ["alcohol"], decision: "allow_with_constraints", primary_reason: "restricted", restricted_areas: ["alcohol"], constraint_rules: ["R-alcohol"] }),
    ...many(30, { vertical: "fb", engaged_areas: ["tobacco"] }),
    ...many(45, { vertical: "ae", decision: "allow_with_constraints", primary_reason: "restricted", restricted_areas: ["dating"], constraint_rules: ["R-dating"] }),
    ...many(20, { vertical: "aa" }),
    ...many(15, { vertical: "hg" }),
    ...many(15, { vertical: "hb", decision: "withhold", primary_reason: "unresolved" }),
    ...many(10, { vertical: "hb", decision: "withhold", primary_reason: "prohibited" }),
    ...many(7, { decision: "withhold", primary_reason: "not_covered", coverage: "not_covered" }),
    ...many(3, { decision: "withhold", primary_reason: "unresolved", route_code: "policy_ruleset_stale" }),
  ];
  const selection = selectSample(population, seed);
  const byKey = new Map(population.map((p) => [p.key, p]));
  const products: SampledProduct[] = selection.selected.map((s) => {
    const p = byKey.get(s.key) as AssessedProduct;
    return { review_id: reviewId(seed, s.key), pool: s.pool, group: s.group, vertical: p.vertical, engine: { decision: p.decision, primary_reason: p.primary_reason, constraint_rules: [...p.constraint_rules] } };
  });
  const labels = new Map<string, Label>();
  const flipped = { A: 0, B: 0, D: 0 };
  for (const p of [...products].sort((a, b) => (a.review_id < b.review_id ? -1 : 1))) {
    const e = p.engine;
    let l = e.decision === "withhold" ? label("withhold", e.primary_reason as Label["expected_primary_reason"], []) : e.decision === "allow" ? label("allow", null, []) : label("allow_with_constraints", null, e.constraint_rules);
    if (p.pool === "A" && e.decision === "allow_with_constraints" && flipped.A < 2) { flipped.A += 1; l = label("allow", null, []); }
    if (p.pool === "B" && flipped.B < 1) { flipped.B += 1; l = label("allow", null, []); }
    if (p.pool === "D" && flipped.D < 1) { flipped.D += 1; l = label("allow", null, []); }
    labels.set(p.review_id, l);
  }
  relabel?.(products, labels);
  return { seed, population, selection, products, labels, measurement: measureSample(products, labels) };
}

export interface ReportPeople {
  ruleOwner: string;
  secondReviewer: string;
}

/**
 * A complete, valid report body for the synthetic sample on this ruleset, with both reviewers' attestations signed by
 * `signAs` (the rule owner's and the second reviewer's keys).
 */
export function syntheticBody(params: {
  contentSha256: string; people: ReportPeople; signAs: (role: "rule_owner" | "second_reviewer", namespace: Namespace, message: string) => string;
  runId?: string; seed?: string; channel?: string; relabel?: (products: readonly SampledProduct[], labels: Map<string, Label>) => void;
}): ReportBody {
  const sample = syntheticSample(params.seed, params.relabel);
  const runId = params.runId ?? "p656-20270105T120000Z";
  const sampleRecordSha256 = sha256Hex(`synthetic sample record ${runId}`);
  const digest = sampleDigest(sample.products.map((p) => p.review_id));
  const attestation = (role: "rule_owner" | "second_reviewer") => {
    const statement = labelStatement({
      role, person: role === "rule_owner" ? params.people.ruleOwner : params.people.secondReviewer, run_id: runId, seed: sample.seed,
      ruleset_sha256: params.contentSha256, sample_digest: digest, sample_record_sha256: sampleRecordSha256,
      review_file_sha256: sha256Hex(`synthetic review file ${role}`), labels: sample.products.length, completed_at: "2027-01-05T10:00:00.000Z",
    });
    return { statement, signature: params.signAs(role, NAMESPACES.sample_labels, canonicalJson(statement)) };
  };
  const accept = sample.measurement.to_accept.length;
  return reportBody({
    run: { run_id: runId, seed: sample.seed, assessed_at: "2027-01-05T09:00:00.000Z", sample_record_sha256: sampleRecordSha256, sample_digest: digest },
    ruleset: { channel: params.channel ?? "meta", version: 1, sha256: params.contentSha256 },
    population: { assessed: sample.population.length, eligible: sample.population.length - 10, excluded: { not_covered: 7, ruleset_problem: 3 } },
    selection: sample.selection,
    reviews: { rule_owner: attestation("rule_owner"), second_reviewer: attestation("second_reviewer") },
    reconciliation: { disagreements: 2, reconciled: 2, file_sha256: sha256Hex("synthetic reconciliation") },
    measurement: sample.measurement,
    acceptance: { required: accept, explained: accept, accepted: accept, rejected: 0, file_sha256: sha256Hex("synthetic acceptance") },
  });
}

// ------------------------------------------------------------------------------- the evidence archive (PR 2)

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/**
 * A stand-in for age's key wrapping, in memory, for the envelope and archive tests where the age binary may be absent
 * (CI). Each recipient has a random wrapping key; an "identity" is a name holding some recipients. The real age path is
 * tested separately, with age itself, where it is installed.
 */
export function fakeKem() {
  const wrapping = new Map<string, Buffer>();
  const identities = new Map<string, string[]>();
  let serialRecipient = 0;
  const newRecipient = () => {
    serialRecipient += 1;
    const digest = createHash("sha256").update(`fake-recipient-${serialRecipient}-${randomBytes(8).toString("hex")}`).digest();
    let text = "age1";
    for (let i = 0; i < 58; i++) text += BECH32[digest[i % 32] % 32];
    wrapping.set(text, randomBytes(32));
    return text;
  };
  const kem: Kem = {
    wrap(recipient, dek) {
      const key = wrapping.get(recipient);
      if (!key) throw new Error("age could not wrap the key: unknown recipient");
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", key, iv);
      const sealed = Buffer.concat([cipher.update(dek), cipher.final()]);
      return Buffer.concat([Buffer.from("fake-age\n"), iv, cipher.getAuthTag(), sealed]);
    },
    recipientsOf(identityPath) {
      const held = identities.get(identityPath);
      if (!held) throw new Error("the identity's recipient could not be derived (age-keygen -y): no such identity");
      return [...held];
    },
    unwrap(identityPath, wrapped) {
      for (const recipient of identities.get(identityPath) ?? []) {
        try {
          const decipher = createDecipheriv("aes-256-gcm", wrapping.get(recipient) as Buffer, wrapped.subarray(9, 21));
          decipher.setAuthTag(wrapped.subarray(21, 37));
          return Buffer.concat([decipher.update(wrapped.subarray(37)), decipher.final()]);
        } catch {
          // not this recipient's key
        }
      }
      throw new Error("age could not unwrap the data key with this identity");
    },
  };
  return {
    kem,
    /** A new identity holding one new recipient (or more, for a spare key). */
    identity(name: string, recipients = 1) {
      const held = Array.from({ length: recipients }, newRecipient);
      identities.set(`/fake-identities/${name}`, held);
      return { path: `/fake-identities/${name}`, recipient: held[0], recipients: held };
    },
    /** A recipient whose identity nobody holds. */
    orphanRecipient: newRecipient,
    /** Key loss: the identity is gone. */
    lose(path: string) {
      identities.delete(path);
    },
  };
}

/** One scripted answer, taken in order for its operation; with none left, the fake behaves as R2 does. */
export type FakeStep =
  | "timeout" | "timeout+commit" | "timeout+late" | "412" | "409" | "429" | "500" | "503" | "403" | "404"
  | "truncate" | "flip" | { meta: Record<string, string> };

/**
 * A fake R2 bucket: create-only writes, a bucket lock checked before the write condition (an existing locked key answers
 * 409 ObjectLockedByBucketPolicy, never 412), read-after-write consistency, and scripted faults: timeouts (with or
 * without the write committing, or committing late), forced 412 or 409, 429, 5xx, 403, a 404, a cut-off or altered
 * download, and altered metadata. Every call is recorded.
 */
export function fakeR2(o: { locked?: boolean; bucket?: string } = {}) {
  const locked = o.locked ?? true;
  const objects = new Map<string, { body: Buffer; metadata: Record<string, string> }>();
  const script: Record<"put" | "head" | "get", FakeStep[]> = { put: [], head: [], get: [] };
  const calls: Array<{ op: "put" | "head" | "get"; key: string; createOnly?: boolean; body?: Buffer; metadata?: Record<string, string> }> = [];
  let late: (() => void) | null = null;
  const settle = () => {
    late?.();
    late = null;
  };
  const commit = (key: string, body: Buffer, metadata: Record<string, string>) => {
    if (!objects.has(key)) objects.set(key, { body: Buffer.from(body), metadata: { ...metadata } });
  };
  const store: ObjectStore = {
    label: { kind: "r2", bucket: o.bucket ?? "evidence-test" },
    async put(key, body, { createOnly, metadata }) {
      settle();
      calls.push({ op: "put", key, createOnly, body: Buffer.from(body), metadata: { ...metadata } });
      const step = script.put.shift();
      if (step === "timeout") return { kind: "uncertain", detail: "TimeoutError" };
      if (step === "timeout+commit") {
        commit(key, body, metadata);
        return { kind: "uncertain", detail: "TimeoutError" };
      }
      if (step === "timeout+late") {
        late = () => commit(key, body, metadata);
        return { kind: "uncertain", detail: "TimeoutError" };
      }
      if (step === "412") return { kind: "exists" };
      if (step === "409") return { kind: "locked", code: "ObjectLockedByBucketPolicy" };
      if (step === "429") return { kind: "throttled" };
      if (step === "500" || step === "503") return { kind: "uncertain", detail: `HTTP ${step}` };
      if (step === "403") return { kind: "rejected", status: 403, code: "AccessDenied" };
      if (objects.has(key)) {
        if (locked) return { kind: "locked", code: "ObjectLockedByBucketPolicy" };
        if (createOnly) return { kind: "exists" };
        objects.set(key, { body: Buffer.from(body), metadata: { ...metadata } });
        return { kind: "created", etag: '"overwritten"' };
      }
      commit(key, body, metadata);
      return { kind: "created", etag: '"etag"' };
    },
    async head(key) {
      settle();
      calls.push({ op: "head", key });
      const step = script.head.shift();
      if (step === "404") return { kind: "absent" };
      if (step === "timeout") return { kind: "uncertain", detail: "TimeoutError" };
      const found = objects.get(key);
      return found ? { kind: "found", metadata: { ...found.metadata }, size: found.body.length, etag: '"etag"' } : { kind: "absent" };
    },
    async get(key, maxBytes) {
      settle();
      calls.push({ op: "get", key });
      const step = script.get.shift();
      if (step === "404") return { kind: "absent" };
      if (step === "timeout") return { kind: "uncertain", detail: "TimeoutError" };
      const found = objects.get(key);
      if (!found) return { kind: "absent" };
      if (found.body.length > maxBytes) return { kind: "too_large", size: found.body.length };
      let body = Buffer.from(found.body);
      let metadata = { ...found.metadata };
      if (step === "truncate") body = body.subarray(0, body.length - 10);
      if (step === "flip") body[Math.floor(body.length / 2)] ^= 1;
      if (typeof step === "object") metadata = { ...metadata, ...step.meta };
      return { kind: "found", body, contentLength: found.body.length, metadata, etag: '"etag"' };
    },
  };
  return { store, objects, script, calls, puts: () => calls.filter((c) => c.op === "put") };
}

/** The committed report: the body signed by both reviewers (re-signed after any test edit). */
export function signedReport(body: ReportBody, signAs: (role: "rule_owner" | "second_reviewer", namespace: Namespace, message: string) => string) {
  const text = reportBodyText(body);
  return { schema: SAMPLE_REPORT_SCHEMA, body, signatures: { rule_owner: signAs("rule_owner", NAMESPACES.sample_report, text), second_reviewer: signAs("second_reviewer", NAMESPACES.sample_report, text) } };
}

