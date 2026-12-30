"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Block, ShopReading } from "@/modules/ingestion/reading";
import type { StoreImportStatus } from "@/modules/insights/import-status";
import { STORE_DATA_QUERY_KEY } from "./useStoreData";

/**
 * Follows the reading of the merchant's shop for as long as the server takes, on whatever page the merchant is (Phase 7). There is no
 * limit on how often it may ask, only on how fast: it asks less often as the reading goes on, and rests while the page is hidden.
 *
 * A request that fails is not an import that failed: the last answer stays, and `outOfSight` says it could not be checked.
 */
export const STORE_IMPORT_QUERY_KEY = ["store-import"] as const;

export class ReadAgainError extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

async function fetchImport(): Promise<StoreImportStatus> {
  const res = await fetch("/api/store/import", { cache: "no-store" });
  if (!res.ok) throw new Error(`Import status failed (${res.status})`);
  return res.json();
}

/** Whether there is anything to wait for: an open import, a part read on its own just after it, or figures being worked out. */
export function stillGoing(status: StoreImportStatus | undefined): boolean {
  if (!status?.connected || !status.reading) return false;
  const { phase, blocks } = status.reading;
  return phase !== "ended" || blocks.shop === "reading" || status.calculating;
}

const MINUTE = 60_000;
/** Quick while things move, then calmer. `since` is when this reading began, by the server; an ended one has nothing left to ask. */
export function askAgainIn(status: StoreImportStatus | undefined, now: number): number | false {
  if (status && !stillGoing(status)) return false;
  const since = status?.reading?.startedAt ? Date.parse(status.reading.startedAt) : now;
  const running = now - since;
  return running < 2 * MINUTE ? 5_000 : running < 10 * MINUTE ? 15_000 : 30_000;
}

export function useStoreImport(options?: { enabled?: boolean }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: STORE_IMPORT_QUERY_KEY,
    queryFn: fetchImport,
    enabled: options?.enabled ?? true,
    staleTime: 4_000,
    gcTime: 60 * MINUTE,
    retry: 1,
    refetchOnMount: true,
    refetchOnWindowFocus: true,
    refetchOnReconnect: true,
    refetchIntervalInBackground: false,
    refetchInterval: (q) => askAgainIn(q.state.data, Date.now()),
  });

  // New figures on the server: every page that shows the shop reads them again, once.
  const snapshotAt = query.data?.snapshotAt ?? null;
  const seen = React.useRef<string | null | undefined>(undefined);
  React.useEffect(() => {
    if (!query.data) return;
    if (seen.current !== undefined && seen.current !== snapshotAt) void queryClient.invalidateQueries({ queryKey: STORE_DATA_QUERY_KEY });
    seen.current = snapshotAt;
  }, [query.data, snapshotAt, queryClient]);

  return {
    status: query.data,
    reading: (query.data?.reading ?? null) as ShopReading | null,
    going: stillGoing(query.data),
    isLoading: query.isPending,
    /** The last question got no answer; what is shown may be a little old. */
    outOfSight: query.isError || query.failureCount > 0,
    refetch: query.refetch,
  };
}

/** "Read it again": one missing part, or everything that is missing. The server never starts a second import beside an open one. */
export function useReadAgain() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (block: Block | "missing") => {
      const res = await fetch("/api/store/import/retry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ block }) });
      const body = (await res.json().catch(() => ({}))) as { outcome?: string; code?: string; error?: string };
      if (!res.ok) throw new ReadAgainError(body.code ?? "not_requested", body.error ?? "We couldn’t start reading it again. Nothing has changed.");
      return body.outcome as "requested" | "already_reading" | "nothing_missing";
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: STORE_IMPORT_QUERY_KEY }),
  });
}
