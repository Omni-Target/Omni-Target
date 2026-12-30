"use client";

import { useQuery } from "@tanstack/react-query";
import type { LeftOutWords } from "@/modules/briefs/left-out";

const NONE: LeftOutWords[] = [];
/** Which of the merchant's words an ad for this product would leave out. Nothing is said while that is not known. */
export function useLeftOut(productId: string, words: string | null): LeftOutWords[] {
  const { data } = useQuery({
    queryKey: ["left-out", productId, words], staleTime: 5 * 60_000, retry: 1,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/store/products/${productId}/words`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ words }), signal });
      if (!response.ok) throw new Error(`Words not checked (${response.status})`);
      return ((await response.json()) as { left_out: LeftOutWords[] }).left_out;
    },
  });
  return data ?? NONE;
}
