"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { BRIEFS_QUERY_KEY } from "@/components/campaigns/brief-history";
import { CREDITS_QUERY_KEY, type CreditsData } from "@/hooks/useCredits";
import { useRun } from "./live-run";

/** When an ad is saved, the credits and the saved briefs are right on every page, also when the merchant has left the studio by then. */
export function useSavedRun() {
  const run = useRun(), client = useQueryClient();
  const answer = run.at === "ended" && run.ending.kind === "saved" ? run.ending.answer : null;
  React.useEffect(() => {
    if (!answer) return;
    const { credits_balance: left, is_unlimited: unlimited } = answer;
    if (typeof left === "number") client.setQueryData<CreditsData>(CREDITS_QUERY_KEY, (now) => (now ? { ...now, credits_balance: left, is_unlimited: unlimited ?? now.is_unlimited } : now));
    void client.invalidateQueries({ queryKey: CREDITS_QUERY_KEY });
    void client.invalidateQueries({ queryKey: BRIEFS_QUERY_KEY });
  }, [answer, client]);
}
