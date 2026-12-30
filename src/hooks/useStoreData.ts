import { useQuery, useQueryClient } from "@tanstack/react-query";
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
 * Returns a function that forces a fresh Shopify sync (`?force=true`) and writes
 * the result into the shared cache, so every consumer updates at once. Used by
 * the dashboard's refresh control.
 */
export function useForceSyncStoreData() {
  const queryClient = useQueryClient();
  return async (): Promise<StoreDataResponse> => {
    const data = await fetchStoreData(true);
    queryClient.setQueryData(STORE_DATA_QUERY_KEY, data);
    return data;
  };
}
