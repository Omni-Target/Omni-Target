import "server-only";
import { after } from "next/server";
import { finalEvent, generationProgress, GENERATION_EVENTS_VERSION, type GenerationEvent, type GenerationProgress } from "./generation-events";

/**
 * Sends a brief's progress as server-sent events (Phase 7, incremental generation; architecture/generation-stream.md).
 *
 * The stream only watches. A browser that leaves closes the stream, not the work: the brief is finished, saved and charged as it
 * would have been, and the receipt has the result. Missed events are not kept, so a stream cannot be taken up again.
 */
export const EVENT_STREAM = "text/event-stream";
/** A comment, so that nothing between the server and the browser takes silence for a dead connection. It is not progress. */
const QUIET_MS = 15_000;

export const wantsEvents = (request: Request) => (request.headers.get("accept") ?? "").toLowerCase().includes(EVENT_STREAM);

/**
 * Runs the work, and answers with its events from the moment it takes the request on. Work that ends before that (a refusal, a
 * repeated request) is answered as it always was: its own response, status and all.
 */
export async function streamGeneration(work: (progress: GenerationProgress) => Promise<Response>, requestId: () => string | undefined): Promise<Response> {
  const startedAt = Date.now();
  const encoder = new TextEncoder();
  let controller: ReadableStreamDefaultController<Uint8Array> | null = null;
  let quiet: ReturnType<typeof setInterval> | undefined = undefined;
  let seq = 0;
  let accepted: () => void = () => undefined;
  const takenOn = new Promise<null>((resolve) => { accepted = () => resolve(null); });

  const leave = () => {
    clearInterval(quiet);
    controller = null;
  };
  const write = (text: string) => {
    try {
      controller?.enqueue(encoder.encode(text));
    } catch {
      leave(); // The browser has gone. The work goes on.
    }
  };
  const emit = (event: GenerationEvent) => {
    seq += 1;
    write(`id: ${seq}\nevent: ${event.type}\ndata: ${JSON.stringify({ v: GENERATION_EVENTS_VERSION, seq, requestId: requestId() ?? null, atMs: Date.now() - startedAt, ...event })}\n\n`);
    if (event.type === "generation.accepted") accepted();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(opened) { controller = opened; },
    cancel: leave,
  });
  const finished = work(generationProgress(emit));
  // However long the browser stays, the function is kept until the brief is done.
  after(() => finished.then(() => undefined, () => undefined));

  const early = await Promise.race([finished, takenOn]);
  if (early) return early;

  quiet = setInterval(() => write(": still working\n\n"), QUIET_MS);
  void finished
    .then(async (response) => ({ status: response.status, answer: (await response.json().catch(() => null)) as unknown }))
    // The work threw: whether it had saved is not known here.
    .catch(() => ({ status: 500, answer: null }))
    .then(({ status, answer }) => {
      emit(finalEvent(status, answer, `/api/campaigns/generate/receipt?requestId=${encodeURIComponent(requestId() ?? "")}`));
      const open = controller;
      leave();
      try { open?.close(); } catch { /* The browser had gone. */ }
    });
  return new Response(stream, { headers: { "Content-Type": `${EVENT_STREAM}; charset=utf-8`, "Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no" } });
}
