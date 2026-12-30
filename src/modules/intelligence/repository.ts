import "server-only";
import { getMetaAccessForShop } from "@/modules/credentials/meta";
import { ordersRead } from "@/modules/ingestion/reading-repository";
import { insightShopContext } from "@/modules/insights/repository";
import { createLogger } from "@/platform/logger";
import { supabaseAdmin } from "@/platform/supabase";
import { recordedRecommendationFrom, type AssessmentInputs, type ProductAssessment, type RecordedRecommendation } from "./assessment";
import { channelsWithoutOrders, normaliseChannelEvidence, type ChannelEvidence } from "./channels";
import { geographyWithoutOrders, normaliseGeographyEvidence, type GeographyEvidence } from "./geography";
import type { InterestResearchPorts, InterestSearchToken, NewInterestResearch } from "./interest-research";
import { normaliseInterestEvidence, normaliseStoredResearch, type InterestEvidence, type StoredInterestResearch } from "./interests";
import { toShopMarketContext, type ShopMarketContext } from "./serviceability";

const log = createLogger({ module: "intelligence-repository" });

/**
 * The shop's markets, shipping zones and whether each was read, from the stored shop context (0048, refreshed by
 * shop-context-refresh). Null when the context has never been read: serviceability is then unknown, never negative.
 */
export async function shopMarketContext(shopKey: number): Promise<ShopMarketContext | null> {
  return (await shopAssessmentContext(shopKey)).context;
}

/**
 * The stored shop context (0048) as an assessment reads it: markets and shipping for serviceability and geography, and
 * the published policies for readiness. Both null when the context has never been read (unknown, never negative).
 */
export async function shopAssessmentContext(shopKey: number): Promise<{ context: ShopMarketContext | null; policies: Array<{ type: string; title: string }> | null }> {
  const stored = await insightShopContext(shopKey);
  if (!stored?.settings) return { context: null, policies: null };
  const capabilities = (stored.context?.capabilities as Record<string, unknown> | undefined) ?? null;
  const syncedAt = typeof stored.context?.synced_at === "string" ? stored.context.synced_at
    : typeof stored.settings.synced_at === "string" ? stored.settings.synced_at : null;
  const items = (stored.settings.policies as { items?: unknown } | null)?.items;
  const policies = Array.isArray(items)
    ? (items as Array<Record<string, unknown>>).slice(0, 20).map((p) => ({ type: String(p.type ?? ""), title: String(p.title ?? "") }))
    : null;
  return { context: toShopMarketContext(stored.settings, capabilities, syncedAt), policies };
}

/** The recommendation the economics engine recorded for one product in one run (product_recommendations, 0054). */
export async function recordedRecommendation(shopKey: number, runId: string, productId: number): Promise<RecordedRecommendation | null> {
  const { data, error } = await supabaseAdmin.from("product_recommendations").select("outputs")
    .eq("shop_key", shopKey).eq("run_id", runId).eq("product_shopify_id", productId).maybeSingle();
  if (error) throw new Error(`product_recommendations read failed: ${error.message}`);
  return data ? recordedRecommendationFrom(runId, data.outputs) : null;
}

/** Whether the product has a page to send people to, and whether it is shipped. */
export async function productPageFacts(shopKey: number, productId: number):
  Promise<{ product: { product_id: number; status: string | null; online_store_url: string | null; published_at: string | null; page_read: boolean };
    handle: string | null; requires_shipping: boolean | null } | null> {
  const [products, variants] = await Promise.all([
    supabaseAdmin.from("products").select("status, handle, online_store_url, published_at, fields_version").eq("shop_key", shopKey).eq("shopify_id", productId).maybeSingle(),
    supabaseAdmin.from("product_variants").select("requires_shipping").eq("shop_key", shopKey).eq("product_shopify_id", productId).limit(250),
  ]);
  if (products.error) throw new Error(`products read failed: ${products.error.message}`);
  if (variants.error) throw new Error(`product_variants read failed: ${variants.error.message}`);
  if (!products.data) return null;
  const rows = (variants.data ?? []) as Array<{ requires_shipping: boolean | null }>;
  return {
    // Product pages (onlineStoreUrl) are read with Phase 3's product fields (fields_version 2); earlier reads did not ask.
    product: { product_id: productId, status: products.data.status ?? null, online_store_url: products.data.online_store_url ?? null,
      published_at: products.data.published_at ?? null, page_read: Number(products.data.fields_version ?? 0) >= 2 },
    handle: products.data.handle ?? null,
    requires_shipping: rows.some((r) => r.requires_shipping === true) ? true : rows.length > 0 && rows.every((r) => r.requires_shipping === false) ? false : null,
  };
}

/** Records one product assessment (record_product_assessment, 0064). */
export async function recordProductAssessment(shopKey: number, record: {
  product_id: number; economics_run_id: string; interest_research_id: string | null; version: number; rules: ProductAssessment["rules"];
  assessed_at: string; verdict: string; readiness: string; holds_budget: boolean; guidance_given: boolean; inputs: AssessmentInputs; output: ProductAssessment;
}, requestedBy: string): Promise<string> {
  const { data, error } = await supabaseAdmin.rpc("record_product_assessment", { p_shop_key: shopKey, p_assessment: record, p_by: requestedBy });
  if (error) throw new Error(`record_product_assessment failed: ${error.message}`);
  return String(data);
}

/** One recorded assessment with its inputs (product_assessment, 0064), for audit and recomputation. */
export async function storedProductAssessment(shopKey: number, id: string): Promise<{ inputs: AssessmentInputs; output: ProductAssessment } | null> {
  const { data, error } = await supabaseAdmin.rpc("product_assessment", { p_shop_key: shopKey, p_id: id });
  if (error) throw new Error(`product_assessment failed: ${error.message}`);
  const row = data as { inputs?: AssessmentInputs; output?: ProductAssessment } | null;
  return row?.inputs && row.output ? { inputs: row.inputs, output: row.output } : null;
}

/** Where at most 200 products' buyers are, at product, category and store scope (product_geography_evidence, 0061). */
export async function productGeographyEvidence(shopKey: number, productIds: number[], asOf: Date, windowDays = 365): Promise<GeographyEvidence> {
  const [{ data, error }, complete] = await Promise.all([supabaseAdmin.rpc("product_geography_evidence",
    { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200), p_as_of: asOf.toISOString(), p_window_days: windowDays }), ordersRead(shopKey)]);
  if (error) throw new Error(`product_geography_evidence failed: ${error.message}`);
  const evidence = normaliseGeographyEvidence(data);
  return complete ? evidence : geographyWithoutOrders(evidence);
}

/** Where at most 200 products' buyers came from, for the product and the store (product_channel_evidence, 0062). */
export async function productChannelEvidence(shopKey: number, productIds: number[], asOf: Date, windowDays = 365): Promise<ChannelEvidence> {
  const [{ data, error }, complete] = await Promise.all([supabaseAdmin.rpc("product_channel_evidence",
    { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200), p_as_of: asOf.toISOString(), p_window_days: windowDays }), ordersRead(shopKey)]);
  if (error) throw new Error(`product_channel_evidence failed: ${error.message}`);
  const evidence = normaliseChannelEvidence(data);
  return complete ? evidence : channelsWithoutOrders(evidence);
}

/** What at most 200 products' interest seeds come from, and the shop's median price (product_interest_evidence, 0063). */
export async function productInterestEvidence(shopKey: number, productIds: number[]): Promise<InterestEvidence> {
  const { data, error } = await supabaseAdmin.rpc("product_interest_evidence", { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200) });
  if (error) throw new Error(`product_interest_evidence failed: ${error.message}`);
  return normaliseInterestEvidence(data);
}

/** The latest recorded interest research of each product; Meta's answers only when asked for (recomputation). */
export async function latestInterestResearch(shopKey: number, productIds: number[], withAnswers = false): Promise<StoredInterestResearch[]> {
  const { data, error } = await supabaseAdmin.rpc("latest_product_interest_research",
    { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200), p_with_answers: withAnswers });
  if (error) throw new Error(`latest_product_interest_research failed: ${error.message}`);
  return (Array.isArray(data) ? (data as Record<string, unknown>[]) : []).map(normaliseStoredResearch);
}

/** Records one research run and its terms, all or none (record_product_interest_research, 0063). */
export async function recordInterestResearch(shopKey: number, research: NewInterestResearch, requestedBy: string): Promise<string> {
  const { data, error } = await supabaseAdmin.rpc("record_product_interest_research", { p_shop_key: shopKey, p_research: research, p_by: requestedBy });
  if (error) throw new Error(`record_product_interest_research failed: ${error.message}`);
  return String(data);
}

/**
 * The tokens interest search may use, in order: the merchant's connected Meta user token (its workspace's, when the
 * workspace may operate), then the app token (META_APP_ID|META_APP_SECRET). Search is read only with either.
 */
export async function interestSearchTokens(shopKey: number, /** The shop's own Meta access, when the caller has read it. */ known?: Promise<MetaShopAccess>): Promise<InterestSearchToken[]> {
  const tokens: InterestSearchToken[] = [];
  try {
    const access = await (known ?? metaAccessOf(shopKey));
    if (access?.userToken) tokens.push({ kind: "merchant", token: access.userToken });
  } catch (err) {
    log.warn("Merchant Meta token unavailable for interest search", { shopKey }, err);
  }
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (appId && appSecret) tokens.push({ kind: "app", token: `${appId}|${appSecret}` });
  return tokens;
}

export type MetaShopAccess = Awaited<ReturnType<typeof getMetaAccessForShop>>;

async function metaAccessOf(shopKey: number): Promise<MetaShopAccess> {
  const { data: shop } = await supabaseAdmin.from("shops").select("myshopify_domain").eq("shop_key", shopKey).maybeSingle();
  return shop?.myshopify_domain ? getMetaAccessForShop(String(shop.myshopify_domain)) : null;
}

/** The database and Meta ports interest research runs with in the app. */
export function interestResearchPorts(): InterestResearchPorts {
  return {
    evidence: productInterestEvidence,
    latest: (shopKey, productIds) => latestInterestResearch(shopKey, productIds),
    record: recordInterestResearch,
    tokens: (shopKey) => interestSearchTokens(shopKey),
  };
}
