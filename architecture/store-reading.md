# Reading a shop: what is confirmed, and what may be shown

Phase 7 (owner decisions of 2026-12-30). How the first import, and any later one, is told to the merchant, and which figure
waits for which part. The rules are in `src/modules/ingestion/reading.ts` and `src/lib/store-confirmed.ts`.

## The five parts

| Part | Confirmed when | Recorded in |
|---|---|---|
| Products | its import step succeeded | `shop_imports.coverage.domains.catalog` |
| Stock | its import step succeeded | `coverage.domains.inventory` |
| Orders | its import step succeeded | `coverage.domains.orders` |
| Customers | customers **and** orders are in, and who came back was worked out at the end | `coverage.domains.customers`, `coverage.customer_facts` |
| Your shop | its settings are stored | `shop_context.synced_at` (apart from the import) |

The status of a whole import confirms nothing: an import also ends as `succeeded` when a part was skipped for lack of permission.

A part is `waiting`, `reading`, `done`, `unread` (tried, or the import ended before it), `needs_permission` (the merchant can allow
it), `withheld` (Shopify keeps it closed) or `unknown` (the import has given no sign of life for 15 minutes, after which the
reconcile job starts it again). Only `done` earns a tick. The latest reading of a part decides it; a part that an earlier import
confirmed stays confirmed while a later one reads it again.

## What waits for what

| Shown | Needs |
|---|---|
| Products, their number, prices and recorded costs | Products |
| What is in stock, and what is sold out | Stock |
| Order value, revenue, order counts, places, days, channels, return rates | Orders |
| Returning buyers, first-time buyers, customer counts | Orders and Customers |
| Gateway classification and ranking | Products, Stock, Orders and Customers |

`buildCanonicalStoreData` reads what is confirmed first. Orders that are not confirmed are not read at all, so no figure comes from
half of them. An unconfirmed figure is `null` or absent, never zero, and the snapshot records its parts in `data_quality.confirmed`.
A shop without orders has `order_count: 0`; a shop whose orders were not read has `null`. The engines that count orders in the mirror
themselves (economics, places, channels) ask `ordersRead` and answer `ORDERS_NOT_READ`.

A brief needs its own product, a confirmed catalogue and Meta's rules. Missing orders, costs or ad results limit what it says and
never stop it.

## Endpoints

- `GET /api/store/import` → `{ connected, reading, snapshotAt, calculating }`. `reading` is `{ importId, first, opening, phase,
  blocks, startedAt, lastNewsAt, endedAt }`, with `phase` one of `none`, `reading`, `quiet`, `ended`. `opening` marks the import that
  opened the shop: only that one is announced when it finishes, a later repair is not news. It never carries counts, percentages or error texts. When a part
  has come in that the stored figures lack, it asks the worker for new ones, once for each step. A 503 says that the status could not be
  read, not that the import failed.
- `POST /api/store/import/retry` with `{ block }`, a part or `"missing"` for every missing part at once → 202 `requested` or `already_reading`, 200 `nothing_missing`, 409 `reconnect` or
  `not_connected`, 503 when nothing was requested. It reads the missing part and what cannot be right without it: orders bring missing
  returns; customers bring the orders if these were read while customers were closed. It never starts an import beside an open one.

## Permission given later

The Shopify callback requests only the parts that are missing. A permission given while an import runs is noticed when it ends, and
the skipped part is read on its own. The whole shop is read again only when the app had been removed in between, since nothing was
recorded then.

## On the screens

- `useStoreImport` follows the reading on every page for as long as the server says that it is going on: every 5 seconds in the first
  two minutes, every 15 until ten minutes, then every 30, and not while the page is hidden. A request that fails leaves the last answer
  in place and is told as "we can't check", not as a failed import.
- `homeState` in `src/components/home/home-view.ts` decides what Home shows. Products appear as soon as they are confirmed. A reading
  that has just finished is never called a failure while its figures are fetched.
- `components/shop-reading/reading-line.tsx` is the notice on the other pages, one line at the top. It says that a reading finished once,
  only to someone who saw it running or who opened the shop with it, and it can be closed.
