"use client";

import * as React from "react";
import { endingIn, endingOf, type Ending, eventReader, NOTHING_WRITTEN, readReceipt, type Writing, writingReader } from "@/lib/campaigns/generation-client";
import { clearPendingGeneration, parsePendingGeneration, PENDING_GENERATION_KEY, savePendingGeneration } from "@/lib/campaigns/pending-generation";

/**
 * The brief that is being written, kept outside the page: a merchant can leave the studio and find the writing where it is when they come
 * back. After a reload the words are gone, but the request is still known, and its receipt says how it ended. A lost connection never
 * counts as an ending, and nothing here asks for a second brief while the first one is not accounted for.
 */
export interface Asked { brandName: string; productId?: string; merchantDescription: string; campaignGoal: string; tonePreference: string; imageUrl: string | null; campaignId?: string; isRegeneration?: boolean; expectedLossAccepted?: boolean }

export type Run =
  | { at: "none" }
  | { at: "writing"; asked: Asked; requestId: string; startedAt: number; writing: Writing; stop: "no" | "asked" }
  /** Whether it was saved is not known. `stop`: the merchant had asked to stop it. `since`: when we began to look. */
  | { at: "looking"; asked: Asked | null; requestId: string; startedAt: number; campaignId: string | null; writing: Writing; stop: boolean; found: "nothing_yet" | "gave_up" | "unreachable" }
  | { at: "ended"; asked: Asked | null; campaignId: string | null; ending: Exclude<Ending, { kind: "unknown" }>; /** The merchant pressed Stop, and it was saved first. */ late: boolean };

const NONE: Run = { at: "none" };
const LOOK_EVERY = 5_000, LOOK_FOR = 195_000;

let run: Run = NONE;
let owner: string | null = null;
let stream: AbortController | null = null;
let looking: ReturnType<typeof setTimeout> | undefined;
let lastAsk: { key: string; id: string } | null = null;
const listeners = new Set<() => void>();
const set = (next: Run) => { run = next; listeners.forEach((listen) => listen()); };
const subscribe = (listen: () => void) => { listeners.add(listen); return () => { listeners.delete(listen); }; };

export const useRun = (): Run => React.useSyncExternalStore(subscribe, () => run, () => NONE);
export const currentRun = () => run;
/** Reads nothing more and forgets it. The server is not told: only `stopWriting` stops a brief. */
export function clearRun(): void { stream?.abort(); stream = null; clearTimeout(looking); clearPendingGeneration(); set(NONE); }

function end(requestId: string, ending: Ending): void {
  if (run.at !== "writing" && run.at !== "looking") return;
  if (run.requestId !== requestId) return;
  if (ending.kind === "unknown") return look();
  clearTimeout(looking);
  clearPendingGeneration();
  // The same request again would only get this answer again. After any other ending the same answers may use it once more.
  if (ending.kind === "saved" || ending.kind === "cancelled") lastAsk = null;
  const stopped = run.at === "writing" ? run.stop !== "no" : run.stop;
  set({ at: "ended", asked: run.asked, campaignId: run.at === "writing" ? run.asked.campaignId ?? null : run.campaignId, ending, late: stopped && ending.kind === "saved" });
}

/** Asks for the brief and follows it. False: this browser cannot remember the request, so nothing was asked. */
export function write(asked: Asked, userId: string | null): boolean {
  if (run.at === "writing" || run.at === "looking") return true;
  // "Write it anyway" is the same request, now with the merchant's word (the server compares it without that word too).
  const key = JSON.stringify({ ...asked, expectedLossAccepted: undefined }), requestId = lastAsk?.key === key ? lastAsk.id : crypto.randomUUID(), startedAt = Date.now();
  if (!savePendingGeneration({ requestId, userId, campaignId: asked.campaignId ?? null, startedAt })) return false;
  lastAsk = { key, id: requestId };
  owner = userId;
  stream = new AbortController();
  set({ at: "writing", asked, requestId, startedAt, writing: NOTHING_WRITTEN, stop: "no" });
  void follow(asked, requestId, stream.signal);
  return true;
}

async function follow(asked: Asked, requestId: string, signal: AbortSignal): Promise<void> {
  try {
    const { imageUrl, ...rest } = asked;
    const response = await fetch("/api/campaigns/generate", {
      method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, signal,
      body: JSON.stringify({ ...rest, ...(imageUrl ? { imageUrl, mediaUrl: imageUrl } : {}), requestId }),
    });
    // An answer that was ready at once is plain JSON with its own status.
    if (!response.headers.get("Content-Type")?.includes("text/event-stream") || !response.body) return end(requestId, endingOf(response.status, await response.json().catch(() => null)));
    const events = eventReader(), after = writingReader(), text = new TextDecoder(), reader = response.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      for (const event of events(done ? `${text.decode()}\n\n` : text.decode(value, { stream: true }))) {
        const ending = endingIn(event);
        if (ending) return end(requestId, ending);
        if (run.at === "writing" && run.requestId === requestId) set({ ...run, writing: after(run.writing, event) });
      }
      if (done) break;
    }
    end(requestId, { kind: "unknown" });
  } catch {
    if (!signal.aborted) end(requestId, { kind: "unknown" });
  }
}

/** Asks the server to stop. Only its own word counts: stopped, saved first, or not known. */
export async function stopWriting(): Promise<void> {
  if (run.at !== "writing" || run.stop !== "no") return;
  const { requestId } = run;
  set({ ...run, stop: "asked" });
  try {
    const response = await fetch("/api/campaigns/generate/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId }) });
    const body = await response.json().catch(() => null) as { status?: unknown; receipt?: unknown } | null;
    if (response.ok && body?.status === "cancelled") { stream?.abort(); return end(requestId, { kind: "cancelled" }); }
    if (response.status === 409 && body?.status === "complete") { stream?.abort(); return end(requestId, endingOf(200, body.receipt)); }
  } catch { /* not known, below */ }
  // It could not be confirmed. The writing may go on, so its own ending or its receipt will tell.
  look();
}

function look(again = false): void {
  if (run.at !== "writing" && run.at !== "looking") return;
  clearTimeout(looking);
  const { requestId, startedAt } = run;
  set(run.at === "writing" ? { at: "looking", asked: run.asked, requestId, startedAt, campaignId: run.asked.campaignId ?? null, writing: run.writing, stop: run.stop !== "no", found: "nothing_yet" } : { ...run, found: "nothing_yet" });
  const until = again ? 0 : Math.min(startedAt, Date.now()) + LOOK_FOR;
  const ask = async () => {
    const timeout = new AbortController(), timer = setTimeout(() => timeout.abort(), 15_000);
    try {
      const ending = await readReceipt(requestId, timeout.signal);
      if (run.at !== "looking" || run.requestId !== requestId) return;
      if (ending) return end(requestId, ending);
      if (Date.now() < until) looking = setTimeout(() => void ask(), LOOK_EVERY);
      else set({ ...run, found: "gave_up" });
    } catch {
      if (run.at === "looking" && run.requestId === requestId) set({ ...run, found: "unreachable" });
    } finally {
      clearTimeout(timer);
    }
  };
  void ask();
}
export const lookAgain = () => look(true);

/** Picks up a brief this browser asked for before the page was loaded again. Another person's is forgotten. */
export function resume(userId: string): void {
  if (run.at !== "none" && owner !== null && owner !== userId) clearRun();
  if (run.at !== "none") return;
  let raw: string | null = null;
  try { raw = sessionStorage.getItem(PENDING_GENERATION_KEY); } catch { return; }
  const pending = parsePendingGeneration(raw);
  if (!pending || (pending.userId && pending.userId !== userId)) { if (raw) clearPendingGeneration(); return; }
  owner = userId;
  run = { at: "looking", asked: null, requestId: pending.requestId, startedAt: pending.startedAt, campaignId: pending.campaignId, writing: NOTHING_WRITTEN, stop: false, found: "nothing_yet" };
  look();
}

/** The merchant gives up on an answer nobody can find. Asking again with the same answers names the same request, so it is charged once at most. */
export const letGo = clearRun;

/** Tests alone. */
export function resetRun(): void { clearRun(); owner = null; lastAsk = null; }
