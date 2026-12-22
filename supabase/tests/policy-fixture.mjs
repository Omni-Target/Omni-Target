/**
 * A synthetic active Meta ruleset, and positive assessments under it, for the database tests that save briefs: since
 * migration 0072 a brief needs one. Every function takes `q`, the test's own query function as the database owner.
 *
 * Only one `meta` ruleset can be active in a database, so a test file activates one before its tests and retires it after
 * them (the files run one at a time). A shop here is `{ key, workspace, actor }`. Synthetic rows only.
 */
import { createHash, randomUUID } from "node:crypto";
import { buildPolicyEvidenceExtension } from "../../src/modules/policy/extension.ts";

const json = (value) => JSON.stringify(value);
export const sha = (text) => createHash("sha256").update(text, "utf8").digest("hex");
export const canonicalJson = (v) => (Array.isArray(v) ? `[${v.map(canonicalJson).join(",")}]` : v && typeof v === "object"
  ? `{${Object.keys(v).sort().map((k) => `${json(k)}:${canonicalJson(v[k])}`).join(",")}}` : json(v));
export const DAY = 86_400;
export const fromNow = (seconds) => new Date(Date.now() + seconds * 1000).toISOString();

const call = async (q, [fn, ...args]) => (await q(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`, args))[0].result;

// ── The ruleset ──────────────────────────────────────────────────────────────

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const TAXONOMY = "a".repeat(64);
/** Registers and approves a new one. */
export async function approvedRuleset(q) {
  const version = Math.floor(Math.random() * 999_999) + 1;
  const content = canonicalJson({
    schema_version: 1, channel: "meta", version, status: "draft", taxonomy: { release: "2026-08", snapshot_sha256: TAXONOMY },
    freshness: { hard_limit_days: 90, review_warning_days: 60 }, sources: [{ id: "synthetic", retrieved_at: fromNow(-10 * DAY), dated_version: "2026-12-01" }],
  });
  const r = { version, sha256: sha(content) };
  await call(q, ["policy_register_ruleset", "meta", version, content, r.sha256, COMMIT, `meta/v${version}.json`, TAXONOMY, "author_a"]);
  await call(q, ["policy_approve_ruleset", "meta", version, r.sha256, "approver_b", "SYNTHETIC-1"]);
  return r;
}
export const activate = (r) => ["policy_activate_ruleset", "meta", r.version, r.sha256, COMMIT, "approver_b", "Synthetic."];
export const retire = (r) => ["policy_retire_ruleset", "meta", r.version, r.sha256, "approver_b"];
/** Registers, approves and activates one. */
export async function activeRuleset(q) {
  const r = await approvedRuleset(q);
  await call(q, activate(r));
  return r;
}
export async function retireActiveRuleset(q) {
  const [row] = await q("select version, content_sha256 as sha256 from public.policy_rulesets where channel = 'meta' and status = 'active'");
  if (row) await call(q, retire(row));
}

// ── An assessment ────────────────────────────────────────────────────────────

const NAMED = [
  { owner_type: "product", namespace: "custom", key: "absent", metaobject: null },
  { owner_type: "product", namespace: "custom", key: "ref", metaobject: { type: "t", fields: ["f"] } },
];

/**
 * An assessment of one of the shop's products as the service records it, from the stored package named and the catalogue
 * as it is now, and the p_policy it gives a commit. The extension is built by the module's own builder.
 */
export async function assess(q, s, ruleset, pkg, { product = 1, assessedAt = fromNow(0), hardLimit = fromNow(80 * DAY), answers = [], authorisations = [], counted = {}, decision = "allow_with_constraints" } = {}) {
  const scope = [s.key, product];
  const built = buildPolicyEvidenceExtension({
    packageSha256: pkg.sha256, rulesetSha256: ruleset.sha256, taxonomy: { release: "2026-08", sha256: TAXONOMY }, shopKey: s.key, named: NAMED,
    mirror: {
      product: (await q("select * from public.products where shop_key = $1 and shopify_id = $2", scope))[0],
      variants: await q("select * from public.product_variants where shop_key = $1 and product_shopify_id = $2", scope),
      metafields: await q("select * from public.metafields where shop_key = $1 and owner_type = 'product' and owner_shopify_id = $2", scope),
      metaobjects: await q("select * from public.metaobjects where shop_key = $1", [s.key]),
    },
  });
  await call(q, ["policy_record_evidence_extension", s.workspace, s.actor, product, json({ sha256: built.sha256, canonical: built.canonical })]);
  const withhold = decision === "withhold";
  const constraints = withhold ? [] : [{ type: "min_age", value: 21, rule_id: "synthetic" }];
  const key = sha(randomUUID());
  const recorded = await call(q, ["policy_record_assessment", s.workspace, s.actor, product, json({
    assessment_key: key, channel: "meta", channel_mode: "required", evidence_package_sha256: pkg.sha256, extension_sha256: built.sha256, ruleset_sha256: ruleset.sha256,
    registry_sha256: "1".repeat(64), taxonomy_sha256: TAXONOMY, answers_sha256: "2".repeat(64), authorisations_sha256: "3".repeat(64), engine_version: 1, ruleset_freshness: "fresh",
    time_state: { ruleset: { status: "fresh", hard_limit_at: hardLimit }, answers: answers.map((a) => ({ question_id: a.question_id, valid: counted[a.question_id] ?? true })), authorisations: [] },
    coverage: "covered", areas: { alcohol: { outcome: withhold ? "unresolved" : "restricted", evidence: withhold ? "missing" : "sufficient" } }, requirements: [], constraints,
    decision, primary_reason: withhold ? "unresolved" : "restricted", reasons: [], inputs: { channel: "meta", assessed_at: assessedAt, answers, authorisations }, output: { decision }, assessed_at: assessedAt,
  })]);
  const ids = async (table, where) => (await q(`select id from public.${table} where shop_key = $1 ${where} order by id`, [s.key])).map((r) => r.id);
  return {
    assessment_id: recorded.id, assessment_key: key, constraints,
    answer_ids: await ids("policy_review_answers", `and product_shopify_id = ${product}`), authorisation_ids: await ids("policy_authorisation_records", ""),
  };
}

/** What a commit needs to save a brief, for tests of something else: a product of the shop's, its stored package, its assessment. */
export async function briefInputs(q, s, ruleset, product = 9001) {
  await q(`insert into public.products (shop_key, shopify_id, title, status, shopify_updated_at) values ($1, $2, 'Lamp', 'active', '2026-11-01T00:00:00Z')
           on conflict do nothing`, [s.key, product]);
  const canonical = canonicalJson({ schema_version: 1, captured_at: "2026-12-01T10:00:00.000Z", workspace: { id: s.workspace }, shop: { shop_key: s.key },
    product: { shopify_id: product, title: "Lamp" }, facts: [], calculated: { economics: null, assessment: null } });
  const evidence = { sha256: sha(canonical), canonical };
  await call(q, ["store_evidence_package", s.workspace, s.actor, product, json(evidence)]);
  return { evidence, policy: await assess(q, s, ruleset, evidence, { product }) };
}
