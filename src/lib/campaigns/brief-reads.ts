import "server-only";
import { creditStatusFor, type CreditStatus } from "@/modules/credits/ledger";
import { readEconomics, type EconomicsReads } from "@/modules/economics/service";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { loadStoreInsights, type StoreInsightsRead } from "@/modules/insights/read";
import { startGuidanceReads, startReadinessReads, type AssessmentReads } from "@/modules/intelligence/assessment-service";
import type { CurrentWorkspace } from "@/modules/workspaces/current";
import { started } from "@/platform/started";

/**
 * What a brief reads from the database, begun early and once (Phase 6, generation performance). Measured on staging on
 * 2026-12-27, a brief spent 14 to 19 seconds before its first model call, nearly all of it on reads that waited for each
 * other although only a few need another's answer; the workspace was read four times and the store's snapshot twice. How many
 * run at once is limited (platform/database-limit.ts).
 *
 * Nothing is decided here, and nothing is written. The route still asks its questions in the same order, and a read that turns
 * out not to be needed is let go. Everything is read for the signed-in user's own workspace and its shop, as the database
 * names them, and belongs to this one request: nothing is kept for another.
 */
export interface StoreReads {
  shopDomain: string | null;
  /** Null without a connected shop, or one the mirror has never held. */
  shopKey: Promise<number | null>;
  insights: Promise<StoreInsightsRead>;
  credits: Promise<CreditStatus>;
}

export function startStoreReads(userId: string, workspace: CurrentWorkspace | null): StoreReads {
  const shopDomain = (workspace?.status === "active" && workspace.shop_domain) || null;
  const shopKey = started(shopDomain ? shopKeyFor(shopDomain) : Promise.resolve(null));
  return {
    shopDomain,
    shopKey,
    insights: started(loadStoreInsights(userId, { workspace, shopKey })),
    credits: started(creditStatusFor(userId, undefined, workspace)),
  };
}

/** One product's economics and assessment. Meta is not asked here: that waits for the product's verdict. */
export interface ProductReads {
  shopKey: number;
  shopDomain: string;
  economics: Promise<EconomicsReads>;
  assessment: AssessmentReads;
}

/** Null without a shop; the economics then say so themselves. */
export async function startProductReads({ shopDomain, shopKey: reading, insights }: StoreReads, productId: number): Promise<ProductReads | null> {
  const shopKey = await reading;
  if (shopKey === null || shopDomain === null) return null;
  const asOf = new Date();
  const product = { shopKey, shopDomain, productId };
  const readiness = startReadinessReads(product, insights);
  return {
    shopKey,
    shopDomain,
    economics: started(readEconomics({ shopKey, productIds: [productId], asOf, market: started(readiness.shop.then(({ context }) => context)) })),
    assessment: { asOf, readiness, guidance: startGuidanceReads(product, asOf) },
  };
}
