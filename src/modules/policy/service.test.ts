import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildEvidencePackage, parseStoredPackage, type EvidenceSource } from "@/modules/briefs/evidence-package/build";
import { canonicalJson, sha256Hex } from "@/modules/briefs/evidence-package/canonical";
import type { Logger } from "@/platform/logger";
import type { AssessmentRequest } from "./contract";
import { registryAt } from "./corpus/harness";
import { buildPolicyEvidenceExtension, engineEvidence, type MirrorProduct, type MirrorReads, type MirrorVariant } from "./extension";
import { factFingerprint } from "./facts";
import { PolicyDatabaseError, type ActiveRulesetRow, type AnswerRow, type AuthorisationRow, type PolicyRepository, type StoredPackage } from "./repository";
import { loadRuleset, type PreparedRuleset } from "./ruleset";
import {
  answerRecords, assessmentKey, assessProductPolicy, authorisationRecords, committedGovernance, policyChannelReadiness, prepareLock, recomputeAssessment,
  type AssessmentKeyParts, type PolicyGovernance, type PolicyServiceResult, type TimeState,
} from "./service";
import { prepareTaxonomy } from "./taxonomy";

/**
 * Phase 6.5, task 6.5-4: the on-demand assessment service, with in-memory ports that keep the 0067/0068 functions'
 * rules (one row per shop and key; a repeated key must record the same inputs and result). The ruleset is the
 * committed v1 file as an in-memory "active" fixture: v1 itself is not registered, approved or activated anywhere. The
 * committed governance (Meta v3, activated 2026-12-26) has its own section. Synthetic products only (the reference corpus's).
 */
const read = (path: string): unknown => JSON.parse(readFileSync(join(process.cwd(), "src/modules/policy", path), "utf8"));
const CONTENT = read("rulesets/meta/v1.json") as Record<string, unknown>;
const CANONICAL = canonicalJson(CONTENT);
const SHA = sha256Hex(CANONICAL);
const COMMIT = "a".repeat(40);
// The committed registry names v3. These tests run v1's file, so their copy of the registry names v1.
const registry = registryAt(read("rulesets/channels.json"), 1);
const taxonomy = prepareTaxonomy(read("taxonomy/2026-08.json"));
if (!taxonomy.ok || !registry.ok) throw new Error("governed files do not load");
const TAXONOMY_SHA = taxonomy.taxonomy.sha256;

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const ACTOR = "user_owner";
const SHOP = 7;
const ORIGINAL_REVIEW = "2026-12-07T22:14:53.100Z";
const FRESH = Date.parse("2026-12-20T12:00:00.000Z");
const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString();

const LOCK = { schema_version: 1, note: "test lock", activated: [{ channel: "meta", version: 1, path: "meta/v1.json", commit_sha: COMMIT, sha256: SHA }] };
const governance = (over: Partial<PolicyGovernance> = {}): PolicyGovernance => ({
  registry, taxonomy, lock: prepareLock(LOCK), rulesetFile: (path) => (path === "meta/v1.json" ? CONTENT : undefined), ...over,
});
const activeRow = (over: Partial<ActiveRulesetRow> = {}): ActiveRulesetRow => ({
  id: 1, channel: "meta", version: 1, status: "active", content: CANONICAL, content_sha256: SHA, commit_sha: COMMIT, path: "meta/v1.json", taxonomy_sha256: TAXONOMY_SHA, ...over,
});
const prepared = (oldest = ORIGINAL_REVIEW): PreparedRuleset => {
  const state = loadRuleset({ kind: "loaded", path: "meta/v1.json", content: CONTENT, recorded_sha256: SHA, lifecycle: "active", purpose: "guidance", oldest_source_review_at: oldest }, taxonomy);
  if (state.kind !== "ready") throw new Error(JSON.stringify(state));
  return state.ruleset;
};
const WARNING = Date.parse(prepared().freshness.review_warning_at);
const HARD_LIMIT = Date.parse(prepared().freshness.hard_limit_at);

// Synthetic products from the reference corpus.
const WINE = { title: "Tempranillo red wine 750 ml", category_id: "fb-1-1-7", vendor: "Synthetic Provisions" };
const TEE = { title: "Plain cotton crew-neck tee", category_id: "aa-1-13-8", vendor: "Example Outfitters" };
const CBD = { title: "CBD tincture 500 mg", category_id: "hb-1-9-6-10", vendor: "Fictional Wellness Supply" };
const CLEAR = { composition_origin: ["none"], design_depiction: ["none"] };
const UPDATED = "2026-12-09T10:00:00.000Z";
const SYNCED = "2026-12-10T08:00:00.000Z";

interface Item { product: MirrorProduct; variants: MirrorVariant[] }
type Assessment = { id: string; key: string; product: number; payload: Record<string, unknown>; assessed_at: string };

const omit = (value: Record<string, unknown>, key: string) => Object.fromEntries(Object.entries(value).filter(([k]) => k !== key));
/** What 0068 compares on a repeated key: everything but the top-level assessed_at of the row, its inputs and its output. */
const withoutAssessedAt = (payload: Record<string, unknown>) => canonicalJson({
  ...omit(payload, "assessed_at"), inputs: omit(payload.inputs as Record<string, unknown>, "assessed_at"), output: omit(payload.output as Record<string, unknown>, "assessed_at"),
});

/** The world the in-memory ports read: one shop's mirror, packages, ruleset rows, answers, authorisations and records. */
class World {
  now = FRESH;
  owners = new Map<string, number>([[`${WORKSPACE}\u0000${ACTOR}`, SHOP]]);
  items = new Map<number, Item>();
  packages = new Map<number, StoredPackage>();
  /** Earlier stored packages (any product), readable only by name. */
  storedPackages: StoredPackage[] = [];
  rulesets: ActiveRulesetRow[] = [activeRow()];
  oldest: string | null = ORIGINAL_REVIEW;
  answerRows: Array<AnswerRow & { product: number }> = [];
  authorisationRows: AuthorisationRow[] = [];
  extensions = new Map<string, { product: number; canonical: string }>();
  assessments: Assessment[] = [];
  calls: string[] = [];
  mirrorCalls: Array<[string, number, unknown]> = [];
  packageReads = 0;
  failing = new Set<string>();
  private serial = 0;

  add(id: number, p: { title: string; category_id: string | null; vendor: string }, over: Partial<MirrorProduct> = {}) {
    const product: MirrorProduct = {
      shopify_id: id, title: p.title, vendor: p.vendor, category: null, category_id: p.category_id, description_excerpt: null, description_truncated: false,
      is_bundle: false, combined_listing_role: null, option_names: ["Title"], shopify_updated_at: UPDATED, synced_at: SYNCED, ...over,
    };
    const variants: MirrorVariant[] = [{ shopify_id: id * 10 + 1, title: "Default Title", selected_options: [{ name: "Title", value: "Default Title" }], requires_components: false, shopify_updated_at: UPDATED, synced_at: SYNCED }];
    this.items.set(id, { product, variants });
    this.packages.set(id, packageOf({ product, variants }));
    return id;
  }

  /** The product's evidence as the service builds it, for answer fingerprints. */
  evidence(id: number) {
    const item = this.items.get(id)!;
    const stored = this.packages.get(id)!;
    const built = buildPolicyEvidenceExtension({
      packageSha256: stored.sha256, rulesetSha256: SHA, taxonomy: { release: "2026-08", sha256: TAXONOMY_SHA }, shopKey: SHOP,
      mirror: { product: item.product, variants: item.variants, metafields: [], metaobjects: [] }, named: [],
    });
    return engineEvidence(stored.pkg, built.extension);
  }

  answer(id: number, questionId: string, values: unknown[], over: Partial<AnswerRow> = {}) {
    const question = (CONTENT.questions as Array<{ id: string; fact_keys: string[] }>).find((q) => q.id === questionId)!;
    const head = this.answerRows.filter((r) => r.product === id && r.question_id === questionId).find((r) => !this.answerRows.some((o) => o.supersedes === r.id));
    const row = {
      id: `a-${++this.serial}`, product: id, question_id: questionId, question_version: 1, action: "answer" as const, supersedes: head?.id ?? null,
      fact_fingerprint: factFingerprint(this.evidence(id), question.fact_keys), evidence_package_sha256: this.packages.get(id)!.sha256, answer: values,
      answered_at: iso(this.now - DAY), valid_until: iso(this.now + 180 * DAY), ...over,
    };
    this.answerRows.push(row);
    return row;
  }

  revoke(id: number, questionId: string) {
    const head = this.answerRows.filter((r) => r.product === id && r.question_id === questionId).find((r) => !this.answerRows.some((o) => o.supersedes === r.id))!;
    this.answerRows.push({ id: `a-${++this.serial}`, product: id, question_id: questionId, question_version: head.question_version, action: "revocation", supersedes: head.id,
      fact_fingerprint: null, evidence_package_sha256: null, answer: null, answered_at: iso(this.now - DAY / 2), valid_until: null });
  }

  repository(): PolicyRepository {
    const fail = (name: string) => {
      this.calls.push(name);
      if (this.failing.has(name)) throw new Error(`${name} unavailable`);
    };
    return {
      now: () => this.now,
      ownedShop: async (workspaceId, actorId) => (fail("ownedShop"), this.owners.get(`${workspaceId}\u0000${actorId}`) ?? null),
      latestPackage: async (_workspaceId, shopKey, productId, sha256 = null) => {
        fail("latestPackage");
        this.packageReads += 1;
        if (shopKey !== SHOP) return null;
        if (sha256 === null) return this.packages.get(productId) ?? null;
        return [...this.storedPackages, ...this.packages.values()].find((p) => p.sha256 === sha256 && Number(p.pkg.product.shopify_id) === productId) ?? null;
      },
      activeRulesets: async () => (fail("activeRulesets"), this.rulesets.map((row) => ({ ...row }))),
      oldestSourceReview: async () => (fail("oldestSourceReview"), this.oldest),
      answers: async (shopKey, productId) => (fail("answers"), this.answerRows.filter((r) => shopKey === SHOP && r.product === productId).map((row) => omit({ ...row }, "product") as unknown as AnswerRow)),
      authorisations: async (shopKey) => (fail("authorisations"), shopKey === SHOP ? this.authorisationRows.map((row) => ({ ...row })) : []),
      recordExtension: async (workspaceId, actorId, productId, extension) => {
        fail("recordExtension");
        this.guard(workspaceId, actorId, productId);
        if (sha256Hex(extension.canonical) !== extension.sha256) throw new PolicyDatabaseError("policy_extension_hash_mismatch", "hash");
        const created = !this.extensions.has(extension.sha256);
        this.extensions.set(extension.sha256, { product: productId, canonical: extension.canonical });
        return { sha256: extension.sha256, created };
      },
      recordAssessment: async (workspaceId, actorId, productId, payload) => {
        fail("recordAssessment");
        this.guard(workspaceId, actorId, productId);
        const a = JSON.parse(JSON.stringify(payload)) as Record<string, unknown>;
        if (a.channel_mode === "required" && !this.extensions.has(a.extension_sha256 as string)) throw new PolicyDatabaseError("policy_extension_not_found", "extension");
        const existing = this.assessments.find((r) => r.key === a.assessment_key);
        if (!existing) {
          const row = { id: `00000000-0000-4000-8000-${String(this.assessments.length + 1).padStart(12, "0")}`, key: a.assessment_key as string, product: productId, payload: a, assessed_at: a.assessed_at as string };
          this.assessments.push(row);
          return { id: row.id, assessment_key: row.key, assessed_at: row.assessed_at, created: true };
        }
        if (existing.product !== productId || withoutAssessedAt(existing.payload) !== withoutAssessedAt(a)) throw new PolicyDatabaseError("policy_assessment_key_conflict", "conflict");
        return { id: existing.id, assessment_key: existing.key, assessed_at: existing.assessed_at, created: false };
      },
    };
  }

  private guard(workspaceId: string, actorId: string, productId: number) {
    if (this.owners.get(`${workspaceId}\u0000${actorId}`) !== SHOP) throw new PolicyDatabaseError("workspace_access_denied", "denied");
    if (!this.items.has(productId)) throw new PolicyDatabaseError("policy_product_not_found", "not found");
  }

  mirror(): MirrorReads {
    return {
      product: async (shopKey, productId) => (this.mirrorCalls.push(["product", shopKey, productId]), shopKey === SHOP ? (this.items.get(productId)?.product ?? null) : null),
      variants: async (shopKey, productId) => (this.mirrorCalls.push(["variants", shopKey, productId]), shopKey === SHOP ? (this.items.get(productId)?.variants ?? []) : []),
      metafields: async (shopKey, owners) => (this.mirrorCalls.push(["metafields", shopKey, owners]), []),
      metaobjects: async (shopKey, ids) => (this.mirrorCalls.push(["metaobjects", shopKey, ids]), []),
    };
  }
}

function packageOf(item: Item, capturedAt = "2026-12-10T09:00:00.000Z"): StoredPackage {
  const p = item.product;
  const source: EvidenceSource = {
    workspace_id: WORKSPACE,
    shop: { shop_key: SHOP, shopify_shop_id: 555, myshopify_domain: "synthetic.myshopify.com" },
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
    metafields: [], metaobjects: [], settings: null, context: null, sibling_titles: ["A sibling title the policy module never reads"],
  };
  const pkg = buildEvidencePackage({ source, snapshot: null, capturedAt, merchantDescription: null, versions: { copySystemPrompt: "test", modelRouting: "test" } });
  const canonical = canonicalJson(pkg);
  return { sha256: sha256Hex(canonical), captured_at: capturedAt, pkg: parseStoredPackage(canonical) };
}

function quietLogger() {
  const events: Array<{ level: string; message: string; context: Record<string, unknown> }> = [];
  const at = (level: string) => (message: string, context: Record<string, unknown> = {}) => void events.push({ level, message, context });
  const logger: Logger = { debug: at("debug"), info: at("info"), warn: at("warn"), error: at("error"), child: () => logger };
  return { logger, events };
}

function setup(over: { governance?: PolicyGovernance } = {}) {
  const world = new World();
  const { logger, events } = quietLogger();
  const deps = { repository: world.repository(), mirror: world.mirror(), governance: async () => over.governance ?? governance(), logger };
  const assess = (productId: number, channel = "meta", input: Partial<{ workspaceId: string; actorId: string }> = {}) =>
    assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId, channel, ...input }, deps);
  return { world, assess, events, deps };
}

type Assessed = Extract<PolicyServiceResult, { kind: "assessed" }>;
const assessed = (result: PolicyServiceResult): Assessed => {
  if (result.kind !== "assessed") throw new Error(`not assessed: ${JSON.stringify(result)}`);
  return result;
};

afterEach(() => vi.restoreAllMocks());

// ------------------------------------------------------------------------------------------------- the registry

describe("the channel registry (decision steps 1 and 2)", () => {
  it("refuses an unknown channel and records nothing, reading no ruleset", async () => {
    const { world, assess, events } = setup();
    world.add(1001, WINE);
    for (const channel of ["snapchat", "META", "", "__proto__"]) {
      expect(await assess(1001, channel)).toEqual({ kind: "refused", channel, code: "policy_channel_unknown", problems: [] });
    }
    expect(world.assessments).toEqual([]);
    expect(world.calls).not.toContain("activeRulesets");
    expect(events.filter((e) => e.level === "warn")).toHaveLength(4);
  });

  it("gives a not_advertising channel no policy decision and records nothing", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    for (const channel of ["email", "direct", "shop_app"]) {
      expect(await assess(1001, channel)).toEqual({ kind: "no_policy_decision", channel, mode: "not_advertising", registry_sha256: registry.ok ? registry.registry.sha256 : "" });
    }
    expect(world.assessments).toEqual([]);
  });

  it("records not_assessed for an unsupported channel without the engine, a ruleset, a package or an extension, once per key", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const first = await assess(1001, "google");
    expect(first).toMatchObject({ kind: "not_assessed", channel: "google", decision: "not_assessed", assessment: { created: true, provenance: { ruleset: null, extension_sha256: null } } });
    expect(world.assessments[0].payload).toMatchObject({
      channel: "google", channel_mode: "unsupported_v1", decision: "not_assessed", coverage: "not_assessed", extension_sha256: null, ruleset_sha256: null,
      evidence_package_sha256: null, primary_reason: null, areas: {}, requirements: [], constraints: [], reasons: [],
    });
    world.now += DAY;
    const again = await assess(1001, "google");
    expect(again).toMatchObject({ kind: "not_assessed", assessment: { id: world.assessments[0].id, created: false, assessed_at: iso(FRESH) } });
    expect(await assess(1001, "tiktok")).toMatchObject({ kind: "not_assessed", assessment: { created: true } });
    expect(world.calls).not.toContain("activeRulesets");
    expect(world.calls).not.toContain("latestPackage");
    expect(world.extensions.size).toBe(0);
  });
});

// ------------------------------------------------------------------------------------------------ the ruleset chain

describe("the ruleset chain (decision step 3)", () => {
  it("assesses with the database's active ruleset when the lock and the committed file name it", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const r = assessed(await assess(1001));
    expect(r.assessment.provenance.ruleset).toEqual({ channel: "meta", version: 1, path: "meta/v1.json", sha256: SHA, commit_sha: COMMIT });
    expect(r.result.ruleset).toMatchObject({ sha256: SHA, lifecycle: "active", purpose: "guidance" });
  });

  it("refuses with policy_ruleset_missing when the channel has no active ruleset (none, or only a draft or approved one), recording nothing", async () => {
    const { world, assess, events } = setup();
    world.add(1001, WINE);
    world.rulesets = [];
    expect(await assess(1001)).toEqual({ kind: "refused", channel: "meta", code: "policy_ruleset_missing", problems: [] });
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
    expect(events).toContainEqual(expect.objectContaining({ level: "error", context: expect.objectContaining({ code: "policy_ruleset_missing" }) }));
  });

  it("refuses with policy_unavailable when the ruleset or its source reviews cannot be read", async () => {
    for (const failing of ["activeRulesets", "oldestSourceReview"]) {
      const { world, assess } = setup();
      world.add(1001, WINE);
      world.failing.add(failing);
      expect(await assess(1001), failing).toMatchObject({ kind: "refused", code: "policy_unavailable" });
      expect(world.assessments).toEqual([]);
    }
  });

  const invalid: Array<[string, (world: World) => PolicyGovernance | void]> = [
    ["no lock entry", () => governance({ lock: prepareLock({ ...LOCK, activated: [] }) })],
    ["a lock SHA-256 that differs", () => governance({ lock: prepareLock({ ...LOCK, activated: [{ ...LOCK.activated[0], sha256: "e".repeat(64) }] }) })],
    ["a lock commit that differs", () => governance({ lock: prepareLock({ ...LOCK, activated: [{ ...LOCK.activated[0], commit_sha: "f".repeat(40) }] }) })],
    ["a lock path that differs", () => governance({ lock: prepareLock({ ...LOCK, activated: [{ ...LOCK.activated[0], path: "meta/v9.json" }] }) })],
    ["a malformed lock", () => governance({ lock: prepareLock({ schema_version: 2, activated: [] }) })],
    ["no committed file", () => governance({ rulesetFile: () => undefined })],
    ["a committed file that is not the database content", () => governance({ rulesetFile: () => ({ ...CONTENT, title: "edited" }) })],
    ["stored content that does not hash to its SHA-256", (w) => void (w.rulesets = [activeRow({ content: CANONICAL.replace("Introduction", "Intr0duction") })])],
    ["a path that is not the registry's", (w) => void (w.rulesets = [activeRow({ path: "meta/v2.json" })])],
    ["another taxonomy", (w) => void (w.rulesets = [activeRow({ taxonomy_sha256: "0".repeat(64) })])],
    ["two active rulesets", (w) => void (w.rulesets = [activeRow(), activeRow({ id: 2 })])],
    ["no source review time", (w) => void (w.oldest = null)],
  ];
  it.each(invalid)("refuses with policy_ruleset_invalid on %s, recording nothing", async (_name, arrange) => {
    const world = new World();
    world.add(1001, WINE);
    const custom = arrange(world);
    const { logger } = quietLogger();
    const result = await assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 1001, channel: "meta" },
      { repository: world.repository(), mirror: world.mirror(), governance: async () => custom ?? governance(), logger });
    expect(result).toMatchObject({ kind: "refused", code: "policy_ruleset_invalid" });
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  it("refuses a ruleset its author approved, even when the lock and the file agree", async () => {
    const selfApproved = { ...CONTENT, approval: { ...(CONTENT.approval as object), author_is_approver: true } };
    const text = canonicalJson(selfApproved);
    const sha = sha256Hex(text);
    const world = new World();
    world.add(1001, WINE);
    world.rulesets = [activeRow({ content: text, content_sha256: sha })];
    const custom = governance({ lock: prepareLock({ ...LOCK, activated: [{ ...LOCK.activated[0], sha256: sha }] }), rulesetFile: () => selfApproved });
    const result = await assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 1001, channel: "meta" },
      { repository: world.repository(), mirror: world.mirror(), governance: async () => custom, logger: quietLogger().logger });
    expect(result).toMatchObject({ kind: "refused", code: "policy_ruleset_invalid", problems: ["not approved: the author approved it"] });
  });

  it("refuses a ruleset that relies on a metaobject field, even v1's confirmed key, because the mirror records no field type", async () => {
    // shopify--size.taxonomy_reference is confirmed in v1 (metaobject_fields.confirmed, with its documented field_type),
    // but the mirror stores metaobject fields as key and value only: its actual type is unavailable.
    const requirements = CONTENT.evidence_requirements as Array<Record<string, unknown>>;
    const reliant = {
      ...CONTENT,
      evidence_requirements: [
        { ...requirements[0], metafields: [{ owner: "product", namespace: "shopify", key: "size", metaobject: { type: "shopify--size", fields: ["taxonomy_reference"] } }] },
        ...requirements.slice(1),
      ],
    };
    const text = canonicalJson(reliant);
    const sha = sha256Hex(text);
    const world = new World();
    world.add(2001, TEE);
    world.rulesets = [activeRow({ content: text, content_sha256: sha })];
    const custom = governance({ lock: prepareLock({ ...LOCK, activated: [{ ...LOCK.activated[0], sha256: sha }] }), rulesetFile: () => reliant });
    const result = await assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 2001, channel: "meta" },
      { repository: world.repository(), mirror: world.mirror(), governance: async () => custom, logger: quietLogger().logger });
    expect(result).toMatchObject({
      kind: "refused", code: "policy_ruleset_invalid",
      problems: [expect.stringMatching(/shopify--size\.taxonomy_reference: no rule may rely on a metaobject field while the mirror records no field type/)],
    });
    expect(world.mirrorCalls.filter(([kind]) => kind === "metafields" || kind === "metaobjects")).toEqual([]);
    expect(world.calls).not.toContain("latestPackage");
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

});

// The files the service really loads (no fixture): the registry, the activation lock and the reviewed files. The row is
// what staging's database holds since the rule owner activated v3 on 2026-12-26.
describe("the committed governance: Meta v3", () => {
  const V3 = read("rulesets/meta/v3.json") as Record<string, unknown>;
  const V3_CANONICAL = canonicalJson(V3);
  const V3_SHA = "31e3d3661f728e8deb7cbef214323766852ad92cb4c7f4c5c2bb1a90a4ec2ddc";
  const V3_COMMIT = "fa6e73f7574a7f94d81ef1df96d690123bf3b225";
  const v3Row = (over: Partial<ActiveRulesetRow> = {}): ActiveRulesetRow =>
    activeRow({ version: 3, content: V3_CANONICAL, content_sha256: V3_SHA, commit_sha: V3_COMMIT, path: "meta/v3.json", ...over });
  const committedSetup = async (row: ActiveRulesetRow) => {
    const all = setup({ governance: await committedGovernance() });
    all.world.now = Date.parse("2026-12-26T12:00:00.000Z");
    all.world.rulesets = [row];
    all.world.add(1001, WINE);
    return all;
  };

  it("loads the activation lock, a registry that names v3, and the v3 file; v1 stays readable and unchanged, and v2 is not loaded", async () => {
    const committed = await committedGovernance();
    expect(committed.lock).toEqual({ ok: true, entries: [{ channel: "meta", version: 3, path: "meta/v3.json", commit_sha: V3_COMMIT, sha256: V3_SHA }] });
    if (!committed.registry.ok) throw new Error("registry did not load");
    expect(committed.registry.registry.status).toBe("active");
    expect(committed.registry.registry.lookup("meta")).toMatchObject({ mode: "required", ruleset: "meta/v3.json" });
    expect(committed.taxonomy.ok && committed.taxonomy.taxonomy.sha256).toBe(TAXONOMY_SHA);
    expect(sha256Hex(canonicalJson(committed.rulesetFile("meta/v3.json")))).toBe(V3_SHA);
    expect(sha256Hex(canonicalJson(committed.rulesetFile("meta/v1.json")))).toBe("177f37a1278bfac2d4c1b6de0050d39f5d71615ad03fd1af2a042042aebf6144");
    expect(committed.rulesetFile("meta/v2.json")).toBeUndefined();
  });

  it("is ready with the matching active v3 row, reading the ruleset chain only: no product read and no write", async () => {
    const { world, deps } = await committedSetup(v3Row());
    expect(await policyChannelReadiness("meta", deps)).toEqual({
      kind: "ready", channel: "meta", ruleset: { version: 3, sha256: V3_SHA },
      freshness: { status: "fresh", review_warning_at: "2027-02-05T22:14:53.100Z", hard_limit_at: "2027-03-07T22:14:53.100Z" },
    });
    expect(world.calls).toEqual(["activeRulesets", "oldestSourceReview"]);
    expect(world.mirrorCalls).toEqual([]);
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  it("refuses an active v1 row, although v1's file is committed and its content is intact", async () => {
    const { world, assess, deps } = await committedSetup(activeRow());
    const refusal = {
      kind: "refused", channel: "meta", code: "policy_ruleset_invalid",
      problems: ["the active ruleset meta/v1.json is not the registry's meta/v3.json", "the lock names no activated ruleset meta v1"],
    };
    expect(await policyChannelReadiness("meta", deps)).toEqual(refusal);
    expect(await assess(1001)).toEqual(refusal);
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  const edited = canonicalJson({ ...V3, title: "edited" });
  it.each<[string, Partial<ActiveRulesetRow>, string]>([
    ["another commit", { commit_sha: COMMIT }, "the lock's commit is not the active ruleset's"],
    ["another version under v3's path", { version: 4 }, "the lock names no activated ruleset meta v4"],
    ["v1's content under v3's version and path", { content: CANONICAL, content_sha256: SHA }, "the lock's SHA-256 is not the active ruleset's"],
    ["edited content under its own hash", { content: edited, content_sha256: sha256Hex(edited) }, "the committed ruleset file is not the active ruleset's content"],
    ["edited content under v3's hash", { content: edited }, "the stored content does not hash to its recorded SHA-256"],
  ])("refuses a v3 row with %s", async (_name, over, problem) => {
    const { deps } = await committedSetup(v3Row(over));
    expect(await policyChannelReadiness("meta", deps)).toMatchObject({ kind: "refused", code: "policy_ruleset_invalid", problems: expect.arrayContaining([problem]) });
  });

  it("assesses a product under v3 and records v3 as its provenance", async () => {
    const { world, assess } = await committedSetup(v3Row());
    const r = assessed(await assess(1001));
    expect(r.assessment.provenance.ruleset).toEqual({ channel: "meta", version: 3, path: "meta/v3.json", sha256: V3_SHA, commit_sha: V3_COMMIT });
    expect(world.assessments).toHaveLength(1);
  });
});

// ------------------------------------------------------------------------------------------------- the assessment

describe("assessing a product", () => {
  it("records the extension and the assessment, and returns the stored row with its provenance", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const r = assessed(await assess(1001));
    expect(r.result).toMatchObject({ decision: "allow_with_constraints", primary_reason: "restricted", route_code: null, freshness: { status: "fresh" } });
    expect(r.result.assessment.constraint_rules).toContain("alc.restricted");
    expect(r).toMatchObject({ ruleset_stale: false, stale_code: null, assessment: { created: true, assessed_at: iso(FRESH) } });
    expect(world.calls.indexOf("recordExtension")).toBeLessThan(world.calls.indexOf("recordAssessment"));
    const [row] = world.assessments;
    expect(row.payload).toMatchObject({
      channel: "meta", channel_mode: "required", assessment_key: r.assessment.assessment_key, evidence_package_sha256: world.packages.get(1001)!.sha256,
      extension_sha256: r.assessment.provenance.extension_sha256, ruleset_sha256: SHA, taxonomy_sha256: TAXONOMY_SHA, engine_version: 1,
      ruleset_freshness: "fresh", coverage: "covered", decision: "allow_with_constraints", primary_reason: "restricted",
    });
    expect(world.extensions.get(r.assessment.provenance.extension_sha256!)?.product).toBe(1001);
    const { time_state, ...hashes } = r.assessment.provenance;
    const parts: AssessmentKeyParts = {
      shop_key: SHOP, product_id: 1001, channel: "meta", evidence_package_sha256: hashes.evidence_package_sha256, extension_sha256: hashes.extension_sha256,
      ruleset_sha256: SHA, registry_sha256: hashes.registry_sha256, taxonomy_sha256: hashes.taxonomy_sha256, answers_sha256: hashes.answers_sha256,
      authorisations_sha256: hashes.authorisations_sha256, engine_version: 1, time_state,
    };
    expect(assessmentKey(parts)).toBe(r.assessment.assessment_key);
    expect(time_state).toEqual({ ruleset: { status: "fresh", review_warning_at: iso(WARNING), hard_limit_at: iso(HARD_LIMIT), oldest_source_review_at: ORIGINAL_REVIEW }, answers: [], authorisations: [] });
  });

  it("clears a product only on valid answers (corpus: the plain tee), and withholds it unresolved without them", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    expect(assessed(await assess(2001)).result).toMatchObject({ decision: "withhold", primary_reason: "unresolved", route_code: "policy_withheld" });
    world.answer(2001, "composition_origin", CLEAR.composition_origin);
    world.answer(2001, "design_depiction", CLEAR.design_depiction);
    const r = assessed(await assess(2001));
    expect(r.result).toMatchObject({ decision: "allow", primary_reason: "clear" });
    expect(r.assessment.provenance.time_state.answers).toEqual([
      { question_id: "composition_origin", valid: true, reason: null }, { question_id: "design_depiction", valid: true, reason: null },
    ]);
  });

  it("never lets an authorisation record satisfy a requirement: attested, missing, expired or revoked, the product withholds", async () => {
    const { world, assess } = setup();
    world.add(3001, CBD);
    const record = (over: Partial<AuthorisationRow>): AuthorisationRow => ({
      id: `r-${world.authorisationRows.length + 1}`, supersedes: null, requirement_type: "meta_authorisation_and_certification", issuer: "LegitScript",
      holder_type: "advertiser_entity", holder_reference: "Synthetic Advertiser Ltd", activity_scope: ["cbd"], product_scope: [], jurisdiction_scope: ["GB"],
      campaign_scope: null, valid_from: iso(FRESH - 30 * DAY), valid_until: iso(FRESH + 300 * DAY), state: "attested", recorded_at: iso(FRESH - DAY), ...over,
    });
    const status = (r: Assessed) => r.result.assessment.requirements.find((q) => q.kind === "external_authorisation" && q.rule === "drg.cbd_withheld");
    expect(status(assessed(await assess(3001)))).toMatchObject({ status: "required" });
    for (const [over, expected] of [
      [{ state: "attested" }, "attested"], [{ state: "missing", issuer: null, holder_reference: null }, "missing"], [{ valid_until: iso(FRESH - DAY) }, "expired"],
    ] as const) {
      world.authorisationRows = [record(over)];
      const r = assessed(await assess(3001));
      expect(r.result.decision).toBe("withhold");
      expect(status(r)).toMatchObject({ status: expected });
      expect(r.assessment.provenance.time_state.authorisations).toEqual([{ template: "meta_authorisation_and_certification", holder_type: "advertiser_entity", holder_reference: world.authorisationRows[0].holder_reference, status: expected }]);
      expect(r.result.assessment.requirements.length).toBeGreaterThan(0);
    }
    world.authorisationRows = [record({ id: "r-held" }), record({ id: "r-revoke", supersedes: "r-held", state: "revoked" })];
    const revoked = assessed(await assess(3001));
    expect(status(revoked)).toMatchObject({ status: "revoked" });
    expect(revoked.result.decision).toBe("withhold");
  });

  it("allows a positive decision while the ruleset is review_due", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    world.now = WARNING + DAY;
    const r = assessed(await assess(1001));
    expect(r.result).toMatchObject({ decision: "allow_with_constraints", freshness: { status: "review_due" } });
    expect(r.ruleset_stale).toBe(false);
  });

  it("records a stale assessment with its restrictions visible, never positive, and returns the stale refusal code", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    world.now = HARD_LIMIT + 1000;
    const r = assessed(await assess(1001));
    expect(r.result).toMatchObject({ decision: "withhold", step: 8, route_code: "policy_ruleset_stale", primary_reason: "restricted", freshness: { status: "stale" } });
    expect(r.result.assessment.constraint_rules).toContain("alc.restricted");
    expect(r).toMatchObject({ ruleset_stale: true, stale_code: "policy_ruleset_stale" });
    expect(world.assessments[0].payload).toMatchObject({ ruleset_freshness: "stale", decision: "withhold" });
  });

  it("reports both codes when the ruleset is stale and a product step withholds first (the open precedence decision)", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    world.now = HARD_LIMIT + 1000;
    const r = assessed(await assess(2001));
    expect(r.result).toMatchObject({ decision: "withhold", step: 6, route_code: "policy_withheld" });
    expect(r.result.decision_reasons).toContain("policy_ruleset_stale");
    expect(r).toMatchObject({ ruleset_stale: true, stale_code: "policy_ruleset_stale" });
  });

  it("restores freshness after a no-change source review, without changing the ruleset content", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    world.now = HARD_LIMIT + 1000;
    expect(assessed(await assess(1001)).result.freshness.status).toBe("stale");
    world.oldest = iso(HARD_LIMIT - 5 * DAY);
    const r = assessed(await assess(1001));
    expect(r.result.freshness.status).not.toBe("stale");
    expect(r.result.decision).toBe("allow_with_constraints");
    expect(r.assessment.provenance.ruleset?.sha256).toBe(SHA);
  });
});

// ---------------------------------------------------------------------------------- key, idempotency and history

describe("the assessment key and idempotent recording", () => {
  it("gives one row, one ID and the first assessed_at to repeated requests with the same inputs and time state", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const first = assessed(await assess(1001));
    world.now += 3 * DAY;
    const again = assessed(await assess(1001));
    expect(again.assessment).toMatchObject({ id: first.assessment.id, assessment_key: first.assessment.assessment_key, created: false, assessed_at: iso(FRESH) });
    expect(again.result.assessed_at).toBe(iso(FRESH));
    expect(world.assessments).toHaveLength(1);
  });

  it("records concurrent requests once", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const results = (await Promise.all([assess(1001), assess(1001), assess(1001)])).map(assessed);
    expect(new Set(results.map((r) => r.assessment.id)).size).toBe(1);
    expect(results.filter((r) => r.assessment.created)).toHaveLength(1);
    expect(world.assessments).toHaveLength(1);
  });

  it("records a new assessment when any input or the time state changes, and never rewrites an earlier one", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    const keys = new Set<string>();
    const snapshot = () => JSON.stringify(world.assessments.slice(0, 1));
    keys.add(assessed(await assess(2001)).assessment.assessment_key);
    const firstRow = snapshot();
    world.answer(2001, "composition_origin", ["none"]);
    keys.add(assessed(await assess(2001)).assessment.assessment_key);
    world.authorisationRows = [{ id: "r-1", supersedes: null, requirement_type: "external_product_approval", issuer: "US FDA", holder_type: "product", holder_reference: "2001",
      activity_scope: [], product_scope: ["2001"], jurisdiction_scope: ["US"], campaign_scope: null, valid_from: null, valid_until: iso(FRESH + 90 * DAY), state: "attested", recorded_at: iso(FRESH) }];
    keys.add(assessed(await assess(2001)).assessment.assessment_key);
    world.now = WARNING + DAY;
    keys.add(assessed(await assess(2001)).assessment.assessment_key);
    world.add(2001, { ...TEE, title: "Plain cotton crew-neck tee, organic" });
    keys.add(assessed(await assess(2001)).assessment.assessment_key);
    expect(keys.size).toBe(5);
    expect(world.assessments).toHaveLength(5);
    expect(snapshot()).toBe(firstRow);
  });

  it("changes the key when any material input changes", () => {
    const base: AssessmentKeyParts = {
      shop_key: 7, product_id: 1, channel: "meta", evidence_package_sha256: "1".repeat(64), extension_sha256: "2".repeat(64), ruleset_sha256: "3".repeat(64),
      registry_sha256: "4".repeat(64), taxonomy_sha256: "5".repeat(64), answers_sha256: "6".repeat(64), authorisations_sha256: "7".repeat(64), engine_version: 1,
      time_state: { ruleset: { status: "fresh", review_warning_at: iso(WARNING), hard_limit_at: iso(HARD_LIMIT), oldest_source_review_at: ORIGINAL_REVIEW }, answers: [], authorisations: [] },
    };
    const key = assessmentKey(base);
    expect(assessmentKey({ ...base })).toBe(key);
    const changed: Array<Partial<AssessmentKeyParts>> = [
      { shop_key: 8 }, { product_id: 2 }, { channel: "google" }, { evidence_package_sha256: "8".repeat(64) }, { extension_sha256: "8".repeat(64) },
      { ruleset_sha256: "8".repeat(64) }, { registry_sha256: "8".repeat(64) }, { taxonomy_sha256: "8".repeat(64) }, { answers_sha256: "8".repeat(64) },
      { authorisations_sha256: "8".repeat(64) }, { engine_version: 2 },
      { time_state: { ...base.time_state, ruleset: { ...base.time_state.ruleset!, status: "review_due" } } },
      { time_state: { ...base.time_state, ruleset: { ...base.time_state.ruleset!, oldest_source_review_at: iso(FRESH) } } },
      { time_state: { ...base.time_state, answers: [{ question_id: "composition_origin", valid: false, reason: "expired" }] } },
      { time_state: { ...base.time_state, authorisations: [{ template: "t", holder_type: "product", holder_reference: null, status: "expired" }] } },
    ];
    for (const over of changed) expect(assessmentKey({ ...base, ...over }), JSON.stringify(over)).not.toBe(key);
  });

  it("refuses rather than reuse a key whose stored row records a different result", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const first = assessed(await assess(1001));
    (world.assessments[0].payload.output as Record<string, unknown>).decision = "withhold";
    expect(await assess(1001)).toMatchObject({ kind: "refused", code: "policy_unavailable", problems: ["policy_record_assessment: policy_assessment_key_conflict"] });
    expect(world.assessments).toHaveLength(1);
    expect(world.assessments[0].id).toBe(first.assessment.id);
  });

  it("recomputes a stored assessment exactly from its stored inputs and original assessed_at", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    world.answer(2001, "composition_origin", ["none"]);
    world.answer(2001, "design_depiction", ["none"]);
    assessed(await assess(2001));
    world.now += 2 * DAY;
    assessed(await assess(2001));
    const [row] = world.assessments;
    const stored = JSON.parse(JSON.stringify(row.payload)) as { inputs: AssessmentRequest; time_state: TimeState; output: unknown };
    expect(stored.inputs.assessed_at).toBe(iso(FRESH));
    const recomputed = recomputeAssessment({ inputs: stored.inputs, time_state: stored.time_state, ruleset: { path: "meta/v1.json", content: JSON.parse(CANONICAL), sha256: SHA } }, { registry, taxonomy });
    expect(JSON.parse(JSON.stringify(recomputed))).toEqual(stored.output);
  });

  it("assesses each product independently and keeps channels apart", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    world.add(2002, { ...TEE, title: "Plain linen crew-neck tee" });
    const a = assessed(await assess(2001)).assessment.assessment_key;
    world.mirrorCalls = [];
    world.answer(2002, "composition_origin", ["none"]);
    world.answer(2002, "design_depiction", ["none"]);
    expect(assessed(await assess(2002)).result.decision).toBe("allow");
    const again = assessed(await assess(2001));
    expect(again.assessment).toMatchObject({ assessment_key: a, created: false });
    expect(again.result.decision).toBe("withhold");
    expect(world.mirrorCalls.filter(([, , id]) => id !== 2001 && id !== 2002)).toEqual([]);
    expect(world.mirrorCalls.filter(([kind]) => kind === "metafields" || kind === "metaobjects")).toEqual([]);
    const google = await assess(2001, "google");
    expect(google.kind).toBe("not_assessed");
    expect(world.assessments.filter((r) => r.product === 2001).map((r) => r.payload.channel).sort()).toEqual(["google", "meta"]);
  });
});

// --------------------------------------------------------------------------------------------- the answer snapshot

describe("the answer snapshot", () => {
  it("keeps each question's head: a superseded answer is dropped, a revocation reports the answer revoked, a later answer counts", () => {
    const row = (id: string, over: Partial<AnswerRow>): AnswerRow => ({
      id, question_id: "composition_origin", question_version: 1, action: "answer", supersedes: null, fact_fingerprint: "f".repeat(64),
      evidence_package_sha256: "e".repeat(64), answer: ["none"], answered_at: "2026-12-01T00:00:00.000Z", valid_until: "2027-06-01T00:00:00.000Z", ...over,
    });
    const first = row("1", {});
    const second = row("2", { supersedes: "1", answer: ["hemp"], answered_at: "2026-12-02T00:00:00.000Z" });
    expect(answerRecords([first, second])).toEqual([expect.objectContaining({ answer: ["hemp"], status: "active" })]);
    const revocation = row("3", { action: "revocation", supersedes: "2", answer: null, fact_fingerprint: null, valid_until: null, answered_at: "2026-12-03T00:00:00.000Z" });
    expect(answerRecords([first, second, revocation])).toEqual([expect.objectContaining({ answer: ["hemp"], status: "revoked" })]);
    const fresh = row("4", { supersedes: "3", answer: ["none"], answered_at: "2026-12-04T00:00:00.000Z" });
    expect(answerRecords([first, second, revocation, fresh])).toEqual([expect.objectContaining({ answer: ["none"], status: "active", answered_at: "2026-12-04T00:00:00.000Z" })]);
  });

  it("drops revoked, expired, later, retired, free-text and stale-fingerprint answers, so the area they serve is unresolved", async () => {
    const cases: Array<[string, (world: World) => void, string]> = [
      ["revoked", (w) => (w.answer(2001, "composition_origin", ["none"]), w.revoke(2001, "composition_origin")), "not_active"],
      ["expired", (w) => void w.answer(2001, "composition_origin", ["none"], { answered_at: iso(FRESH - 200 * DAY), valid_until: iso(FRESH - DAY) }), "expired"],
      ["answered after the assessment", (w) => void w.answer(2001, "composition_origin", ["none"], { answered_at: iso(FRESH + DAY) }), "answered_after_assessment"],
      ["a retired question version", (w) => void w.answer(2001, "composition_origin", ["none"], { question_version: 2 }), "question_version_retired"],
      ["free text", (w) => void w.answer(2001, "composition_origin", ["100% organic cotton, ethically made"]), "malformed_answer"],
      ["given against another title", (w) => (w.answer(2001, "composition_origin", ["none"]), void w.add(2001, { ...TEE, title: "Plain cotton crew-neck tee (hemp blend)" })), "fingerprint_mismatch"],
      ["given before the description was truncated", (w) => (w.answer(2001, "composition_origin", ["none"]), void w.add(2001, TEE, { description_excerpt: "Soft cotton tee", description_truncated: true })), "fingerprint_mismatch"],
    ];
    for (const [name, arrange, reason] of cases) {
      const { world, assess } = setup();
      world.add(2001, TEE, name.includes("truncated") ? { description_excerpt: "Soft cotton tee" } : {});
      world.answer(2001, "design_depiction", ["none"]);
      arrange(world);
      const r = assessed(await assess(2001));
      expect(r.assessment.provenance.time_state.answers, name).toContainEqual({ question_id: "composition_origin", valid: false, reason });
      expect(r.result, name).toMatchObject({ decision: "withhold", primary_reason: "unresolved" });
    }
  });
});

// -------------------------------------------------------------------------------------- the authorisation snapshot

describe("the authorisation snapshot", () => {
  it("keeps the shop's current records that cover the product: entity-level, the product itself or a node on its category's path", () => {
    const row = (id: string, over: Partial<AuthorisationRow>): AuthorisationRow => ({
      id, supersedes: null, requirement_type: "meta_authorisation", issuer: "Meta", holder_type: "meta_ad_account", holder_reference: "act_1",
      activity_scope: ["b", "a"], product_scope: [], jurisdiction_scope: ["GB"], campaign_scope: null, valid_from: null, valid_until: "2027-06-01T00:00:00Z",
      state: "attested", recorded_at: "2026-12-01T00:00:00Z", ...over,
    });
    const rows = [
      row("entity", {}),
      row("product", { product_scope: ["2001"] }),
      row("node", { product_scope: ["aa-1"] }),
      row("other", { product_scope: ["9999", "fb-1"] }),
      row("old", { holder_reference: "act_old" }),
      row("replaced", { supersedes: "old", holder_reference: "act_new" }),
    ];
    const records = authorisationRecords(rows, 2001, ["aa-1-13-8", "aa-1-13", "aa-1", "aa"]);
    expect(records.map((r) => r.holder_reference).sort()).toEqual(["act_1", "act_1", "act_1", "act_new"]);
    expect(records.every((r) => r.scope.campaign === null)).toBe(true);
    expect(records[0].scope.activity).toEqual(["a", "b"]);
    expect(records[0].valid_until).toBe("2027-06-01T00:00:00.000Z");
  });
});

// ---------------------------------------------------------------------------------- evidence consistency and access

// No rebuild: the specification's one rebuild on a mismatch (E1) belongs to the brief route, which builds the package
// itself (amendment A1, pending owner approval). These tests state the restricted behaviour; they do not satisfy E1.
describe("evidence consistency (restricted: no rebuild before the brief-route gate, A1)", () => {
  it("refuses with policy_unavailable when a sync landed after the stored package, reading each once and recording nothing", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const item = world.items.get(1001)!;
    const stored = world.packages.get(1001)!;
    world.items.set(1001, { ...item, product: { ...item.product, synced_at: "2026-12-11T08:00:00.000Z" } });
    expect(await assess(1001)).toEqual({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["evidence_inconsistent", "product synced_at"] });
    expect(world.packageReads).toBe(1);
    expect(world.mirrorCalls.filter(([kind]) => kind === "variants")).toHaveLength(1);
    expect(world.calls.filter((c) => c === "recordExtension" || c === "recordAssessment")).toEqual([]);
    expect(world.packages.get(1001)).toBe(stored);
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  it("refuses a changed variant set or variant timestamps the same way", async () => {
    for (const change of ["variants", "timestamps"] as const) {
      const { world, assess } = setup();
      world.add(1001, WINE);
      const item = world.items.get(1001)!;
      const variants = change === "variants"
        ? [...item.variants, { ...item.variants[0], shopify_id: 10_012, title: "Magnum" }]
        : [{ ...item.variants[0], synced_at: "2026-12-11T08:00:00.000Z" }];
      world.items.set(1001, { ...item, variants });
      const expected = change === "variants" ? "variants" : "variant 10011 timestamps";
      expect(await assess(1001), change).toEqual({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["evidence_inconsistent", expected] });
      expect(world.assessments).toEqual([]);
    }
  });

  it("assesses again only once a later brief has stored a package of the current sync, and that package is the one recorded", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    const item = world.items.get(1001)!;
    const synced = { ...item, product: { ...item.product, synced_at: "2026-12-11T08:00:00.000Z" } };
    world.items.set(1001, synced);
    expect(await assess(1001)).toMatchObject({ kind: "refused", code: "policy_unavailable" });
    const later = packageOf(synced, "2026-12-11T09:00:00.000Z");
    world.packages.set(1001, later);
    expect(assessed(await assess(1001)).assessment.provenance.evidence_package_sha256).toBe(later.sha256);
    expect(world.packageReads).toBe(2);
  });

  it("refuses with policy_unavailable when the product has no stored Task 4 package", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    world.packages.delete(1001);
    expect(await assess(1001)).toMatchObject({ kind: "refused", code: "policy_unavailable", problems: ["evidence_package_missing"] });
  });

  it("calls no network: no Shopify or Meta request is made", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const { world, assess } = setup();
    world.add(1001, WINE);
    assessed(await assess(1001));
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("ownership", () => {
  it("treats another workspace's actor, an unbound workspace and an unknown product as product_not_found, reading nothing else", async () => {
    const { world, assess } = setup();
    world.add(1001, WINE);
    expect(await assess(1001, "meta", { actorId: "user_other" })).toEqual({ kind: "refused", channel: "meta", code: "product_not_found", problems: [] });
    expect(await assess(1001, "meta", { workspaceId: "22222222-2222-4222-8222-222222222222" })).toMatchObject({ code: "product_not_found" });
    expect(world.calls.filter((c) => c !== "ownedShop")).toEqual([]);
    expect(await assess(4040)).toMatchObject({ code: "product_not_found" });
    for (const id of [0, -1, 1.5, Number.NaN, 2 ** 60]) expect(await assess(id)).toMatchObject({ code: "product_not_found" });
    expect(world.assessments).toEqual([]);
  });

  it("maps the record functions' ownership refusals to product_not_found", async () => {
    const { world, deps } = setup();
    world.add(1001, WINE);
    const repository = { ...deps.repository, recordExtension: async () => { throw new PolicyDatabaseError("workspace_access_denied", "denied"); } };
    const result = await assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 1001, channel: "meta" }, { ...deps, repository });
    expect(result).toMatchObject({ kind: "refused", code: "product_not_found" });
  });
});

// ------------------------------------------------------------------------------------ OT-ONEOFF-01, PR B (RA-3)

describe("a named package (OT-ONEOFF-01 PR B; RA-3; 6.5-4 interpretation 1)", () => {
  it("assesses the stored package the caller names, not the latest, and records that one", async () => {
    const { world, assess, deps } = setup();
    world.add(1001, WINE);
    const latest = world.packages.get(1001)!;
    const named = packageOf(world.items.get(1001)!, "2026-12-10T08:30:00.000Z");
    world.storedPackages.push(named);
    expect(named.sha256).not.toBe(latest.sha256);
    const byName = assessed(await assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 1001, channel: "meta", packageSha256: named.sha256 }, deps));
    expect(byName.assessment.provenance.evidence_package_sha256).toBe(named.sha256);
    expect(world.assessments.at(-1)!.payload).toMatchObject({ evidence_package_sha256: named.sha256 });
    const byLatest = assessed(await assess(1001));
    expect(byLatest.assessment.provenance.evidence_package_sha256).toBe(latest.sha256);
    expect(byLatest.assessment.assessment_key).not.toBe(byName.assessment.assessment_key);
  });

  it("treats a named package that is another product's, unknown or not a SHA-256 as missing, and records nothing", async () => {
    const { world, deps } = setup();
    world.add(1001, WINE);
    world.add(2001, TEE);
    const reads = world.packageReads;
    const named = (packageSha256: unknown) => assessProductPolicy({ workspaceId: WORKSPACE, actorId: ACTOR, productId: 1001, channel: "meta", packageSha256: packageSha256 as string }, deps);
    for (const sha of [world.packages.get(2001)!.sha256, "0".repeat(64)]) {
      expect(await named(sha)).toEqual({ kind: "refused", channel: "meta", code: "policy_unavailable", problems: ["evidence_package_missing"] });
    }
    expect(world.packageReads).toBe(reads + 2);
    for (const malformed of ["xyz", "A".repeat(64), 7, null]) {
      expect(await named(malformed)).toMatchObject({ kind: "refused", code: "policy_unavailable", problems: ["evidence_package_missing"] });
    }
    expect(world.packageReads).toBe(reads + 2);
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  it("returns the answer and authorisation row IDs it read, sorted, which are not part of the key or the record", async () => {
    const { world, assess } = setup();
    world.add(2001, TEE);
    world.answer(2001, "composition_origin", ["none"]);
    world.answer(2001, "design_depiction", ["none"]);
    world.answer(2001, "composition_origin", ["none"]);
    const record = (id: string): AuthorisationRow => ({
      id, supersedes: null, requirement_type: "meta_authorisation_and_certification", issuer: "LegitScript", holder_type: "advertiser_entity",
      holder_reference: "Synthetic Advertiser Ltd", activity_scope: ["cbd"], product_scope: [], jurisdiction_scope: ["GB"], campaign_scope: null,
      valid_from: iso(FRESH - 30 * DAY), valid_until: iso(FRESH + 300 * DAY), state: "attested", recorded_at: iso(FRESH - DAY),
    });
    world.authorisationRows = [record("r-2"), record("r-1")];
    const first = assessed(await assess(2001));
    expect(first.inputs).toEqual({ answer_ids: ["a-1", "a-2", "a-3"], authorisation_ids: ["r-1", "r-2"] });
    const again = assessed(await assess(2001));
    expect(again.assessment).toMatchObject({ id: first.assessment.id, created: false });
    expect(again.inputs).toEqual(first.inputs);
    const recorded = JSON.stringify(world.assessments[0].payload);
    expect(recorded).not.toMatch(/answer_ids|authorisation_ids/);
  });
});

describe("the channel-readiness precheck (OT-ONEOFF-01 PR B)", () => {
  const WRITES_AND_PRODUCT_READS = ["ownedShop", "latestPackage", "answers", "authorisations", "recordExtension", "recordAssessment"];

  it("is ready with the active ruleset and its freshness, reading the ruleset chain only and writing nothing", async () => {
    const { world, deps } = setup();
    world.add(1001, WINE);
    expect(await policyChannelReadiness("meta", deps)).toEqual({
      kind: "ready", channel: "meta", ruleset: { version: 1, sha256: SHA }, freshness: { status: "fresh", review_warning_at: iso(WARNING), hard_limit_at: iso(HARD_LIMIT) },
    });
    world.now = WARNING;
    expect(await policyChannelReadiness("meta", deps)).toMatchObject({ kind: "ready", freshness: { status: "review_due" } });
    expect(world.calls.filter((call) => WRITES_AND_PRODUCT_READS.includes(call))).toEqual([]);
    expect(world.mirrorCalls).toEqual([]);
    expect(world.assessments).toEqual([]);
    expect(world.extensions.size).toBe(0);
  });

  it("refuses with each channel's own code: stale, missing, invalid, unavailable and unknown; not_advertising and unsupported channels need no ruleset", async () => {
    const { world, deps } = setup();
    world.now = HARD_LIMIT;
    expect(await policyChannelReadiness("meta", deps)).toEqual({ kind: "refused", channel: "meta", code: "policy_ruleset_stale", problems: [] });
    world.now = FRESH;
    world.rulesets = [];
    expect(await policyChannelReadiness("meta", deps)).toMatchObject({ kind: "refused", code: "policy_ruleset_missing" });
    world.rulesets = [activeRow({ content_sha256: "f".repeat(64) })];
    expect(await policyChannelReadiness("meta", deps)).toMatchObject({ kind: "refused", code: "policy_ruleset_invalid" });
    world.rulesets = [activeRow()];
    world.failing.add("activeRulesets");
    expect(await policyChannelReadiness("meta", deps)).toMatchObject({ kind: "refused", code: "policy_unavailable" });
    world.failing.delete("activeRulesets");
    expect(await policyChannelReadiness("meta", { ...deps, governance: async () => { throw new Error("files"); } })).toMatchObject({ kind: "refused", code: "policy_unavailable" });
    expect(await policyChannelReadiness("snapchat", deps)).toEqual({ kind: "refused", channel: "snapchat", code: "policy_channel_unknown", problems: [] });
    expect(await policyChannelReadiness("email", deps)).toEqual({ kind: "no_policy_decision", channel: "email" });
    expect(await policyChannelReadiness("google", deps)).toEqual({ kind: "not_assessed", channel: "google" });
    expect(world.calls.filter((call) => WRITES_AND_PRODUCT_READS.includes(call))).toEqual([]);
    expect(world.assessments).toEqual([]);
  });
});
