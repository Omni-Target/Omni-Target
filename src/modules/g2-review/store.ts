/**
 * Where a G2 review is kept: this browser's IndexedDB, and nowhere else. No function here or on the page sends a label,
 * a product or a progress figure to any server.
 *
 * One record per reviewer identifier and assigned file, so the page never shows one reviewer's work under the other's
 * identifier. That is separation, not protection: whoever uses this browser profile can open either address. Each change
 * is written at once. A finished review is locked inside the write itself: a label can change only after the
 * reviewer reopens it, and every finished version is kept with its time and SHA-256.
 */
import { labelIssues, ruleIds, sha256Hex, writeReviewFile, type Assignment, type Completion, type Label, type OpenedReview, type ReviewFile } from "./contract";

const DATABASE = "omnitarget-g2-review";
const STORES = ["reviews", "labels", "completions"] as const;

export interface CopyRecord {
  at: string;
  /** How many changes had been made when the copy was saved. */
  changes: number;
}
export interface ReviewRecord {
  key: string;
  blankText: string;
  /** Counts label changes: a copy or a completion built from an older count is out of date. */
  changes: number;
  finishedVersion: number | null;
  /** The reviewer's own reminders. Never exported. */
  flags: string[];
  current: string | null;
  lastCopy: CopyRecord | null;
  /** The latest finished version downloaded. */
  downloadedVersion: number | null;
}
export interface FinishedVersion extends Completion {
  key: string;
  version: number;
}
export interface StoredReview {
  record: ReviewRecord;
  labels: Map<string, Label>;
  versions: FinishedVersion[];
}

export class ReviewLocked extends Error {
  constructor() {
    super("The review is finished. Reopen it to change an answer.");
  }
}
export class ReviewChanged extends Error {}

export const reviewKey = (a: Assignment) => `${a.userId}|${a.role}|${a.runId}|${a.fileSha256}`;

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});
const range = (key: string) => IDBKeyRange.bound([key], [key, []]);

function connect(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DATABASE, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("reviews", { keyPath: "key" });
      request.result.createObjectStore("labels", { keyPath: ["key", "id"] });
      request.result.createObjectStore("completions", { keyPath: ["key", "version"] });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error("The browser storage is in use by another tab."));
  });
}

export type ReviewStore = Awaited<ReturnType<typeof openReviewStore>>;

/** This reviewer's own record. Every other key is out of reach of the returned functions. */
export async function openReviewStore(assignment: Assignment, factory: IDBFactory = indexedDB) {
  const db = await connect(factory);
  const key = reviewKey(assignment);

  /** Runs `work` in one transaction and resolves once it is committed, or rejects with nothing written. */
  function transact<T>(mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T> {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORES, mode, { durability: "strict" });
      let result: T;
      let failure: unknown = null;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(failure ?? tx.error ?? new Error("The browser did not save the change."));
      work(tx).then((value) => {
        result = value;
      }, (error: unknown) => {
        failure = error;
        try {
          tx.abort();
        } catch {
          reject(error);
        }
      });
    });
  }
  const recordIn = async (tx: IDBTransaction) => {
    const record = (await done(tx.objectStore("reviews").get(key))) as ReviewRecord | undefined;
    if (!record) throw new Error("This review is no longer stored in this browser.");
    return record;
  };
  const change = (edit: (record: ReviewRecord, tx: IDBTransaction) => void | Promise<void>) => transact("readwrite", async (tx) => {
    const record = await recordIn(tx);
    await edit(record, tx);
    await done(tx.objectStore("reviews").put(record));
    return record;
  });
  const putLabels = (tx: IDBTransaction, labels: ReadonlyMap<string, Label>) => Promise.all([...labels].map(([id, label]) => done(tx.objectStore("labels").put({ key, id, label }))));
  const readLabels = async (tx: IDBTransaction) => new Map(((await done(tx.objectStore("labels").getAll(range(key)))) as Array<{ id: string; label: Label }>).map((row) => [row.id, row.label]));
  const versionsIn = async (tx: IDBTransaction) => (await done(tx.objectStore("completions").getAll(range(key)))) as FinishedVersion[];

  return {
    async load(): Promise<StoredReview | null> {
      const stored = await transact("readonly", async (tx) => {
        const record = (await done(tx.objectStore("reviews").get(key))) as ReviewRecord | undefined;
        return record ? { record, labels: await readLabels(tx), versions: await versionsIn(tx) } : null;
      });
      if (stored && (await sha256Hex(stored.record.blankText)) !== assignment.fileSha256) throw new Error("The stored copy of your review file no longer matches the one assigned to you.");
      return stored;
    },

    /** Starts from an opened file, or replaces the answers with the file's. Finished versions already kept stay kept. */
    async start(opened: OpenedReview): Promise<void> {
      await transact("readwrite", async (tx) => {
        const before = (await done(tx.objectStore("reviews").get(key))) as ReviewRecord | undefined;
        if (before?.finishedVersion) throw new ReviewLocked();
        const kept = await versionsIn(tx);
        let finishedVersion: number | null = null;
        if (opened.completion) {
          finishedVersion = kept.find((v) => v.sha256 === opened.completion?.sha256)?.version ?? Math.max(0, ...kept.map((v) => v.version)) + 1;
          await done(tx.objectStore("completions").put({ key, version: finishedVersion, ...opened.completion }));
        }
        const record: ReviewRecord = {
          key, blankText: opened.blankText, changes: (before?.changes ?? 0) + 1, finishedVersion, flags: before?.flags ?? [], current: before?.current ?? null,
          lastCopy: null, downloadedVersion: finishedVersion,
        };
        await done(tx.objectStore("reviews").put(record));
        await putLabels(tx, opened.labels);
      });
    },

    saveLabels: (labels: ReadonlyMap<string, Label>) => change(async (record, tx) => {
      if (record.finishedVersion) throw new ReviewLocked();
      record.changes += 1;
      await putLabels(tx, labels);
    }),
    saveFlags: (flags: string[]) => change((record) => {
      record.flags = flags;
    }),
    saveCurrent: (id: string) => change((record) => {
      record.current = id;
    }),

    /** The answers so far, as a file this page opens again. The copy is recorded as saved by `copySaved`. */
    async copy(): Promise<{ text: string; changes: number }> {
      const { record, labels } = await transact("readonly", async (tx) => ({ record: await recordIn(tx), labels: await readLabels(tx) }));
      return { text: writeReviewFile(record.blankText, labels, null), changes: record.changes };
    },
    copySaved: (changes: number, at: string) => change((record) => {
      record.lastCopy = { at, changes };
    }),
    versionDownloaded: (version: number) => change((record) => {
      record.downloadedVersion = Math.max(record.downloadedVersion ?? 0, version);
    }),

    /** Finishes the review as stored: every answer complete, the reviewer named, the time recorded, the answers locked. */
    async finish(at: string): Promise<FinishedVersion> {
      const { record, labels } = await transact("readonly", async (tx) => ({ record: await recordIn(tx), labels: await readLabels(tx) }));
      if (record.finishedVersion) throw new ReviewLocked();
      const file = JSON.parse(record.blankText) as ReviewFile;
      const rules = ruleIds(file);
      const open = file.items.filter((item) => {
        const label = labels.get(item.review_id);
        return !label || labelIssues(label, rules).length > 0;
      }).length;
      if (open > 0) throw new Error(`${open} of ${file.items.length} products still need an answer.`);
      const text = writeReviewFile(record.blankText, labels, { reviewer: assignment.reviewer, completed_at: at });
      const sha256 = await sha256Hex(text);
      return transact("readwrite", async (tx) => {
        const now = await recordIn(tx);
        if (now.finishedVersion) throw new ReviewLocked();
        if (now.changes !== record.changes) throw new ReviewChanged("An answer changed while the review was being finished. Try again.");
        const version = Math.max(0, ...(await versionsIn(tx)).map((v) => v.version)) + 1;
        const finished: FinishedVersion = { key, version, completed_at: at, sha256, text };
        await done(tx.objectStore("completions").add(finished));
        await done(tx.objectStore("reviews").put({ ...now, finishedVersion: version }));
        return finished;
      });
    },
    /** Unlocks the answers for a correction. The finished version stays, unchanged. */
    reopen: () => change((record) => {
      record.finishedVersion = null;
    }),

    /** Removes this review from this browser, finished versions included. */
    remove: () => transact("readwrite", async (tx) => {
      await Promise.all([done(tx.objectStore("reviews").delete(key)), done(tx.objectStore("labels").delete(range(key))), done(tx.objectStore("completions").delete(range(key)))]);
    }),
    close: () => db.close(),
  };
}
