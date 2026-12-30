import "server-only";
import type { StoreConfirmedParts } from "@/lib/store-data";
import { confirmedParts } from "@/lib/store-confirmed";
import { confirmedBlocks, partsToRead, shopReading, type Block, type ConfirmedBlocks, type ShopReading } from "@/modules/ingestion/reading";
import { readingOf, readingRecords } from "@/modules/ingestion/reading-repository";
import { shopKeyFor } from "@/modules/ingestion/repository";
import { dispatchShopInsights, insightsWindow, requestShopImport } from "@/modules/jobs/trigger";
import { currentWorkspaceFor } from "@/modules/workspaces/current";
import { supabaseAdmin } from "@/platform/supabase";

/**
 * How the reading of the current workspace's shop is going (Phase 7), and reading a missing part again. Light enough to be asked
 * every few seconds for as long as an import takes: it reads the records of the import, never the shop's data.
 */
export interface StoreImportStatus {
  connected: boolean;
  reading: ShopReading | null;
  /** When the stored figures were worked out; null when there are none yet. */
  snapshotAt: string | null;
  /** A part is confirmed that the stored figures do not have yet. */
  calculating: boolean;
}

const NEVER_READ = (): ShopReading => shopReading([], null, null, Date.now());

/** The user's shop, by their current workspace only; `shopKey` is null while the mirror has never held it. */
async function currentShop(userId: string): Promise<{ shopDomain: string; shopKey: number | null } | null> {
  const workspace = await currentWorkspaceFor(userId);
  if (!workspace || workspace.status !== "active" || !workspace.shop_domain) return null;
  const key = await shopKeyFor(workspace.shop_domain);
  return { shopDomain: workspace.shop_domain, shopKey: key === null ? null : Number(key) };
}

/** What the stored snapshot was worked out from, without reading the snapshot itself (2–4 MB). */
async function storedParts(shopKey: number): Promise<{ at: string; parts: StoreConfirmedParts } | null> {
  const { data, error } = await supabaseAdmin.from("shop_insights")
    .select("computed_at, confirmed:data->data_quality->confirmed, complete:data->data_quality->ingestion_complete").eq("shop_key", shopKey).maybeSingle();
  if (error) throw new Error(`shop_insights read failed: ${error.message}`);
  if (!data) return null;
  const row = data as unknown as { computed_at: string; confirmed: StoreConfirmedParts | null; complete: boolean | null };
  const quality = { ...(row.confirmed ? { confirmed: row.confirmed } : {}), ...(row.complete === null ? {} : { ingestion_complete: row.complete }) };
  return { at: String(row.computed_at), parts: confirmedParts({ data_quality: quality } as Parameters<typeof confirmedParts>[0]) };
}

const PARTS = ["products", "stock", "orders", "customers"] as const;

/** Whether there is something to work out that the stored figures lack. Without products or orders there is nothing to work out. */
export const figuresBehind = (confirmed: ConfirmedBlocks, stored: StoreConfirmedParts | null): boolean =>
  (confirmed.products || confirmed.orders) && PARTS.some((part) => confirmed[part] && !stored?.[part]);

/** One request for each step the import makes; again after five minutes, should the first have come to nothing. */
export const figuresReason = (importId: string | null, confirmed: ConfirmedBlocks, now: number = Date.now()): string =>
  insightsWindow(`parts-${importId}-${PARTS.filter((part) => confirmed[part]).join("-")}`, now, 300_000);

export async function storeImportStatus(userId: string): Promise<{ status: StoreImportStatus; ask: { shopDomain: string; reason: string } | null }> {
  const shop = await currentShop(userId);
  if (!shop) return { status: { connected: false, reading: null, snapshotAt: null, calculating: false }, ask: null };
  if (shop.shopKey === null) return { status: { connected: true, reading: NEVER_READ(), snapshotAt: null, calculating: false }, ask: null };
  const [records, stored] = await Promise.all([readingRecords(shop.shopKey), storedParts(shop.shopKey)]);
  const reading = records ? readingOf(records) : NEVER_READ();
  const confirmed = confirmedBlocks(reading);
  const calculating = figuresBehind(confirmed, stored?.parts ?? null);
  return {
    status: { connected: true, reading, snapshotAt: stored?.at ?? null, calculating },
    ask: calculating ? { shopDomain: shop.shopDomain, reason: figuresReason(reading.importId, confirmed) } : null,
  };
}

/** Whether a snapshot can be worked out at all: false while the first import has brought in neither products nor orders. */
export async function canCalculate(shopKey: number): Promise<boolean> {
  const records = await readingRecords(shopKey);
  if (!records) return false;
  const confirmed = confirmedBlocks(readingOf(records));
  return confirmed.products || confirmed.orders;
}

export type ReadAgainOutcome = "requested" | "already_reading" | "nothing_missing" | "not_connected";

/**
 * "Read it again": the one missing part, or everything that is missing when several are, with what cannot be right without it, and
 * never the parts that are in. While an import is open nothing is requested: a slow import is not a failed one. A shop that was never
 * read is read whole.
 */
export async function readAgain(userId: string, block: Block | "missing"): Promise<ReadAgainOutcome> {
  const shop = await currentShop(userId);
  if (!shop || shop.shopKey === null) return "not_connected";
  const records = await readingRecords(shop.shopKey);
  if (!records) return "not_connected";
  const reading = readingOf(records);
  if (reading.phase === "reading" || reading.phase === "quiet") return "already_reading";
  if (reading.phase === "none") return asked(await requestShopImport(shop.shopKey, shop.shopDomain));
  const parts = block === "shop" ? [] : partsToRead(records.imports, block === "missing" ? undefined : block);
  if (block === "shop" || (block === "missing" && !parts.length)) {
    if (reading.blocks.shop === "done") return "nothing_missing";
    // The settings are read before the figures are worked out.
    await dispatchShopInsights(shop.shopDomain, insightsWindow("shop-settings", Date.now(), 60_000));
    return "requested";
  }
  return parts.length ? asked(await requestShopImport(shop.shopKey, shop.shopDomain, parts)) : "nothing_missing";
}

function asked({ importId, outcome }: { importId: string | null; outcome: string }): ReadAgainOutcome {
  if (!importId) throw new Error(`Import not requested: ${outcome}`);
  return outcome === "already_running" ? "already_reading" : "requested";
}
