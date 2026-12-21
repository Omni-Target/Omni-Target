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

// While the worker builds a snapshot, ask again every 5 seconds, for at most about 5 minutes.
const REFRESH_POLL_MS = 5_000;
const REFRESH_POLL_LIMIT = 60;

// Shared across dashboard / products / campaigns so navigating between them
// reads one cached snapshot instead of re-hitting Shopify on every mount.
export const STORE_DATA_QUERY_KEY = ["store-data"] as const;

function getInitialStoreSnapshot(): StoreDataResponse | undefined {
  const parsed = readStoreCache() as
    | (StoreDataResponse & { data?: { data_quality?: { schema_version?: number } } | null })
    | undefined;
  if (
    parsed &&
    typeof parsed === "object" &&
    parsed.connected &&
    parsed.data?.data_quality?.schema_version === STORE_SNAPSHOT_SCHEMA_VERSION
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
    refetchInterval: (query) =>
      query.state.data?.refreshing && query.state.dataUpdateCount < REFRESH_POLL_LIMIT ? REFRESH_POLL_MS : false,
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
