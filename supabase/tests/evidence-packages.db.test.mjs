/**
 * Real Postgres tests for the evidence package (Phase 6, task 4; migration 0066): the server resolves the browser's
 * product ID inside the actor's own active workspace and bound shop, or returns nothing; the commit stores the package
 * once, keyed by the hash of its canonical text, and links the version in the same transaction as the debit; a
 * regeneration keeps its product and its kind; packages and version links cannot be changed or removed except by
 * compliance deletion (shop/redact and the workspace deletion it starts); account deletion leaves the shop's packages;
 * browser roles see nothing. Synthetic rows only.
 *
 *   TEST_DATABASE_URL=postgresql://...@127.0.0.1:5432/postgres pnpm test:db
 */
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { activeRuleset, assess, retireActiveRuleset } from "./policy-fixture.mjs";

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error("TEST_DATABASE_URL is required. Provision a throwaway database with supabase/provision.mjs first.");
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(url)) throw new Error("Database tests run only against a local or CI database.");

const pool = new pg.Pool({ connectionString: url, max: 6 });

/** Fixtures and inspection, as the database owner. */
const q = async (sql, params) => (await pool.query(sql, params)).rows;
const one = async (sql, params) => (await q(sql, params))[0];
let ruleset;
beforeAll(async () => { ruleset = await activeRuleset(q); });
afterAll(async () => { await retireActiveRuleset(q); await pool.end(); });
async function as(role, sql, params) {
  const client = await pool.connect();
  try {
    await client.query("begin");
    await client.query(`set local role ${role}`);
    const { rows } = await client.query(sql, params);
    await client.query("commit");
    return rows;
  } catch (error) {
    await client.query("rollback").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
const invocation = (fn, args) => `select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(", ")}) as result`;
const call = async (fn, ...args) => (await as("service_role", invocation(fn, args), args))[0].result;
const asOwner = async (fn, ...args) => (await q(invocation(fn, args), args))[0].result;

let counter = 0;
const tag = () => `${Date.now().toString(36)}${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const shopId = () => String(Math.floor(Math.random() * 9e12) + 1e12);
const dbNow = async () => (await one("select clock_timestamp()::text as t")).t;

/** An installed shop bound to a new workspace, with a small catalogue and credits for the commits. */
async function install({ actor = `user_${tag()}` } = {}) {
  const domain = `e-${tag()}.myshopify.com`;
  const id = shopId();
  const bound = await asOwner("bind_shop_for_install", id, domain, actor, null, "Test shop");
  const { shop_key: key } = await one("select shop_key from public.shops where myshopify_domain = $1", [domain]);
  await q(`insert into public.products (shop_key, shopify_id, title, status, product_type, tags, description_excerpt, description_truncated, shopify_updated_at, synced_at)
           values ($1, 1, 'Freeride Board', 'active', 'Snowboards', '{winter,park}', 'A stiff board.', false, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z'),
                  ($1, 2, 'Ski Wax', 'active', 'Accessories', '{}', null, false, '2026-11-01T00:00:00Z', '2026-11-02T00:00:00Z')`, [key]);
  await q(`insert into public.product_variants (shop_key, shopify_id, product_shopify_id, title, price, compare_at_price, available_for_sale)
           values ($1, 11, 1, '150cm', 499.50, null, true), ($1, 21, 2, 'Default Title', 12, 15, true)`, [key]);
  await q(`insert into public.metaobjects (shop_key, shopify_id, type, display_name, fields) values ($1, 501, 'shopify--activity', 'Snowboarding', '{}'), ($1, 502, 'shopify--activity', 'Surfing', '{}')`, [key]);
  await q(`insert into public.metafields (shop_key, owner_type, owner_shopify_id, namespace, key, type, value_excerpt, value_truncated) values
           ($1, 'product', 1, 'shopify', 'activity', 'list.metaobject_reference', '["gid://shopify/Metaobject/501"]', false),
           ($1, 'variant', 11, 'custom', 'colour', 'single_line_text_field', 'Black', false),
           ($1, 'product', 2, 'custom', 'scent', 'single_line_text_field', 'Pine', false)`, [key]);
  await q("insert into public.shop_settings (shop_key, currency, country_code, timezone) values ($1, 'USD', 'US', 'America/New_York')", [key]);
  // Credits are not under test here; a support adjustment funds the commits.
  await q("select public.adjust_workspace_credits($1, 50, $2, 'test_fixture', 'fixture balance', '{}'::jsonb)", [bound.workspace_id, randomUUID()]);
  return { actor, id, domain, key, workspace: bound.workspace_id };
}

/** A package as the builder canonicalises it: sorted keys, no whitespace; the key is the SHA-256 of that text. */
function canonicalJson(value) {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
function pkg(s, { product = 1, workspace = s.workspace, shopKey = s.key, capturedAt = "2026-12-01T10:00:00.000Z" } = {}) {
  const canonical = canonicalJson({ schema_version: 1, captured_at: capturedAt, workspace: { id: workspace }, shop: { shop_key: shopKey },
    product: { shopify_id: product, title: product === 1 ? "Freeride Board" : "Ski Wax" }, facts: [] });
  return { sha256: createHash("sha256").update(canonical, "utf8").digest("hex"), canonical };
}
const campaignFields = { product_name: "Freeride Board", product_description: "A stiff board.", campaign_goal: "sales", product_price: "499.50" };
const copy = { headline: "H", primary_text: "P", description: "D", cta: "Shop now", copywriter_note: "n" };
/** The assessment a brief made from the package needs (0072), with the package stored first, as the brief route stores it. */
async function assessed(s, evidence) {
  const product = JSON.parse(evidence.canonical).product.shopify_id;
  await call("store_evidence_package", s.workspace, s.actor, product, evidence);
  return assess(q, s, ruleset, evidence, { product });
}
const commit = async (s, { evidence, policy, campaignId = null, requestId = randomUUID() } = {}) =>
  call("commit_brief_generation", s.workspace, s.actor, requestId, `h-${requestId}`, campaignId, campaignFields, copy, { schemaVersion: 2 }, { ok: true }, evidence,
    JSON.stringify(policy ?? await assessed(s, evidence)));
/** A brief saved before packages existed. */
async function legacyBrief(s) {
  const { id } = await one(`insert into public.campaigns (clerk_user_id, workspace_id, status, product_name, product_description, campaign_goal, product_price)
                            values ($1, $2, 'draft', $3, $4, $5, $6) returning id`, [s.actor, s.workspace, ...Object.values(campaignFields)]);
  await q("insert into public.campaign_brief_versions (campaign_id, clerk_user_id, attempt_number, is_selected) values ($1, $2, 1, true)", [id, s.actor]);
  return id;
}
const packages = (where, params) => q(`select sha256, workspace_id, shop_key, product_shopify_id from public.brief_evidence_packages where ${where}`, params);
const links = (campaign) => q("select attempt_number, evidence_package_sha256 from public.campaign_brief_versions where campaign_id = $1 order by attempt_number", [campaign]);
const release = (s) => q("update public.shop_bindings set released_at = now(), release_reason = 'ownership_transferred' where workspace_id = $1 and released_at is null", [s.workspace]);

describe("server-side product resolution (brief_evidence_source)", () => {
  it("returns the actor's own product with its variants, metafields, referenced metaobjects, settings and the code-only sibling titles", async () => {
    const s = await install();
    const source = await call("brief_evidence_source", s.workspace, s.actor, 1);
    expect(source).toMatchObject({
      workspace_id: s.workspace,
      shop: { shop_key: s.key, myshopify_domain: s.domain },
      product: { shopify_id: 1, title: "Freeride Board", product_type: "Snowboards", tags: ["winter", "park"], description_excerpt: "A stiff board." },
      settings: { currency: "USD", country_code: "US" },
      sibling_titles: ["Ski Wax"],
    });
    expect(source.variants).toEqual([expect.objectContaining({ shopify_id: 11, title: "150cm", price: "499.5000", compare_at_price: null, available_for_sale: true })]);
    // No stock counts or costs reach the package.
    expect(Object.keys(source.variants[0]).filter((k) => /inventory|cost|quantity/.test(k))).toEqual([]);
    expect(source.metafields.map((m) => [m.owner_type, m.owner_shopify_id, m.key])).toEqual([["product", 1, "activity"], ["variant", 11, "colour"]]);
    expect(source.metaobjects.map((o) => o.display_name)).toEqual(["Snowboarding"]);
  });

  it("returns nothing for an unknown product, another workspace's product, another actor, or a workspace without its shop", async () => {
    const s = await install();
    const other = await install();
    expect(await call("brief_evidence_source", s.workspace, s.actor, 999)).toBeNull();
    expect(await call("brief_evidence_source", s.workspace, s.actor, 0)).toBeNull();
    // Product 1 exists in the other shop too: it is reachable only through that shop's own workspace and owner.
    expect((await call("brief_evidence_source", other.workspace, other.actor, 1)).shop.shop_key).toBe(other.key);
    expect(await call("brief_evidence_source", other.workspace, s.actor, 1)).toBeNull();
    expect(await call("brief_evidence_source", s.workspace, other.actor, 1)).toBeNull();
    await release(s);
    expect(await call("brief_evidence_source", s.workspace, s.actor, 1)).toBeNull();
    await call("begin_uninstall", other.id, other.domain, randomUUID(), await dbNow());
    expect(await call("brief_evidence_source", other.workspace, other.actor, 1)).toBeNull();
  });
});

describe("storing and linking the package (commit_brief_generation)", () => {
  it("stores the package once under its hash and links the version, in the same transaction as the brief", async () => {
    const s = await install();
    const p = pkg(s);
    const first = await commit(s, { evidence: p });
    expect(await packages("sha256 = $1", [p.sha256])).toEqual([{ sha256: p.sha256, workspace_id: s.workspace, shop_key: s.key, product_shopify_id: "1" }]);
    expect(await links(first.campaignId)).toEqual([{ attempt_number: 1, evidence_package_sha256: p.sha256 }]);
    expect((await one("select canonical from public.brief_evidence_packages where sha256 = $1", [p.sha256])).canonical).toBe(p.canonical);

    // The same state gives the same package: a second brief names the stored one; it is not written twice.
    const second = await commit(s, { evidence: p });
    expect(await links(second.campaignId)).toEqual([{ attempt_number: 1, evidence_package_sha256: p.sha256 }]);
    expect(await packages("workspace_id = $1", [s.workspace])).toHaveLength(1);
  });

  it("rejects a package whose key is not its hash, or that is another workspace's or shop's, and leaves nothing behind", async () => {
    const s = await install();
    const other = await install();
    const p = pkg(s);
    const before = (await one("select balance from public.credit_accounts where workspace_id = $1", [s.workspace])).balance;
    const policy = await assessed(s, p); // stores p, and only p
    await expect(commit(s, { policy, evidence: { sha256: "0".repeat(64), canonical: p.canonical } })).rejects.toThrow(/brief_evidence_packages_hash/);
    await expect(commit(s, { policy, evidence: pkg(s, { workspace: other.workspace }) })).rejects.toThrow(/evidence_package_scope/);
    await expect(commit(s, { policy, evidence: pkg(s, { shopKey: other.key }) })).rejects.toThrow(/evidence_package_scope/);
    await expect(commit(s, { policy, evidence: { sha256: p.sha256 } })).rejects.toThrow(/evidence_package_invalid/);
    await expect(commit(s, { policy, evidence: null })).rejects.toThrow(/evidence_package_invalid/);
    expect(await q("select id from public.campaigns where workspace_id = $1", [s.workspace])).toEqual([]);
    expect((await packages("workspace_id = $1", [s.workspace])).map((row) => row.sha256)).toEqual([p.sha256]);
    expect((await one("select balance from public.credit_accounts where workspace_id = $1", [s.workspace])).balance).toBe(before);
  });

  it("rejects a stored package whose columns disagree with its own identity", async () => {
    const s = await install();
    const p = pkg(s);
    await expect(q(`insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
                    values ($1, $2, $3, 2, 1, now(), $4)`, [p.sha256, s.workspace, s.key, p.canonical])).rejects.toThrow(/brief_evidence_packages_identity/);
  });

  it("keeps a regeneration on the original product, and refuses one of a brief that has no package", async () => {
    const s = await install();
    const original = await commit(s, { evidence: pkg(s) });
    await expect(commit(s, { campaignId: original.campaignId, evidence: pkg(s, { product: 2 }) })).rejects.toThrow(/regeneration_product_changed/);
    const regenerated = pkg(s, { capturedAt: "2026-12-01T11:00:00.000Z" });
    expect((await commit(s, { campaignId: original.campaignId, evidence: regenerated })).attemptNumber).toBe(2);
    expect((await links(original.campaignId)).map((l) => l.evidence_package_sha256)).toEqual([pkg(s).sha256, regenerated.sha256]);

    const legacy = await legacyBrief(s);
    await expect(commit(s, { campaignId: legacy, evidence: pkg(s) })).rejects.toThrow(/regeneration_product_changed/);
    expect(await links(legacy)).toEqual([{ attempt_number: 1, evidence_package_sha256: null }]);
  });
});

describe("capture outside the commit (store_evidence_package, 0070; OT-ONEOFF-01 PR B)", () => {
  const store = (s, product, evidence, { workspace = s.workspace, actor = s.actor } = {}) => call("store_evidence_package", workspace, actor, product, evidence);
  const balance = async (s) => (await one("select balance from public.credit_accounts where workspace_id = $1", [s.workspace])).balance;

  it("stores the actor's own package once under its hash, with no brief, debit or version", async () => {
    const s = await install();
    const p = pkg(s);
    const before = await balance(s);
    expect(await store(s, 1, p)).toEqual({ sha256: p.sha256, created: true });
    expect(await packages("sha256 = $1", [p.sha256])).toEqual([{ sha256: p.sha256, workspace_id: s.workspace, shop_key: s.key, product_shopify_id: "1" }]);
    expect((await one("select canonical from public.brief_evidence_packages where sha256 = $1", [p.sha256])).canonical).toBe(p.canonical);
    // The same package again changes nothing.
    expect(await store(s, 1, p)).toEqual({ sha256: p.sha256, created: false });
    expect(await packages("workspace_id = $1", [s.workspace])).toHaveLength(1);
    expect(await balance(s)).toBe(before);
    expect(await q("select id from public.campaigns where workspace_id = $1", [s.workspace])).toEqual([]);
    // A brief made later from the same package names the stored row; it is not written twice.
    const brief = await commit(s, { evidence: p });
    expect(await links(brief.campaignId)).toEqual([{ attempt_number: 1, evidence_package_sha256: p.sha256 }]);
    expect(await packages("workspace_id = $1", [s.workspace])).toHaveLength(1);
  });

  it("returns nothing for an unknown product, another workspace or actor, a released binding or an uninstalled shop, and stores nothing", async () => {
    const s = await install();
    const other = await install();
    expect(await store(s, 999, pkg(s, { product: 999 }))).toBeNull();
    expect(await store(s, 0, pkg(s))).toBeNull();
    expect(await store(s, 1, pkg(s), { actor: other.actor })).toBeNull();
    expect(await store(s, 1, pkg(s), { workspace: other.workspace })).toBeNull();
    await call("begin_uninstall", other.id, other.domain, randomUUID(), await dbNow());
    expect(await store(other, 1, pkg(other))).toBeNull();
    await release(s);
    expect(await store(s, 1, pkg(s))).toBeNull();
    expect(await packages("workspace_id = any($1)", [[s.workspace, other.workspace]])).toEqual([]);
  });

  it("answers the application's readiness check with null in a read-only transaction; a real store there is refused", async () => {
    // evidenceStoreAvailable (evidence-package/repository.ts) sends exactly these arguments over GET, which PostgREST
    // runs READ ONLY. Product 0 returns before any table, so the check stores nothing and locks nothing.
    const s = await install();
    const before = await one("select count(*)::int as n from public.brief_evidence_packages where workspace_id = $1", [s.workspace]);
    const readOnly = async (...args) => {
      const client = await pool.connect();
      try {
        await client.query("begin read only");
        await client.query("set local role service_role");
        const { rows } = await client.query(invocation("store_evidence_package", args), args);
        const locks = await client.query("select count(*)::int as n from pg_locks l join pg_class c on c.oid = l.relation join pg_namespace n on n.oid = c.relnamespace where l.pid = pg_backend_pid() and n.nspname = 'public'");
        return { result: rows[0].result, locks: locks.rows[0].n };
      } finally {
        await client.query("rollback").catch(() => {});
        client.release();
      }
    };
    expect(await readOnly("00000000-0000-0000-0000-000000000000", "readiness-check", 0, "{}")).toEqual({ result: null, locks: 0 });
    await expect(readOnly(s.workspace, s.actor, 1, pkg(s))).rejects.toMatchObject({ code: "25006" });
    expect(await one("select count(*)::int as n from public.brief_evidence_packages where workspace_id = $1", [s.workspace])).toEqual(before);
  });

  it("refuses a package that is not the named product's, workspace's or shop's, whose key is not its hash, or that is malformed", async () => {
    const s = await install();
    const other = await install();
    const p = pkg(s);
    await expect(store(s, 1, pkg(s, { product: 2 }))).rejects.toThrow(/evidence_package_scope/);
    await expect(store(s, 1, pkg(s, { workspace: other.workspace }))).rejects.toThrow(/evidence_package_scope/);
    await expect(store(s, 1, pkg(s, { shopKey: other.key }))).rejects.toThrow(/evidence_package_scope/);
    // The other workspace's owner cannot store this workspace's package under their own scope.
    await expect(store(other, 1, p)).rejects.toThrow(/evidence_package_scope/);
    await expect(store(s, 1, { sha256: "0".repeat(64), canonical: p.canonical })).rejects.toThrow(/brief_evidence_packages_hash/);
    await expect(store(s, 1, { sha256: p.sha256 })).rejects.toThrow(/evidence_package_invalid/);
    await expect(store(s, 1, null)).rejects.toThrow(/evidence_package_invalid/);
    await expect(store(s, 1, { sha256: p.sha256, canonical: "not json" })).rejects.toThrow(/evidence_package_invalid/);
    await expect(store(s, 1, { sha256: p.sha256, canonical: "[1]" })).rejects.toThrow(/evidence_package_scope/);
    expect(await packages("workspace_id = any($1)", [[s.workspace, other.workspace]])).toEqual([]);
  });

  it("keeps a captured package append-only", async () => {
    const s = await install();
    const p = pkg(s);
    await store(s, 1, p);
    await expect(q("update public.brief_evidence_packages set captured_at = now() where sha256 = $1", [p.sha256])).rejects.toThrow(/append_only_table/);
    await expect(q("delete from public.brief_evidence_packages where sha256 = $1", [p.sha256])).rejects.toThrow(/append_only_table/);
    expect(await packages("sha256 = $1", [p.sha256])).toHaveLength(1);
  });

  it("waits for a workspace deletion that holds the workspace, then stores nothing once the workspace is no longer active", async () => {
    const s = await install();
    const p = pkg(s);
    const deletion = await pool.connect();
    try {
      // As process_workspace_deletion: the workspace row FOR UPDATE, then its status changes.
      await deletion.query("begin");
      await deletion.query("select id from public.workspaces where id = $1 for update", [s.workspace]);
      let settled = false;
      const pending = store(s, 1, p).finally(() => { settled = true; });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(settled).toBe(false);
      await deletion.query("update public.workspaces set status = 'deletion_processing' where id = $1", [s.workspace]);
      await deletion.query("commit");
      expect(await pending).toBeNull();
    } finally {
      await deletion.query("rollback").catch(() => {});
      deletion.release();
    }
    expect(await packages("workspace_id = $1", [s.workspace])).toEqual([]);
  });

  it("shop/redact erases captured packages with the rest", async () => {
    const s = await install();
    await store(s, 1, pkg(s));
    await store(s, 2, pkg(s, { product: 2 }));
    await call("begin_uninstall", s.id, s.domain, randomUUID(), await dbNow());
    const started = await call("record_shop_redact", s.id, s.domain, randomUUID(), await dbNow());
    expect(await call("process_workspace_deletion", started.deletion_id)).toMatchObject({ outcome: "completed", verification: { evidence_packages: 0 } });
    expect(await packages("workspace_id = $1 or shop_key = $2", [s.workspace, s.key])).toEqual([]);
  });
});

describe("immutability", () => {
  it("rejects UPDATE, DELETE and TRUNCATE of a package, even by the owner, and a flag for another scope opens nothing", async () => {
    const s = await install();
    const other = await install();
    const p = pkg(s);
    await commit(s, { evidence: p });
    await expect(q("update public.brief_evidence_packages set captured_at = now() where sha256 = $1", [p.sha256])).rejects.toThrow(/append_only_table/);
    await expect(q("delete from public.brief_evidence_packages where sha256 = $1", [p.sha256])).rejects.toThrow(/append_only_table/);
    await expect(q("truncate public.brief_evidence_packages cascade")).rejects.toThrow(/append_only_table/);
    // The application role has no write privilege at all.
    await expect(as("service_role", "delete from public.brief_evidence_packages where sha256 = $1", [p.sha256])).rejects.toThrow(/permission denied/);
    await expect(as("service_role", `insert into public.brief_evidence_packages (sha256, workspace_id, shop_key, product_shopify_id, schema_version, captured_at, canonical)
                                     values ($1, $2, $3, 1, 1, now(), $4)`, [p.sha256, s.workspace, s.key, p.canonical])).rejects.toThrow(/permission denied/);
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('omnitarget.evidence_package_erasure', $1, true)", [`workspace:${other.workspace}`]);
      await expect(client.query("delete from public.brief_evidence_packages where sha256 = $1", [p.sha256])).rejects.toThrow(/append_only_table/);
    } finally {
      await client.query("rollback").catch(() => {});
      client.release();
    }
    expect(await packages("sha256 = $1", [p.sha256])).toHaveLength(1);
  });

  it("fixes a version's package link when the version is written", async () => {
    const s = await install();
    const a = pkg(s);
    const b = pkg(s, { capturedAt: "2026-12-02T10:00:00.000Z" });
    await commit(s, { evidence: b });
    const brief = await commit(s, { evidence: a });
    await expect(q("update public.campaign_brief_versions set evidence_package_sha256 = $2 where campaign_id = $1", [brief.campaignId, b.sha256]))
      .rejects.toThrow(/evidence_package_link_immutable/);
    await expect(q("update public.campaign_brief_versions set evidence_package_sha256 = null where campaign_id = $1", [brief.campaignId]))
      .rejects.toThrow(/evidence_package_link_immutable/);
    // Other columns still change as before.
    await q("update public.campaign_brief_versions set is_selected = false where campaign_id = $1", [brief.campaignId]);
    expect(await links(brief.campaignId)).toEqual([{ attempt_number: 1, evidence_package_sha256: a.sha256 }]);
  });

  it("refuses erasure outside compliance deletion, and no application role may call it", async () => {
    const s = await install();
    await commit(s, { evidence: pkg(s) });
    await expect(asOwner("erase_brief_evidence_packages", s.workspace, null)).rejects.toThrow(/evidence_erasure_without_compliance_deletion/);
    await expect(asOwner("erase_brief_evidence_packages", null, s.key)).rejects.toThrow(/evidence_erasure_without_compliance_deletion/);
    await expect(asOwner("erase_brief_evidence_packages", s.workspace, s.key)).rejects.toThrow(/evidence_erasure_scope/);
    await expect(call("erase_brief_evidence_packages", s.workspace, null)).rejects.toThrow(/permission denied/);
    // delete_shop_synced_data is the redaction step; outside a redaction it may not take the packages either.
    await expect(asOwner("delete_shop_synced_data", s.domain)).rejects.toThrow(/evidence_erasure_without_compliance_deletion/);
    expect(await packages("workspace_id = $1", [s.workspace])).toHaveLength(1);
  });
});

describe("deletion", () => {
  it("shop/redact: the workspace deletion erases its packages, leaves everyone else's, and verifies none remain", async () => {
    const s = await install();
    const stranger = await install();
    const brief = await commit(s, { evidence: pkg(s) });
    const kept = pkg(stranger);
    await commit(stranger, { evidence: kept });
    expect(Number(await asOwner("shop_synced_row_count", s.domain))).toBeGreaterThan(0);

    await call("begin_uninstall", s.id, s.domain, randomUUID(), await dbNow());
    const started = await call("record_shop_redact", s.id, s.domain, randomUUID(), await dbNow());
    expect(started.outcome).toBe("deletion_started");
    const done = await call("process_workspace_deletion", started.deletion_id);
    expect(done).toMatchObject({ outcome: "completed", verification: { evidence_packages: 0, workspace_campaigns: 0, shop_synced_rows: 0 } });
    expect(await packages("workspace_id = $1 or shop_key = $2", [s.workspace, s.key])).toEqual([]);
    expect(await q("select id from public.campaigns where id = $1", [brief.campaignId])).toEqual([]);
    expect(await packages("sha256 = $1", [kept.sha256])).toHaveLength(1);
  });

  it("shop/redact of a shop no workspace holds any longer erases that shop's packages and clears the versions' links", async () => {
    const s = await install();
    const brief = await commit(s, { evidence: pkg(s) });
    await release(s);
    const started = await call("record_shop_redact", s.id, s.domain, randomUUID(), await dbNow());
    expect(started.outcome).toBe("no_workspace");
    expect(await call("process_unbound_shop_redact", started.compliance_request_id)).toEqual({ outcome: "completed" });
    expect(await packages("shop_key = $1", [s.key])).toEqual([]);
    // The campaign belongs to a workspace that was not deleted; its version stays, without the erased package.
    expect(await links(brief.campaignId)).toEqual([{ attempt_number: 1, evidence_package_sha256: null }]);
  });

  it("account deletion removes the user's briefs and keeps the shop's packages, which hold nothing of the user", async () => {
    const s = await install();
    const p = pkg(s);
    const brief = await commit(s, { evidence: p });
    await call("delete_user_data", s.actor);
    expect(await q("select id from public.campaigns where id = $1", [brief.campaignId])).toEqual([]);
    expect(await q("select id from public.campaign_brief_versions where campaign_id = $1", [brief.campaignId])).toEqual([]);
    const stored = await one("select canonical from public.brief_evidence_packages where sha256 = $1", [p.sha256]);
    expect(stored.canonical).not.toContain(s.actor);
  });
});

describe("access", () => {
  it("lets browser roles read and call nothing, and the service role only read and call the three functions it needs", async () => {
    for (const role of ["anon", "authenticated"]) {
      await expect(as(role, "select * from public.brief_evidence_packages limit 1")).rejects.toThrow(/permission denied/);
    }
    expect(await as("service_role", "select count(*) from public.brief_evidence_packages")).toHaveLength(1);
    const grants = await q(`select p.proname, has_function_privilege('service_role', p.oid, 'execute') as service,
                                   has_function_privilege('anon', p.oid, 'execute') as anon, has_function_privilege('authenticated', p.oid, 'execute') as authenticated
                              from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                             where n.nspname = 'public' and p.proname in ('brief_evidence_source', 'commit_brief_generation', 'erase_brief_evidence_packages',
                                   'guard_brief_evidence_package', 'guard_version_evidence_link', 'store_evidence_package') order by p.proname`);
    expect(grants).toEqual([
      { proname: "brief_evidence_source", service: true, anon: false, authenticated: false },
      { proname: "commit_brief_generation", service: true, anon: false, authenticated: false },
      { proname: "erase_brief_evidence_packages", service: false, anon: false, authenticated: false },
      { proname: "guard_brief_evidence_package", service: false, anon: false, authenticated: false },
      { proname: "guard_version_evidence_link", service: false, anon: false, authenticated: false },
      { proname: "store_evidence_package", service: true, anon: false, authenticated: false },
    ]);
    for (const role of ["anon", "authenticated"]) {
      await expect(as(role, "select public.store_evidence_package(null, null, null, null)")).rejects.toThrow(/permission denied/);
    }
  });
});
