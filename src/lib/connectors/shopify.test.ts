import { describe, it, expect, vi, beforeEach } from "vitest";

import {
  shopifyGetPaginatedWithMeta,
  fetchMissingOrderProducts,
  fetchShopifyStoreData,
} from "./shopify";
import { buildProductDecisions, describeGatewaySnapshotCoverage } from "../gateway-decision";

vi.mock("./shopify-intelligence", () => ({
  fetchShopifyPrespendIntelligence: vi.fn().mockResolvedValue({
    prespend: {
      granted_scopes: [],
      missing_required_scopes: [],
      capabilities: {},
      markets: [],
      shipping_zones: [],
      fulfillment_locations: [],
      active_discounts: [],
      marketing_history: [],
      policies: [],
      locales: [],
    },
    products: {},
    returns: {},
    warnings: [],
  }),
}));

describe("large catalog & 70k+ SKU store sync resilience", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("caps pagination cleanly without throwing when allowPartial is true", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const isPage1 = !url.includes("page_info=page2");
      return new Response(
        JSON.stringify({
          products: [
            {
              id: isPage1 ? 101 : 102,
              title: isPage1 ? "Product 101" : "Product 102",
              handle: "p",
              body_html: "",
              tags: "",
              product_type: "Tee",
              vendor: "Brand",
              created_at: "2026-01-01T00:00:00Z",
              variants: [{ id: 1, title: "Default", price: "25.00", inventory_quantity: 10 }],
              images: [],
            },
          ],
        }),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json",
            Link: '<https://mega-store.myshopify.com/admin/api/2026-01/products.json?page_info=page2>; rel="next"',
          },
        }
      );
    });

    const result = await shopifyGetPaginatedWithMeta<{ id: number }>(
      "mega-store.myshopify.com",
      "shpat_test",
      "products.json?limit=250",
      "products",
      { maxPages: 2, allowPartial: true }
    );

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.truncated).toBe(true);
    expect(result.pagesFetched).toBe(2);
    expect(result.items.map((p) => p.id)).toEqual([101, 102]);
  });

  it("backfills order-referenced products that sit beyond initial catalog pages via products.json?ids=", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      expect(url).toContain("products.json?ids=70001,70002");
      return new Response(
        JSON.stringify({
          products: [
            {
              id: 70001,
              title: "Hero SKU #70001",
              handle: "hero-70001",
              body_html: "<p>Best seller</p>",
              tags: "bestseller",
              product_type: "Apparel",
              vendor: "MegaStore",
              created_at: "2026-01-01T00:00:00Z",
              variants: [{ id: 71, title: "M", price: "49.00", inventory_quantity: 12 }],
              images: [],
            },
            {
              id: 70002,
              title: "Runner-up SKU #70002",
              handle: "runner-70002",
              body_html: "",
              tags: "",
              product_type: "Apparel",
              vendor: "MegaStore",
              created_at: "2026-01-01T00:00:00Z",
              variants: [{ id: 72, title: "L", price: "39.00", inventory_quantity: 5 }],
              images: [],
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const missing = await fetchMissingOrderProducts(
      "mega-store.myshopify.com",
      "shpat_test",
      [
        {
          id: 1,
          total_price: "147.00",
          created_at: "2026-10-15T10:00:00Z",
          financial_status: "paid",
          source_name: "web",
          line_items: [
            { product_id: 101, quantity: 1, price: "25.00" }, // already in existingProducts
            { product_id: 70001, quantity: 5, price: "49.00" }, // missing, highest volume
            { product_id: 70002, quantity: 2, price: "39.00" }, // missing, second highest
          ],
        },
      ],
      [
        {
          id: 101,
          title: "Already Fetched Product",
          handle: "already",
          body_html: "",
          tags: "",
          product_type: "",
          vendor: "",
          created_at: "2026-01-01T00:00:00Z",
          variants: [],
          images: [],
        },
      ]
    );

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(missing.map((p) => p.id)).toEqual([70001, 70002]);
  });

  it("deduplicates concurrent fetchShopifyStoreData calls for the same shop domain", async () => {
    let shopCallCount = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/shop.json")) {
        shopCallCount++;
        await new Promise((r) => setTimeout(r, 30));
        return new Response(
          JSON.stringify({
            shop: {
              name: "Mega Catalog Store",
              domain: "megacatalog.com",
              myshopify_domain: "mega-catalog.myshopify.com",
              currency: "USD",
              country_code: "US",
              money_format: "${{amount}}",
            },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.includes("/orders.json")) {
        return new Response(JSON.stringify({ orders: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(JSON.stringify({ products: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    const [first, second] = await Promise.all([
      fetchShopifyStoreData("mega-catalog.myshopify.com", "shpat_test", "user_1"),
      fetchShopifyStoreData("mega-catalog.myshopify.com", "shpat_test", "user_1"),
    ]);

    expect(shopCallCount).toBe(1);
    expect(first.store.name).toBe("Mega Catalog Store");
    expect(second.store.name).toBe("Mega Catalog Store");
  });

  it("treats pre-window repeat buyers (customer.orders_count > in-window orders) as later orders when ordersTruncated is true", () => {
    const decisions = buildProductDecisions(
      [
        // True new buyer #1 (orders_count = 1) bought product 10
        {
          id: 1,
          created_at: "2026-10-01T10:00:00Z",
          customer: { id: 1001, orders_count: 1 },
          line_items: [{ product_id: 10, quantity: 1 }],
        },
        // Legacy repeat buyer #2 (orders_count = 5, placed 4 orders years ago before the window)
        // Only has 1 order inside the truncated window for product 20
        {
          id: 2,
          created_at: "2026-10-02T10:00:00Z",
          customer: { id: 1002, orders_count: 5 },
          line_items: [{ product_id: 20, quantity: 1 }],
        },
      ],
      [
        { id: 10, variants: [{ inventory_quantity: 5 }] },
        { id: 20, variants: [{ inventory_quantity: 5 }] },
      ],
      {
        asOf: "2026-11-01T00:00:00Z",
        ingestionComplete: true,
        ordersTruncated: true,
      }
    );

    const prod10 = decisions.get(10)!;
    const prod20 = decisions.get(20)!;

    // Product 10 was bought by a true first-time buyer
    expect(prod10.first_order_count).toBe(1);
    expect(prod10.later_order_count).toBe(0);

    // Product 20 was bought by a 5-order veteran whose first 4 orders predate the window
    expect(prod20.first_order_count).toBe(0);
    expect(prod20.later_order_count).toBe(1);
  });
});

describe("order geography (GEO-01)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps each city in its own country and only trusts a province that is a known city there", async () => {
    let nextId = 1;
    const order = (shipping_address: Record<string, string>) => {
      const id = nextId++;
      return {
        id,
        name: `#${id}`,
        created_at: new Date().toISOString(),
        processed_at: new Date().toISOString(),
        total_price: "50.00",
        subtotal_price: "50.00",
        financial_status: "paid",
        line_items: [],
        customer: { id, orders_count: 1 },
        shipping_address,
      };
    };
    const orders = [
      order({ city: "Riverside", province: "California", country: "United States", country_code: "US" }),
      order({ city: "Lagos", province: "Faro", country: "Portugal", country_code: "PT" }),
      order({ city: "Lagos", province: "Lagos", country: "Nigeria", country_code: "NG" }),
      order({ city: "Ikeja", province: "Lagos", country: "Nigeria", country_code: "NG" }),
      // Autofilled foreign city: the province is a known city in the order's country.
      order({ city: "London", province: "Lagos", country: "Nigeria", country_code: "NG" }),
      // No city and an unverifiable province: not counted as a city at all.
      order({ province: "Maryland", country: "United States", country_code: "US" }),
    ];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const json = (body: unknown) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
      if (url.includes("/shop.json")) {
        return json({ shop: { name: "Geo", domain: "geo.test", myshopify_domain: "geo-test.myshopify.com", currency: "USD", country_code: "US", money_format: "${{amount}}" } });
      }
      if (url.includes("/orders.json")) return json({ orders });
      return json({ products: [] });
    });

    const data = await fetchShopifyStoreData("geo-test.myshopify.com", "shpat_test", "user_1");
    const locations = data.orders.top_locations;
    const find = (city: string, country: string) => locations.find((l) => l.city === city && l.country === country);

    expect(find("Riverside", "United States")).toBeDefined();
    expect(find("Lagos", "Portugal")).toBeDefined();
    expect(find("Lagos", "Nigeria")?.percentage).toBe(50); // 3 of 6, including Ikeja and the autofill
    expect(find("Lagos", "Nigeria")?.raw_cities).toEqual(expect.arrayContaining(["Lagos", "Ikeja"]));
    expect(locations.some((l) => l.city === "Port Harcourt")).toBe(false);
    expect(locations.some((l) => l.city === "Maryland")).toBe(false);
  });
});

describe("catalogue coverage provenance (OT-ONEOFF-01 PR A, R-OT1)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  const product = (id: number) => ({
    id, title: `Product ${id}`, handle: `p-${id}`, body_html: "", tags: "", product_type: "Tee", vendor: "Brand",
    created_at: "2026-01-01T00:00:00Z", variants: [{ id: id * 10, title: "Default", price: "25.00", inventory_quantity: 5 }], images: [],
  });

  /** One REST sync against mocked Shopify: the count answers as given, products come in pages, a page can fail. */
  async function sync(options: {
    count: number | "error" | "malformed";
    pages: number[][];
    failPage?: number;
    failOrders?: boolean;
  }) {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      const json = (body: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json", ...headers } });
      if (url.includes("/shop.json")) {
        return json({ shop: { name: "Cov", domain: "cov.test", myshopify_domain: "cov.myshopify.com", currency: "USD", country_code: "US", money_format: "${{amount}}" } });
      }
      if (url.includes("/products/count.json")) {
        if (options.count === "error") return new Response("unavailable", { status: 503 });
        return json(options.count === "malformed" ? { count: "many" } : { count: options.count });
      }
      if (url.includes("/orders.json")) return options.failOrders ? new Response("no", { status: 500 }) : json({ orders: [] });
      if (url.includes("/products.json")) {
        const page = Number(new URL(url).searchParams.get("page_info") ?? "0");
        if (page === options.failPage) return new Response("boom", { status: 500 });
        const next: Record<string, string> = page + 1 < options.pages.length
          ? { Link: `<https://cov.myshopify.com/admin/api/2026-01/products.json?page_info=${page + 1}>; rel="next"` }
          : {};
        return json({ products: (options.pages[page] ?? []).map(product) }, next);
      }
      return json({});
    });
    const data = await fetchShopifyStoreData("cov.myshopify.com", "shpat_test", "user_1");
    return { data, coverage: describeGatewaySnapshotCoverage(data) };
  }

  it("records a known count and a complete read as complete coverage, and keeps total_products as before", async () => {
    const { data, coverage } = await sync({ count: 3, pages: [[1, 2], [3]] });
    expect(data.data_quality?.schema_version).toBe(10);
    expect(data.data_quality?.product_coverage).toEqual({
      catalogue_count: { status: "known", active_products: 3, source: "shopify_count_api" },
      product_read: "complete",
      products_evaluated: 3,
      snapshot_cap: 1_000,
    });
    expect(data.store.total_products).toBe(3);
    expect(coverage).toMatchObject({ catalogue_products: 3, status: "complete", basis: "recorded" });
  });

  it("records a count of zero as a known zero, not as a missing count", async () => {
    const { data, coverage } = await sync({ count: 0, pages: [[]] });
    expect(data.data_quality?.product_coverage?.catalogue_count).toEqual({ status: "known", active_products: 0, source: "shopify_count_api" });
    expect(data.store.total_products).toBe(0);
    expect(coverage).toMatchObject({ catalogue_products: 0, status: "complete" });
  });

  it("records a failed or malformed count as unavailable, never as the number of products read", async () => {
    for (const count of ["error", "malformed"] as const) {
      const { data, coverage } = await sync({ count, pages: [[1, 2]] });
      expect(data.data_quality?.product_coverage?.catalogue_count).toEqual({ status: "unavailable" });
      // total_products keeps its older fallback, the products read; coverage does not take it as a catalogue size.
      expect(data.store.total_products).toBe(2);
      expect(coverage.catalogue_products).toBeNull();
      // The read reached the end of the catalogue and the sync finished, so completeness is still established.
      expect(coverage.status).toBe("complete");
    }
  });

  it("an unavailable count with an unfinished sync is unknown coverage", async () => {
    const { data, coverage } = await sync({ count: "error", pages: [[1, 2]], failOrders: true });
    expect(data.data_quality?.ingestion_complete).toBe(false);
    expect(data.data_quality?.product_coverage?.product_read).toBe("complete");
    expect(coverage).toMatchObject({ catalogue_products: null, status: "unknown" });
  });

  it("records truncated product pagination apart from ingestion failure, and never calls it complete", async () => {
    const { data, coverage } = await sync({ count: 5, pages: [[1, 2], [3, 4], [5]], failPage: 1 });
    expect(data.data_quality?.ingestion_complete).toBe(true);
    expect(data.data_quality?.product_coverage).toMatchObject({ product_read: "truncated", products_evaluated: 2 });
    expect(coverage).toMatchObject({ catalogue_products: 5, status: "partial" });
  });

  it("a failed count and truncated pagination together: partial, with no catalogue size", async () => {
    const { data, coverage } = await sync({ count: "error", pages: [[1, 2], [3]], failPage: 1 });
    expect(data.data_quality?.product_coverage).toMatchObject({ catalogue_count: { status: "unavailable" }, product_read: "truncated" });
    expect(data.store.total_products).toBe(2);
    expect(coverage).toMatchObject({ catalogue_products: null, status: "partial" });
  });

  it("records a product read that failed outright", async () => {
    const { data, coverage } = await sync({ count: 4, pages: [[1]], failPage: 0 });
    expect(data.data_quality?.ingestion_complete).toBe(false);
    expect(data.data_quality?.product_coverage).toMatchObject({ product_read: "failed", products_evaluated: 0 });
    expect(coverage).toMatchObject({ catalogue_products: 4, status: "partial" });
  });
});
