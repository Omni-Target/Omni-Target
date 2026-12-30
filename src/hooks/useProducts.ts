"use client";

import { keepPreviousData, useInfiniteQuery, useQuery } from "@tanstack/react-query";
import type { CataloguePage, CatalogueQuestion, CatalogueSummary } from "@/components/products/product-view";
import type { StoreProduct } from "@/lib/store-data";

/**
 * The shop's products as the pages ask for them: a page at a time, a few by their IDs, or one. The search, the filter and the order are
 * the server's work. `at` is when the shop was last worked out, so new numbers bring new pages.
 */
export type ProductsPage = CataloguePage & Pick<CatalogueSummary, "counts" | "total" | "stored" | "most" | "large">;
export const PRODUCTS_KEY = ["store-products"] as const;

export class ProductsError extends Error { constructor(readonly status: number) { super(`Products failed (${status})`); } }
async function read<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { cache: "no-store", signal });
  if (!response.ok) throw new ProductsError(response.status);
  return response.json() as Promise<T>;
}
const FRESH = 5 * 60_000;
const again = (failed: number, error: Error) => failed < 1 && !(error instanceof ProductsError && error.status < 500);
const pathOf = ({ search, show, sort }: CatalogueQuestion, page: number, size: number) => `/api/store/products?${new URLSearchParams({ q: search.trim(), show, sort, page: String(page), size: String(size) })}`;

/** One page. While the next one is on its way, the last one stays. */
export function useProductsPage(question: CatalogueQuestion, { page, size, at, enabled = true }: { page: number; size: number; at?: string | null; enabled?: boolean }) {
  const { show, sort } = question, search = question.search.trim();
  return useQuery({
    queryKey: [...PRODUCTS_KEY, "page", { search, show, sort, page, size }, at ?? null], enabled, placeholderData: keepPreviousData, staleTime: FRESH, retry: again,
    queryFn: ({ signal }) => read<ProductsPage>(pathOf(question, page, size), signal),
  });
}

/** One page after another, under each other, for a small screen. */
export function useProductsList(question: CatalogueQuestion, { size, at, enabled = true }: { size: number; at?: string | null; enabled?: boolean }) {
  const { show, sort } = question, search = question.search.trim();
  return useInfiniteQuery({
    queryKey: [...PRODUCTS_KEY, "list", { search, show, sort, size }, at ?? null], enabled, placeholderData: keepPreviousData, staleTime: FRESH, retry: again, initialPageParam: 1,
    queryFn: ({ pageParam, signal }) => read<ProductsPage>(pathOf(question, pageParam, size), signal), getNextPageParam: ({ page, pages }) => (page < pages ? page + 1 : undefined),
  });
}

/**
 * One product in full. `known`: those the page holds already, so a product the pages lead with needs no request. `live`: the product's own
 * words and picture are asked for as Shopify has them now, also when the page holds the product, because what a merchant has just changed
 * in Shopify must show on its page; the held product stands in until the answer is here.
 */
export function useProduct(id: string | null, known: readonly StoreProduct[] | undefined, at?: string | null, live = false) {
  const held = id === null ? undefined : known?.find((one) => String(one.id) === id);
  const query = useQuery<StoreProduct | null>({
    queryKey: [...PRODUCTS_KEY, "one", id, at ?? null], enabled: id !== null && known !== undefined && (live || !held), staleTime: FRESH, retry: again, placeholderData: (before) => (before && String(before.id) === id ? before : held),
    queryFn: async ({ signal }) => {
      try {
        return (await read<{ product: StoreProduct }>(`/api/store/products/${id}`, signal)).product;
      } catch (error) {
        if (error instanceof ProductsError && error.status === 404) return null;
        throw error;
      }
    },
  });
  return { product: (live ? query.data ?? held : held ?? query.data) ?? null, looking: id !== null && !held && (known === undefined || query.isPending), failed: !held && query.isError, again: () => void query.refetch() };
}

/** A few products by their IDs. */
export function useProductsById(ids: readonly string[], known: readonly StoreProduct[], at?: string | null): Map<string, StoreProduct> {
  const held = new Map(known.map((one) => [String(one.id), one])), missing = ids.filter((id) => !held.has(id)).slice(0, 50);
  const { data } = useQuery({
    queryKey: [...PRODUCTS_KEY, "some", missing.join(), at ?? null], enabled: missing.length > 0, placeholderData: keepPreviousData, staleTime: FRESH, retry: again,
    queryFn: ({ signal }) => read<{ products: StoreProduct[] }>(`/api/store/products?ids=${missing.join()}`, signal),
  });
  for (const one of data?.products ?? []) if (!held.has(String(one.id))) held.set(String(one.id), one);
  return held;
}
