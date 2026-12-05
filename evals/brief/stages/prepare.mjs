// Phase 6 Task 2, prepare stage: extract catalogue fields from the two staging test stores, inside a read-only
// transaction, after verifying the database is the authorised staging project. Runs only in the prepare container,
// whose only route out is the relay to the staging pooler. Output stays local (gitignored) and is deleted at closure.
// Only catalogue fields leave the database: product title, description excerpt, catalogue claims and in-stock variant
// names, plus every title for the sibling list. No order, customer or address data is selected.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import pg from "pg";
import { ALLOWED, DATASET_VERSION, STAGING_CASES_PER_SHOP, TEST_SHOP_DOMAINS } from "../config.mjs";
import { loadPinnedCas, poolerClientConfig } from "./pooler-tls.mjs";

const env = process.env;
function refuse(reason) {
  process.stderr.write(`prepare refused: ${reason}\n`);
  process.exit(2);
}

// 1. The target, before any connection: the operator names the staging project, and the credentials must match it.
const expected = env.PREP_EXPECT_REF;
if (!expected) refuse("PREP_EXPECT_REF (the staging project reference) is required");
if (env.PREP_DB_REF !== expected) refuse("the database URL is not for the expected project");
if (env.PREP_SUPABASE_REF !== expected) refuse("the Supabase URL is not for the expected project");
if (env.PREP_DB_USER !== `postgres.${expected}`) refuse("the pooler user is not for the expected project");
if (env.PREP_SERVERNAME !== ALLOWED.prepare.host) refuse("PREP_SERVERNAME is not the configured pooler host");

// TLS through the relay to the pooler, verified: the chain against the pinned Supabase roots only, the certificate
// against the pooler's name, which is also sent for SNI. Credentials are sent only after verification succeeds.
const client = new pg.Client(await poolerClientConfig({
  relayHost: env.PREP_RELAY_HOST ?? "p6-relay", servername: env.PREP_SERVERNAME, ca: loadPinnedCas(),
  user: env.PREP_DB_USER, password: env.PREP_DB_PASSWORD, database: env.PREP_DB_NAME ?? "postgres",
}));

await client.connect();
try {
  await client.query("begin read only");
  // 2. The data: this database must hold exactly the two authorised test shops, and nothing else.
  const shops = (await client.query("select shop_key, myshopify_domain from shops order by shop_key")).rows;
  if (shops.length !== TEST_SHOP_DOMAINS.length || !shops.every((shop) => TEST_SHOP_DOMAINS.includes(shop.myshopify_domain))) {
    refuse("the database does not hold exactly the authorised test shops");
  }
  const out = { dataset_version: DATASET_VERSION, extracted_at: new Date().toISOString(), source: "staging shop_insights snapshot, catalogue fields only", shops: [] };
  for (const [index, domain] of TEST_SHOP_DOMAINS.entries()) {
    const shop = shops.find((row) => row.myshopify_domain === domain);
    const { rows } = await client.query(`
      select i.data->'store'->>'currency' as currency, i.data->'store'->>'country' as country,
             coalesce(jsonb_agg(jsonb_build_object(
               'id', p->>'id', 'name', p->>'name', 'description', coalesce(p->>'description', ''),
               'claims', coalesce(p->'catalog_claims', '[]'::jsonb), 'variants', coalesce(p->'in_stock_variant_names', '[]'::jsonb)
             )) filter (where p is not null), '[]'::jsonb) as products
        from shop_insights i
        left join lateral jsonb_array_elements(coalesce(i.data->'products', '[]'::jsonb)) p on true
       where i.shop_key = $1
       group by 1, 2`, [shop.shop_key]);
    if (rows.length !== 1) refuse(`no stored snapshot for test shop ${index + 1}`);
    const products = rows[0].products.filter((product) => product.name);
    // A deterministic sample: the products whose hashed ID sorts first.
    const hash = (value) => createHash("sha256").update(String(value)).digest("hex");
    const sample = [...products].sort((a, b) => hash(a.id).localeCompare(hash(b.id))).slice(0, STAGING_CASES_PER_SHOP);
    const label = `Staging store ${String.fromCharCode(65 + index)}`;
    out.shops.push({
      label, currency: rows[0].currency, country: rows[0].country, product_count: products.length,
      titles: products.map((product) => product.name),
      cases: sample.map((product, position) => ({
        id: `staging-${String.fromCharCode(97 + index)}-${String(position + 1).padStart(2, "0")}`,
        name: product.name, description: product.description,
        claims: (product.claims ?? []).map((claim) => ({ key: claim.key, value: claim.value, source: claim.source })),
        variants: product.variants ?? [],
      })),
    });
  }
  writeFileSync(env.PREP_OUT, `${JSON.stringify(out)}\n`, { mode: 0o600 });
  process.stdout.write(`${JSON.stringify({ written: true, shops: out.shops.map((shop) => ({ label: shop.label, products: shop.product_count, cases: shop.cases.length })) })}\n`);
} finally {
  await client.query("rollback").catch(() => {});
  await client.end();
}
