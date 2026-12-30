"use client";

import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { addRound, type ShopCheck } from "@/components/meta/shop-check";
import type { MetaRecommendationAnswer } from "@/lib/meta-recommendation";

const KEY = ["meta-shop-check"] as const;

/** Why a round did not happen. "changed": the shop's figures are newer than the ones this check began with, so it has to begin again. */
export type ShopCheckStop = "limit" | "changed" | "off" | "unavailable";
class Stopped extends Error { constructor(readonly why: ShopCheckStop) { super(why); } }

async function askRound(cursor: string | null): Promise<MetaRecommendationAnswer> {
  const response = await fetch("/api/meta/recommendation", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(cursor ? { cursor } : {}) });
  const body = await response.json().catch(() => ({}));
  if (response.ok) return body as MetaRecommendationAnswer;
  if (response.status === 429) throw new Stopped("limit");
  if (body.code === "feature_not_enabled") throw new Stopped("off");
  throw new Stopped(cursor && (response.status === 409 || body.code === "invalid_request") ? "changed" : "unavailable");
}

/** The whole-shop check, five products at a time and only when asked. What was found stays while the app is open. */
export function useShopCheck() {
  const client = useQueryClient();
  const { data: found = null } = useQuery<ShopCheck | null>({ queryKey: KEY, queryFn: () => null, enabled: false, staleTime: Infinity, gcTime: Infinity });
  const round = useMutation({
    mutationKey: KEY,
    mutationFn: async (fresh: boolean) => {
      const before = fresh ? null : client.getQueryData<ShopCheck | null>(KEY) ?? null;
      const answer = await askRound(before?.next ?? null);
      client.setQueryData(KEY, addRound(before, answer));
    },
  });
  // A round asked for before the page was left goes on, and is seen here again on return.
  const checking = useIsMutating({ mutationKey: KEY }) > 0;
  return { found, checking, stopped: round.error instanceof Stopped ? round.error.why : round.error ? "unavailable" as const : null, ask: (fresh = false) => { if (!checking) round.mutate(fresh); } };
}
