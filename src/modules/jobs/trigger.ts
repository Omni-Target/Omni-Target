import "server-only";
import { idempotencyKeys, tasks } from "@trigger.dev/sdk";
import type { shopAccessCheck } from "@/trigger/shop-access";
import type { shopImport } from "@/trigger/shop-import";
import type { complianceExport } from "@/trigger/compliance-export";
import type { shopSyncEvents } from "@/trigger/sync-shop-events";
import type { shopInsights } from "@/trigger/shop-insights";
import { markExportDispatched } from "@/modules/compliance/exports-repository";
import { markImportDispatched, requestImport } from "@/modules/ingestion/imports";
import { createLogger } from "@/platform/logger";
import { requireEnv } from "@/platform/env";
import type { ImportDomain } from "@/modules/capacity/projection";
import type { ShopAccessCheckPayload } from "./payloads";

const log = createLogger({ module: "jobs" });

/** Triggering must never hold up the request that asked for it. */
export const TRIGGER_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("trigger_timeout")), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Queues a shop access check. The idempotency key folds repeated triggers for
 * the same shop and reason within an hour into one run (a retried OAuth
 * callback, a double click); the concurrency key keeps one run per shop.
 * Returns the run id, or null when it could not be queued (logged, never thrown).
 */
export async function enqueueShopAccessCheck(payload: ShopAccessCheckPayload): Promise<string | null> {
  try {
    requireEnv(["TRIGGER_SECRET_KEY"] as const);
    const idempotencyKey = await idempotencyKeys.create(`shop-access-check:${payload.shopDomain}:${payload.reason}`, { scope: "global" });
    const handle = await withTimeout(
      tasks.trigger<typeof shopAccessCheck>("shop-access-check", payload, {
        idempotencyKey,
        idempotencyKeyTTL: "1h",
        concurrencyKey: payload.shopDomain,
        tags: [`shop:${payload.shopDomain}`, `reason:${payload.reason}`],
      }),
      TRIGGER_TIMEOUT_MS,
    );
    log.info("Shop access check queued", { shop: payload.shopDomain, reason: payload.reason, runId: handle.id });
    return handle.id;
  } catch (error) {
    log.warn("Shop access check not queued", { shop: payload.shopDomain, reason: payload.reason }, error);
    return null;
  }
}

/**
 * Dispatches an import run. The idempotency key includes the attempt, so a
 * re-dispatch by the reconcile job starts a new run instead of returning the
 * one that died; the import record decides which run may work. Returns the
 * run id, or null if Trigger.dev could not be reached (the import stays
 * requested and the reconcile job dispatches it later).
 */
export async function dispatchShopImport(importId: string, shopDomain: string, attempt: number, timeoutMs: number = TRIGGER_TIMEOUT_MS): Promise<string | null> {
  try {
    requireEnv(["TRIGGER_SECRET_KEY"] as const);
    const idempotencyKey = await idempotencyKeys.create(`shop-import:${importId}:${attempt}`, { scope: "global" });
    const handle = await withTimeout(
      tasks.trigger<typeof shopImport>("shop-import", { importId, shopDomain }, {
        idempotencyKey, idempotencyKeyTTL: "1h", concurrencyKey: shopDomain, tags: [`shop:${shopDomain}`, "import:initial"],
      }),
      timeoutMs,
    );
    await markImportDispatched(importId, handle.id);
    log.info("Shop import dispatched", { shop: shopDomain, importId, attempt, runId: handle.id });
    return handle.id;
  } catch (error) {
    log.warn("Shop import not dispatched; the reconcile job will retry", { shop: shopDomain, importId, attempt }, error);
    return null;
  }
}

/** Records the import first, then dispatches it: a failed dispatch is never lost. */
export async function requestShopImport(
  shopKey: number, shopDomain: string, domains: ImportDomain[] | null = null,
): Promise<{ importId: string | null; runId: string | null; outcome: string }> {
  const requested = await requestImport(shopKey, domains);
  if (!requested.import_id) return { importId: null, runId: null, outcome: requested.outcome };
  if (requested.outcome === "existing" && requested.status !== "requested") return { importId: requested.import_id, runId: null, outcome: "already_running" };
  const runId = await dispatchShopImport(requested.import_id, shopDomain, (requested.dispatch_attempts ?? 0) + 1);
  return { importId: requested.import_id, runId, outcome: requested.outcome };
}

/**
 * After a connection (the OAuth callback, which holds only the shop's domain). The whole shop is read the first time, and again
 * when the app had been removed in between, because nothing was recorded then. Otherwise only the parts that are missing, such
 * as one the merchant has just allowed; the daily reconcile repairs what changed since (Phase 7, owner decision 2026-12-30).
 * With nothing missing, what the shop now grants is recorded, and nothing is read again. Never throws.
 */
export async function requestShopImportForDomain(shopDomain: string): Promise<{ importId: string | null; runId: string | null; outcome: string }> {
  try {
    const { shopKeyFor } = await import("@/modules/ingestion/repository");
    const { readingRecords, removedSince } = await import("@/modules/ingestion/reading-repository");
    const { partsToRead } = await import("@/modules/ingestion/reading");
    const shopKey = await shopKeyFor(shopDomain);
    if (shopKey === null) return { importId: null, runId: null, outcome: "unknown_shop" };
    const records = await readingRecords(shopKey);
    const last = records?.imports.find((record) => record.status === "succeeded" || record.status === "partial");
    if (!records || !last || await removedSince(records.shopId, last.finishedAt!)) return await requestShopImport(shopKey, shopDomain);
    const missing = partsToRead(records.imports);
    if (missing.length) return await requestShopImport(shopKey, shopDomain, missing);
    const runId = await enqueueShopAccessCheck({ shopDomain, reason: "reconnect" });
    return { importId: null, runId, outcome: "nothing_missing" };
  } catch (error) {
    log.warn("Shop import not requested", { shop: shopDomain }, error);
    return { importId: null, runId: null, outcome: "error" };
  }
}

/**
 * A yes that came while an import was running (Phase 7): the parts it had to skip, and that Shopify has opened since, are read
 * once it has ended. The running import keeps its own plan, and nothing it read is read again. Never throws.
 */
export async function requestPartsOpenedSince(shopDomain: string, coverage: Record<string, unknown> | undefined): Promise<{ outcome: string; domains: ImportDomain[] }> {
  try {
    const { openedSince } = await import("@/modules/ingestion/reading");
    const skipped = openedSince(coverage ?? null, { catalog: {}, inventory: {}, customers: {}, orders: {}, returns: {} });
    if (!skipped.length) return { outcome: "nothing_skipped", domains: [] };
    const { checkShopAccess } = await import("@/modules/ingestion/access-check");
    const access = await checkShopAccess(shopDomain);
    if (access.outcome !== "checked") return { outcome: access.outcome, domains: [] };
    const opened = openedSince(coverage ?? null, access.report.domains);
    if (!opened.length) return { outcome: "still_closed", domains: [] };
    const { shopKeyFor } = await import("@/modules/ingestion/repository");
    const { readingRecords } = await import("@/modules/ingestion/reading-repository");
    const { partsToRead } = await import("@/modules/ingestion/reading");
    const shopKey = await shopKeyFor(shopDomain);
    if (shopKey === null) return { outcome: "unknown_shop", domains: [] };
    // Together with what cannot be right without them, such as the orders read while customers were closed.
    const missing = partsToRead((await readingRecords(shopKey))?.imports ?? []);
    const domains = missing.filter((domain) => opened.includes(domain) || (domain === "orders" && opened.includes("customers")));
    if (!domains.length) return { outcome: "nothing_missing", domains: [] };
    return { outcome: (await requestShopImport(shopKey, shopDomain, domains)).outcome, domains };
  } catch (error) {
    log.warn("Parts opened during the import not requested", { shop: shopDomain }, error);
    return { outcome: "error", domains: [] };
  }
}

/**
 * Dispatches the export of a customer data request (task 9). The idempotency
 * key folds repeats with the same reason (the webhook, or one maintenance hour)
 * into one run; the export's own claim stops two runs from both exporting.
 * Returns the run id, or null when it could not be queued: the hourly
 * maintenance dispatches it again.
 */
export async function dispatchComplianceExport(requestId: string, reason: string, timeoutMs: number = TRIGGER_TIMEOUT_MS): Promise<string | null> {
  try {
    const idempotencyKey = await idempotencyKeys.create(`compliance-export:${requestId}:${reason}`, { scope: "global" });
    const handle = await withTimeout(
      tasks.trigger<typeof complianceExport>("compliance-data-request", { requestId }, {
        idempotencyKey, idempotencyKeyTTL: "1h", tags: ["compliance:data_request"],
      }),
      timeoutMs,
    );
    await markExportDispatched(requestId, handle.id);
    log.info("Customer data export dispatched", { requestId, reason, runId: handle.id });
    return handle.id;
  } catch (error) {
    log.warn("Customer data export not dispatched; maintenance will retry", { requestId, reason }, error);
    return null;
  }
}

/**
 * Dispatches the shop's sync worker (task 10). The concurrency key keeps one
 * run per shop, and the run drains everything waiting; the idempotency key
 * folds a burst of webhooks with the same reason (a 30-second bucket, or one
 * sweep) into one run. Returns the run id, or null: the sweep tries again.
 */
export async function dispatchShopSync(shopDomain: string, reason: string, timeoutMs: number = TRIGGER_TIMEOUT_MS): Promise<string | null> {
  try {
    const idempotencyKey = await idempotencyKeys.create(`shop-sync:${shopDomain}:${reason}`, { scope: "global" });
    const handle = await withTimeout(
      tasks.trigger<typeof shopSyncEvents>("sync-shop-events", { shopDomain }, {
        idempotencyKey, idempotencyKeyTTL: "10m", concurrencyKey: shopDomain, tags: [`shop:${shopDomain}`, "sync:events"],
      }),
      timeoutMs,
    );
    return handle.id;
  } catch (error) {
    log.warn("Shop sync not dispatched; the sweep will retry", { shop: shopDomain, reason }, error);
    return null;
  }
}

/** A reason that groups webhooks arriving within the same 30 seconds. */
export const syncBurst = (at: number = Date.now()) => `burst-${Math.floor(at / 30_000)}`;

/**
 * Asks for a shop's store snapshot to be rebuilt from the mirror (Phase 2,
 * task 11). One run per shop at a time; the same reason is dispatched once.
 */
export async function dispatchShopInsights(shopDomain: string, reason: string, timeoutMs: number = TRIGGER_TIMEOUT_MS): Promise<string | null> {
  try {
    const idempotencyKey = await idempotencyKeys.create(`shop-insights:${shopDomain}:${reason}`, { scope: "global" });
    const handle = await withTimeout(
      tasks.trigger<typeof shopInsights>("shop-insights", { shopDomain }, {
        idempotencyKey, idempotencyKeyTTL: "30m", concurrencyKey: shopDomain, tags: [`shop:${shopDomain}`, "insights"],
      }),
      timeoutMs,
    );
    return handle.id;
  } catch (error) {
    log.warn("Shop insights not dispatched; the refresh schedule will retry", { shop: shopDomain, reason }, error);
    return null;
  }
}

/** A reason that groups requests within the same window (15 minutes by default). */
export const insightsWindow = (kind: string, at: number = Date.now(), windowMs = 900_000) => `${kind}-${Math.floor(at / windowMs)}`;

