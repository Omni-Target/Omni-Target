import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PENDING_GENERATION_KEY } from "@/lib/campaigns/pending-generation";
import { type Asked, currentRun, letGo, lookAgain, resetRun, resume, stopWriting, write } from "./live-run";

const ASKED: Asked = { brandName: "Tansy", productId: "9000", merchantDescription: "Soy wax.", campaignGoal: "Drive Website Sales", tonePreference: "Let AI decide", imageUrl: null };
const SAVED = { campaignId: "11111111-1111-4111-8111-111111111111", versionId: "22222222-2222-4222-8222-222222222222" };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const settle = () => vi.advanceTimersByTimeAsync(0);
const pending = () => sessionStorage.getItem(PENDING_GENERATION_KEY);

/** A stream the test writes to itself. */
function live() {
  let control!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start: (it) => { control = it; } });
  return {
    response: new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } }),
    say: async (event: object) => { control.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)); await settle(); },
    close: async () => { control.close(); await settle(); }, cut: async () => { control.error(new Error("gone")); await settle(); },
  };
}
const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
function server(answers: Record<string, () => Response | Promise<Response>>) {
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null });
    const key = Object.keys(answers).find((path) => url.startsWith(path) && !url.slice(path.length).startsWith("/"));
    if (!key) throw new Error(`No answer for ${url}`);
    return answers[key]();
  }));
}

describe("the brief that is being written", () => {
  beforeEach(() => { vi.useFakeTimers(); calls.length = 0; });
  afterEach(() => { resetRun(); sessionStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); });

  it("follows the words, keeps the request until it ended, and asks only once", async () => {
    const stream = live();
    server({ "/api/campaigns/generate": () => stream.response });
    expect(write(ASKED, "u1")).toBe(true);
    write(ASKED, "u1");
    await settle();
    expect(calls).toHaveLength(1);
    expect(pending()).toContain(String(calls[0].body?.requestId));
    expect(calls[0].body).not.toHaveProperty("imageUrl");
    await stream.say({ type: "section.draft", section: "headline", status: "draft", text: "An even" });
    expect(currentRun()).toMatchObject({ at: "writing", writing: { lines: { headline: { text: "An even", state: "writing" } } } });
    await stream.say({ type: "generation.saved", result: SAVED });
    expect(currentRun()).toMatchObject({ at: "ended", ending: { kind: "saved", answer: SAVED }, late: false });
    expect(pending()).toBeNull();
  });

  it("reads an answer that came at once", async () => {
    server({ "/api/campaigns/generate": () => json(402, { error: "no_credits" }) });
    write(ASKED, "u1");
    await settle();
    expect(currentRun()).toMatchObject({ at: "ended", ending: { kind: "no_credits" } });
  });

  it.each(["close", "cut"] as const)("looks for the receipt when the stream ends without an answer (%s), and asks for no second brief", async (how) => {
    const stream = live();
    let saved = false;
    server({ "/api/campaigns/generate": () => stream.response, "/api/campaigns/generate/receipt": () => (saved ? json(200, { status: "complete", receipt: SAVED }) : json(202, { status: "pending" })) });
    write(ASKED, "u1");
    await settle();
    await stream[how]();
    expect(currentRun()).toMatchObject({ at: "looking", found: "nothing_yet", stop: false });
    write(ASKED, "u1");
    saved = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(currentRun()).toMatchObject({ at: "ended", ending: { kind: "saved" } });
    expect(calls.filter(({ url }) => url === "/api/campaigns/generate")).toHaveLength(1);
  });

  it("says that it does not know after a little over three minutes, and never that it failed", async () => {
    server({ "/api/campaigns/generate": () => json(500, { error: "?" }), "/api/campaigns/generate/receipt": () => json(202, {}) });
    write(ASKED, "u1");
    await vi.advanceTimersByTimeAsync(205_000);
    expect(currentRun()).toMatchObject({ at: "looking", found: "gave_up" });
    expect(pending()).not.toBeNull();
    lookAgain();
    await settle();
    expect(currentRun()).toMatchObject({ at: "looking", found: "gave_up" });
  });

  it.each([
    ["stopped", () => json(200, { status: "cancelled", charged: false }), { at: "ended", ending: { kind: "cancelled" }, late: false }],
    ["saved first", () => json(409, { status: "complete", receipt: SAVED }), { at: "ended", ending: { kind: "saved" }, late: true }],
    ["not known", () => json(503, { status: "unknown" }), { at: "looking", stop: true }],
  ])("believes only the server about a stop: %s", async (_, answer, end) => {
    const stream = live();
    server({ "/api/campaigns/generate": () => stream.response, "/api/campaigns/generate/cancel": answer, "/api/campaigns/generate/receipt": () => json(202, {}) });
    write(ASKED, "u1");
    await settle();
    void stopWriting();
    expect(currentRun()).toMatchObject({ at: "writing", stop: "asked" });
    await settle();
    expect(currentRun()).toMatchObject(end);
  });

  it("lets the stream still say how it ended after a stop that could not be confirmed", async () => {
    const stream = live();
    server({ "/api/campaigns/generate": () => stream.response, "/api/campaigns/generate/cancel": () => json(503, {}), "/api/campaigns/generate/receipt": () => json(202, {}) });
    write(ASKED, "u1");
    await settle();
    await stopWriting();
    await stream.say({ type: "generation.saved", result: SAVED });
    expect(currentRun()).toMatchObject({ at: "ended", ending: { kind: "saved" }, late: true });
  });

  it("picks the request up after a reload, and leaves another person's alone", async () => {
    const stored = { requestId: "33333333-3333-4333-8333-333333333333", userId: "u1", campaignId: null, startedAt: Date.now() };
    server({ "/api/campaigns/generate/receipt": () => json(200, { status: "cancelled", charged: false }) });
    sessionStorage.setItem(PENDING_GENERATION_KEY, JSON.stringify(stored));
    resume("u2");
    expect(currentRun()).toEqual({ at: "none" });
    expect(pending()).toBeNull();
    sessionStorage.setItem(PENDING_GENERATION_KEY, JSON.stringify(stored));
    resume("u1");
    await settle();
    expect(currentRun()).toMatchObject({ at: "ended", asked: null, ending: { kind: "cancelled" } });
  });

  it("asks for nothing when the browser cannot remember the request", () => {
    server({});
    const full = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new Error("full"); });
    expect(write(ASKED, "u1")).toBe(false);
    expect(currentRun()).toEqual({ at: "none" });
    full.mockRestore();
  });

  it("names the same request when the same answers are sent after one nobody could account for, so it is charged once at most", async () => {
    server({ "/api/campaigns/generate": () => json(500, {}), "/api/campaigns/generate/receipt": () => json(202, {}) });
    for (const ask of [ASKED, ASKED, { ...ASKED, tonePreference: "Bold & Direct" }]) { write(ask, "u1"); await settle(); letGo(); }
    const ids = calls.filter(({ url }) => url === "/api/campaigns/generate").map(({ body }) => body?.requestId);
    expect(ids[1]).toBe(ids[0]);
    expect(ids[2]).not.toBe(ids[0]);
  });
});
