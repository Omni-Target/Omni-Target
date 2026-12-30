"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchMetaCheck, type GivenAnswer, metaCheckKey, sendMetaAnswers, withdrawMetaAnswer } from "@/components/campaigns/use-meta-check";
import { freshenProduct } from "./useFreshProduct";
import type { MetaEligibility } from "@/lib/meta-eligibility";

/**
 * One product's check against Meta's rules, for its own page. It is asked once and kept while the app is open, so that the product's page
 * shows it too. Every action ends with a fresh check: an old outcome never stays on the page. `data` null: not offered here.
 */
export function useProductMetaCheck(id: string) {
  const client = useQueryClient(), key = metaCheckKey(id), product = Number(id);
  const check = useQuery({ queryKey: key, queryFn: () => fetchMetaCheck(product), staleTime: Infinity, gcTime: Infinity, retry: false, refetchOnWindowFocus: false });
  const act = useMutation({
    mutationFn: async (before: () => Promise<void>) => {
      let failure: unknown = null;
      await before().catch((reason) => { failure = reason; });
      client.setQueryData(key, await fetchMetaCheck(product));
      if (failure) throw failure;
    },
  });
  return {
    data: check.data, failed: check.error, checking: check.isPending, busy: check.isFetching || act.isPending, problem: act.error,
    /** Shopify is read again first: what the merchant has just put right there counts. */
    again: () => act.mutate(async () => { await freshenProduct(client, id); }),
    answer: (from: MetaEligibility, answers: GivenAnswer[]) => act.mutate(() => sendMetaAnswers(product, from, answers)),
    /**
     * One answer, saved while the merchant goes on: they can leave and come back to the next question. The product is not checked again
     * yet; the check on the page is only marked as old, so that it is made anew when they return.
     */
    save: async (from: MetaEligibility, answer: GivenAnswer) => { await sendMetaAnswers(product, from, [answer]); await client.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" }); },
    withdraw: (questionId: string) => act.mutateAsync(() => withdrawMetaAnswer(product, questionId)),
  };
}
