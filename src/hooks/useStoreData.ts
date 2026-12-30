import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { readStoreCache, writeStoreCache } from "@/lib/store-cache";
import { STORE_SNAPSHOT_SCHEMA_VERSION } from "@/lib/store-data";

/**
 * The shape returned by `/api/store/data`. `data` holds the store snapshot
 * (store/products/orders) when connected; the reauth flags signal a dead
 * Shopify session or an orders-scope gap.
 */
export interface StoreDataResponse {
  connected: boolean;
  data?: Record<string, unknown> | null;
  needsReauthForOrders?: boolean;
  needsShopifyReauthorization?: boolean;
  missingShopifyScopes?: string[];
  reauthRequired?: boolean;
  snapshotAt?: string;
  /** A newer snapshot is being built by the worker (Phase 2, task 11); `data` is the previous one, or null. */
  refreshing?: boolean;
}

/**
 * While the worker works out new figures, ask again: every 5 seconds at first, then less often. It never stops asking while the server
 * says they are on their way, and rests while the page is hidden. The first import is followed by useStoreImport, which has these
 * figures read again when they change.
 */
const refreshPollMs = (asked: number) => (asked < 24 ? 5_000 : asked < 60 ? 15_000 : 60_000);

// Shared across dashboard / products / campaigns so navigating between them
// reads one cached snapshot instead of re-hitting Shopify on every mount.
export const STORE_DATA_QUERY_KEY = ["store-data"] as const;

function getInitialStoreSnapshot(): StoreDataResponse | undefined {
  const parsed = readStoreCache() as
    | (StoreDataResponse & { data?: { data_quality?: { schema_version?: number; confirmed?: Record<string, boolean> } } | null })
    | undefined;
  if (
    parsed &&
    typeof parsed === "object" &&
    parsed.connected &&
    parsed.data?.data_quality?.schema_version === STORE_SNAPSHOT_SCHEMA_VERSION &&
    // Only figures that say which parts of the shop they rest on, and rest on all of them: a partial snapshot is soon out of date.
    parsed.data.data_quality.confirmed &&
    Object.values(parsed.data.data_quality.confirmed).every(Boolean)
  ) {
    return parsed;
  }
  return undefined;
}

function getInitialStoreUpdatedAt(): number {
  if (typeof window === "undefined") return 0;
  const snapshot = getInitialStoreSnapshot();
  if (snapshot?.needsShopifyReauthorization || snapshot?.needsReauthForOrders) return 0;
  if (snapshot?.snapshotAt) {
    const time = new Date(snapshot.snapshotAt).getTime();
    if (!isNaN(time) && time > 0) return time;
  }
  return 0;
}

export async function fetchStoreData(force = false): Promise<StoreDataResponse> {
  const res = await fetch(`/api/store/data${force ? "?force=true" : ""}`, {
    // The React Query and server snapshot caches handle reuse; browser HTTP
    // caching can preserve obsolete OAuth-scope flags after reconnection.
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Store data failed (${res.status})`);
  const json: StoreDataResponse = await res.json();
  if (json && json.connected && json.data) writeStoreCache(json);
  return json;
}

/**
 * Reads the connected store's snapshot from the shared cache.
 * Uses localStorage for 0ms instant render on page loads, then automatically
 * background-revalidates with Shopify when the snapshot is stale.
 */
export function useStoreData(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: STORE_DATA_QUERY_KEY,
    queryFn: () => fetchStoreData(false),
    initialData: getInitialStoreSnapshot,
    initialDataUpdatedAt: getInitialStoreUpdatedAt,
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.data?.refreshing ? refreshPollMs(query.state.dataUpdateCount) : false),
    enabled: options?.enabled ?? true,
  });
}

/**
 * Returns a function that asks for a fresh reading of the shop (`?force=true`) and writes the first answer, which is what was there
 * already, into the shared cache. Used after a shop is connected again; the Refresh button follows it to the end (useRefreshShop).
 */
export function useForceSyncStoreData() {
  const queryClient = useQueryClient();
  return async (): Promise<StoreDataResponse> => {
    const data = await fetchStoreData(true);
    queryClient.setQueryData(STORE_DATA_QUERY_KEY, data);
    return data;
  };
}

const LOOKS_MS = [2_500, 3_000, 4_000, 5_000, 6_000, 8_000, 10_000, 15_000];
/** Reads the figures again until newer ones than `before` are there, for about a minute. False: they are not there yet. */
export async function followFigures(client: QueryClient, before: string | null | undefined): Promise<boolean> {
  for (const wait of LOOKS_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const now = await fetchStoreData(false).catch(() => null);
    if (!now?.connected || !now.snapshotAt || now.snapshotAt === before) continue;
    client.setQueryData(STORE_DATA_QUERY_KEY, now);
    return true;
  }
  return false;
}

/** Everything that was found out about single products from what was stored before. */
export const forgetChecks = (client: QueryClient) => Promise.all([client.invalidateQueries({ queryKey: ["product-check"] }), client.invalidateQueries({ queryKey: ["meta-check"] }), client.invalidateQueries({ queryKey: ["store-fresh"], refetchType: "none" })]);

/** Refresh: Shopify is read again, the figures are worked out, and the checks that rest on them are made anew. False: it takes longer than a minute. */
export function useRefreshShop() {
  const client = useQueryClient();
  return async (): Promise<boolean> => {
    const before = client.getQueryData<StoreDataResponse>(STORE_DATA_QUERY_KEY)?.snapshotAt;
    const asked = await fetchStoreData(true);
    client.setQueryData(STORE_DATA_QUERY_KEY, asked);
    if (!asked.connected) return true;
    const done = await followFigures(client, before ?? null);
    await forgetChecks(client);
    return done;
  };
}
