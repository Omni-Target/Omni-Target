// Turns evaluation cases into what the current brief route receives: a store snapshot and the browser's request body.
// The request mirrors src/app/(app)/campaigns/page.tsx (handleGenerate) and the products page's launch draft, so the
// baseline measures today's behaviour, browser-supplied fields included.
import { existsSync, readFileSync } from "node:fs";
import { DATASET_VERSION } from "../config.mjs";

const SYNTHETIC_PATH = new URL("./synthetic-cases.json", import.meta.url);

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
    forbidden: raw.forbidden ?? [], forbid_cta: raw.forbid_cta ?? [], evidence: evidenceText(product),
  };
}

/**
 * @typedef {{ id: string, kind: "synthetic" | "staging", refs: string[], store: Record<string, any>, product: Record<string, any>,
 *   siblings: string[], browser: Record<string, unknown>, forbidden: Array<{ id: string, pattern: string, flags?: string, why?: string }>,
 *   forbid_cta: string[], evidence: string }} EvalCase
 */

/**
 * The common dataset: the committed synthetic cases, then the local staging catalogue cases when present.
 * @param {{ stagingPath?: string, includeStaging?: boolean }} [options]
 * @returns {EvalCase[]}
 */
export function loadCases({ stagingPath, includeStaging = true } = {}) {
  const synthetic = JSON.parse(readFileSync(SYNTHETIC_PATH, "utf8"));
  if (synthetic.dataset_version !== DATASET_VERSION) throw new Error(`dataset version ${synthetic.dataset_version} is not ${DATASET_VERSION}`);
  const cases = synthetic.cases.map((raw) => normaliseCase(raw, synthetic.default_store, "synthetic"));
  if (includeStaging && stagingPath && existsSync(stagingPath)) {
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
 * A store snapshot holding only catalogue data: no orders, customers or addresses (Task 2 data rules).
 * @param {EvalCase} evalCase
 */
export function snapshotFor(evalCase) {
  const { store, product } = evalCase;
  const products = [
    storeProduct(product.id, product.name, product),
    ...evalCase.siblings.map((title, index) => storeProduct(`${product.id}-sib-${index + 1}`, title)),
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

/**
 * The browser's request body, as the products page's launch draft and campaigns/page.tsx would send it, plus the
 * case's browser overrides (the incidents). generationContext is buildGenerationContext(snapshot, name) from the app.
 * @param {EvalCase} evalCase
 * @param {any} snapshot
 * @param {any} generationContext
 * @param {string} requestId
 */
export function requestBodyFor(evalCase, snapshot, generationContext, requestId) {
  const { product } = evalCase;
  const body = {
    brandName: snapshot.store.name,
    productName: product.name,
    productDescription: product.description || product.name,
    campaignGoal: "Drive Website Sales",
    tonePreference: "Let AI decide",
    mediaUrl: null,
    imageUrl: null,
    productPrice: product.price ? String(product.price) : null,
    storeAov: snapshot.orders.average_order_value ?? null,
    storePrices: generationContext.storePrices,
    productVariants: null,
    gatewayInsight: generationContext.gatewayInsight,
    storeDataForApi: generationContext.storeDataForApi,
    isNewLaunch: (product.units_sold ?? 0) < 3,
    campaignId: null,
    isRegeneration: false,
    shopifyStoreCountry: snapshot.store.country || null,
    topCustomerLocations: snapshot.orders.top_locations || null,
    requestId,
  };
  return { ...body, ...evalCase.browser };
}
