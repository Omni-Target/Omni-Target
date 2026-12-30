import { describe, expect, it } from "vitest";
import { askAgainIn, stillGoing } from "@/hooks/useStoreImport";
import type { StoreImportStatus } from "@/modules/insights/import-status";
import { BLOCKS, type BlockState, type ShopReading } from "@/modules/ingestion/reading";
import { DRAWN, nextAtWork } from "./engine-math";
import { firstProblem, lineAbout, problemWith, sayPartsIn, sinceWords } from "./words";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const blocks = (over: Partial<Record<keyof ShopReading["blocks"], BlockState>> = {}, rest: BlockState = "done") => ({ ...Object.fromEntries(BLOCKS.map((block) => [block, rest])), ...over }) as ShopReading["blocks"];
const status = (over: Partial<ShopReading>, more: Partial<StoreImportStatus> = {}): StoreImportStatus => ({
  connected: true, snapshotAt: null, calculating: false,
  reading: { importId: "i-1", first: false, opening: true, phase: "ended", blocks: blocks(), startedAt: ago(10), lastNewsAt: ago(1), endedAt: ago(1), ...over }, ...more,
});
const going = (over: Partial<ShopReading> = {}) => status({ phase: "reading", first: true, endedAt: null, blocks: blocks({ products: "done", stock: "done" }, "waiting"), ...over });

describe("a block's tick", () => {
  it("is drawn for a confirmed part only", () => {
    const states: BlockState[] = ["waiting", "reading", "done", "unread", "needs_permission", "withheld", "unknown"];
    expect(states.filter((state) => DRAWN[state] === "done")).toEqual(["done"]);
    expect(sayPartsIn({ blocks: blocks({}, "unknown") })).toBe("Nothing is in yet.");
    expect(sayPartsIn({ blocks: blocks({ products: "done", stock: "done" }, "waiting") })).toBe("Products and stock are in.");
  });

  it("passes the words on only to a part that is still at work", () => {
    expect(nextAtWork(0, ["done", "done", "unread", "busy", "busy"])).toBe(3);
    expect(nextAtWork(1, ["done", "done", "done", "done", "done"])).toBe(1);
  });
});

describe("why a part is not in", () => {
  it("offers permission first, then what can be read again", () => {
    expect(firstProblem({ blocks: blocks({ stock: "unread", orders: "needs_permission", customers: "needs_permission" }) }, false)).toMatchObject({ block: "orders", state: "needs_permission" });
    expect(firstProblem({ blocks: blocks({ orders: "unread", customers: "unread" }) }, false)).toMatchObject({ block: "orders", state: "unread" });
    expect(firstProblem({ blocks: blocks() }, false)).toBeNull();
  });

  it("does not offer a second reading while the first goes on, and blames nobody", () => {
    expect(problemWith("stock", { blocks: blocks({ stock: "unread" }) }, true)?.text).toContain("you can try this one again when they’re done");
    expect(problemWith("stock", { blocks: blocks({ stock: "unread" }) }, false)?.text).toContain("Your shop is still connected");
    expect(problemWith("customers", { blocks: blocks({ customers: "withheld" }) }, false)?.text).toContain("There’s nothing you need to do");
  });
});

describe("the line on other pages", () => {
  it("says how far the first reading is, and never a percentage", () => {
    const line = lineAbout(going(), true, NOW, null, null);
    expect(line).toMatchObject({ key: null, tone: "going", text: "Products and stock are in." });
    expect(JSON.stringify(line)).not.toMatch(/%|minute|left/);
    expect(lineAbout(going({ phase: "quiet", blocks: blocks({ products: "done" }, "unknown") }), true, NOW, null, null)).toMatchObject({ tone: "attention", title: "We can’t see right now if the reading is still going." });
  });

  it("tells the end once: ready, or what is missing", () => {
    const done = lineAbout(status({}), false, NOW, null, null)!;
    expect(done).toMatchObject({ tone: "done", title: "We’ve read your shop." });
    expect(lineAbout(status({}), false, NOW, done.key, null)).toBeNull();
    const missing = lineAbout(status({ blocks: blocks({ stock: "unread" }) }), false, NOW, null, null)!;
    expect(missing).toMatchObject({ tone: "attention", title: "One part of your shop isn’t in.", text: "We couldn’t read your stock." });
    // Another outcome of the same reading is news again; the same one is not.
    expect(missing.key).not.toBe(done.key);
  });

  it("tells it to whoever comes back later, and leaves old readings and routine repairs alone", () => {
    const old = status({ endedAt: ago(3 * 24 * 60) });
    expect(lineAbout(old, false, NOW, null, null)).toBeNull();
    expect(lineAbout(old, false, NOW, null, "i-1")).toMatchObject({ tone: "done" });
    expect(lineAbout(status({ opening: false }), false, NOW, null, null)).toBeNull();
    // A repair under way, with every part in: nothing to say either.
    expect(lineAbout(status({ phase: "reading", endedAt: null }), true, NOW, null, null)).toBeNull();
  });
});

describe("following a reading", () => {
  it("goes on for as long as the server says the reading does, however long that is", () => {
    const hour = going({ startedAt: ago(75), lastNewsAt: ago(1) });
    expect(stillGoing(hour)).toBe(true);
    expect(askAgainIn(hour, NOW)).toBe(30_000);
    expect(askAgainIn(going({ startedAt: ago(1) }), NOW)).toBe(5_000);
    expect(askAgainIn(going({ startedAt: ago(6) }), NOW)).toBe(15_000);
    expect(stillGoing(going({ phase: "quiet" }))).toBe(true);
  });

  it("stops once everything has ended and the figures are there", () => {
    expect(askAgainIn(status({}), NOW)).toBe(false);
    expect(askAgainIn(status({}, { calculating: true }), NOW)).not.toBe(false);
    expect(askAgainIn(status({ blocks: blocks({ shop: "reading" }) }), NOW)).not.toBe(false);
    expect(askAgainIn(status({ blocks: blocks({ orders: "unread" }) }), NOW)).toBe(false);
  });

  it("says when the last news came only from the server's own time", () => {
    expect(sinceWords(ago(0), NOW)).toBe("just now");
    expect(sinceWords(ago(1), NOW)).toBe("1 minute ago");
    expect(sinceWords(ago(150), NOW)).toBe("2 hours ago");
    expect(sinceWords(null, NOW)).toBeNull();
  });
});
