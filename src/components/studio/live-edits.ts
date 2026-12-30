"use client";

import * as React from "react";

/**
 * Lines the merchant changed while the ad was still being written. The writer's words are a draft until they are checked and saved, so these
 * wait here, in this tab, and are saved as the merchant's own changes the moment there is an ad to change (review in studio.tsx).
 */
const KEPT = "studio_line_edits";
export type LiveEdits = Readonly<Record<string, string>>;
const NONE: LiveEdits = {};
let edits: LiveEdits | null = null;
const listeners = new Set<() => void>();

function read(): LiveEdits {
  if (edits) return edits;
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(KEPT) ?? "null");
    edits = kept && typeof kept === "object" && Object.values(kept).every((one) => typeof one === "string") ? kept as LiveEdits : NONE;
  } catch { edits = NONE; }
  return edits;
}
function put(next: LiveEdits): void {
  edits = next;
  try { if (Object.keys(next).length) sessionStorage.setItem(KEPT, JSON.stringify(next)); else sessionStorage.removeItem(KEPT); } catch { /* they stay for as long as the page is open */ }
  listeners.forEach((listen) => listen());
}
export const useLiveEdits = (): LiveEdits => React.useSyncExternalStore((listen) => { listeners.add(listen); return () => { listeners.delete(listen); }; }, read, () => NONE);
export const setLiveEdit = (field: string, text: string | null): void => { const { [field]: before, ...rest } = read(); void before; put(text === null ? rest : { ...rest, [field]: text }); };
/** Gives them once, and forgets them. */
export function takeLiveEdits(): LiveEdits { const taken = read(); if (Object.keys(taken).length) put(NONE); return taken; }
export const forgetLiveEdits = (): void => { takeLiveEdits(); };
