import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildEvidencePackage, parseStoredPackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { Logger } from "@/platform/logger";
import { addMonthsUtc } from "./answers";
import { registryAt } from "./corpus/harness";
import { applicableQuestions, unresolvedAreaQuestions } from "./engine";
import { buildPolicyEvidenceExtension, engineEvidence, type MirrorProduct, type MirrorReads, type MirrorVariant } from "./extension";
import { factFingerprint, isKnownFactKey } from "./facts";
import {
  ANSWER_CLOCK_SKEW_MS, DESCRIPTION_COMPANION_KEYS, DESCRIPTION_FACT_KEY, OWNER_REFUSAL_STATUS, answerValidUntil, policyAuthorisations, policyQuestions,
  recordPolicyAnswer, recordPolicyAuthorisation, revokePolicyAnswer, revokePolicyAuthorisation, truncationRuleHolds,
  type AnswerSubmission, type OwnerResult, type OwnerSession, type PolicyOwnerDeps,
} from "./owner";
import {
  PolicyDatabaseError, type ActiveRulesetRow, type AnswerRow, type AnswerToRecord, type AuthorisationToRecord, type PolicyOwnerRepository, type StoredAuthorisationRow,
  type StoredPackage,
} from "./repository";
import { loadRuleset } from "./ruleset";
import { assessProductPolicy, committedGovernance, prepareLock, type PolicyGovernance, type PolicyServiceResult } from "./service";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 6.5-5: the owner's questions, answers and authorisation records. In-memory ports keep the 0067
 * functions' rules (the owner check, the product and package checks, automatic supersession, revocation, the
 * authorisation checks), so both the module's own checks and the functions' are exercised. The ruleset is the committed
 * v1 file as an in-memory "active" fixture: v1 itself is not registered, approved or activated anywhere. Synthetic products only.
 */
const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const V1 = read("rulesets/meta/v1.json") as Json;
// The committed registry names v3. These tests run v1's file, so their copy of the registry names v1.
const registry = registryAt(read("rulesets/channels.json"), 1);
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
if (!taxonomy.ok || !registry.ok) throw new Error("governed files do not load");
const TAXONOMY_SHA = taxonomy.taxonomy.sha256;
const COMMIT = "a".repeat(40);
const REVIEW = "2026-12-07T22:14:53.100Z";
const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const SHOP_A = 7;
const SHOP_B = 8;
const A: OwnerSession = { workspaceId: "11111111-1111-4111-8111-111111111111", actorId: "user_owner" };
const B: OwnerSession = { workspaceId: "22222222-2222-4222-8222-222222222222", actorId: "user_other" };

// Synthetic products from the reference corpus.
const TEE = { title: "Plain cotton crew-neck tee", category_id: "aa-1-13-8", vendor: "Example Outfitters" };
const WINE = { title: "Tempranillo red wine 750 ml", category_id: "fb-1-1-7", vendor: "Synthetic Provisions" };
const CBD = { title: "CBD tincture 500 mg", category_id: "hb-1-9-6-10", vendor: "Fictional Wellness Supply" };
const UPDATED = "2026-12-09T10:00:00.000Z";
const SYNCED = "2026-12-10T08:00:00.000Z";

interface Ruleset { content: Json; canonical: string; sha256: string }
const rulesetOf = (content: Json): Ruleset => {
  const canonical = canonicalJson(content);
  return { content, canonical, sha256: sha256Hex(canonical) };
};
const META = rulesetOf(V1);
const governanceFor = (r: Ruleset): PolicyGovernance => ({
  registry, taxonomy,
  lock: prepareLock({ schema_version: 1, note: "test lock", activated: [{ channel: "meta", version: 1, path: "meta/v1.json", commit_sha: COMMIT, sha256: r.sha256 }] }),
  rulesetFile: (path) => (path === "meta/v1.json" ? r.content : undefined),
});
const rowFor = (r: Ruleset): ActiveRulesetRow => ({
  id: 1, channel: "meta", version: 1, status: "active", content: r.canonical, content_sha256: r.sha256, commit_sha: COMMIT, path: "meta/v1.json", taxonomy_sha256: TAXONOMY_SHA,
});

interface Item { product: MirrorProduct; variants: MirrorVariant[] }
type AnswerStored = AnswerRow & { shop: number; product: number; fact_keys: readonly string[] | null; answered_by: string };
type AuthorisationStored = StoredAuthorisationRow & { shop: number };
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const omit = <T extends object>(value: T, ...keys: string[]) => Object.fromEntries(Object.entries(value).filter(([k]) => !keys.includes(k)));

/** One world: two shops, their mirrors and packages, the active ruleset row, and the append-only answer and record tables. */
class World {
  now = NOW;
  owners = new Map<string, number>([[`${A.workspaceId}\u0000${A.actorId}`, SHOP_A], [`${B.workspaceId}\u0000${B.actorId}`, SHOP_B]]);
  items = new Map<string, Item>();
  packages = new Map<string, StoredPackage>();
  rulesets: ActiveRulesetRow[] = [rowFor(META)];
  answers: AnswerStored[] = [];
  authorisations: AuthorisationStored[] = [];
  writes: Array<{ fn: string; args: unknown }> = [];
  assessments = new Map<string, string>();
  /** The database clock's difference from the service's. */
  dbClockOffset = 0;
  private serial = 0;

  add(shop: number, id: number, p: { title: string; category_id: string | null; vendor: string }, over: Partial<MirrorProduct> = {}, variantOver: Partial<MirrorVariant> = {}) {
    const product: MirrorProduct = {
      shopify_id: id, title: p.title, vendor: p.vendor, category: null, category_id: p.category_id, description_excerpt: null, description_truncated: false,
      is_bundle: false, combined_listing_role: null, option_names: ["Title"], shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
    };
    const variants: MirrorVariant[] = [{
      shopify_id: id * 10 + 1, title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false,
      shopify_updated_at: UPDATED, synced_at: SYNCED, ...variantOver,
    }];
    this.items.set(`${shop}:${id}`, { product, variants });
    this.packages.set(`${shop}:${id}`, packageOf(shop, { product, variants }));
    return id;
  }

  /** A sync changed the product, and a brief stored a new package for it. */
  edit(shop: number, id: number, over: Partial<MirrorProduct>) {
    const item = this.items.get(`${shop}:${id}`)!;
    const product = { ...item.product, ...over };
    this.items.set(`${shop}:${id}`, { product, variants: item.variants });
    this.packages.set(`${shop}:${id}`, packageOf(shop, { product, variants: item.variants }, "2026-12-15T09:00:00.000Z"));
  }

  private id() {
    return uuid(++this.serial);
  }

  /** policy_owner_shop (0067). */
  private owner(workspaceId: string, actorId: string): number {
    const shop = this.owners.get(`${workspaceId}\u0000${actorId}`);
    if (shop === undefined) throw new PolicyDatabaseError("workspace_access_denied", "denied");
    return shop;
  }

  private answerHead(shop: number, product: number, question: string) {
    const chain = this.answers.filter((r) => r.shop === shop && r.product === product && r.question_id === question);
    return chain.find((r) => !chain.some((o) => o.supersedes === r.id));
  }

  repository(): PolicyOwnerRepository {
    return {
      now: () => this.now,
      ownedShop: async (workspaceId, actorId) => this.owners.get(`${workspaceId}\u0000${actorId}`) ?? null,
      latestPackage: async (_workspaceId, shopKey, productId) => this.packages.get(`${shopKey}:${productId}`) ?? null,
      activeRulesets: async (channel) => this.rulesets.filter((row) => row.channel === channel).map((row) => ({ ...row })),
      oldestSourceReview: async () => REVIEW,
      answers: async (shopKey, productId) =>
        this.answers.filter((r) => r.shop === shopKey && r.product === productId).map((r) => omit(r, "shop", "product", "fact_keys", "answered_by") as unknown as AnswerRow),
      authorisations: async (shopKey) => this.authorisations.filter((r) => r.shop === shopKey).map((r) => omit(r, "shop", "reference") as unknown as StoredAuthorisationRow),
      authorisationHistory: async (shopKey) => this.authorisations.filter((r) => r.shop === shopKey).map((r) => omit(r, "shop") as unknown as StoredAuthorisationRow),
      recordExtension: async (_w, _a, _p, extension) => ({ sha256: extension.sha256, created: true }),
      recordAssessment: async (_w, _a, _p, payload) => {
        const key = payload.assessment_key as string;
        const created = !this.assessments.has(key);
        if (created) this.assessments.set(key, this.id());
        return { id: this.assessments.get(key)!, assessment_key: key, assessed_at: payload.assessed_at as string, created };
      },
      // policy_record_answer (0067): owner, product and package checks; it supersedes the current head.
      recordAnswer: async (workspaceId, actorId, answer: AnswerToRecord) => {
        this.writes.push({ fn: "policy_record_answer", args: answer });
        const shop = this.owner(workspaceId, actorId);
        if (!this.items.has(`${shop}:${answer.productId}`)) throw new PolicyDatabaseError("policy_product_not_found", "product");
        if (this.packages.get(`${shop}:${answer.productId}`)?.sha256 !== answer.evidencePackageSha256) throw new PolicyDatabaseError("policy_package_not_found", "package");
        const head = this.answerHead(shop, answer.productId, answer.questionId);
        const row: AnswerStored = {
          id: this.id(), shop, product: answer.productId, question_id: answer.questionId, question_version: answer.questionVersion, action: "answer",
          supersedes: head?.id ?? null, fact_keys: answer.factKeys, fact_fingerprint: answer.factFingerprint, evidence_package_sha256: answer.evidencePackageSha256,
          answer: [...answer.answer], answered_by: actorId, answered_at: iso(this.now + this.dbClockOffset), valid_until: answer.validUntil,
        };
        this.answers.push(row);
        return { id: row.id, supersedes: row.supersedes };
      },
      // policy_revoke_answer (0067).
      revokeAnswer: async (workspaceId, actorId, productId, questionId) => {
        this.writes.push({ fn: "policy_revoke_answer", args: { productId, questionId } });
        const shop = this.owner(workspaceId, actorId);
        const head = this.answerHead(shop, productId, questionId);
        if (!head) throw new PolicyDatabaseError("policy_answer_not_found", "none");
        if (head.action === "revocation") throw new PolicyDatabaseError("policy_answer_already_revoked", "revoked");
        const row: AnswerStored = {
          id: this.id(), shop, product: productId, question_id: questionId, question_version: head.question_version, action: "revocation", supersedes: head.id,
          fact_keys: null, fact_fingerprint: null, evidence_package_sha256: null, answer: null, answered_by: actorId, answered_at: iso(this.now + this.dbClockOffset), valid_until: null,
        };
        this.answers.push(row);
        return { id: row.id, supersedes: head.id };
      },
      // policy_record_authorisation (0067): verified refused; supersession checks; product scope and holder in the shop.
      recordAuthorisation: async (workspaceId, actorId, record: AuthorisationToRecord, supersedes) => {
        this.writes.push({ fn: "policy_record_authorisation", args: { record, supersedes } });
        const shop = this.owner(workspaceId, actorId);
        if ((record as { state: string }).state === "verified") throw new PolicyDatabaseError("policy_authorisation_verified_not_accepted_v1", "verified");
        if (supersedes !== null) {
          const target = this.authorisations.find((r) => r.id === supersedes && r.shop === shop);
          if (!target) throw new PolicyDatabaseError("policy_authorisation_not_found", "none");
          if (target.requirement_type !== record.requirement_type) throw new PolicyDatabaseError("policy_authorisation_mismatch", "mismatch");
          if (this.authorisations.some((r) => r.supersedes === supersedes)) throw new PolicyDatabaseError("policy_authorisation_already_superseded", "superseded");
        }
        const inShop = (id: string) => this.items.has(`${shop}:${id}`);
        if (record.product_scope.some((p) => /^[0-9]+$/.test(p) && !inShop(p))) throw new PolicyDatabaseError("policy_product_not_found", "scope");
        if (record.holder_type === "product" && !inShop(record.holder_reference ?? "")) throw new PolicyDatabaseError("policy_product_not_found", "holder");
        const row: AuthorisationStored = { ...record, id: this.id(), shop, supersedes, recorded_at: iso(this.now) };
        this.authorisations.push(row);
        return { id: row.id, supersedes };
      },
    };
  }

  mirror(): MirrorReads {
    return {
      product: async (shopKey, productId) => this.items.get(`${shopKey}:${productId}`)?.product ?? null,
      variants: async (shopKey, productId) => this.items.get(`${shopKey}:${productId}`)?.variants ?? [],
      metafields: async () => [],
      metaobjects: async () => [],
    };
  }

  /** The product's evidence as the module builds it. */
  evidence(shop: number, id: number) {
    const item = this.items.get(`${shop}:${id}`)!;
    const stored = this.packages.get(`${shop}:${id}`)!;
    const built = buildPolicyEvidenceExtension({
      packageSha256: stored.sha256, rulesetSha256: META.sha256, taxonomy: { release: "2026-08", sha256: TAXONOMY_SHA }, shopKey: shop,
      mirror: { product: item.product, variants: item.variants, metafields: [], metaobjects: [] }, named: [],
    });
    return engineEvidence(stored.pkg, built.extension);
  }
}

function packageOf(shop: number, item: Item, capturedAt = "2026-12-10T09:00:00.000Z"): StoredPackage {
  const p = item.product;
  const source: EvidenceSource = {
    workspace_id: shop === SHOP_A ? A.workspaceId : B.workspaceId,
    shop: { shop_key: shop, shopify_shop_id: 555, myshopify_domain: `synthetic-${shop}.myshopify.com` },
    product: {
      shopify_id: Number(p.shopify_id), title: p.title, handle: null, status: "ACTIVE", product_type: null, vendor: p.vendor, category: p.category,
      category_id: p.category_id, tags: [], description_excerpt: p.description_excerpt, description_truncated: p.description_truncated,
      is_gift_card: false, published_at: null, shopify_created_at: null, shopify_updated_at: p.shopify_updated_at, synced_at: p.synced_at,
      fields_version: 1, online_store_url: null,
    },
    variants: item.variants.map((v, i) => ({
      shopify_id: Number(v.shopify_id), title: v.title, position: i + 1, selected_options: v.selected_options, price: "20.00", compare_at_price: null,
      available_for_sale: true, country_of_origin: null, province_of_origin: null, shopify_updated_at: v.shopify_updated_at, synced_at: v.synced_at,
    })),
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: [],
  };
  const pkg = buildEvidencePackage({ source, snapshot: null, capturedAt, merchantDescription: null, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const canonical = canonicalJson(pkg);
  return { sha256: sha256Hex(canonical), captured_at: capturedAt, pkg: parseStoredPackage(canonical) };
}

const quiet: Logger = { debug: () => {}, info: () => {}, warn: () => {}, error: () => {}, child: () => quiet };

function setup(over: { governance?: PolicyGovernance } = {}) {
  const world = new World();
  const deps: PolicyOwnerDeps = { repository: world.repository(), mirror: world.mirror(), governance: async () => over.governance ?? governanceFor(META), logger: quiet };
  const tee = world.add(SHOP_A, 2001, TEE);
  return { world, deps, tee };
}

const ok = <T>(result: OwnerResult<T>): T => {
  if (!result.ok) throw new Error(`refused: ${result.code} ${result.message}`);
  return result.value;
};
const code = (result: OwnerResult<unknown>) => (result.ok ? "ok" : result.code);
const questions = (deps: PolicyOwnerDeps, productId: number, session = A) => policyQuestions(session, { productId, channel: "meta" }, deps);

/** Answer as the owner would: read the questions, then repeat their package SHA-256 and fingerprint. */
async function answer(deps: PolicyOwnerDeps, productId: number, questionId: string, values: string[], over: Partial<AnswerSubmission> = {}) {
  const shown = ok(await questions(deps, productId));
  const question = shown.questions.find((q) => q.question_id === questionId);
  return recordPolicyAnswer(A, {
    productId, channel: "meta", questionId, questionVersion: question?.question_version ?? 1, answer: values,
    evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: question?.fact_fingerprint ?? "0".repeat(64), ...over,
  }, deps);
}

/** The same world on ruleset v4, the restricted list. */
function setupV4() {
  const V4 = rulesetOf(read("rulesets/meta/v4.json") as Json), at = { version: 4, path: "meta/v4.json", commit_sha: COMMIT, sha256: V4.sha256 };
  const s = setup({ governance: {
    registry: registryAt(read("rulesets/channels.json"), 4), taxonomy, rulesetFile: (path) => (path === at.path ? V4.content : undefined),
    lock: prepareLock({ schema_version: 1, note: "test lock", activated: [{ channel: "meta", ...at }] }),
  } });
  s.world.rulesets = [{ id: 4, channel: "meta", version: 4, status: "active", content: V4.canonical, content_sha256: V4.sha256, commit_sha: COMMIT, path: at.path, taxonomy_sha256: TAXONOMY_SHA }];
  return s;
}

const attestation = (over: Json = {}): Json => ({
  requirement_type: "meta_authorisation_and_certification", holder_type: "advertiser_entity", holder_reference: "Synthetic Advertiser Ltd", issuer: "LegitScript",
  reference: "LS-TEST-0001", activity_scope: ["cbd"], product_scope: [], jurisdiction_scope: ["GB"], valid_from: "2026-01-01T00:00:00.000Z",
  valid_until: "2027-06-30T00:00:00.000Z", state: "attested", ...over,
});
const recordAuth = (deps: PolicyOwnerDeps, record: unknown, supersedes: string | null = null, session = A) =>
  recordPolicyAuthorisation(session, { channel: "meta", record, supersedes }, deps);

// --------------------------------------------------------------------------------------------------- the questions

describe("the questions asked about a product (Phase 6.5, task 6.5-5)", () => {
  it("lists the questions of the requirements the product's category resolves to, with wording, options, validity and the bindings an answer repeats", async () => {
    const { world, deps, tee } = setup();
    const q = ok(await questions(deps, tee));
    expect(q.questions.map((x) => x.question_id)).toEqual(["composition_origin", "design_depiction", "species_listing"]);
    expect(q).toMatchObject({ product_id: tee, channel: "meta", ruleset: { version: 1, sha256: META.sha256 }, category: "in_snapshot", not_asked: [] });
    expect(q.evidence_package_sha256).toBe(world.packages.get(`${SHOP_A}:${tee}`)!.sha256);
    const composition = q.questions[0];
    const v1 = (V1.questions as Json[]).find((x) => x.id === "composition_origin")!;
    expect(composition).toMatchObject({ question_version: 1, text: v1.text, kind: "multi_select", valid_for_months: 12, answer: null });
    expect(composition.options).toEqual(v1.answer.options.map((o: Json) => ({ value: o.value, label: o.label })));
    expect(composition.fact_keys).toEqual([...v1.fact_keys].sort());
    expect(composition.fact_fingerprint).toBe(factFingerprint(world.evidence(SHOP_A, tee), composition.fact_keys));
    expect(world.writes).toEqual([]);
  });

  it("asks what the engine reads: engine.applicableQuestions while answers can still change the decision, and none where nothing needs an answer", async () => {
    const { world, deps, tee } = setup();
    const wine = world.add(SHOP_A, 1001, WINE);
    const cbd = world.add(SHOP_A, 3001, CBD);
    const state = loadRuleset({ kind: "loaded", path: "meta/v1.json", content: V1, recorded_sha256: META.sha256, lifecycle: "active", purpose: "guidance", oldest_source_review_at: REVIEW }, taxonomy);
    if (state.kind !== "ready") throw new Error("ruleset");
    for (const id of [tee, wine]) {
      expect(ok(await questions(deps, id)).questions.map((x) => x.question_id)).toEqual(applicableQuestions(state.ruleset, world.evidence(SHOP_A, id)).questions);
    }
    expect(ok(await questions(deps, wine))).toMatchObject({ not_asked: [], questions: [] });
    // CBD's questions apply, but an external authorisation is outstanding: no answer can clear it, so none is asked (RA-6).
    expect(applicableQuestions(state.ruleset, world.evidence(SHOP_A, cbd)).questions).toEqual(["composition_origin", "species_listing"]);
    expect(ok(await questions(deps, cbd))).toMatchObject({ not_asked: ["requirement_outstanding"], questions: [], other_answers: [] });
  });

  it("asks nothing when the category resolves nowhere: uncategorised, or outside the pinned snapshot", async () => {
    const { world, deps } = setup();
    const uncategorised = world.add(SHOP_A, 5001, { ...TEE, category_id: null });
    const unknown = world.add(SHOP_A, 5002, { ...TEE, category_id: "zz-1" });
    expect(ok(await questions(deps, uncategorised))).toMatchObject({ category: "uncategorised", not_asked: [], questions: [] });
    expect(ok(await questions(deps, unknown))).toMatchObject({ category: "not_in_snapshot", not_asked: [], questions: [] });
    expect(code(await answer(deps, uncategorised, "composition_origin", ["none"]))).toBe("policy_question_not_applicable");
  });

  it("asks nothing about a flagged bundle or a combined-listing parent, and refuses an answer about one (no bundle questions in V1)", async () => {
    const { world, deps } = setup();
    const bundle = world.add(SHOP_A, 4001, TEE, { is_bundle: true });
    const components = world.add(SHOP_A, 4002, TEE, {}, { requires_components: true });
    const parent = world.add(SHOP_A, 4003, TEE, { combined_listing_role: "parent" });
    expect(ok(await questions(deps, bundle))).toMatchObject({ not_asked: ["bundle_contents_unverifiable"], questions: [] });
    expect(ok(await questions(deps, components))).toMatchObject({ not_asked: ["bundle_contents_unverifiable"], questions: [] });
    expect(ok(await questions(deps, parent))).toMatchObject({ not_asked: ["combined_listing_composition_unverifiable"], questions: [] });
    expect(code(await answer(deps, bundle, "composition_origin", ["none"]))).toBe("policy_question_not_applicable");
    expect(world.writes).toEqual([]);
  });

  it("serves only the governed active ruleset: none active, one the committed lock and registry do not name (v1) or another taxonomy fail closed", async () => {
    const { world, deps, tee } = setup();
    world.rulesets = [];
    expect(code(await questions(deps, tee))).toBe("policy_ruleset_missing");
    world.rulesets = [rowFor(META)];
    // The committed files name v3, so a v1 row is refused.
    const unlocked: PolicyOwnerDeps = { ...deps, governance: committedGovernance };
    expect(code(await questions(unlocked, tee))).toBe("policy_ruleset_invalid");
    const submission = { productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"], evidencePackageSha256: "0".repeat(64), factFingerprint: "0".repeat(64) };
    expect(code(await recordPolicyAnswer(A, submission, unlocked))).toBe("policy_ruleset_invalid");
    expect(code(await recordAuth(unlocked, attestation()))).toBe("policy_ruleset_invalid");
    world.rulesets = [{ ...rowFor(META), taxonomy_sha256: "f".repeat(64) }];
    expect(code(await questions(deps, tee))).toBe("policy_ruleset_invalid");
    expect(world.writes).toEqual([]);
  });

  it("refuses an unknown channel, and a channel that is not assessed has no questions", async () => {
    const { deps, tee } = setup();
    for (const channel of ["myspace", "Meta; drop", ""]) expect(code(await policyQuestions(A, { productId: tee, channel }, deps)), channel).toBe("policy_channel_unknown");
    for (const channel of ["google", "email"]) expect(code(await policyQuestions(A, { productId: tee, channel }, deps)), channel).toBe("policy_channel_not_assessed");
  });

  it("needs the product's stored package, describing the product's current sync (Task 4's consistency check, no rebuild)", async () => {
    const { world, deps, tee } = setup();
    world.packages.delete(`${SHOP_A}:${tee}`);
    expect(code(await questions(deps, tee))).toBe("policy_evidence_package_missing");
    world.add(SHOP_A, tee, TEE);
    const item = world.items.get(`${SHOP_A}:${tee}`)!;
    world.items.set(`${SHOP_A}:${tee}`, { ...item, product: { ...item.product, synced_at: "2026-12-11T08:00:00.000Z", title: "Edited tee" } });
    expect(code(await questions(deps, tee))).toBe("policy_evidence_inconsistent");
    expect(world.writes).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------- ownership and isolation

describe("ownership and shop isolation", () => {
  it("serves only the owner of the workspace: another actor, another workspace or a malformed session is refused and nothing is written", async () => {
    const { world, deps, tee } = setup();
    for (const session of [
      { workspaceId: A.workspaceId, actorId: "user_intruder" }, { workspaceId: B.workspaceId, actorId: A.actorId },
      { workspaceId: "not-a-uuid", actorId: A.actorId }, { workspaceId: A.workspaceId, actorId: " " },
    ]) {
      const label = JSON.stringify(session);
      expect(code(await policyQuestions(session, { productId: tee, channel: "meta" }, deps)), label).toBe("product_not_found");
      expect(code(await revokePolicyAnswer(session, { productId: tee, questionId: "composition_origin" }, deps)), label).toBe("product_not_found");
      expect(code(await policyAuthorisations(session, deps)), label).toBe("shop_not_connected");
      expect(code(await recordAuth(deps, attestation(), null, session)), label).toBe("shop_not_connected");
      expect(code(await revokePolicyAuthorisation(session, { id: uuid(1) }, deps)), label).toBe("shop_not_connected");
    }
    expect(world.writes).toEqual([]);
  });

  it("keeps shops apart: one owner never reads or writes another shop's products, answers or records", async () => {
    const { world, deps, tee } = setup();
    world.add(SHOP_B, 9001, TEE);
    ok(await answer(deps, tee, "composition_origin", ["none"]));
    ok(await recordAuth(deps, attestation()));
    const shown = ok(await questions(deps, tee));
    expect(code(await questions(deps, tee, B))).toBe("product_not_found");
    expect(code(await recordPolicyAnswer(B, {
      productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["hemp"],
      evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: shown.questions[0].fact_fingerprint,
    }, deps))).toBe("product_not_found");
    expect(code(await revokePolicyAnswer(B, { productId: tee, questionId: "composition_origin" }, deps))).toBe("policy_answer_not_found");
    expect(ok(await policyAuthorisations(B, deps)).records).toEqual([]);
    const aRecord = world.authorisations[0].id;
    expect(code(await revokePolicyAuthorisation(B, { id: aRecord }, deps))).toBe("policy_authorisation_not_found");
    expect(code(await recordAuth(deps, attestation(), aRecord, B))).toBe("policy_authorisation_not_found");
    expect(code(await questions(deps, 9001))).toBe("product_not_found");
    expect(world.answers.map((r) => [r.shop, r.action])).toEqual([[SHOP_A, "answer"]]);
    expect(world.authorisations.map((r) => [r.shop, r.state])).toEqual([[SHOP_A, "attested"]]);
  });

  it("keeps the database's own owner check: when the function refuses the actor, nothing is recorded and the product looks unknown", async () => {
    const { world, deps, tee } = setup();
    // The app's check passes on a stale read; the function's own check (policy_owner_shop) refuses.
    const staleOwner: PolicyOwnerDeps = { ...deps, repository: { ...world.repository(), ownedShop: async () => SHOP_A } };
    const intruder = { workspaceId: A.workspaceId, actorId: "user_intruder" };
    const shown = ok(await questions(deps, tee));
    expect(code(await recordPolicyAnswer(intruder, {
      productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"],
      evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: shown.questions[0].fact_fingerprint,
    }, staleOwner))).toBe("product_not_found");
    expect(code(await revokePolicyAnswer(intruder, { productId: tee, questionId: "composition_origin" }, staleOwner))).toBe("product_not_found");
    expect(code(await recordAuth(staleOwner, attestation(), null, intruder))).toBe("shop_not_connected");
    expect(world.writes.map((w) => w.fn)).toEqual(["policy_record_answer", "policy_revoke_answer", "policy_record_authorisation"]);
    expect(world.answers).toEqual([]);
    expect(world.authorisations).toEqual([]);
  });
});

// -------------------------------------------------------------------------------------------------------- answers

describe("recording answers", () => {
  it("records option values against the question's version and fact keys, a fingerprint computed here, the stored package and a 12-month validity", async () => {
    const { world, deps, tee } = setup();
    const recorded = ok(await answer(deps, tee, "composition_origin", ["real_fur", "hemp"]));
    const keys = [...(V1.questions as Json[]).find((x) => x.id === "composition_origin")!.fact_keys].sort();
    expect(world.writes).toEqual([{ fn: "policy_record_answer", args: {
      productId: tee, questionId: "composition_origin", questionVersion: 1, factKeys: keys, factFingerprint: factFingerprint(world.evidence(SHOP_A, tee), keys),
      evidencePackageSha256: world.packages.get(`${SHOP_A}:${tee}`)!.sha256, answer: ["real_fur", "hemp"], validUntil: answerValidUntil(NOW, 12),
    } }]);
    expect(recorded).toMatchObject({ supersedes: null, question_id: "composition_origin", question_version: 1, values: ["real_fur", "hemp"], answered_at: iso(NOW), valid: true, reason: null });
    expect(Date.parse(recorded.valid_until)).toBe(addMonthsUtc(NOW - ANSWER_CLOCK_SKEW_MS, 12));
    const shown = ok(await questions(deps, tee)).questions.find((q) => q.question_id === "composition_origin")!;
    expect(shown.answer).toMatchObject({ id: recorded.id, status: "active", values: ["real_fur", "hemp"], valid: true, reason: null });
  });

  it("refuses malformed payloads before anything is written", async () => {
    const { world, deps, tee } = setup();
    const shown = ok(await questions(deps, tee));
    const base: AnswerSubmission = {
      productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"],
      evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: shown.questions[0].fact_fingerprint,
    };
    const cases: Array<[Json, string]> = [
      [{ questionId: "Composition" }, "invalid_request"], [{ questionId: "" }, "invalid_request"], [{ questionId: 7 }, "invalid_request"],
      [{ questionVersion: 0 }, "invalid_request"], [{ questionVersion: 1.5 }, "invalid_request"], [{ questionVersion: "1" }, "invalid_request"],
      [{ answer: "none" }, "policy_answer_invalid"], [{ answer: [] }, "policy_answer_invalid"], [{ answer: [1] }, "policy_answer_invalid"],
      [{ answer: ["x".repeat(65)] }, "policy_answer_invalid"], [{ answer: Array(65).fill("hemp") }, "policy_answer_invalid"],
      [{ evidencePackageSha256: "abc" }, "invalid_request"], [{ factFingerprint: "F".repeat(64) }, "invalid_request"],
      [{ productId: 0 }, "product_not_found"], [{ productId: -3 }, "product_not_found"], [{ productId: 2 ** 53 }, "product_not_found"],
    ];
    for (const [over, expected] of cases) {
      expect(code(await recordPolicyAnswer(A, { ...base, ...over } as AnswerSubmission, deps)), JSON.stringify(over)).toBe(expected);
    }
    expect(world.writes).toEqual([]);
  });

  it("accepts only the question's option values: one for a single choice, 'none' alone, no repeats and no free text", async () => {
    const { world, deps, tee } = setup();
    for (const [question, values] of [
      ["composition_origin", ["not an option"]], ["composition_origin", ["none", "hemp"]], ["composition_origin", ["hemp", "hemp"]],
      ["species_listing", ["listed", "not_listed"]], ["design_depiction", ["Fur coats are fine, trust me"]],
    ] as const) {
      expect(code(await answer(deps, tee, question, [...values])), `${question} ${values}`).toBe("policy_answer_invalid");
    }
    expect(world.writes).toEqual([]);
  });

  it("refuses an answer to another version, an unknown question or one not asked about this product", async () => {
    const { world, deps, tee } = setup();
    expect(code(await answer(deps, tee, "composition_origin", ["none"], { questionVersion: 2 }))).toBe("policy_question_version_invalid");
    expect(code(await answer(deps, tee, "unknown_question", ["none"]))).toBe("policy_question_not_found");
    expect(code(await answer(deps, tee, "alcohol_content", ["alcohol_free"]))).toBe("policy_question_not_applicable");
    expect(world.writes).toEqual([]);
  });

  it("refuses an answer given against facts or a package that are no longer current: the owner answers what they were shown", async () => {
    const { world, deps, tee } = setup();
    const before = ok(await questions(deps, tee));
    world.edit(SHOP_A, tee, { title: "Plain cotton crew-neck tee with fur trim", shopify_updated_at: "2026-12-14T10:00:00.000Z", synced_at: "2026-12-14T11:00:00.000Z" });
    const stale = { productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"] };
    expect(code(await recordPolicyAnswer(A, { ...stale, evidencePackageSha256: before.evidence_package_sha256, factFingerprint: before.questions[0].fact_fingerprint }, deps))).toBe("policy_evidence_changed");
    const after = ok(await questions(deps, tee));
    expect(code(await recordPolicyAnswer(A, { ...stale, evidencePackageSha256: after.evidence_package_sha256, factFingerprint: before.questions[0].fact_fingerprint }, deps))).toBe("policy_evidence_changed");
    expect(world.writes).toEqual([]);
    expect(ok(await recordPolicyAnswer(A, { ...stale, evidencePackageSha256: after.evidence_package_sha256, factFingerprint: after.questions[0].fact_fingerprint }, deps)).valid).toBe(true);
  });

  it("drops an answer when the facts it depends on change: the fingerprint no longer matches and the question is asked again", async () => {
    const { world, deps, tee } = setup();
    const given = ok(await answer(deps, tee, "composition_origin", ["none"]));
    world.edit(SHOP_A, tee, { description_excerpt: "Now with a rabbit-fur collar", description_truncated: true, shopify_updated_at: "2026-12-14T10:00:00.000Z", synced_at: "2026-12-14T11:00:00.000Z" });
    const shown = ok(await questions(deps, tee)).questions.find((q) => q.question_id === "composition_origin")!;
    expect(shown.answer).toMatchObject({ id: given.id, status: "active", valid: false, reason: "fingerprint_mismatch" });
    expect(shown.fact_fingerprint).not.toBe(world.answers[0].fact_fingerprint);
  });

  it("expires an answer at its valid_until", async () => {
    const { world, deps, tee } = setup();
    const given = ok(await answer(deps, tee, "composition_origin", ["none"]));
    // A year on the ruleset is past its hard limit, so nothing is asked (RA-6); the answer is still shown, apart.
    const shown = async () => {
      const q = ok(await questions(deps, tee));
      return q.questions.find((x) => x.question_id === "composition_origin")?.answer ?? q.other_answers.find((x) => x.question_id === "composition_origin");
    };
    world.now = Date.parse(given.valid_until) - 1;
    expect(await shown()).toMatchObject({ valid: true });
    world.now = Date.parse(given.valid_until);
    expect(await shown()).toMatchObject({ valid: false, reason: "expired" });
  });

  it("keeps the validity within the question's bound for any database clock within the allowed skew, across month ends and 29 February", () => {
    const instants = ["2028-02-29T23:58:00.000Z", "2028-02-29T23:59:59.999Z", "2028-03-01T00:01:00.000Z", "2027-01-31T23:58:00.000Z", "2026-12-20T12:00:00.000Z", "2027-12-31T23:57:30.000Z"];
    for (const at of instants.map(Date.parse)) {
      for (const months of [1, 12]) {
        const until = Date.parse(answerValidUntil(at, months));
        for (let offset = -ANSWER_CLOCK_SKEW_MS; offset <= ANSWER_CLOCK_SKEW_MS; offset += 15_000) {
          expect(until, `${iso(at)} ${months} ${offset}`).toBeLessThanOrEqual(addMonthsUtc(at + offset, months));
        }
        expect(until).toBeGreaterThan(addMonthsUtc(at, months) - ANSWER_CLOCK_SKEW_MS - 4 * DAY);
      }
    }
  });

  it("reports an answer the database timed outside the allowed skew as not counting, never as valid beyond its question's months", async () => {
    const { world, deps, tee } = setup();
    world.dbClockOffset = -2 * ANSWER_CLOCK_SKEW_MS;
    expect(ok(await answer(deps, tee, "composition_origin", ["none"]))).toMatchObject({ valid: false, reason: "validity_exceeds_question" });
  });

  it("supersedes: answering again appends a row that replaces the current one, and the earlier row is kept unchanged", async () => {
    const { world, deps, tee } = setup();
    const first = ok(await answer(deps, tee, "composition_origin", ["hemp"]));
    const snapshot = structuredClone(world.answers[0]);
    const second = ok(await answer(deps, tee, "composition_origin", ["none"]));
    expect(second.supersedes).toBe(first.id);
    expect(world.answers).toHaveLength(2);
    expect(world.answers[0]).toEqual(snapshot);
    const shown = ok(await questions(deps, tee)).questions.find((q) => q.question_id === "composition_origin")!;
    expect(shown.answer).toMatchObject({ id: second.id, values: ["none"], valid: true });
  });

  it("revokes: a revocation row stops the answer counting; not twice; answering again supersedes the revocation", async () => {
    const { world, deps, tee } = setup();
    const given = ok(await answer(deps, tee, "composition_origin", ["none"]));
    expect(code(await revokePolicyAnswer(A, { productId: tee, questionId: "species_listing" }, deps))).toBe("policy_answer_not_found");
    const revoked = ok(await revokePolicyAnswer(A, { productId: tee, questionId: "composition_origin" }, deps));
    expect(revoked).toMatchObject({ supersedes: given.id, product_id: tee, question_id: "composition_origin" });
    const shown = ok(await questions(deps, tee)).questions.find((q) => q.question_id === "composition_origin")!;
    expect(shown.answer).toMatchObject({ id: revoked.id, status: "revoked", values: ["none"], valid: false, reason: "not_active" });
    expect(code(await revokePolicyAnswer(A, { productId: tee, questionId: "composition_origin" }, deps))).toBe("policy_answer_already_revoked");
    expect(code(await revokePolicyAnswer(A, { productId: tee, questionId: "Bad-Id" }, deps))).toBe("invalid_request");
    const again = ok(await answer(deps, tee, "composition_origin", ["hemp"]));
    expect(again.supersedes).toBe(revoked.id);
    expect(world.answers.map((r) => r.action)).toEqual(["answer", "revocation", "answer"]);
  });

  it("applies the truncation rule: every v1 question on the description also depends on its truncation flag and updated_at; one that does not is not answered", async () => {
    expect(DESCRIPTION_COMPANION_KEYS.every(isKnownFactKey) && isKnownFactKey(DESCRIPTION_FACT_KEY)).toBe(true);
    for (const question of V1.questions as Json[]) expect(truncationRuleHolds(question.fact_keys), question.id).toBe(true);
    expect(truncationRuleHolds([DESCRIPTION_FACT_KEY, "package:product.shopify_updated_at"])).toBe(false);
    expect(truncationRuleHolds(["package:facts[product.title].text"])).toBe(true);
    const content = structuredClone(V1);
    const composition = content.questions.find((x: Json) => x.id === "composition_origin");
    composition.fact_keys = composition.fact_keys.filter((key: string) => key !== "package:facts[product.description].truncated");
    const broken = rulesetOf(content);
    const { world, deps, tee } = setup({ governance: governanceFor(broken) });
    world.rulesets = [rowFor(broken)];
    expect(code(await answer(deps, tee, "composition_origin", ["none"]))).toBe("policy_ruleset_invalid");
    expect(world.writes).toEqual([]);
  });

  it("maps the function's package and product refusals", async () => {
    const { world, deps, tee } = setup();
    const shown = ok(await questions(deps, tee));
    const failing = (raised: string): PolicyOwnerDeps => ({ ...deps, repository: { ...world.repository(), recordAnswer: async () => { throw new PolicyDatabaseError(raised, raised); } } });
    const submission = {
      productId: tee, channel: "meta", questionId: "composition_origin", questionVersion: 1, answer: ["none"],
      evidencePackageSha256: shown.evidence_package_sha256, factFingerprint: shown.questions[0].fact_fingerprint,
    };
    expect(code(await recordPolicyAnswer(A, submission, failing("policy_package_not_found")))).toBe("policy_evidence_package_missing");
    expect(code(await recordPolicyAnswer(A, submission, failing("policy_product_not_found")))).toBe("product_not_found");
    expect(code(await recordPolicyAnswer(A, submission, failing("policy_something_else")))).toBe("policy_unavailable");
  });
});

// ------------------------------------------------------------------------------------------- authorisation records

describe("authorisation records", () => {
  it("records an attestation with its typed holder and scope, and lists it as attested; nothing satisfies a requirement", async () => {
    const { world, deps } = setup();
    const recorded = ok(await recordAuth(deps, attestation()));
    expect(recorded).toEqual({ id: world.authorisations[0].id, supersedes: null, state: "attested", status: "attested", satisfies_requirement: false });
    expect(world.writes).toEqual([{ fn: "policy_record_authorisation", args: { supersedes: null, record: {
      requirement_type: "meta_authorisation_and_certification", issuer: "LegitScript", holder_type: "advertiser_entity", holder_reference: "Synthetic Advertiser Ltd",
      activity_scope: ["cbd"], product_scope: [], jurisdiction_scope: ["GB"], campaign_scope: null, reference: "LS-TEST-0001",
      valid_from: "2026-01-01T00:00:00.000Z", valid_until: "2027-06-30T00:00:00.000Z", state: "attested",
    } } }]);
    const listed = ok(await policyAuthorisations(A, deps));
    expect(listed.satisfies_requirements).toBe(false);
    expect(listed.records).toEqual([expect.objectContaining({ id: recorded.id, current: true, superseded_by: null, status: "attested", reference: "LS-TEST-0001", campaign_scope: null })]);
  });

  it("never accepts 'verified': refused before anything is read, whatever else is sent, and by the function if it were ever reached", async () => {
    const { world, deps } = setup();
    for (const record of [attestation({ state: "verified" }), { state: "verified" }, attestation({ state: "verified", requirement_type: "unknown", shop_key: 9 })]) {
      const result = await recordAuth(deps, record);
      expect(code(result)).toBe("policy_authorisation_verified_not_accepted_v1");
      expect(OWNER_REFUSAL_STATUS.policy_authorisation_verified_not_accepted_v1).toBe(422);
    }
    expect(code(await recordAuth(deps, attestation({ state: "verified" }), uuid(1)))).toBe("policy_authorisation_verified_not_accepted_v1");
    expect(code(await recordAuth(deps, attestation({ state: "revoked" })))).toBe("policy_authorisation_invalid");
    expect(world.writes).toEqual([]);
    const reached: PolicyOwnerDeps = {
      ...deps, repository: { ...world.repository(), recordAuthorisation: async () => { throw new PolicyDatabaseError("policy_authorisation_verified_not_accepted_v1", "v"); } },
    };
    expect(code(await recordAuth(reached, attestation()))).toBe("policy_authorisation_verified_not_accepted_v1");
  });

  it("validates the typed scope: requirement, holder type, activity, products, jurisdictions, reserved campaign scope and validity", async () => {
    const { world, deps } = setup();
    const cases: Array<[Json, RegExp]> = [
      [{ requirement_type: "made_up_permission" }, /not a requirement of the channel's active ruleset/],
      [{ holder_type: "meta_ad_account" }, /attaches to advertiser_entity/], [{ holder_type: "campaign" }, /attaches to advertiser_entity/], [{ holder_type: "shop" }, /holder_type/],
      [{ campaign_scope: { id: "c1" } }, /campaign_scope/], [{ campaign_scope: [] }, /campaign_scope/],
      [{ jurisdiction_scope: ["gb"] }, /jurisdiction_scope/], [{ jurisdiction_scope: ["GBR"] }, /jurisdiction_scope/],
      [{ jurisdiction_scope: ["GB", "GB"] }, /repeated value/], [{ jurisdiction_scope: Array(301).fill("GB") }, /jurisdiction_scope/],
      [{ activity_scope: ["Online Gambling"] }, /activity_scope/], [{ activity_scope: ["online_gambling:"] }, /activity_scope/],
      [{ product_scope: ["zz-99"] }, /not a node of the pinned taxonomy/], [{ product_scope: ["product-1"] }, /product_scope/], [{ product_scope: ["0123"] }, /product_scope/],
      [{ issuer: null }, /issuer: an attestation states/], [{ reference: "   " }, /reference/], [{ holder_reference: undefined }, /holder_reference: an attestation states/],
      [{ valid_until: null }, /valid_until: an attestation states/], [{ valid_until: "2026-12-01T00:00:00.000Z" }, /already passed/],
      [{ valid_until: "2027-06-30" }, /valid_until/], [{ valid_from: "2027-07-01T00:00:00.000Z" }, /must be after valid_from/],
      [{ issuer: "x".repeat(201) }, /issuer/], [{ holder_reference: "x".repeat(501) }, /holder_reference/],
      [{ shop_key: 8 }, /shop_key/], [{ workspace_id: B.workspaceId }, /workspace_id/],
    ];
    for (const [over, message] of cases) {
      const result = await recordAuth(deps, attestation(over));
      expect(code(result), JSON.stringify(over)).toBe("policy_authorisation_invalid");
      expect(result.ok ? "" : result.message, JSON.stringify(over)).toMatch(message);
    }
    expect(code(await recordAuth(deps, "a string"))).toBe("policy_authorisation_invalid");
    expect(code(await recordPolicyAuthorisation(A, { channel: "meta", record: attestation(), supersedes: "not-a-uuid" }, deps))).toBe("invalid_request");
    expect(code(await recordPolicyAuthorisation(A, { channel: "google", record: attestation(), supersedes: null }, deps))).toBe("policy_channel_not_assessed");
    expect(world.writes).toEqual([]);
  });

  it("accepts typed scope it can check: taxonomy nodes, the shop's product IDs, regions, a product holder and a 'missing' statement", async () => {
    const { world, deps, tee } = setup();
    ok(await recordAuth(deps, attestation({ product_scope: ["hb-1-9-6-10", String(tee)], jurisdiction_scope: ["GB", "US-CA"], activity_scope: ["cbd", "online_gambling:sports_betting"] })));
    ok(await recordAuth(deps, { requirement_type: "external_product_approval", holder_type: "product", holder_reference: String(tee), state: "missing" }));
    ok(await recordAuth(deps, { requirement_type: "meta_authorisation", holder_type: "meta_ad_account", state: "missing" }));
    expect(world.authorisations.map((r) => r.state)).toEqual(["attested", "missing", "missing"]);
    // A product ID or a product holder that is not the shop's is refused by the function.
    expect(code(await recordAuth(deps, attestation({ product_scope: ["999999"] })))).toBe("product_not_found");
    expect(code(await recordAuth(deps, { requirement_type: "external_product_approval", holder_type: "product", holder_reference: "999999", state: "missing" }))).toBe("product_not_found");
    expect(code(await recordAuth(deps, { requirement_type: "external_product_approval", holder_type: "product", holder_reference: "Bottle", state: "missing" }))).toBe("policy_authorisation_invalid");
    expect(world.authorisations).toHaveLength(3);
  });

  it("supersedes a standing record of the same requirement only, append-only", async () => {
    const { world, deps } = setup();
    const first = ok(await recordAuth(deps, attestation()));
    const renewed = ok(await recordAuth(deps, attestation({ valid_until: "2028-06-30T00:00:00.000Z", reference: "LS-TEST-0002" }), first.id));
    expect(renewed.supersedes).toBe(first.id);
    expect(code(await recordAuth(deps, attestation(), first.id))).toBe("policy_authorisation_already_superseded");
    expect(code(await recordAuth(deps, { requirement_type: "meta_authorisation", holder_type: "meta_ad_account", state: "missing" }, renewed.id))).toBe("policy_authorisation_mismatch");
    expect(code(await recordAuth(deps, attestation(), uuid(999)))).toBe("policy_authorisation_not_found");
    const listed = ok(await policyAuthorisations(A, deps)).records;
    expect(listed.map((r) => [r.reference, r.current, r.superseded_by])).toEqual([["LS-TEST-0001", false, renewed.id], ["LS-TEST-0002", true, null]]);
    expect(world.authorisations).toHaveLength(2);
  });

  it("revokes a standing record with a row that keeps its requirement, holder and scope; not twice, and not a replaced one", async () => {
    const { world, deps, tee } = setup();
    const recorded = ok(await recordAuth(deps, attestation({ product_scope: [String(tee)] })));
    const revoked = ok(await revokePolicyAuthorisation(A, { id: recorded.id }, deps));
    expect(revoked).toEqual({ id: world.authorisations[1].id, supersedes: recorded.id, state: "revoked", status: "revoked", satisfies_requirement: false });
    expect(omit(world.authorisations[1], "id", "supersedes", "recorded_at", "state")).toEqual(omit(world.authorisations[0], "id", "supersedes", "recorded_at", "state"));
    expect(code(await revokePolicyAuthorisation(A, { id: revoked.id }, deps))).toBe("policy_authorisation_already_revoked");
    expect(code(await revokePolicyAuthorisation(A, { id: recorded.id }, deps))).toBe("policy_authorisation_already_superseded");
    expect(code(await revokePolicyAuthorisation(A, { id: "nope" }, deps))).toBe("invalid_request");
    const listed = ok(await policyAuthorisations(A, deps)).records;
    expect(listed.map((r) => [r.state, r.status, r.current])).toEqual([["attested", "attested", false], ["revoked", "revoked", true]]);
  });

  it("refuses to revoke a record whose scope names a product that has left the store (the function's product check; documented)", async () => {
    const { world, deps, tee } = setup();
    const recorded = ok(await recordAuth(deps, attestation({ product_scope: [String(tee)] })));
    world.items.delete(`${SHOP_A}:${tee}`);
    expect(code(await revokePolicyAuthorisation(A, { id: recorded.id }, deps))).toBe("policy_authorisation_scope_product_missing");
    expect(world.authorisations).toHaveLength(1);
  });

  it("reports an attestation past its valid_until as expired", async () => {
    const { world, deps } = setup();
    ok(await recordAuth(deps, attestation()));
    world.now = Date.parse("2027-06-30T00:00:00.000Z");
    expect(ok(await policyAuthorisations(A, deps)).records[0].status).toBe("expired");
  });
});

// ------------------------------------------------------------------------------------------- assessment inputs

describe("answers and records change the next on-demand assessment's key, and never decide by themselves", () => {
  type Assessed = Extract<PolicyServiceResult, { kind: "assessed" }>;
  const assess = async (deps: PolicyOwnerDeps, productId: number): Promise<Assessed> => {
    const result = await assessProductPolicy({ workspaceId: A.workspaceId, actorId: A.actorId, productId, channel: "meta" }, deps);
    if (result.kind !== "assessed") throw new Error(JSON.stringify(result));
    return result;
  };

  it("gives a new key after an answer is recorded, superseded or revoked; the owner endpoints record no assessment themselves", async () => {
    const { world, deps, tee } = setup();
    const keys = [(await assess(deps, tee)).assessment.assessment_key];
    const recorded = world.assessments.size;
    ok(await answer(deps, tee, "composition_origin", ["none"]));
    ok(await answer(deps, tee, "design_depiction", ["none"]));
    expect(world.assessments.size).toBe(recorded);
    const cleared = await assess(deps, tee);
    expect(cleared.result).toMatchObject({ decision: "allow", primary_reason: "clear" });
    keys.push(cleared.assessment.assessment_key);
    // Allowed now, so no question is actionable: changing an answer takes a revocation first (RA-6).
    expect(code(await answer(deps, tee, "design_depiction", ["political"]))).toBe("policy_question_not_actionable");
    ok(await revokePolicyAnswer(A, { productId: tee, questionId: "design_depiction" }, deps));
    const revoked = await assess(deps, tee);
    expect(revoked.result).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });
    keys.push(revoked.assessment.assessment_key);
    ok(await answer(deps, tee, "design_depiction", ["political"]));
    keys.push((await assess(deps, tee)).assessment.assessment_key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives a new key after a record is attested, revoked or expires, while the requirement stays outstanding: an attestation never satisfies it", async () => {
    const { world, deps } = setup();
    const cbd = world.add(SHOP_A, 3001, CBD);
    const requirement = (r: Assessed) => r.result.assessment.requirements.find((x) => x.kind === "external_authorisation" && x.template === "meta_authorisation_and_certification");
    const before = await assess(deps, cbd);
    expect(requirement(before)).toMatchObject({ status: "required" });
    const recorded = ok(await recordAuth(deps, attestation()));
    const attested = await assess(deps, cbd);
    expect(requirement(attested)).toMatchObject({ status: "attested" });
    ok(await revokePolicyAuthorisation(A, { id: recorded.id }, deps));
    const revoked = await assess(deps, cbd);
    expect(requirement(revoked)).toMatchObject({ status: "revoked" });
    ok(await recordAuth(deps, attestation({ valid_until: "2026-12-21T00:00:00.000Z" })));
    const live = await assess(deps, cbd);
    world.now = Date.parse("2026-12-21T00:00:00.000Z");
    const expired = await assess(deps, cbd);
    expect(requirement(expired)).toMatchObject({ status: "expired" });
    const all = [before, attested, revoked, live, expired];
    expect(new Set(all.map((r) => r.assessment.assessment_key)).size).toBe(all.length);
    expect(all.map((r) => r.result.decision)).toEqual(all.map(() => before.result.decision));
    expect(before.result.decision).toBe("withhold");
  });
});

// --------------------------------------------------------------------------- OT-ONEOFF-01, PR C (RA-6; AC15)

describe("questions are actionable only (OT-ONEOFF-01 PR C; RA-6; AC15)", () => {
  it("asks only the questions of the areas still unresolved, and lists the answers to the others apart", async () => {
    const { world, deps, tee } = setup();
    ok(await answer(deps, tee, "composition_origin", ["real_fur"]));
    ok(await answer(deps, tee, "design_depiction", ["none"]));
    const q = ok(await questions(deps, tee));
    // Only "animals" is unresolved now: design_depiction's areas are settled, so it is not asked again.
    expect(q.questions.map((x) => x.question_id)).toEqual(["composition_origin", "species_listing"]);
    expect(q.not_asked).toEqual([]);
    expect(q.other_answers.map((x) => [x.question_id, x.status, x.valid, x.values])).toEqual([["design_depiction", "active", true, ["none"]]]);
    // The engine's own resolution: a subset of applicableQuestions, and nothing when no area is unresolved.
    const state = loadRuleset({ kind: "loaded", path: "meta/v1.json", content: V1, recorded_sha256: META.sha256, lifecycle: "active", purpose: "guidance", oldest_source_review_at: REVIEW }, taxonomy);
    if (state.kind !== "ready") throw new Error("ruleset");
    const evidence = world.evidence(SHOP_A, tee);
    expect(unresolvedAreaQuestions(state.ruleset, evidence, { areas: {} }).questions).toEqual([]);
    expect(unresolvedAreaQuestions(state.ruleset, evidence, { areas: { animals: { outcome: "unresolved", evidence: "missing", resolved_at: "x", rules: [], grey_zone: null, signals: [] } } }).questions)
      .toEqual(["composition_origin", "species_listing"]);
    // An answer to a question asked now is recorded.
    ok(await answer(deps, tee, "species_listing", ["not_listed"]));
  });

  it("asks nothing once the product is allowed, refuses an answer and writes nothing, and still lets the owner revoke", async () => {
    const { world, deps, tee } = setup();
    ok(await answer(deps, tee, "composition_origin", ["none"]));
    ok(await answer(deps, tee, "design_depiction", ["none"]));
    const q = ok(await questions(deps, tee));
    expect(q).toMatchObject({ not_asked: ["not_withheld"], questions: [] });
    expect(q.other_answers.map((x) => x.question_id)).toEqual(["composition_origin", "design_depiction"]);
    const writes = world.writes.length;
    expect(code(await answer(deps, tee, "species_listing", ["not_listed"]))).toBe("policy_question_not_actionable");
    expect(OWNER_REFUSAL_STATUS.policy_question_not_actionable).toBe(409);
    expect(world.writes.length).toBe(writes);
    ok(await revokePolicyAnswer(A, { productId: tee, questionId: "design_depiction" }, deps));
    const after = ok(await questions(deps, tee));
    expect(after.questions.map((x) => x.question_id)).toEqual(["composition_origin", "design_depiction", "species_listing"]);
    expect(after.questions.find((x) => x.question_id === "design_depiction")!.answer).toMatchObject({ status: "revoked" });
  });

  it("asks nothing about a product no answer can clear (prohibited or a requirement outstanding), refusing answers without writing", async () => {
    const { world, deps, tee } = setup();
    const cbd = world.add(SHOP_A, 3001, CBD);
    expect(code(await answer(deps, cbd, "composition_origin", ["none"]))).toBe("policy_question_not_actionable");
    ok(await answer(deps, tee, "design_depiction", ["political"]));
    const q = ok(await questions(deps, tee));
    expect(q).toMatchObject({ not_asked: ["prohibited", "requirement_outstanding"], questions: [] });
    expect(q.other_answers.map((x) => x.question_id)).toEqual(["design_depiction"]);
    const writes = world.writes.length;
    expect(code(await answer(deps, tee, "composition_origin", ["none"]))).toBe("policy_question_not_actionable");
    expect(world.writes.length).toBe(writes);
    ok(await revokePolicyAnswer(A, { productId: tee, questionId: "design_depiction" }, deps));
    expect(ok(await questions(deps, tee)).questions.map((x) => x.question_id)).toEqual(["composition_origin", "design_depiction", "species_listing"]);
  });

  it("asks nothing while the ruleset is stale, but keeps the answers visible and revocable", async () => {
    const { world, deps, tee } = setup();
    ok(await answer(deps, tee, "composition_origin", ["none"]));
    world.now = Date.parse(REVIEW) + 91 * DAY;
    const q = ok(await questions(deps, tee));
    expect(q).toMatchObject({ not_asked: ["policy_ruleset_stale"], questions: [] });
    expect(q.other_answers.map((x) => [x.question_id, x.status])).toEqual([["composition_origin", "active"]]);
    const writes = world.writes.length;
    expect(code(await answer(deps, tee, "design_depiction", ["none"]))).toBe("policy_question_not_actionable");
    expect(world.writes.length).toBe(writes);
    ok(await revokePolicyAnswer(A, { productId: tee, questionId: "composition_origin" }, deps));
    expect(ok(await questions(deps, tee)).other_answers).toEqual([]);
  });
});

describe("the questionnaire of the restricted list (ruleset v4)", () => {
  const ids = async (deps: PolicyOwnerDeps, id: number) => ok(await questions(deps, id)).questions.map((q) => q.question_id);
  const GENERAL = ["animal_kind", "drug_kind", "health_kind", "product_kind", "service_kind", "weapon_kind"];

  it("asks a product without a category, keeps each answer, and asks for its category once it may go ahead", async () => {
    const { world, deps } = setupV4(), id = world.add(SHOP_A, 5001, { title: "Woven basket", category_id: null, vendor: "Example" });
    const first = ok(await questions(deps, id));
    expect(first).toMatchObject({ category: "uncategorised", requirements: ["REQ-product-kind"], category_name: { question_id: "category_name", kind: "text", options: [], answer: null } });
    expect(first.questions.map((q) => q.question_id)).toEqual(GENERAL);
    // Halfway: the answer is there when the merchant comes back.
    ok(await answer(deps, id, "product_kind", ["weapons"]));
    expect(ok(await questions(deps, id)).questions.find((q) => q.question_id === "product_kind")!.answer).toMatchObject({ status: "active", valid: true, values: ["weapons"] });
    ok(await answer(deps, id, "product_kind", ["none"]));
    const done = ok(await questions(deps, id));
    expect(done).toMatchObject({ not_asked: ["not_withheld"], questions: [] });
    expect(code(await answer(deps, id, "product_kind", ["alcohol"]))).toBe("policy_question_not_actionable");
    const name = done.category_name!, given = { questionVersion: name.question_version, factFingerprint: name.fact_fingerprint };
    ok(await answer(deps, id, "category_name", ["Storage basket"], given));
    expect(code(await answer(deps, id, "category_name", ["x"], given))).toBe("policy_answer_invalid");
    const named = ok(await questions(deps, id));
    expect(named.category_name!.answer!.values).toEqual(["Storage basket"]);
    expect(named.other_answers.map((a) => a.question_id)).toEqual(["product_kind"]);
  });

  it("holds an unsure answer, and lets the merchant settle it later", async () => {
    const { world, deps } = setupV4(), id = world.add(SHOP_A, 5002, { title: "Woven basket", category_id: null, vendor: "Example" });
    ok(await answer(deps, id, "product_kind", ["unsure"]));
    expect(ok(await questions(deps, id)).questions.find((q) => q.question_id === "product_kind")!.answer!.values).toEqual(["unsure"]);
    ok(await answer(deps, id, "product_kind", ["none"]));
    expect(await ids(deps, id)).toEqual([]);
  });

  it("stops asking once Shopify has a category, without a new start", async () => {
    const { world, deps } = setupV4(), id = world.add(SHOP_A, 5003, { title: "All-mountain snowboard", category_id: null, vendor: "Example" });
    ok(await answer(deps, id, "product_kind", ["unsure"]));
    world.edit(SHOP_A, id, { category_id: "sg-4-17-2-6" });
    expect(ok(await questions(deps, id))).toMatchObject({ category: "in_snapshot", not_asked: ["not_withheld"], questions: [], category_name: null });
  });

  it("asks the category's own questions first, what is in a bundle, and the limits last", async () => {
    const { world, deps, tee } = setupV4();
    expect(await ids(deps, tee)).toEqual(["composition_origin", "design_depiction", "species_listing"]);
    const set = world.add(SHOP_A, 5004, { title: "Gift set", category_id: "sg-4-17-2-6", vendor: "Example" }, { is_bundle: true });
    expect(await ids(deps, set)).toEqual(GENERAL);
    const wine = world.add(SHOP_A, 5005, WINE);
    expect(await ids(deps, wine)).toEqual(["audience_age", "audience_countries"]);
    ok(await answer(deps, wine, "audience_age", ["yes"]));
    ok(await answer(deps, wine, "audience_countries", ["no"]));
    expect(await ids(deps, wine)).toEqual(["audience_countries"]);
    ok(await answer(deps, wine, "audience_countries", ["yes"]));
    expect(ok(await questions(deps, wine))).toMatchObject({ not_asked: ["not_withheld"], questions: [] });
  });

  it("asks nothing about a product Meta bans", async () => {
    const { world, deps } = setupV4(), id = world.add(SHOP_A, 5006, { title: "Cigars", category_id: "fb-3-4", vendor: "Example" });
    expect(ok(await questions(deps, id))).toMatchObject({ not_asked: ["prohibited"], questions: [], category_name: null });
  });
});
