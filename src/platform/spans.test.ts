// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { operationStarted, recordingOperations, timed, type OperationRecorder } from "./spans";
import { allStarted, started } from "./started";
import { withDatabaseLimit } from "./database-limit";
import { databaseOperation, databaseFetch } from "./supabase";

function recorder() {
  const log: string[] = [];
  const into: OperationRecorder = { operation: (kind, name) => { log.push(`${kind} ${name} begins`); return () => { log.push(`${kind} ${name} ends`); }; } };
  return { log, into };
}

describe("the operations of a request", () => {
  it("are reported to the request that records, however the work ends, and to nobody outside one", async () => {
    const { log, into } = recorder();
    await recordingOperations(into, async () => {
      expect(await timed("media", "photo", async () => 7)).toBe(7);
      const failure = new Error("Meta is away");
      await expect(timed("meta", "search", async () => { throw failure; })).rejects.toBe(failure);
    });
    expect(log).toEqual(["media photo begins", "media photo ends", "meta search begins", "meta search ends"]);
    expect(operationStarted("db", "shops")).toBeNull();
    expect(await timed("db", "shops", async () => 7)).toBe(7);
    expect(log).toHaveLength(4);
  });

  it("stay with their own request when two run at once", async () => {
    const [one, two] = [recorder(), recorder()];
    const work = (name: string) => timed("db", name, () => new Promise((resolve) => setTimeout(resolve, 5)));
    await Promise.all([recordingOperations(one.into, () => work("one")), recordingOperations(two.into, () => work("two"))]);
    expect([one.log, two.log]).toEqual([["db one begins", "db one ends"], ["db two begins", "db two ends"]]);
  });
});

describe("work begun early", () => {
  it("fails only for whoever awaits it", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const failure = new Error("the database is away");
      started(Promise.reject(new Error("nobody asks")));
      const { read, other } = allStarted({ read: Promise.reject(failure), other: Promise.resolve(7) });
      await new Promise((resolve) => setTimeout(resolve, 10));
      await expect(read).rejects.toBe(failure);
      expect(await other).toBe(7);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});

describe("the database client's requests", () => {
  const network = vi.fn();
  beforeEach(() => { network.mockReset(); vi.stubGlobal("fetch", network); });
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ["https://db.example.com/rest/v1/rpc/brief_evidence_source", "brief_evidence_source"],
    ["https://db.example.com/rest/v1/shops?select=shop_key&myshopify_domain=eq.a-private-store.example", "shops"],
    ["https://db.example.com/auth/v1/user/7c2c7c17", "other"],
  ])("are named by their function or table alone: %s", (address, name) => {
    expect([databaseOperation(address), databaseOperation(new URL(address)), databaseOperation(new Request(address))]).toEqual([name, name, name]);
  });

  it("last until the answer has been read, and the answer is the same", async () => {
    const { log, into } = recorder();
    network.mockResolvedValue(new Response("[1]", { status: 200 }));
    await recordingOperations(into, async () => {
      const response = await databaseFetch("https://db.example.com/rest/v1/shops?a=1", { method: "GET" });
      log.push("headers are here");
      expect([response.ok, await response.text()]).toEqual([true, "[1]"]);
    });
    expect(log.at(-1)).toBe("db shops ends");
    expect(log.indexOf("headers are here")).toBeLessThan(log.length - 1);
    expect(network).toHaveBeenCalledWith("https://db.example.com/rest/v1/shops?a=1", { method: "GET" });
  });

  it("end when the connection fails, with the same error", async () => {
    const { log, into } = recorder();
    const failure = new TypeError("fetch failed");
    network.mockRejectedValue(failure);
    await recordingOperations(into, async () => { await expect(databaseFetch("https://db.example.com/rest/v1/shops")).rejects.toBe(failure); });
    expect(log).toEqual(["db shops begins", "db shops ends"]);
  });

  it("are the platform's own fetch where nothing records", async () => {
    const answer = new Response("[]");
    network.mockResolvedValue(answer);
    expect(await databaseFetch("https://db.example.com/rest/v1/shops")).toBe(answer);
    expect(Object.hasOwn(answer, "text")).toBe(false);
  });

  it("go three at a time where the work is limited, in the order they were made, and each failure passes its turn on", async () => {
    const answers: Array<{ url: string; give: (response: Response | Error) => void }> = [];
    network.mockImplementation((url: string) => new Promise((resolve, reject) => {
      answers.push({ url: url.slice(-1), give: (answer) => (answer instanceof Error ? reject(answer) : resolve(answer)) });
    }));
    const settle = () => new Promise((resolve) => setTimeout(resolve));
    const outcomes: string[] = [];
    const { log, into } = recorder();
    const work = recordingOperations(into, () => withDatabaseLimit(3, () => Promise.all(["1", "2", "3", "4", "5"].map((name) =>
      databaseFetch(`https://db.example.com/rest/v1/t${name}`).then(() => outcomes.push(`${name} ok`), () => outcomes.push(`${name} failed`))))));
    await settle();
    expect(answers.map(({ url }) => url)).toEqual(["1", "2", "3"]);
    // Waiting its turn is not the database's time.
    expect(log).toEqual(["db t1 begins", "db t2 begins", "db t3 begins"]);
    answers[1].give(new TypeError("fetch failed"));
    await settle();
    expect(answers.map(({ url }) => url)).toEqual(["1", "2", "3", "4"]);
    // An answer nobody reads holds nobody up.
    answers[0].give(new Response("[]"));
    await settle();
    expect(answers).toHaveLength(5);
    for (const { give } of answers.slice(2)) give(new Response("[]"));
    await work;
    expect(outcomes.sort()).toEqual(["1 ok", "2 failed", "3 ok", "4 ok", "5 ok"]);
  });

  it("never run two large reads side by side, and let the small ones behind a waiting one pass", async () => {
    const running = new Set<string>();
    const begun: string[] = [];
    network.mockImplementation(async (url: string) => {
      const name = databaseOperation(url);
      begun.push(name);
      running.add(name);
      expect(["brief_evidence_source", "shop_insights", "product_interest_evidence"].filter((large) => running.has(large)).length).toBeLessThan(2);
      expect(running.size).toBeLessThan(4);
      await new Promise((resolve) => setTimeout(resolve, name.length > 8 ? 12 : 4));
      running.delete(name);
      if (name === "brief_evidence_source") throw new TypeError("fetch failed");
      return new Response("[]");
    });
    const outcomes = await withDatabaseLimit(3, () => Promise.allSettled(["rpc/brief_evidence_source", "shop_insights", "rpc/product_interest_evidence", "a", "b", "c", "d"]
      .map((path) => databaseFetch(`https://db.example.com/rest/v1/${path}`))));
    expect(outcomes.map(({ status }) => status)).toEqual(["rejected", ...Array(6).fill("fulfilled")]);
    expect(begun.slice(0, 3)).toEqual(["brief_evidence_source", "a", "b"]);
    expect(begun.indexOf("shop_insights")).toBeLessThan(begun.indexOf("product_interest_evidence"));
    expect(begun).toHaveLength(7);
  });

  it("hold up nobody outside the limited work, and each piece of work has its own turns", async () => {
    let open = 0;
    let most = 0;
    network.mockImplementation(async () => { most = Math.max(most, ++open); await new Promise((resolve) => setTimeout(resolve, 5)); open -= 1; return new Response("[]"); });
    const four = () => Promise.all([1, 2, 3, 4].map(() => databaseFetch("https://db.example.com/rest/v1/shops")));
    await withDatabaseLimit(1, four);
    expect(most).toBe(1);
    await Promise.all([withDatabaseLimit(1, four), withDatabaseLimit(1, four)]);
    expect(most).toBe(2);
    await four();
    expect(most).toBe(4);
  });
});
