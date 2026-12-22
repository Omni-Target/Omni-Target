"use client";

import * as React from "react";
import { emptyLabel, labelStatus, openReviewFile, ruleIds, type Assignment, type Label, type LabelStatus, type OpenedReview, type ReviewFile } from "@/modules/g2-review/contract";
import { openReviewStore, reviewKey, type FinishedVersion, type ReviewRecord, type ReviewStore, type StoredReview } from "@/modules/g2-review/store";

export type Phase = "checking" | "elsewhere" | "failed" | "empty" | "ready";
export interface Totals {
  total: number;
  reviewed: number;
  started: number;
  todo: number;
  flagged: number;
}

const messageOf = (error: unknown) => (error instanceof Error && error.message ? error.message : "The browser storage failed.");

/** Hands text to the browser as a download. Nothing is uploaded. */
export function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Typing is written after this pause; a choice, a move to another product or leaving the page writes at once. */
const TYPING_PAUSE_MS = 300;
/** How long another tab may hold the review before this one says so. */
const LOCK_PATIENCE_MS = 500;

/**
 * One reviewer's review: what is stored in this browser, and the only ways to change it. An answer counts as saved only
 * when its write is committed; one that fails stays queued and is written with the next. One tab at a time, held by a Web
 * Lock, so two tabs never overwrite each other.
 */
export function useReview(given: Assignment) {
  // A server refresh sends an equal assignment in a new object. Another person or file remounts this (workspace.tsx).
  const [assignment] = React.useState(given);
  const [phase, setPhase] = React.useState<Phase>("checking");
  const [problem, setProblem] = React.useState<string | null>(null);
  const [record, setRecord] = React.useState<ReviewRecord | null>(null);
  const [labels, setLabels] = React.useState<ReadonlyMap<string, Label>>(new Map());
  const [versions, setVersions] = React.useState<FinishedVersion[]>([]);
  const [pending, setPending] = React.useState(0);
  const [unsaved, setUnsaved] = React.useState(false);
  const queue = React.useRef(new Map<string, Label>());
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const store = React.useRef<ReviewStore | null>(null);

  const show = React.useCallback((stored: StoredReview | null) => {
    setRecord(stored?.record ?? null);
    setLabels(stored?.labels ?? new Map());
    setVersions(stored?.versions ?? []);
    setPhase(stored ? "ready" : "empty");
  }, []);

  React.useEffect(() => {
    let release: () => void = () => {};
    let gone = false;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const start = async () => {
      const opened = await openReviewStore(assignment);
      if (gone) return opened.close();
      store.current = opened;
      show(await opened.load());
      await held;
      store.current = null;
      opened.close();
    };
    const waiting = new AbortController();
    const patience = setTimeout(() => setPhase("elsewhere"), LOCK_PATIENCE_MS);
    navigator.locks.request(`g2-review:${reviewKey(assignment)}`, { signal: waiting.signal }, async () => {
      clearTimeout(patience);
      if (!gone) await start();
    }).catch((error: unknown) => {
      clearTimeout(patience);
      if (gone) return;
      setProblem(messageOf(error));
      setPhase("failed");
    });
    return () => {
      gone = true;
      clearTimeout(patience);
      waiting.abort();
      release();
    };
  }, [assignment, show]);

  React.useEffect(() => {
    if (pending === 0 && !unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending, unsaved]);

  /** Runs one stored change. A failure stays on screen until a later change succeeds and no answer is left unsaved. */
  const run = React.useCallback(async <T,>(work: (store: ReviewStore) => Promise<T>): Promise<T | null> => {
    if (!store.current) return null;
    setPending((n) => n + 1);
    try {
      const result = await work(store.current);
      if (queue.current.size === 0) setProblem(null);
      return result;
    } catch (error) {
      setProblem(messageOf(error));
      return null;
    } finally {
      setPending((n) => n - 1);
    }
  }, []);
  const keep = React.useCallback((next: ReviewRecord | null) => {
    if (next) setRecord((now) => (now && now.changes > next.changes ? { ...next, changes: now.changes } : next));
  }, []);
  /** Writes every answer still queued. True when none is left. */
  const flush = React.useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (queue.current.size === 0) return true;
    const batch = new Map(queue.current);
    const saved = await run((s) => s.saveLabels(batch));
    if (saved) for (const [id, label] of batch) if (queue.current.get(id) === label) queue.current.delete(id);
    keep(saved);
    setUnsaved(queue.current.size > 0);
    if (saved) setProblem(null);
    return saved !== null && queue.current.size === 0;
  }, [run, keep]);
  React.useEffect(() => {
    const leaving = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", leaving);
    return () => {
      document.removeEventListener("visibilitychange", leaving);
      clearTimeout(timer.current);
    };
  }, [flush]);
  const reload = React.useCallback(async () => {
    const stored = await run((s) => s.load());
    if (stored) show(stored);
  }, [run, show]);

  const file = React.useMemo(() => (record ? (JSON.parse(record.blankText) as ReviewFile) : null), [record?.blankText]); // eslint-disable-line react-hooks/exhaustive-deps
  const rules = React.useMemo(() => (file ? ruleIds(file) : new Set<string>()), [file]);
  const statuses = React.useMemo(() => new Map<string, LabelStatus>(file?.items.map((i) => [i.review_id, labelStatus(labels.get(i.review_id), rules)])), [file, labels, rules]);
  const totals = React.useMemo<Totals>(() => {
    const count = (status: LabelStatus) => [...statuses.values()].filter((s) => s === status).length;
    return { total: statuses.size, reviewed: count("reviewed"), started: count("started"), todo: count("todo"), flagged: record?.flags.length ?? 0 };
  }, [statuses, record?.flags]);

  return {
    phase, problem, record, file, rules, labels, versions, statuses, totals, saving: pending > 0 || (unsaved && !problem), unsaved, retry: flush,
    labelOf: (id: string) => labels.get(id) ?? emptyLabel(),

    read: (text: string) => openReviewFile(text, assignment),
    async start(opened: OpenedReview) {
      if (!(await flush())) return;
      // Asks the browser not to clear this site's data when space runs low. Not awaited: Firefox asks the reviewer first,
      // and the review must open whatever they answer. The page warns about cleared data either way.
      navigator.storage?.persist?.().catch(() => false);
      if ((await run((s) => s.start(opened))) !== null) await reload();
    },
    setLabel(id: string, label: Label, typing = false) {
      setLabels((now) => new Map(now).set(id, label));
      queue.current.set(id, label);
      setUnsaved(true);
      clearTimeout(timer.current);
      if (typing) timer.current = setTimeout(() => void flush(), TYPING_PAUSE_MS);
      else void flush();
    },
    toggleFlag(id: string) {
      if (!record) return;
      const flags = record.flags.includes(id) ? record.flags.filter((f) => f !== id) : [...record.flags, id];
      setRecord({ ...record, flags });
      void run((s) => s.saveFlags(flags)).then(keep);
    },
    setCurrent(id: string) {
      setRecord((now) => (now ? { ...now, current: id } : now));
      void flush();
      void run((s) => s.saveCurrent(id)).then(keep);
    },
    async saveCopy() {
      if (!(await flush())) return;
      const copy = await run((s) => s.copy());
      if (!copy) return;
      download(`review-${assignment.role}.unfinished.json`, copy.text);
      keep(await run((s) => s.copySaved(copy.changes, new Date().toISOString())));
    },
    async finish() {
      if (!(await flush())) return null;
      const finished = await run((s) => s.finish(new Date().toISOString()));
      if (finished) await reload();
      return finished;
    },
    async downloadVersion(version: FinishedVersion) {
      download(`review-${assignment.role}.json`, version.text);
      keep(await run((s) => s.versionDownloaded(version.version)));
    },
    async reopen() {
      if (await run((s) => s.reopen())) await reload();
    },
    async remove() {
      if ((await run((s) => s.remove())) !== null) show(null);
    },
  };
}
export type Review = ReturnType<typeof useReview>;
