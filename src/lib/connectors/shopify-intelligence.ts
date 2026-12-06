import { fetchShopifyReturnEvidence } from "./shopify-returns";
import {
  ShopifyGraphqlError,
  collectDeniedFields,
  shopifyGraphql as graphql,
} from "./shopify-graphql";
import { getMissingShopifyScopes } from "../shopify-config";
import type {
  StoreAnalytics,
  StoreCapability,
  StoreCatalogClaim,
  StoreDiscountEvidence,
  StoreFulfillmentLocation,
  StoreMarketReadiness,
  StoreMarketingEvidence,
  StorePolicyEvidence,
  StoreProductReturnEvidence,
  StorePrespendIntelligence,
  StoreShippingZone,
} from "../store-data";

export interface ProductEnrichment {
  unitCost: number | null;
  currency?: string;
  costCoverage: "complete" | "partial" | "missing";
  claims: StoreCatalogClaim[];
}

export interface ShopifyIntelligenceResult {
  prespend: StorePrespendIntelligence;
  products: Record<string, ProductEnrichment>;
  returns: Record<string, StoreProductReturnEvidence>;
  warnings: string[];
}

function compactError(error: unknown): string {
  const message = error instanceof Error ? error.message : "Unknown Shopify error";
  return message.replace(/\s+/g, " ").slice(0, 240);
}

async function withTimeout(
  promise: Promise<unknown>,
  timeoutMs: number,
  label: string,
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(
          () => reject(new ShopifyGraphqlError(`${label} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

function numberValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const normalized = value.replace(/[,%]/g, "").trim();
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed)) return null;
  return value.includes("%") ? parsed / 100 : parsed;
}

interface ShopifyQlTable {
  columns?: Array<{ name?: string }>;
  rows?: unknown[];
}

export function normalizeShopifyQlRows(table?: ShopifyQlTable | null): Record<string, unknown>[] {
  if (!table?.rows) return [];
  const columnNames = (table.columns || []).map((column) => column.name || "");
  return table.rows.flatMap((row) => {
    if (row && typeof row === "object" && !Array.isArray(row)) {
      return [row as Record<string, unknown>];
    }
    if (Array.isArray(row) && columnNames.length) {
      return [Object.fromEntries(columnNames.map((name, index) => [name, row[index]]))];
    }
    return [];
  });
}

async function shopifyQl(
  shopDomain: string,
  accessToken: string,
  statement: string
): Promise<Record<string, unknown>[]> {
  const data = await graphql<{
    shopifyqlQuery: { tableData?: ShopifyQlTable | null; parseErrors?: unknown[] };
  }>(
    shopDomain,
    accessToken,
    `query PrespendShopifyQL($query: String!) {
      shopifyqlQuery(query: $query) {
        tableData { columns { name } rows }
        parseErrors
      }
    }`,
    { query: statement }
  );
  if (data.shopifyqlQuery.parseErrors?.length) {
    throw new ShopifyGraphqlError("ShopifyQL rejected a pre-spend analytics query");
  }
  return normalizeShopifyQlRows(data.shopifyqlQuery.tableData);
}

function metric(row: Record<string, unknown> | undefined, name: string): number | null {
  return numberValue(row?.[name]);
}

async function fetchAnalytics(
  shopDomain: string,
  accessToken: string
): Promise<StoreAnalytics> {
  const [funnelRows, salesRows, countryRows, recentFunnelRows] = await Promise.all([
    shopifyQl(
      shopDomain,
      accessToken,
      "FROM sessions SHOW sessions, online_store_visitors, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout, added_to_cart_rate, checkout_conversion_rate, conversion_rate WHERE human_or_bot_session = 'human' SINCE -90d UNTIL today"
    ),
    shopifyQl(
      shopDomain,
      accessToken,
      "FROM sales SHOW gross_sales, discounts, returns, net_sales, shipping_charges, taxes, total_sales, orders, average_order_value SINCE -90d UNTIL today"
    ),
    shopifyQl(
      shopDomain,
      accessToken,
      "FROM sessions SHOW sessions, sessions_that_completed_checkout, conversion_rate GROUP BY session_country WHERE human_or_bot_session = 'human' SINCE -90d UNTIL today ORDER BY sessions DESC LIMIT 20"
    ),
    shopifyQl(
      shopDomain,
      accessToken,
      "FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout, checkout_conversion_rate WHERE human_or_bot_session = 'human' SINCE -30d UNTIL today"
    ).catch((error) => {
      console.warn("Recent Shopify funnel unavailable:", error);
      return [];
    }),
  ]);

  const funnel = funnelRows[0];
  const recentFunnel = recentFunnelRows[0];
  const sales = salesRows[0];
  const topCountries = countryRows
    .map((row) => ({
      country: String(row.session_country || "Unknown"),
      sessions: metric(row, "sessions") || 0,
      completed_checkouts: metric(row, "sessions_that_completed_checkout") || 0,
      conversion_rate: metric(row, "conversion_rate"),
    }))
    .filter((row) => row.country !== "Unknown" && row.sessions > 0);

  return {
    source: "shopifyql",
    window_days: 90,
    recent_funnel: recentFunnel
      ? {
          source: "shopifyql_sessions",
          window_days: 30,
          sessions: metric(recentFunnel, "sessions"),
          cart_sessions: metric(recentFunnel, "sessions_with_cart_additions"),
          checkout_sessions: metric(recentFunnel, "sessions_that_reached_checkout"),
          completed_checkout_sessions: metric(recentFunnel, "sessions_that_completed_checkout"),
          checkout_conversion_rate: metric(recentFunnel, "checkout_conversion_rate"),
        }
      : null,
    sessions: metric(funnel, "sessions"),
    visitors: metric(funnel, "online_store_visitors"),
    sessions_with_cart_additions: metric(funnel, "sessions_with_cart_additions"),
    sessions_that_reached_checkout: metric(funnel, "sessions_that_reached_checkout"),
    sessions_that_completed_checkout: metric(funnel, "sessions_that_completed_checkout"),
    added_to_cart_rate: metric(funnel, "added_to_cart_rate"),
    checkout_conversion_rate: metric(funnel, "checkout_conversion_rate"),
    conversion_rate: metric(funnel, "conversion_rate"),
    gross_sales: metric(sales, "gross_sales"),
    discounts: metric(sales, "discounts"),
    returns: metric(sales, "returns"),
    net_sales: metric(sales, "net_sales"),
    shipping_charges: metric(sales, "shipping_charges"),
    taxes: metric(sales, "taxes"),
    total_sales: metric(sales, "total_sales"),
    order_count: metric(sales, "orders"),
    average_order_value: metric(sales, "average_order_value"),
    top_countries: topCountries,
  };
}

async function fetchGrantedScopes(shopDomain: string, accessToken: string): Promise<string[]> {
  const data = await graphql<{
    currentAppInstallation: { accessScopes: Array<{ handle: string }> };
  }>(
    shopDomain,
    accessToken,
    `query GrantedScopes {
      currentAppInstallation { accessScopes { handle } }
    }`
  );
  return data.currentAppInstallation.accessScopes.map((scope) => scope.handle).sort();
}

async function fetchMarkets(
  shopDomain: string,
  accessToken: string
): Promise<StoreMarketReadiness[]> {
  const data = await graphql<{
    markets: {
      nodes: Array<{
        id: string;
        name: string;
        status: string;
        regions: { nodes: Array<{ name: string; code?: string }> };
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query PrespendMarkets {
      markets(first: 50) {
        nodes {
          id name status
          regions(first: 100) {
            nodes { name ... on MarketRegionCountry { code } }
          }
        }
      }
    }`
  );
  return data.markets.nodes.map((market) => ({
    id: market.id,
    name: market.name,
    status: market.status,
    countries: market.regions.nodes.map((region) => region.code || region.name).filter(Boolean),
  }));
}

async function fetchShippingZones(
  shopDomain: string,
  accessToken: string
): Promise<StoreShippingZone[]> {
  const data = await graphql<{
    deliveryProfiles: {
      nodes: Array<{
        id: string;
        name: string;
        default: boolean;
        coversAllItems: boolean;
        profileLocationGroups: Array<{
          locationGroupZones: {
            nodes: Array<{
              zone: {
                name: string;
                countries: Array<{ code: { countryCode?: string; restOfWorld?: boolean } }>;
              };
              methodDefinitions: { nodes: Array<{ active: boolean }> };
            }>;
          };
        }>;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query PrespendDeliveryProfiles {
      deliveryProfiles(first: 50) {
        nodes {
          id name default coversAllItems
          profileLocationGroups {
            locationGroupZones(first: 100) {
              nodes {
                zone { name countries { code { countryCode restOfWorld } } }
                methodDefinitions(first: 50) { nodes { active } }
              }
            }
          }
        }
      }
    }`
  );

  return data.deliveryProfiles.nodes.flatMap((profile) =>
    profile.profileLocationGroups.flatMap((group) =>
      group.locationGroupZones.nodes.map((entry) => ({
        profile_id: profile.id,
        profile_name: profile.name,
        applies_to_all_products: profile.coversAllItems,
        // The General profile: every product not assigned to a custom profile (Phase 5, task 3).
        default_profile: profile.default,
        zone_name: entry.zone.name,
        countries: entry.zone.countries.map((country) =>
          country.code.restOfWorld ? "REST_OF_WORLD" : country.code.countryCode || ""
        ).filter(Boolean),
        active_methods: entry.methodDefinitions.nodes.filter((method) => method.active).length,
      }))
    )
  );
}

async function fetchLocations(
  shopDomain: string,
  accessToken: string
): Promise<StoreFulfillmentLocation[]> {
  const data = await graphql<{
    locations: {
      nodes: Array<{
        id: string;
        name: string;
        fulfillsOnlineOrders: boolean;
        hasActiveInventory: boolean;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query PrespendLocations {
      locations(first: 100) {
        nodes { id name fulfillsOnlineOrders hasActiveInventory }
      }
    }`
  );
  return data.locations.nodes.map((location) => ({
    id: location.id,
    name: location.name,
    fulfills_online_orders: location.fulfillsOnlineOrders,
    has_active_inventory: location.hasActiveInventory,
  }));
}

/** Discount pages read per sync: at most 100 active discounts, as before. */
const DISCOUNT_PAGE = 10;
const DISCOUNT_PAGES = 10;
/** Product and variant IDs read per discount. More than this leaves the list incomplete, so applicability is unknown. */
const DISCOUNT_ITEM_IDS = 25;

type GraphqlConnection = { nodes?: Array<{ id?: string }>; pageInfo?: { hasNextPage?: boolean } } | null;
interface DiscountNode {
  id: string;
  discount: {
    __typename?: string; title?: string; summary?: string; status?: string; startsAt?: string | null; endsAt?: string | null;
    context?: { __typename?: string } | null;
    minimumRequirement?: { __typename?: string } | null;
    customerGets?: {
      value?: { __typename?: string; percentage?: number; amount?: { amount?: string; currencyCode?: string }; appliesOnEachItem?: boolean } | null;
      items?: { __typename?: string; allItems?: boolean; products?: GraphqlConnection; productVariants?: GraphqlConnection } | null;
    } | null;
  } | null;
}

const BUYERS: Record<string, NonNullable<StoreDiscountEvidence["buyers"]>> = {
  DiscountBuyerSelectionAll: "all", DiscountCustomerSegments: "segments", DiscountCustomers: "customers", DiscountMarkets: "markets",
};
const gidNumber = (gid: unknown, type: string): number | null => {
  const match = typeof gid === "string" ? new RegExp(`^gid://shopify/${type}/(\\d{1,18})$`).exec(gid) : null;
  const id = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(id) && id > 0 ? id : null;
};
const ids = (connection: GraphqlConnection, type: string) =>
  [...new Set((connection?.nodes ?? []).map((node) => gidNumber(node.id, type)).filter((id): id is number => id !== null))].sort((a, b) => a - b);

/**
 * One discount as stored in shop context version 2 (Phase 6, task 4): its type, window, value, who may use it, its
 * minimum, and what it applies to, exactly as Shopify states them. Nothing is inferred from the title or summary:
 * a scope that was not read is `unknown`, with the reason.
 */
export function mapDiscountNode(node: DiscountNode): StoreDiscountEvidence {
  const d = node.discount ?? {};
  const type = typeof d.__typename === "string" ? d.__typename : "unknown";
  const value = d.customerGets?.value;
  const items = d.customerGets?.items;
  const shipping = /FreeShipping$/.test(type);
  const app = /App$/.test(type);
  return {
    id: node.id,
    title: d.title || "Untitled discount",
    summary: d.summary || "",
    status: d.status || "UNKNOWN",
    type,
    starts_at: typeof d.startsAt === "string" ? d.startsAt : null,
    ends_at: typeof d.endsAt === "string" ? d.endsAt : null,
    value: value?.__typename === "DiscountPercentage" && typeof value.percentage === "number" && Number.isFinite(value.percentage)
      ? { kind: "percentage", percentage: value.percentage }
      : value?.__typename === "DiscountAmount" && typeof value.amount?.amount === "string" && typeof value.amount.currencyCode === "string"
        ? { kind: "amount", amount: value.amount.amount, currency: value.amount.currencyCode, applies_on_each_item: typeof value.appliesOnEachItem === "boolean" ? value.appliesOnEachItem : null }
        : value?.__typename === "DiscountOnQuantity" ? { kind: "quantity" } : { kind: "unknown" },
    items: app ? { kind: "unknown", reason: "app_discount" }
      : shipping ? { kind: "none" }
      : /Bxgy$/.test(type) ? { kind: "unknown", reason: "buy_x_get_y" }
      : items?.__typename === "AllDiscountItems" ? (items.allItems === true ? { kind: "all" } : { kind: "unknown", reason: "all_items_not_confirmed" })
      : items?.__typename === "DiscountProducts" ? {
          kind: "products",
          product_ids: ids(items.products ?? null, "Product"),
          variant_ids: ids(items.productVariants ?? null, "ProductVariant"),
          complete: items.products?.pageInfo?.hasNextPage === false && items.productVariants?.pageInfo?.hasNextPage === false,
        }
      : items?.__typename === "DiscountCollections" ? { kind: "collections" }
      : { kind: "unknown", reason: "items_not_read" },
    buyers: app ? "unknown" : BUYERS[d.context?.__typename ?? ""] ?? "unknown",
    minimum: app || /Bxgy$/.test(type) ? "unknown"
      : d.minimumRequirement === null ? "none"
      : d.minimumRequirement?.__typename === "DiscountMinimumQuantity" ? "quantity"
      : d.minimumRequirement?.__typename === "DiscountMinimumSubtotal" ? "subtotal" : "unknown",
  };
}

const DISCOUNT_VALUE = `value {
                __typename
                ... on DiscountPercentage { percentage }
                ... on DiscountAmount { amount { amount currencyCode } appliesOnEachItem }
              }`;
const DISCOUNT_ITEMS = `items {
                __typename
                ... on AllDiscountItems { allItems }
                ... on DiscountProducts {
                  products(first: ${DISCOUNT_ITEM_IDS}) { nodes { id } pageInfo { hasNextPage } }
                  productVariants(first: ${DISCOUNT_ITEM_IDS}) { nodes { id } pageInfo { hasNextPage } }
                }
              }`;
const BASIC = `title summary status startsAt endsAt context { __typename } minimumRequirement { __typename } customerGets { ${DISCOUNT_VALUE} ${DISCOUNT_ITEMS} }`;
const BXGY = `title summary status startsAt endsAt context { __typename } customerGets { ${DISCOUNT_VALUE} }`;
const FREE_SHIPPING = `title summary status startsAt endsAt context { __typename } minimumRequirement { __typename }`;

async function fetchDiscounts(
  shopDomain: string,
  accessToken: string
): Promise<StoreDiscountEvidence[]> {
  const discounts: StoreDiscountEvidence[] = [];
  let after: string | null = null;
  for (let page = 0; page < DISCOUNT_PAGES; page++) {
    const data: {
      discountNodes: { nodes: DiscountNode[]; pageInfo: { hasNextPage: boolean; endCursor?: string | null } };
    } = await graphql(
      shopDomain,
      accessToken,
      `query ActiveDiscounts($after: String) {
        discountNodes(first: ${DISCOUNT_PAGE}, after: $after, query: "status:active") {
          nodes {
            id
            discount {
              __typename
              ... on DiscountCodeBasic { ${BASIC} }
              ... on DiscountAutomaticBasic { ${BASIC} }
              ... on DiscountCodeBxgy { ${BXGY} }
              ... on DiscountAutomaticBxgy { ${BXGY} }
              ... on DiscountCodeFreeShipping { ${FREE_SHIPPING} }
              ... on DiscountAutomaticApp { title status }
              ... on DiscountCodeApp { title status }
            }
          }
          pageInfo { hasNextPage endCursor }
        }
      }`,
      { after }
    );
    discounts.push(...data.discountNodes.nodes.map(mapDiscountNode));
    after = data.discountNodes.pageInfo.hasNextPage ? data.discountNodes.pageInfo.endCursor || null : null;
    if (!after) break;
  }
  return discounts;
}

async function fetchMarketingHistory(
  shopDomain: string,
  accessToken: string
): Promise<StoreMarketingEvidence[]> {
  const data = await graphql<{
    marketingEvents: {
      nodes: Array<{
        id: string;
        type: string;
        startedAt?: string | null;
        endedAt?: string | null;
        marketingChannelType?: string | null;
        sourceAndMedium?: string | null;
        description?: string | null;
      }>;
    };
    marketingActivities: {
      nodes: Array<{
        id: string;
        title: string;
        status: string;
        tactic: string;
        marketingChannelType: string;
        sourceAndMedium: string;
        updatedAt: string;
        adSpend?: { amount: string; currencyCode: string } | null;
      }>;
    };
  }>(
    shopDomain,
    accessToken,
    `query PrespendMarketingHistory {
      marketingEvents(first: 50, reverse: true, sortKey: STARTED_AT) {
        nodes {
          id type startedAt endedAt marketingChannelType sourceAndMedium description
        }
      }
      marketingActivities(first: 50, reverse: true, sortKey: CREATED_AT) {
        nodes {
          id title status tactic marketingChannelType sourceAndMedium updatedAt
          adSpend { amount currencyCode }
        }
      }
    }`
  );

  return [
    ...data.marketingEvents.nodes.map((event) => ({
      id: event.id,
      source: "marketing_event" as const,
      title: event.description || undefined,
      type: event.type,
      channel: event.marketingChannelType || undefined,
      source_and_medium: event.sourceAndMedium || undefined,
      started_at: event.startedAt || undefined,
      ended_at: event.endedAt || undefined,
    })),
    ...data.marketingActivities.nodes.map((activity) => ({
      id: activity.id,
      source: "integrated_campaign" as const,
      title: activity.title,
      type: activity.tactic,
      status: activity.status,
      channel: activity.marketingChannelType,
      source_and_medium: activity.sourceAndMedium,
      updated_at: activity.updatedAt,
      spend: activity.adSpend ? numberValue(activity.adSpend.amount) : null,
      currency: activity.adSpend?.currencyCode,
    })),
  ];
}

async function fetchPoliciesAndLocales(
  shopDomain: string,
  accessToken: string
): Promise<{
  policies: StorePolicyEvidence[];
  locales: Array<{ locale: string; primary: boolean; published: boolean }>;
}> {
  const [policyData, localeData] = await Promise.all([
    graphql<{
      shop: {
        shopPolicies: Array<{ type: string; title: string; body: string; url: string }>;
      };
    }>(
      shopDomain,
      accessToken,
      `query PrespendPolicies {
        shop { shopPolicies { type title body url } }
      }`
    ),
    graphql<{
      shopLocales: Array<{ locale: string; primary: boolean; published: boolean }>;
    }>(
      shopDomain,
      accessToken,
      `query PrespendLocales {
        shopLocales { locale primary published }
      }`
    ),
  ]);
  return {
    policies: policyData.shop.shopPolicies.map((policy) => ({
      ...policy,
      body: policy.body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(),
    })),
    locales: localeData.shopLocales,
  };
}

function normalizeMetafieldClaim(
  metafield: {
    namespace: string;
    key: string;
    type: string;
    value: string;
    reference?: { type?: string; fields?: Array<{ key: string; value: string }> } | null;
  }
): StoreCatalogClaim[] {
  if (metafield.reference?.fields?.length) {
    return metafield.reference.fields
      .filter((field) => field.value && field.value.length <= 1_000)
      .map((field) => ({
        key: `${metafield.reference?.type || metafield.key}.${field.key}`,
        value: field.value,
        source: "referenced_metaobject" as const,
      }));
  }
  if (!metafield.value || metafield.value.length > 1_000) return [];
  if (metafield.type.includes("reference")) return [];
  return [{
    key: `${metafield.namespace}.${metafield.key}`,
    value: metafield.value,
    source: "product_metafield",
  }];
}

async function fetchProductEnrichment(
  shopDomain: string,
  accessToken: string
): Promise<Record<string, ProductEnrichment>> {
  type ProductNode = {
    legacyResourceId: string;
    metafields: {
      nodes: Array<{
        namespace: string;
        key: string;
        type: string;
        value: string;
        reference?: { type?: string; fields?: Array<{ key: string; value: string }> } | null;
      }>;
    };
    variants: {
      nodes: Array<{
        inventoryItem: { unitCost?: { amount: string; currencyCode: string } | null };
      }>;
    };
  };
  const products: ProductNode[] = [];
  let cursor: string | null = null;
  let page = 0;
  const maxPages = 8;
  const deadline = Date.now() + 10_000;
  do {
    if (page > 0 && Date.now() >= deadline) break;
    try {
      const data: {
        products: {
          nodes: ProductNode[];
          pageInfo: { hasNextPage: boolean; endCursor?: string | null };
        };
      } = await graphql(
        shopDomain,
        accessToken,
        `query PrespendProductEvidence($after: String) {
          products(first: 50, after: $after, query: "status:active") {
            nodes {
              legacyResourceId
              metafields(first: 50) {
                nodes {
                  namespace key type value
                  reference {
                    ... on Metaobject { type fields { key value } }
                  }
                }
              }
              variants(first: 100) {
                nodes { inventoryItem { unitCost { amount currencyCode } } }
              }
            }
            pageInfo { hasNextPage endCursor }
          }
        }`,
        { after: cursor }
      );
      products.push(...data.products.nodes);
      cursor = data.products.pageInfo.hasNextPage ? data.products.pageInfo.endCursor || null : null;
      page += 1;
    } catch (error) {
      if (page > 0) {
        console.warn(`Product enrichment stopped after ${page} pages (${products.length} products):`, compactError(error));
        break;
      }
      throw error;
    }
  } while (cursor && page < maxPages);

  return Object.fromEntries(products.map((product) => [
    String(product.legacyResourceId),
    productEnrichment(
      product.variants.nodes.map((variant) => variant.inventoryItem.unitCost ?? null),
      product.metafields.nodes,
    ),
  ]));
}

/**
 * A product's cost and catalog evidence: the average unit cost of its costed
 * variants, how many variants have one, and claims from its metafields. Shared
 * by the live enrichment above and the canonical path (modules/insights).
 */
export function productEnrichment(
  variantCosts: Array<{ amount: string | number; currencyCode: string } | null>,
  metafields: Parameters<typeof normalizeMetafieldClaim>[0][],
): ProductEnrichment {
  const costs = variantCosts
    .filter((cost): cost is { amount: string | number; currencyCode: string } => Boolean(cost))
    .map((cost) => ({ amount: Number(cost.amount), currency: cost.currencyCode }))
    .filter((cost) => Number.isFinite(cost.amount));
  const averageCost = costs.length ? costs.reduce((total, cost) => total + cost.amount, 0) / costs.length : null;
  return {
    unitCost: averageCost,
    currency: costs[0]?.currency,
    costCoverage: costs.length === 0 ? "missing" : costs.length === variantCosts.length ? "complete" : "partial",
    claims: metafields.flatMap(normalizeMetafieldClaim),
  };
}

function capability(
  status: StoreCapability["status"],
  requiredScopes: string[],
  detail?: string
): StoreCapability {
  return { status, required_scopes: requiredScopes, ...(detail ? { detail } : {}) };
}

export async function fetchShopifyPrespendIntelligence(
  shopDomain: string,
  accessToken: string,
  /**
   * Datasets the mirror provides (Phase 3): returnEvidence (task 4), productEvidence (task 11) and locations
   * (task 3). false skips the live read; the background context sync skips all three.
   */
  { returnEvidence = true, productEvidence = true, locations = true }: { returnEvidence?: boolean; productEvidence?: boolean; locations?: boolean } = {},
): Promise<ShopifyIntelligenceResult> {
  let grantedScopes: string[] = [];
  const warnings: string[] = [];
  try {
    grantedScopes = await fetchGrantedScopes(shopDomain, accessToken);
  } catch (error) {
    warnings.push(`Could not verify granted Shopify scopes: ${compactError(error)}`);
  }
  const granted = new Set(grantedScopes);

  const tasks = {
    analytics: { scopes: ["read_reports"], run: () => fetchAnalytics(shopDomain, accessToken) },
    markets: { scopes: ["read_markets"], run: () => fetchMarkets(shopDomain, accessToken) },
    shipping: { scopes: ["read_shipping"], run: () => fetchShippingZones(shopDomain, accessToken) },
    locations: { scopes: ["read_locations"], run: () => fetchLocations(shopDomain, accessToken) },
    discounts: { scopes: ["read_discounts"], run: () => fetchDiscounts(shopDomain, accessToken) },
    marketing_history: {
      scopes: ["read_marketing_events", "read_marketing_integrated_campaigns"],
      run: () => fetchMarketingHistory(shopDomain, accessToken),
    },
    policies: {
      scopes: ["read_legal_policies", "read_locales"],
      run: () => fetchPoliciesAndLocales(shopDomain, accessToken),
    },
    product_evidence: {
      scopes: ["read_products", "read_inventory", "read_metaobjects"],
      run: () => fetchProductEnrichment(shopDomain, accessToken),
    },
    return_evidence: {
      scopes: ["read_orders", "read_all_orders", "read_returns"],
      run: () => fetchShopifyReturnEvidence(shopDomain, accessToken, new Date().toISOString()),
    },
  } as const;

  const skipped = new Set([...(returnEvidence ? [] : ["return_evidence"]), ...(productEvidence ? [] : ["product_evidence"]), ...(locations ? [] : ["locations"])]);
  const entries = Object.entries(tasks).filter(([name]) => !skipped.has(name));
  const settled = await Promise.all(entries.map(async ([name, task]) => {
    const missing = task.scopes.filter((scope) => grantedScopes.length > 0 && !granted.has(scope));
    if (missing.length) return [name, { missing, value: undefined }] as const;
    try {
      const { value, deniedFields } = await collectDeniedFields(() =>
        withTimeout(task.run(), 25_000, name),
      );
      return [name, { missing: [], value, deniedFields }] as const;
    } catch (error) {
      return [name, { missing: [], error: compactError(error), value: undefined }] as const;
    }
  }));

  const result = Object.fromEntries(settled) as Record<string, {
    missing: string[];
    error?: string;
    value?: unknown;
    deniedFields?: string[];
  }>;
  const capabilities: Record<string, StoreCapability> = {};
  for (const [name, task] of entries) {
    const item = result[name];
    capabilities[name] = item.missing.length
      ? capability("missing_scope", [...task.scopes], `Missing ${item.missing.join(", ")}`)
      : item.error
        ? capability("error", [...task.scopes], item.error)
        : item.deniedFields?.length
          ? capability("partial", [...task.scopes], `Shopify withheld: ${item.deniedFields.slice(0, 10).join(", ")}`)
          : capability("available", [...task.scopes]);
    if (item.deniedFields?.length) {
      warnings.push(
        `Shopify withheld ${item.deniedFields.length} protected field(s) from ${name}; those values are unavailable until access is approved.`,
      );
    }
  }

  const policyValue = result.policies.value as Awaited<ReturnType<typeof fetchPoliciesAndLocales>> | undefined;
  for (const name of skipped) result[name] ??= { missing: [] };
  return {
    prespend: {
      granted_scopes: grantedScopes,
      missing_required_scopes: grantedScopes.length ? getMissingShopifyScopes(grantedScopes) : [],
      capabilities,
      analytics: result.analytics.value as StoreAnalytics | undefined,
      markets: (result.markets.value as StoreMarketReadiness[] | undefined) || [],
      shipping_zones: (result.shipping.value as StoreShippingZone[] | undefined) || [],
      fulfillment_locations:
        (result.locations.value as StoreFulfillmentLocation[] | undefined) || [],
      active_discounts:
        (result.discounts.value as StoreDiscountEvidence[] | undefined) || [],
      marketing_history:
        (result.marketing_history.value as StoreMarketingEvidence[] | undefined) || [],
      policies: policyValue?.policies || [],
      locales: policyValue?.locales || [],
    },
    products:
      (result.product_evidence.value as Record<string, ProductEnrichment> | undefined) || {},
    returns:
      (result.return_evidence.value as Record<string, StoreProductReturnEvidence> | undefined) || {},
    warnings,
  };
}
