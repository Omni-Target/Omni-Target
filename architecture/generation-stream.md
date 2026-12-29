# Incremental brief generation: the event contract (version 1)

Phase 7, one-off backend task, 2026-12-30. The backend can tell a brief as it is made. No page uses it yet, and nothing changes for a request that does not ask for it.

- Contract and mapping: `src/lib/campaigns/generation-events.ts`
- Transport: `src/lib/campaigns/generation-stream.ts`
- Provider streaming: `src/platform/ai/gateway.ts` (`streamAttempt`), `src/platform/ai/partial-json.ts`
- Stop: `src/app/api/campaigns/generate/cancel/route.ts`, `cancelGeneration` in `src/modules/campaigns/repository.ts`

## What does not change

The pipeline is the one approved in Phase 6: Sonnet writes the copy, then the audience and openings; code checks them and asks for at most one correction; Opus reads the whole ad; code checks once more; one transaction saves the brief and takes the credit. Prompts, models, effort, token limits, retries, deadlines, records and the number of calls are the same with and without a stream. There is no migration.

## Asking

`POST /api/campaigns/generate` with the same body as today and `Accept: text/event-stream`. Send your own `requestId` (UUID): it is needed to stop the brief and to recover it.

**Look at `Content-Type` before reading.** What can be answered at once is answered as ever, as JSON with its own status: not signed in, rate limit, invalid request, no store, no credits, unknown product, a repeated request (its saved result), a stopped one. The stream (status 200) begins only when the server takes the work on.

Each event is `id`, `event` and one line of JSON `data`. Every `data` has `v` (1), `seq` (1, 2, 3 …, no gaps), `requestId`, `atMs` (since the request arrived) and `type`. Lines that start with `:` are sent every 15 seconds to keep the connection open. They are not progress.

## Events

| `type` | When | Fields |
|---|---|---|
| `generation.accepted` | The request passed the first checks and work begins | |
| `generation.phase` | The pipeline entered a step | `phase`: `checking`, `drafting`, `reviewing`, `saving` |
| `section.started` | The model began to write a section | `section`, `status: "draft"`, `text: ""` |
| `section.draft` | More of it arrived | `section`, `status: "draft"`, `text` (the whole section so far) |
| `section.drafted` | The section's text is complete, unchecked | `section`, `status: "draft"`, `text` |
| `draft.discarded` | The model's answer broke off or cannot be used. If it is tried again, the sections start again | `sections` |
| `review.started` | The review begins | `sections`: `section`, `text`, `origin` (`written`, or `reused` from an earlier version) |
| `section.reviewed` | After the last check, once per line | `status: "reviewed"`, `outcome`, `section`, `draftSection`, `text` |
| `review.completed` | Directly after them | `accepted`, `replaced`, `added`, `removed` (counts) |
| `generation.saved` | **Last.** Saved, and charged where it is not free | `result`: what the JSON request returns |
| `generation.refused` | **Last.** The request cannot have a brief (4xx) | `httpStatus`, `charged: false`, `answer` |
| `generation.failed` | **Last.** Something failed before the save (5xx) | `httpStatus`, `charged: false`, `answer` |
| `generation.cancelled` | **Last.** A stop was recorded before the save | `charged: false`, `answer` |
| `generation.unknown` | **Last.** Whether it was saved is not known | `httpStatus`, `receipt` (URL to ask), `answer` |

`answer` is the body the JSON request would have returned, with its `code` and `message`. `expected_loss` arrives as `generation.refused`: ask the merchant, then send a new request with `expectedLossAccepted`.

Sections are the brief's own lines: `headline`, `primaryText`, `description`, `cta`, `copywriterNote`, and for opening *n* `hook_n.visual_cue`, `hook_n.on_screen_text`, `hook_n.primary_text_hook`.

`outcome` is `accepted` (the draft's words stayed; punctuation may differ), `replaced`, `added` (there was no draft) or `removed`. `section` is the line's place in the finished brief, null when removed. `draftSection` is its place in the draft, null when added. They differ when an opening was left out and the next ones moved up.

### Rules for whoever shows it

1. Text with `status: "draft"` is unchecked. Never call it reviewed, checked or final, and offer no copy or export of it.
2. `section.reviewed` text is what will be saved. It is saved only at `generation.saved`.
3. The model thinks before it writes, so there is a real silence at the start of `drafting`, and the review is one silent read. Show the phase. Do not invent progress.
4. The audience and age range come with `generation.saved` only: Meta's limits for the product can still change them.
5. A stream that ends without a last event means *unknown*. Ask the receipt.

## Losing the connection

The stream only watches. When the browser leaves, the server finishes the brief, saves it and charges for it. Ask `GET /api/campaigns/generate/receipt?requestId=…`: `pending` (202), `complete` with the result, `cancelled`, or 503. Missed events are not kept, so a stream cannot be resumed.

Do not send the generation again to reconnect while it may still be running. The same `requestId` can never save or charge twice, but a second request made before the first has saved does the model work twice.

Once the browser has gone, Next no longer lets the request's cookies be read, and `currentWorkspaceFor` then falls back to the user's latest workspace. So the workspace is read once, before the stream begins, and passed on. Keep it so in anything added to the pipeline.

## Stopping

`POST /api/campaigns/generate/cancel` with `{ "requestId": "…" }`.

| Answer | Meaning |
|---|---|
| 200 `{ status: "cancelled", charged: false }` | Guaranteed: nothing is saved or charged for this request, now or later |
| 409 `{ status: "complete", receipt }` | The brief was saved first. It stays, with its charge |
| 503 `{ status: "unknown" }` | Nothing was stopped. The brief may still be saved: ask the receipt |

**Why it can be guaranteed.** `commit_brief_generation` writes the request's receipt in the transaction that saves the brief and takes the credit, and the table's primary key allows one receipt for each creator and request. A stop takes that receipt first, with a request hash no request can have. Whichever comes second fails, and a commit that fails rolls back whole. `supabase/tests/generation-cancel.db.test.mjs` holds both orders, the overlaps and a dead heat to this on a real Postgres.

The server that is writing looks for a stop before the audience call and before the review, so a stop also spares the calls that have not begun. A model call already under way is finished, and paid for by Omnitarget. Show "stopped" on the 200, not on the click.

## Known limits

- No resuming of a stream: that needs stored events.
- A stop does not abort a model call under way, because it may reach another server instance.
- When a stream breaks off or times out, the provider may bill what it had written. The record has no usage for that attempt, as before for calls in one piece.
- `maxDuration` stays 180 seconds. A function ended by the platform sends no last event: rule 5.
- Not verified against the live provider or on staging: no paid call was authorised. The provider's side is tested with the real SDK over scripted streams.

## Left for the owner to decide

Rewriting a single line ("Shorter", "Warmer", "Another try") has no endpoint, price or allowance. It needs its own decision and task, and any rewrite must pass the same checks and review.
