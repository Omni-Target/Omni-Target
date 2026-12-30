"use client";

import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { metaCheckKey } from "@/components/campaigns/use-meta-check";
import type { ProductRefresh } from "@/modules/insights/refresh";
import { PRODUCTS_KEY } from "./useProducts";
import { followFigures, STORE_DATA_QUERY_KEY, type StoreDataResponse } from "./useStoreData";

/** How long a reading of Shopify counts as "just now". Coming back to the page after that reads it again. */
const JUST_NOW = 15_000;
const keyOf = (id: string) => ["store-fresh", id] as const;

/**
 * Reads one product, and the shop's policies, from Shopify again, and makes anew what was found out from the old copies: the shop checks,
 * the money and, where it was asked before, the check against Meta's rules. The shop's figures follow a moment later.
 */
async function readAgain(client: QueryClient, id: string): Promise<ProductRefresh> {
  const before = client.getQueryData<StoreDataResponse>(STORE_DATA_QUERY_KEY)?.snapshotAt ?? null;
  const response = await fetch(`/api/store/products/${id}/refresh`, { method: "POST" });
  if (!response.ok) throw new Error(`Refresh failed (${response.status})`);
  const read = (await response.json()) as ProductRefresh;
  if (read.changed) {
    void client.invalidateQueries({ queryKey: ["product-check", id] });
    void client.invalidateQueries({ queryKey: metaCheckKey(id) });
    void client.invalidateQueries({ queryKey: [...PRODUCTS_KEY, "one", id] });
    void followFigures(client, before);
  }
  return read;
}

/** On a product's page: when it opens, and whenever the merchant comes back to it from Shopify. */
export function useFreshProduct(id: string | null) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: keyOf(id ?? ""), enabled: id !== null, queryFn: () => readAgain(client, id!), staleTime: JUST_NOW, refetchOnWindowFocus: true, refetchOnMount: true, retry: false });
  return { reading: query.isFetching, read: query.data ?? null, readAt: query.dataUpdatedAt || null, failed: query.isError || query.data?.product === "unreachable", again: () => void query.refetch() };
}

/** Before a check that has to be right: never fails, because the check itself then goes by what is stored. */
export const freshenProduct = (client: QueryClient, id: string): Promise<ProductRefresh | null> =>
  client.fetchQuery({ queryKey: keyOf(id), queryFn: () => readAgain(client, id), staleTime: JUST_NOW, retry: false }).catch(() => null);
