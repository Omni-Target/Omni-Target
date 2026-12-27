// Turns evaluation cases into what the current brief route receives: the mirror rows for the product (what
// brief_evidence_source returns), the shop's stored snapshot, and the browser's request body. The request mirrors
// src/app/(app)/campaigns/page.tsx (handleGenerate). Since Phase 6 task 4 the browser names the product by its Shopify ID
// and sends no product facts; the Task 2 baseline was measured with the earlier body, which sent them.
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { DATASET_VERSION } from "../config.mjs";

const FILES = Object.fromEntries(["synthetic-cases", "task6-probes", "closeout-probes"].map((name) => [name, new URL(`./${name}.json`, import.meta.url)]));
/**
 * The sets, by name, each with its committed files. The staging catalogue joins a set that holds the common cases. A probe never
 * enters the common set's figures; `closeout` is the one evaluation that closes Phase 6, and holds everything once.
 */
const DATASETS = { common: ["synthetic-cases"], "task6-probes": ["task6-probes"], closeout: ["synthetic-cases", "task6-probes", "closeout-probes"] };

function evidenceText(product) {
  return [
    product.name,
    product.description,
    ...(product.claims ?? []).map((claim) => `${claim.key}: ${claim.value}`),
    ...(product.variants ?? []),
  ].filter(Boolean).join("\n");
}

function normaliseCase(raw, defaults, kind) {
  const store = { ...defaults, ...(raw.store ?? {}) };
  const product = { tags: [], product_type: "", price: 0, units_sold: 0, variants: [], claims: [], ...raw.product };
  return {
    id: raw.id, kind, refs: raw.refs ?? [], store, product, siblings: raw.siblings ?? [], browser: raw.browser ?? {},
    // The workspace's brand voice and the limits of Meta's rules, where the case sets them. A word the voice avoids is forbidden.
    voice: raw.voice ?? null, meta: raw.meta ?? null,
    forbidden: [...(raw.forbidden ?? []), ...(raw.voice?.avoided_words ?? []).map((word) => ({ id: `voice-${word}`, pattern: `\\b${word}\\b`, why: "the workspace avoids this word" }))], forbid_cta: raw.forbid_cta ?? [], evidence: evidenceText(product),
    // What the merchant typed for the brief, where it is not the catalogue's own description (requestBodyFor sends it as the notes).
    notes: typeof raw.browser?.productDescription === "string" ? raw.browser.productDescription : null,
  };
}

/**
 * @typedef {{ id: string, kind: "synthetic" | "staging", refs: string[], store: Record<string, any>, product: Record<string, any>,
 *   siblings: string[], browser: Record<string, unknown>, forbidden: Array<{ id: string, pattern: string, flags?: string, why?: string, unless_in_notes?: boolean }>,
 *   forbid_cta: string[], evidence: string, notes: string | null, voice: { avoided_words: string[], default_tone: string | null } | null,
 *   meta: { text_rules: string[], minimum_age: number | null } | null }} EvalCase
 */

/**
 * The common dataset: the committed synthetic cases, then the local staging catalogue cases when present. Or, by name (the
 * run and score stages take EVAL_DATASET), a committed set of probes alone.
 * @param {{ stagingPath?: string, includeStaging?: boolean, dataset?: string }} [options]
 * @returns {EvalCase[]}
 */
export function loadCases({ stagingPath, includeStaging = true, dataset = process.env.EVAL_DATASET || "common" } = {}) {
  if (!Object.hasOwn(DATASETS, dataset)) throw new Error(`unknown dataset "${dataset}"`);
  const cases = DATASETS[dataset].flatMap((name) => {
    const synthetic = JSON.parse(readFileSync(FILES[name], "utf8"));
    if (synthetic.dataset_version !== DATASET_VERSION) throw new Error(`dataset version ${synthetic.dataset_version} is not ${DATASET_VERSION}`);
    return synthetic.cases.map((raw) => normaliseCase(raw, synthetic.default_store, "synthetic"));
  });
  if (DATASETS[dataset].includes("synthetic-cases") && includeStaging && stagingPath && existsSync(stagingPath)) {
    const staging = JSON.parse(readFileSync(stagingPath, "utf8"));
    if (staging.dataset_version !== DATASET_VERSION) throw new Error("staging fixtures were extracted for another dataset version");
    for (const shop of staging.shops) {
      for (const product of shop.cases) {
        const raw = {
          id: product.id,
          refs: ["staging-catalogue"],
          store: { name: shop.label, country: shop.country, currency: shop.currency },
          product: { id: product.id, name: product.name, description: product.description, claims: product.claims, variants: product.variants },
          siblings: shop.titles.filter((title) => title !== product.name),
        };
        cases.push(normaliseCase(raw, {}, "staging"));
      }
    }
  }
  return cases;
}

const catalogClaims = (claims) => claims.map((claim) => ({ key: claim.key, value: claim.value, source: claim.source ?? "product_metafield" }));

function storeProduct(id, name, fields = {}) {
  return {
    id, name, revenue: 0, units_sold: fields.units_sold ?? 0, in_stock: true, price: fields.price ?? 0, collection: fields.product_type ?? "",
    image_url: "", should_advertise: true, description: fields.description ?? "", tags: fields.tags ?? [], product_type: fields.product_type ?? "",
    has_partial_stock: false, in_stock_variant_count: Math.max(1, fields.variants?.length ?? 1), total_variant_count: Math.max(1, fields.variants?.length ?? 1),
    in_stock_variant_names: fields.variants ?? [], catalog_claims: catalogClaims(fields.claims ?? []),
  };
}

/**
 * The case's Shopify product ID: its own when numeric, otherwise a stable number derived from the case's product ID
 * (the dataset names products "syn-001", "staging-a-01"), so the same case always names the same product.
 * @param {EvalCase} evalCase
 * @returns {number}
 */
export function productIdFor(evalCase) {
  const own = String(evalCase.product.id ?? "");
  if (/^[1-9][0-9]{0,14}$/.test(own)) return Number(own);
  return 1_000_000 + (parseInt(createHash("sha256").update(own).digest("hex").slice(0, 12), 16) % 9_000_000_000_000);
}

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/** Shopify stores the shop's country as its ISO code; the dataset writes its name ("United Kingdom"). */
function countryCodeFor(country) {
  if (!country) return null;
  if (/^[A-Za-z]{2}$/.test(country)) return country.toUpperCase();
  for (const a of LETTERS) for (const b of LETTERS) {
    if (regionNames.of(a + b)?.toLowerCase() === String(country).toLowerCase()) return a + b;
  }
  return null;
}

const CATALOGUE_TIME = "2026-12-01T00:00:00.000Z";

/**
 * What brief_evidence_source (migration 0066) would return for the case's product: catalogue rows only, the case's
 * claims as product metafields, its variant names as variants at the case's price, and no discounts or policies.
 * @param {EvalCase} evalCase
 * @param {{ workspaceId: string, shopKey: number }} scope
 */
export function evidenceSourceFor(evalCase, { workspaceId, shopKey }) {
  const { store, product } = evalCase;
  const id = productIdFor(evalCase);
  const price = product.price ? String(product.price) : null;
  const variantNames = product.variants?.length ? product.variants : ["Default Title"];
  const times = { shopify_updated_at: CATALOGUE_TIME, synced_at: CATALOGUE_TIME };
  return {
    workspace_id: workspaceId,
    shop: { shop_key: shopKey, shopify_shop_id: null, myshopify_domain: "eval.invalid" },
    product: {
      shopify_id: id, title: product.name, handle: null, status: "ACTIVE", product_type: product.product_type || null, vendor: null,
      category: product.category ?? null, category_id: null, tags: product.tags ?? [], description_excerpt: product.description || null,
      description_truncated: false, is_gift_card: false, published_at: CATALOGUE_TIME, shopify_created_at: CATALOGUE_TIME,
      ...times, fields_version: 3, online_store_url: `https://eval.invalid/products/${id}`,
    },
    variants: variantNames.map((title, index) => ({
      shopify_id: id + index + 1, title, position: index + 1, selected_options: [], price, compare_at_price: null,
      available_for_sale: true, country_of_origin: null, province_of_origin: null, ...times,
    })),
    metafields: (product.claims ?? []).map((claim) => {
      const [namespace, ...key] = String(claim.key).includes(".") ? String(claim.key).split(".") : ["custom", String(claim.key)];
      return {
        owner_type: "product", owner_shopify_id: id, namespace, key: key.join("."), type: "single_line_text_field", value: String(claim.value),
        value_truncated: false, ...times,
      };
    }),
    metaobjects: [],
    settings: { country_code: countryCodeFor(store.country), currency: store.currency ?? null, policies: null, ...times },
    context: { fields_version: 2, discounts: [], marketing: [], synced_at: CATALOGUE_TIME },
    sibling_titles: evalCase.siblings,
  };
}

/**
 * A store snapshot holding only catalogue data: no orders, customers or addresses (Task 2 data rules).
 * @param {EvalCase} evalCase
 */
export function snapshotFor(evalCase) {
  const { store, product } = evalCase;
  const id = String(productIdFor(evalCase));
  const products = [
    storeProduct(id, product.name, product),
    ...evalCase.siblings.map((title, index) => storeProduct(`${id}-sib-${index + 1}`, title)),
  ];
  return {
    store: { name: store.name, domain: "eval.invalid", currency: store.currency, country: store.country, platform: "shopify", total_products: products.length },
    orders: {
      total_revenue: 0, order_count: 0, average_order_value: 0, top_locations: store.top_locations ?? [], peak_days: [], peak_hours: [],
      repeat_customer_rate: 0, revenue_last_30_days: 0, orders_last_30_days: 0,
    },
    products,
    customers: { total_count: 0, new_count: 0, returning_count: 0 },
    generated_at: "2026-12-03T00:00:00.000Z",
  };
}

/** The case's browser overrides that the task 4 request can still carry: a typed description, as the merchant's notes. */
const BROWSER_TO_REQUEST = { productDescription: "merchantDescription" };

/**
 * The browser's request body, as campaigns/page.tsx sends it since Phase 6 task 4: the product's Shopify ID, the
 * merchant's choices, and the description in the form as the merchant's notes (the catalogue's own, unless the case's
 * browser typed another). A case's other browser overrides (a different title, variants, gateway figures) can no longer
 * be sent; they are listed in `dropped` so a run records them.
 * @param {EvalCase} evalCase
 * @param {string} requestId
 * @returns {{ body: Record<string, unknown>, dropped: string[] }}
 */
export function requestBodyFor(evalCase, requestId) {
  const { store, product } = evalCase;
  const body = {
    brandName: store.name,
    productId: productIdFor(evalCase),
    merchantDescription: product.description || null,
    campaignGoal: "Drive Website Sales",
    tonePreference: "Let AI decide",
    mediaUrl: null,
    imageUrl: null,
    campaignId: null,
    isRegeneration: false,
    requestId,
  };
  const dropped = [];
  for (const [field, value] of Object.entries(evalCase.browser)) {
    if (field in BROWSER_TO_REQUEST) body[BROWSER_TO_REQUEST[field]] = value;
    else dropped.push(field);
  }
  return { body, dropped: dropped.sort() };
}
