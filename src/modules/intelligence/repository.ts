import "server-only";
import { getMetaAccessForShop } from "@/modules/credentials/meta";
import { insightShopContext } from "@/modules/insights/repository";
import { createLogger } from "@/platform/logger";
import { supabaseAdmin } from "@/platform/supabase";
import { normaliseChannelEvidence, type ChannelEvidence } from "./channels";
import { normaliseGeographyEvidence, type GeographyEvidence } from "./geography";
import type { InterestResearchPorts, InterestSearchToken, NewInterestResearch } from "./interest-research";
import { normaliseInterestEvidence, normaliseStoredResearch, type InterestEvidence, type StoredInterestResearch } from "./interests";
import { toShopMarketContext, type ShopMarketContext } from "./serviceability";

const log = createLogger({ module: "intelligence-repository" });

/**
 * The shop's markets, shipping zones and whether each was read, from the stored shop context (0048, refreshed by
 * shop-context-refresh). Null when the context has never been read: serviceability is then unknown, never negative.
 */
export async function shopMarketContext(shopKey: number): Promise<ShopMarketContext | null> {
  const stored = await insightShopContext(shopKey);
  if (!stored?.settings) return null;
  const capabilities = (stored.context?.capabilities as Record<string, unknown> | undefined) ?? null;
  const syncedAt = typeof stored.context?.synced_at === "string" ? stored.context.synced_at
    : typeof stored.settings.synced_at === "string" ? stored.settings.synced_at : null;
  return toShopMarketContext(stored.settings, capabilities, syncedAt);
}

/** Where at most 200 products' buyers are, at product, category and store scope (product_geography_evidence, 0061). */
export async function productGeographyEvidence(shopKey: number, productIds: number[], asOf: Date, windowDays = 365): Promise<GeographyEvidence> {
  const { data, error } = await supabaseAdmin.rpc("product_geography_evidence",
    { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200), p_as_of: asOf.toISOString(), p_window_days: windowDays });
  if (error) throw new Error(`product_geography_evidence failed: ${error.message}`);
  return normaliseGeographyEvidence(data);
}

/** Where at most 200 products' buyers came from, for the product and the store (product_channel_evidence, 0062). */
export async function productChannelEvidence(shopKey: number, productIds: number[], asOf: Date, windowDays = 365): Promise<ChannelEvidence> {
  const { data, error } = await supabaseAdmin.rpc("product_channel_evidence",
    { p_shop_key: shopKey, p_product_ids: productIds.slice(0, 200), p_as_of: asOf.toISOString(), p_window_days: windowDays });
  if (error) throw new Error(`product_channel_evidence failed: ${error.message}`);
  return normaliseChannelEvidence(data);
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
export async function interestSearchTokens(shopKey: number): Promise<InterestSearchToken[]> {
  const tokens: InterestSearchToken[] = [];
  const { data: shop } = await supabaseAdmin.from("shops").select("myshopify_domain").eq("shop_key", shopKey).maybeSingle();
  if (shop?.myshopify_domain) {
    try {
      const access = await getMetaAccessForShop(String(shop.myshopify_domain));
      if (access?.userToken) tokens.push({ kind: "merchant", token: access.userToken });
    } catch (err) {
      log.warn("Merchant Meta token unavailable for interest search", { shopKey }, err);
    }
  }
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (appId && appSecret) tokens.push({ kind: "app", token: `${appId}|${appSecret}` });
  return tokens;
}

/** The database and Meta ports interest research runs with in the app. */
export function interestResearchPorts(): InterestResearchPorts {
  return {
    evidence: productInterestEvidence,
    latest: (shopKey, productIds) => latestInterestResearch(shopKey, productIds),
    record: recordInterestResearch,
    tokens: interestSearchTokens,
  };
}
