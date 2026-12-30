"use client";

import { useQuery } from "@tanstack/react-query";
import type { ProductCheck } from "@/lib/product-check";

/** What a sale of this product leaves, and whether the shop is ready for it. Nothing is recorded, and it costs nothing. */
export function useProductCheck(productId: string | null) {
  return useQuery({
    queryKey: ["product-check", productId], enabled: productId !== null, staleTime: 5 * 60_000, retry: 1,
    queryFn: async () => {
      const res = await fetch(`/api/store/products/${productId}/check`, { cache: "no-store" });
      if (!res.ok) throw new Error(`Product check failed (${res.status})`);
      return (await res.json()) as ProductCheck;
    },
  });
}
