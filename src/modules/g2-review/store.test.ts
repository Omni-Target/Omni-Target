// @vitest-environment node
import { IDBFactory, IDBKeyRange } from "fake-indexeddb";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openReviewFile, sha256Hex, writeReviewFile, type Assignment, type Label } from "./contract";
import { reviewAssignment } from "./reviewers";
import { openReviewStore, ReviewLocked } from "./store";
import { assignment, blankFile, complete, ids } from "./test-kit";

const AT = "2027-01-05T10:00:00.000Z";
const LATER = "2027-01-06T10:00:00.000Z";
let browser: IDBFactory;
beforeEach(() => {
  browser = new IDBFactory();
  vi.stubGlobal("IDBKeyRange", IDBKeyRange);
});
const everything = (label: Label = complete) => new Map(ids.map((id) => [id, label]));
const opened = async (a: Assignment, text = blankFile(a.role)) => {
  const result = await openReviewFile(text, a);
  if (!result.ok) throw new Error(result.message);
  return result.value;
};
async function started(role: "rule_owner" | "second_reviewer" = "rule_owner") {
  const a = await assignment(role);
  const store = await openReviewStore(a, browser);
  await store.start(await opened(a));
  return { a, store };
}

describe("saving and resuming", () => {
  it("resumes the answers, the place and the flags after the browser is closed", async () => {
    const { a, store } = await started();
    await store.saveLabels(new Map([[ids[7], complete]]));
    await store.saveFlags([ids[9]]);
    await store.saveCurrent(ids[7]);
    store.close();
    const again = await (await openReviewStore(a, browser)).load();
    expect(again?.labels.get(ids[7])).toEqual(complete);
    expect(again?.record).toMatchObject({ flags: [ids[9]], current: ids[7], finishedVersion: null });
  });

  it("is empty for a browser that has never opened the review", async () => {
    expect(await (await openReviewStore(await assignment(), browser)).load()).toBeNull();
  });

  it("keeps Michael's and Dante's work apart in one browser, finished versions included", async () => {
    const open = async (id: "Michael" | "Dante") => {
      const real = reviewAssignment(id);
      if (!real) throw new Error("no such reviewer");
      const a = { ...(await assignment(real.role)), userId: real.userId, reviewer: real.reviewer };
      return { a, store: await openReviewStore(a, browser) };
    };
    const michael = await open("Michael");
    await michael.store.start(await opened(michael.a));
    await michael.store.saveLabels(everything({ ...complete, reasoning: "by Michael" }));
    const finished = await michael.store.finish(AT);
    expect(JSON.parse(finished.text)).toMatchObject({ reviewer: "product owner", reviewer_role: "rule_owner", completed_at: AT });
    const dante = await open("Dante");
    expect(await dante.store.load()).toBeNull();
    await dante.store.start(await opened(dante.a));
    const seen = await dante.store.load();
    expect(seen?.versions).toEqual([]);
    expect(JSON.stringify([...(seen?.labels.values() ?? [])])).not.toContain("by Michael");
    await dante.store.remove();
    expect((await michael.store.load())?.versions).toEqual([finished]);
  });

  it("keeps the two roles apart in one browser, both ways", async () => {
    const owner = await started("rule_owner");
    const second = await started("second_reviewer");
    await owner.store.saveLabels(new Map([[ids[0], complete]]));
    await second.store.saveLabels(new Map([[ids[1], { ...complete, reasoning: "another reviewer" }]]));
    expect((await owner.store.load())?.labels.get(ids[1])).toMatchObject({ reasoning: "" });
    expect((await second.store.load())?.labels.get(ids[0])).toMatchObject({ reasoning: "" });
    await owner.store.remove();
    expect(await owner.store.load()).toBeNull();
    expect((await second.store.load())?.labels.get(ids[1])).toMatchObject({ reasoning: "another reviewer" });
  });

  it("does not open for another identifier, or for another file", async () => {
    const { a } = await started();
    expect(await (await openReviewStore({ ...a, userId: "Someone" }, browser)).load()).toBeNull();
    expect(await (await openReviewStore({ ...a, fileSha256: "c".repeat(64) }, browser)).load()).toBeNull();
  });

  it("saves a copy that opens again with the same answers, and knows when it is out of date", async () => {
    const { a, store } = await started();
    await store.saveLabels(new Map([[ids[2], complete]]));
    const copy = await store.copy();
    await store.copySaved(copy.changes, AT);
    expect((await opened(a, copy.text)).labels.get(ids[2])).toEqual(complete);
    expect((await store.load())?.record).toMatchObject({ lastCopy: { at: AT, changes: copy.changes }, changes: copy.changes });
    await store.saveLabels(new Map([[ids[3], complete]]));
    expect((await store.load())?.record.changes).toBeGreaterThan(copy.changes);
  });
});

describe("finishing", () => {
  it("refuses while a product is open, and writes nothing", async () => {
    const { store } = await started();
    const labels = everything();
    labels.delete(ids[149]);
    await store.saveLabels(labels);
    await expect(store.finish(AT)).rejects.toThrow("1 of 150");
    expect(await store.load()).toMatchObject({ versions: [], record: { finishedVersion: null } });
  });

  it("names the reviewer and the time, and gives the exact bytes it hashed", async () => {
    const { a, store } = await started();
    await store.saveLabels(everything());
    const version = await store.finish(AT);
    expect(version).toMatchObject({ version: 1, completed_at: AT, sha256: await sha256Hex(version.text) });
    expect(version.text).toBe(writeReviewFile(blankFile(), everything(), { reviewer: a.reviewer, completed_at: AT }));
  });

  it("locks the answers: no edit, replacement or second finish without reopening", async () => {
    const { a, store } = await started();
    await store.saveLabels(everything());
    await store.finish(AT);
    await expect(store.saveLabels(new Map([[ids[0], { ...complete, reasoning: "changed" }]]))).rejects.toBeInstanceOf(ReviewLocked);
    await expect(store.start(await opened(a))).rejects.toBeInstanceOf(ReviewLocked);
    await expect(store.finish(LATER)).rejects.toBeInstanceOf(ReviewLocked);
    expect((await store.load())?.labels.get(ids[0])).toEqual(complete);
  });

  it("keeps the first version, its time and its hash when a correction becomes the second", async () => {
    const { store } = await started();
    await store.saveLabels(everything());
    const first = await store.finish(AT);
    await store.reopen();
    await store.saveLabels(new Map([[ids[0], { ...complete, reasoning: "corrected" }]]));
    const second = await store.finish(LATER);
    const stored = await store.load();
    expect(stored?.versions).toEqual([first, second]);
    expect(stored?.record.finishedVersion).toBe(2);
    expect(second.sha256).not.toBe(first.sha256);
  });

  it("opens a finished file as finished, once, and keeps finished versions when a copy replaces the answers", async () => {
    const { a, store } = await started();
    await store.saveLabels(everything());
    const first = await store.finish(AT);
    const elsewhere = await openReviewStore(a, new IDBFactory());
    await elsewhere.start(await opened(a, first.text));
    expect(await elsewhere.load()).toMatchObject({ record: { finishedVersion: 1 }, versions: [{ sha256: first.sha256, completed_at: AT }] });
    await store.reopen();
    await store.start(await opened(a));
    expect(await store.load()).toMatchObject({ record: { finishedVersion: null }, versions: [{ version: 1, sha256: first.sha256 }] });
    await store.reopen();
    await store.start(await opened(a, first.text));
    expect((await store.load())?.versions).toHaveLength(1);
  });
});
