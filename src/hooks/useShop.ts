"use client";

import * as React from "react";
import { homeState, type HomeState, type Snapshot } from "@/components/home/home-view";
import { useMounted } from "@/components/ui/use-mounted";
import { useStoreData } from "./useStoreData";
import { useStoreImport } from "./useStoreImport";

/** The shop as a signed-in page needs it: its figures, whether they are there, and why not. Home decides the state; the others follow it. */
export function useShop() {
  const mounted = useMounted(); // the figures kept in this browser are not known to the server
  const store = useStoreData(), follow = useStoreImport();
  const data = mounted ? store.data : undefined;
  const state: HomeState = mounted ? homeState({ store: data, storeFailed: store.isError && !store.data, status: follow.status, statusFailed: follow.outOfSight && !follow.status }) : "wait";
  const snapshot = React.useMemo(() => (data?.connected ? (data.data ?? null) as Snapshot | null : null), [data]);
  return { store, follow, data, state, snapshot };
}
export type Shop = ReturnType<typeof useShop>;
