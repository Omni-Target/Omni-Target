import { describe, expect, it, vi } from "vitest";

import type { ShopifyIntelligenceResult } from "@/lib/connectors/shopify-intelligence";
import { parseTrafficSource } from "@/lib/connectors/traffic-source";
import {
  attributionSites, buildCanonicalStoreData, canonicalEnrichment, toShopifyOrder, toShopifyProduct, type CanonicalInsightsDeps, type CanonicalOrder, type CanonicalProduct,
  type MirrorReturnEvidence, type MirrorReturnSignal,
} from "./canonical";
import { describeGatewaySnapshotCoverage } from "@/lib/gateway-decision";

const order = (id: number, at: string, lines: CanonicalOrder["lines"], extra: Partial<CanonicalOrder> = {}): CanonicalOrder => ({
  id, processed_at: at, total_price: "30.0000", subtotal: "25.0000", financial_status: "paid", source_name: "web", customer_id: 501,
  customer_orders: 3, customer_created_at: "2024-01-02T00:00:00Z", city: "Leeds", province_code: "ENG", country_code: "GB", lines, ...extra,
});
const product = (id: number, extra: Partial<CanonicalProduct> = {}): CanonicalProduct => ({
  id, title: `Product ${id}`, handle: `p-${id}`, description: "A lamp", tags: ["home", "light"], product_type: "Lamp", vendor: "V", status: "active",
  created_at: "2024-01-01T00:00:00Z",
  variants: [{ id: id * 10, title: "Default", price: "12.5000", inventory_quantity: 4, unit_cost: "5.0000", unit_cost_currency: "GBP" }],
  metafields: [{ namespace: "specs", key: "material", type: "single_line_text_field", value: "Oak" }], ...extra,
});
const intelligence = (): ShopifyIntelligenceResult => ({
  prespend: {
    granted_scopes: [], missing_required_scopes: [], capabilities: {}, markets: [], shipping_zones: [], fulfillment_locations: [],
    active_discounts: [], marketing_history: [], policies: [], locales: [],
  },
  products: { 999: { unitCost: 1, currency: "GBP", costCoverage: "complete", claims: [] } },
  returns: {},
  warnings: [],
});

describe("the mirror in the snapshot computation's shape (task 11)", () => {
  it("dates an order by its processed time, keeps its customer and destination, and drops lines without a product", () => {
    const mapped = toShopifyOrder(order(1, "2024-05-20T10:00:00Z", [
      { product_id: 7, variant_id: 70, quantity: 2, price: "12.5000" },
      { product_id: null, variant_id: null, quantity: 1, price: "3.0000" },
    ]));
    expect(mapped).toEqual({
      id: 1, total_price: "30", subtotal_price: "25", created_at: "2024-05-20T10:00:00Z",
      customer: { id: 501, orders_count: 3, created_at: "2024-01-02T00:00:00Z" },
      shipping_address: { city: "Leeds", province_code: "ENG", country_code: "GB", country: "United Kingdom" },
      financial_status: "paid", source_name: "web", referring_site: null, landing_site: null,
      line_items: [{ product_id: 7, variant_id: 70, quantity: 2, price: "12.5" }],
    });
    expect(toShopifyOrder(order(2, "2024-05-20T10:00:00Z", [], { customer_id: null, city: null, province_code: null, country_code: null })))
      .toMatchObject({ customer: undefined, shipping_address: undefined });
  });

  it("rebuilds the referring and landing sites so channels are classed as on REST (task 8)", () => {
    const channel = (o: Parameters<typeof attributionSites>[0], source = "web") => {
      const sites = attributionSites(o);
      return parseTrafficSource(sites.referring_site, sites.landing_site, source);
    };
    expect(channel({ landing_path: "/products/lamp", utm_source: "instagram", utm_medium: "paid_social" })).toBe("Instagram");
    expect(channel({ referrer_host: "www.google.com", landing_path: "/" })).toBe("Google / Search");
    expect(channel({ utm_source: "tiktok" })).toBe("TikTok");
    expect(attributionSites({})).toEqual({ referring_site: null, landing_site: null });
    expect(toShopifyOrder(order(9, "2024-05-20T10:00:00Z", [], { referrer_host: "l.facebook.com", landing_path: "/" }))).toMatchObject({
      referring_site: "https://l.facebook.com/", landing_site: "/",
    });
  });

  it("maps a product with its variants, tags and image, and its cost and catalog evidence", () => {
    expect(toShopifyProduct(product(7), "https://cdn.example/7.jpg")).toEqual({
      id: 7, title: "Product 7", handle: "p-7", body_html: "A lamp", tags: "home, light", product_type: "Lamp", vendor: "V",
      created_at: "2024-01-01T00:00:00Z", variants: [{ id: 70, title: "Default", price: "12.5", inventory_quantity: 4 }],
      images: [{ src: "https://cdn.example/7.jpg" }],
    });
    const partial = product(8, { variants: [...product(8).variants, { id: 81, title: "Big", price: "20", inventory_quantity: null, unit_cost: null, unit_cost_currency: null }] });
    expect(canonicalEnrichment([product(7), partial])).toEqual({
      7: { unitCost: 5, currency: "GBP", costCoverage: "complete", claims: [{ key: "specs.material", value: "Oak", source: "product_metafield" }] },
      8: { unitCost: 5, currency: "GBP", costCoverage: "partial", claims: [{ key: "specs.material", value: "Oak", source: "product_metafield" }] },
    });
  });

  it("passes tracking and policy on, and counts what the online locations hold when levels are stored (task 3)", () => {
    const mapped = toShopifyProduct(product(5, { variants: [
      { id: 51, title: "Untracked", price: "10", inventory_quantity: 0, unit_cost: null, unit_cost_currency: null, tracked: false, inventory_policy: "deny", available_online: null },
      { id: 52, title: "Online stock", price: "10", inventory_quantity: 9, unit_cost: null, unit_cost_currency: null, tracked: true, inventory_policy: "deny", available_online: "4" },
      { id: 53, title: "Keeps selling", price: "10", inventory_quantity: 0, unit_cost: null, unit_cost_currency: null, tracked: true, inventory_policy: "continue", available_online: 0 },
      { id: 54, title: "Read before 0046", price: "10", inventory_quantity: 3, unit_cost: null, unit_cost_currency: null },
    ] }));
    expect(mapped.variants).toEqual([
      { id: 51, title: "Untracked", price: "10", inventory_quantity: 0, inventory_management: null, inventory_policy: "deny" },
      { id: 52, title: "Online stock", price: "10", inventory_quantity: 4, inventory_management: "shopify", inventory_policy: "deny" },
      { id: 53, title: "Keeps selling", price: "10", inventory_quantity: 0, inventory_management: "shopify", inventory_policy: "continue" },
      { id: 54, title: "Read before 0046", price: "10", inventory_quantity: 3 },
    ]);
  });

  it("claims a referenced metaobject's fields, never its IDs, and each distinct variant value once (task 2)", () => {
    const sized = product(9, { metafields: [
      { owner: "product", namespace: "shopify", key: "material", type: "metaobject_reference", value: "gid://shopify/Metaobject/5" },
      { owner: "product", namespace: "shopify", key: "color", type: "list.metaobject_reference", value: '["gid://shopify/Metaobject/6"]' },
      { owner: "variant", namespace: "specs", key: "length", type: "dimension", value: '{"value":150,"unit":"cm"}' },
      { owner: "variant", namespace: "specs", key: "length", type: "dimension", value: '{"value":150,"unit":"cm"}' },
      { owner: "variant", namespace: "specs", key: "length", type: "dimension", value: '{"value":160,"unit":"cm"}' },
      { owner: "variant", namespace: "specs", key: "fits", type: "list.product_reference", value: '["gid://shopify/Product/1"]' },
    ] });
    const metaobjects = new Map([[5, { id: 5, type: "shopify--material", display_name: "Oak", fields: { label: "Oak", taxonomy_reference: "gid://shopify/TaxonomyValue/1" } }]]);
    expect(canonicalEnrichment([sized], metaobjects)[9].claims).toEqual([
      { key: "shopify--material.label", value: "Oak", source: "referenced_metaobject" },
      { key: "specs.length", value: '{"value":150,"unit":"cm"}', source: "variant_metafield" },
      { key: "specs.length", value: '{"value":160,"unit":"cm"}', source: "variant_metafield" },
    ]);
  });
});

describe("buildCanonicalStoreData (task 11)", () => {
  function deps(orders: CanonicalOrder[], catalogIds: number[], active = catalogIds.length) {
    const sorted = [...orders].sort((a, b) => (a.processed_at === b.processed_at ? b.id - a.id : b.processed_at.localeCompare(a.processed_at)));
    const d = {
      ordersPage: vi.fn(async (before: { at: string; id: number } | null, limit: number) => {
        const start = before ? sorted.findIndex((o) => o.processed_at === before.at && o.id === before.id) + 1 : 0;
        return sorted.slice(start, start + limit);
      }),
      catalog: vi.fn(async () => ({ active, ids: catalogIds })),
      products: vi.fn(async (ids: number[]) => ids.map((id) => product(id, { fields_version: 2, image_url: `https://cdn.example/${id}.jpg` }))),
      shop: vi.fn(async () => ({ name: "Shop", domain: "shop.example", myshopify_domain: "s.myshopify.com", currency: "GBP", country_code: "GB" })),
      intelligence: vi.fn(async () => intelligence()),
      metaobjects: vi.fn(async (ids: number[]) => ids.map((id) => ({ id, type: "shopify--size", display_name: `Size ${id}`, fields: { label: `L${id}` } }))),
      returnEvidence: vi.fn(async (ids: number[]): Promise<MirrorReturnEvidence[]> => ids.filter((id) => id === 7).map((id) => ({
        product_id: id, eligible_units: 40, processed_return_units: 8, refunded_units: null, processed_return_rate: "0.2000", primary_reason: "Size too small",
        risk: "review" as const, complete: false,
      }))),
      returnSignals: vi.fn(async (ids: number[]): Promise<MirrorReturnSignal[]> => ids.filter((id) => id === 8).map((id) => ({
        product_id: id, signal: "tag" as const, trust: "unverified" as const, source: "merchant_tag", detail: "final-sale",
      }))),
      returnsImported: vi.fn(async () => true),
      qualityFacts: vi.fn(async (ids: number[]) => ids.map((id) => ({
        product_id: id, status: "active", fields_version: 2, is_gift_card: false, collective: false, has_description: true, description_truncated: false,
        has_category: false, has_image: true, media_count: 1, variants: 1, zero_price: 0, with_cost: id === 7 ? 1 : 0, cost_currencies: id === 7 ? ["GBP"] : [],
        shipped: 1, shipped_without_weight: 0, shipping_unknown: 0, with_barcode: 0, with_compare_at: 0, compare_at_not_above: 0, with_hs_code: 0, with_origin: 0,
        tracked: 1, untracked: 0, keep_selling: 0, tracked_with_levels: 1, levels: 1, levels_unknown_location: 0, levels_partial_quantities: 0,
        levels_third_party: 0, metafields: 1, metafields_defined: 0, metafields_truncated: 0, references: 0, references_unresolved: 0,
      }))),
      confirmed: vi.fn(async () => ({ products: true, stock: true, orders: true, customers: true })),
    } satisfies CanonicalInsightsDeps;
    return d;
  }
  const many = (n: number) => Array.from({ length: n }, (_, i) =>
    order(i + 1, new Date(Date.UTC(2026, 10, 1) - i * 3_600_000).toISOString(), [{ product_id: 7 + (i % 2), variant_id: null, quantity: 1, price: "10" }]));

  it("analyses the mirror's orders and products with the snapshot computation", async () => {
    const d = deps(many(5), [7, 9]);
    const { data, inputs } = await buildCanonicalStoreData("s.myshopify.com", d);
    expect(inputs).toMatchObject({ source: "canonical", orders: 5, ordersTruncated: false, products: 3, activeProducts: 2, productsWithImages: 3 });
    expect(data.orders.order_count).toBe(5);
    expect(data.data_quality?.schema_version).toBe(10);
    // The products the orders reference join the catalog, once each, with their images and the mirror's costs.
    expect(d.products).toHaveBeenCalledWith([7, 9, 8]);
    const lamp = data.products.find((p) => p.id === "7");
    expect(lamp).toMatchObject({ image_url: "https://cdn.example/7.jpg", unit_cost: 5 });
  });

  it("takes images from the mirror only: a product not yet read with Phase 3's fields has none, never a Shopify read (tasks 2 and 5)", async () => {
    const d = deps(many(2), [7, 9]);
    d.products.mockImplementation(async (ids: number[]) => ids.map((id) => product(id, id === 9 ? {} : { fields_version: 2, image_url: id === 7 ? "https://cdn.mirror/7.jpg" : null })));
    const { data, inputs } = await buildCanonicalStoreData("s.myshopify.com", d);
    expect(inputs.productsWithImages).toBe(1);
    expect(data.products.find((p) => p.id === "9")?.image_url).toBe("");
    expect(data.products.find((p) => p.id === "7")).toMatchObject({ image_url: "https://cdn.mirror/7.jpg" });
    // Read with Phase 3's fields and without an image: none, not a Shopify read.
    expect(data.products.find((p) => p.id === "8")?.image_url).toBe("");
  });

  it("resolves the metaobjects products reference from the mirror (task 2)", async () => {
    const d = deps(many(1), [7]);
    d.products.mockImplementation(async (ids: number[]) => ids.map((id) => product(id, {
      fields_version: 2, metafields: [{ owner: "product", namespace: "shopify", key: "size", type: "list.metaobject_reference", value: '["gid://shopify/Metaobject/41","gid://shopify/Metaobject/42"]' }],
    })));
    const { data } = await buildCanonicalStoreData("s.myshopify.com", d);
    expect(d.metaobjects).toHaveBeenCalledWith([41, 42]);
    expect(data.products.find((p) => p.id === "7")?.catalog_claims).toEqual([
      { key: "shopify--size.label", value: "L41", source: "referenced_metaobject" },
      { key: "shopify--size.label", value: "L42", source: "referenced_metaobject" },
    ]);
  });

  it("takes return evidence and return signals from the mirror, never refunded units it has not read (task 4)", async () => {
    const d = deps(many(3), [7, 8]);
    const { data } = await buildCanonicalStoreData("s.myshopify.com", d);
    expect(d.intelligence).toHaveBeenCalled();
    const lamp = data.products.find((p) => p.id === "7");
    expect(lamp?.return_evidence ?? lamp?.product_decision?.return_evidence).toMatchObject({
      eligible_units: 40, processed_return_units: 8, refunded_units: null, processed_return_rate: 0.2, primary_reason: "Size too small", risk: "review",
    });
    expect(data.products.find((p) => p.id === "8")?.return_signals).toEqual([{ signal: "tag", trust: "unverified", source: "merchant_tag", detail: "final-sale" }]);
    expect(lamp?.return_signals).toBeUndefined();

    // Returns not imported: evidence is unavailable, not zero.
    const u = deps(many(3), [7, 8]);
    u.returnsImported.mockResolvedValue(false);
    const without = await buildCanonicalStoreData("s.myshopify.com", u);
    expect(u.returnEvidence).not.toHaveBeenCalled();
    expect(without.data.products.find((p) => p.id === "7")?.return_evidence).toBeUndefined();
  });

  it("gives each product its data-quality flags, with the return signal for return eligibility (task 6)", async () => {
    const d = deps(many(2), [7, 8]);
    const { data } = await buildCanonicalStoreData("s.myshopify.com", d);
    const lamp = data.products.find((p) => p.id === "7")?.quality;
    expect(lamp?.flags.unit_cost).toEqual({ state: "present", reason: "set" });
    expect(lamp?.flags.category).toEqual({ state: "missing", reason: "uncategorised" });
    expect(data.products.find((p) => p.id === "8")?.quality?.flags.unit_cost).toEqual({ state: "missing", reason: "not_set" });
    expect(data.products.find((p) => p.id === "8")?.quality?.flags.return_eligibility).toEqual({ state: "unverified", reason: "tag", detail: "final-sale" });
  });

  it("reads orders newest first in pages, and reports truncation only when more remain", async () => {
    const exact = deps(many(6), [7]);
    expect((await buildCanonicalStoreData("s.myshopify.com", exact, { orderLimit: 6 })).inputs).toMatchObject({ orders: 6, ordersTruncated: false });
    const more = deps(many(7), [7]);
    expect((await buildCanonicalStoreData("s.myshopify.com", more, { orderLimit: 6 })).inputs).toMatchObject({ orders: 6, ordersTruncated: true });
    const first = (more.ordersPage.mock.calls[0] as unknown[]);
    expect(first).toEqual([null, 6]);
  });

  it("records the mirror's count, zero included, and whether its read reached the end (OT-ONEOFF-01 PR A, R-OT1)", async () => {
    const complete = await buildCanonicalStoreData("s.myshopify.com", deps(many(2), [7, 8]));
    expect(complete.data.data_quality?.schema_version).toBe(10);
    expect(complete.data.data_quality?.product_coverage).toEqual({
      catalogue_count: { status: "known", active_products: 2, source: "mirror_active_count" },
      product_read: "complete",
      products_evaluated: 2,
      snapshot_cap: 1_000,
    });
    expect(describeGatewaySnapshotCoverage(complete.data)).toMatchObject({ catalogue_products: 2, status: "complete" });

    const empty = await buildCanonicalStoreData("s.myshopify.com", deps([], [], 0));
    expect(empty.data.data_quality?.product_coverage?.catalogue_count).toEqual({ status: "known", active_products: 0, source: "mirror_active_count" });
    // total_products keeps its older meaning.
    expect(empty.data.store.total_products).toBe(0);

    // More active products than the read limit: the read stopped early, so the snapshot is partial, never complete.
    const truncated = await buildCanonicalStoreData("s.myshopify.com", deps(many(2), [7], 3), { catalogLimit: 1 });
    expect(truncated.data.data_quality?.product_coverage).toMatchObject({ product_read: "truncated" });
    expect(describeGatewaySnapshotCoverage(truncated.data)).toMatchObject({ status: "partial" });

    // Products not confirmed: the mirror's count does not stand for the Shopify catalogue.
    const unfinished = deps(many(2), [7, 8]);
    unfinished.confirmed.mockResolvedValue({ products: false, stock: false, orders: true, customers: true });
    const built = await buildCanonicalStoreData("s.myshopify.com", unfinished);
    expect(describeGatewaySnapshotCoverage(built.data)).toMatchObject({ catalogue_products: null, status: "unknown" });
    expect(built.data.products).toEqual([]);
  });

  it("neither reads nor counts orders that are still coming in, and says so instead of zero (Phase 7)", async () => {
    const d = deps(many(30), [7, 8]);
    d.confirmed.mockResolvedValue({ products: true, stock: true, orders: false, customers: false });
    const { data } = await buildCanonicalStoreData("s.myshopify.com", d);
    expect(d.ordersPage).not.toHaveBeenCalled();
    expect(data.orders).toMatchObject({ order_count: null, average_order_value: null, repeat_customer_rate: null, top_locations: [], peak_days: [] });
    expect(data.customers).toEqual({ total_count: null, new_count: null, returning_count: null });
    expect(data.products).toHaveLength(2);
    for (const p of data.products) {
      expect(p).toMatchObject({ units_sold: null, revenue: null });
      expect(p.gateway_classification).toBeUndefined();
      expect(p.product_decision).toBeUndefined();
      expect(p.return_evidence).toBeUndefined();
    }
    expect(data.data_quality).toMatchObject({ ingestion_complete: false, confirmed: { products: true, stock: true, orders: false, customers: false } });
    // The catalogue is known all the same.
    expect(data.data_quality?.product_coverage?.catalogue_count).toMatchObject({ status: "known", active_products: 2 });
  });

  it("tells a shop with no orders from one whose orders were not read (Phase 7)", async () => {
    const none = await buildCanonicalStoreData("s.myshopify.com", deps([], [7]));
    expect(none.data.orders.order_count).toBe(0);
    const unread = deps([], [7]);
    unread.confirmed.mockResolvedValue({ products: true, stock: true, orders: false, customers: true });
    expect((await buildCanonicalStoreData("s.myshopify.com", unread)).data.orders.order_count).toBeNull();
  });
});
